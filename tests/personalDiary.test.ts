import fs from 'node:fs';
import path from 'node:path';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  CustomFontAsset,
  DiaryEntry,
  ExportPackage,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
} from '../src/types/vn';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  applyAtTimeShortcutOnTextChange,
  computeGregorianWeekday,
  DEFAULT_PARCHMENT_BLOB_ID,
  DEFAULT_PARCHMENT_IMAGE_PATH,
  insertTimestampAtSelection,
  parseFictionalCalendarDate,
  resolveCurrentInBookTimeline,
} from '../src/services/diaryTimelineService';
import {
  deleteCustomFontAsset,
  DIARY_CURSIVE_FALLBACK_STACK,
  getDiaryFontFamilyCss,
  listCustomFonts,
  restoreAllCustomFonts,
  uploadCustomFontFromFile,
  validateFontBinary,
} from '../src/services/customFontService';
import {
  createDiaryEntry,
  deleteDiaryEntryRecord,
  getBookDiaryEntries,
  saveDiaryEntryRecord,
  searchDiaryEntries,
  updateBookDiarySettings,
} from '../src/services/diaryService';
import { BookManagerService } from '../src/services/bookManager';
import {
  exportFullWorkspaceBackup,
  restoreFullWorkspaceBackup,
} from '../src/services/workspaceBackupService';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

async function assertRejects(
  fn: () => Promise<any>,
  contains: string,
  label: string
): Promise<void> {
  let threw = false;
  try {
    await fn();
  } catch (err: any) {
    threw = true;
    const msg = String(err?.message || err);
    assert(
      msg.toLowerCase().includes(contains.toLowerCase()),
      `${label}: expected error containing "${contains}", got "${msg}"`
    );
  }
  assert(threw, `${label}: expected rejection`);
}

function makeFakeFontBytes(
  format: 'ttf' | 'otf' | 'woff2',
  tag: string
): Uint8Array {
  const header =
    format === 'woff2'
      ? [0x77, 0x4f, 0x46, 0x32] // 'wOF2'
      : format === 'otf'
      ? [0x4f, 0x54, 0x54, 0x4f] // 'OTTO'
      : [0x00, 0x01, 0x00, 0x00]; // TrueType sfnt
  const payload = new TextEncoder().encode(`_FONT_PAYLOAD_${tag}_${'X'.repeat(48)}`);
  const out = new Uint8Array(header.length + payload.length);
  out.set(header, 0);
  out.set(payload, header.length);
  return out;
}

function makeMockFontFile(name: string, bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    name,
    size: bytes.byteLength,
    async arrayBuffer(): Promise<ArrayBuffer> {
      return copy.buffer;
    },
  };
}

class InMemoryDiaryRepo implements IAssetRepository {
  private backgrounds = new Map<string, BackgroundAsset>();
  private characters = new Map<string, CharacterAsset>();
  private scenes = new Map<string, SceneConfig>();
  private blobs = new Map<string, Blob>();
  private stories = new Map<string, ImportedStoryRecord>();
  private sources = new Map<string, ImportedSourceRecord>();
  private books = new Map<string, BookRecord>();
  private settings = new Map<string, any>();
  private diaryEntries = new Map<string, DiaryEntry>();
  private customFonts = new Map<string, CustomFontAsset>();

  async getBackgrounds() {
    return Array.from(this.backgrounds.values()).map((x) => structuredClone(x));
  }
  async getBackground(id: string) {
    const x = this.backgrounds.get(id);
    return x ? structuredClone(x) : null;
  }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, structuredClone(bg));
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) {
    this.backgrounds.delete(id);
  }

  async getCharacters() {
    return Array.from(this.characters.values()).map((x) => structuredClone(x));
  }
  async getCharacter(id: string) {
    const x = this.characters.get(id);
    return x ? structuredClone(x) : null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, structuredClone(char));
  }
  async saveCharacterExpression() {}
  async deleteCharacterExpression() {}
  async deleteCharacter(id: string) {
    this.characters.delete(id);
  }

  async getBlob(blobId: string) {
    return this.blobs.get(blobId) || null;
  }
  async getBlobUrl(blobId: string) {
    return this.blobs.has(blobId) ? `blob:mem/${blobId}` : null;
  }
  async saveBlob(blobId: string, blob: Blob) {
    this.blobs.set(blobId, blob);
  }
  async deleteBlob(blobId: string) {
    this.blobs.delete(blobId);
  }
  async getAllBlobIds() {
    return Array.from(this.blobs.keys());
  }

  async getScenes() {
    return Array.from(this.scenes.values()).map((x) => structuredClone(x));
  }
  async getScene(id: string) {
    const x = this.scenes.get(id);
    return x ? structuredClone(x) : null;
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, structuredClone(scene));
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values()).map((x) => structuredClone(x));
  }
  async getImportedStory(id: string) {
    const x = this.stories.get(id);
    return x ? structuredClone(x) : null;
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, structuredClone(story));
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }
  async getActiveStoryId() {
    return this.settings.get('active_story_id') || null;
  }
  async setActiveStoryId(id: string | null) {
    if (id) this.settings.set('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }

  async getImportedSources(bookId?: string) {
    const all = Array.from(this.sources.values()).map((x) => structuredClone(x));
    return bookId ? all.filter((s) => s.bookId === bookId) : all;
  }
  async getImportedSource(id: string) {
    const x = this.sources.get(id);
    return x ? structuredClone(x) : null;
  }
  async saveImportedSource(src: ImportedSourceRecord) {
    this.sources.set(src.id, structuredClone(src));
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: '' };
  }

  async getBooks() {
    return Array.from(this.books.values()).map((x) => structuredClone(x));
  }
  async getBook(id: string) {
    const x = this.books.get(id);
    return x ? structuredClone(x) : null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, structuredClone(book));
  }
  async deleteBook(id: string) {
    this.books.delete(id);
  }
  async getActiveBookId() {
    return this.settings.get('active_book_id') || null;
  }
  async setActiveBookId(id: string | null) {
    if (id) this.settings.set('active_book_id', id);
    else this.settings.delete('active_book_id');
  }
  async backupPreMigration() {
    return { timestamp: 0, storyCount: 0, backupKey: '' };
  }
  async getPreMigrationBackup() {
    return null;
  }
  async migrateExistingStoryToBook1() {
    return null;
  }

  async getAiSettings() {
    return this.settings.get('ai_config') || null;
  }
  async saveAiSettings(settings: AiProviderConfig) {
    this.settings.set('ai_config', structuredClone(settings));
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? structuredClone(this.settings.get(key)) : null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, structuredClone(value));
  }
  async getAllSettings() {
    return Array.from(this.settings.entries()).map(([key, value]) => ({
      key,
      value: structuredClone(value),
    }));
  }
  async deleteSetting(key: string) {
    this.settings.delete(key);
  }

  async getDiaryEntries(bookId?: string) {
    const all = Array.from(this.diaryEntries.values()).map((x) => structuredClone(x));
    return bookId ? all.filter((e) => e.bookId === bookId) : all;
  }
  async saveDiaryEntry(entry: DiaryEntry) {
    this.diaryEntries.set(entry.id, structuredClone(entry));
  }
  async deleteDiaryEntry(id: string) {
    this.diaryEntries.delete(id);
  }
  async getCustomFonts() {
    return Array.from(this.customFonts.values()).map((x) => structuredClone(x));
  }
  async saveCustomFont(font: CustomFontAsset) {
    this.customFonts.set(font.id, structuredClone(font));
  }
  async deleteCustomFont(id: string) {
    this.customFonts.delete(id);
  }

  async replaceWorkspaceStores(data: {
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    scenes: SceneConfig[];
    imported_stories: ImportedStoryRecord[];
    imported_sources: ImportedSourceRecord[];
    books: BookRecord[];
    settings: Array<{ key: string; value: any }>;
    blobs?: Array<{ id: string; blob: Blob }>;
    diary_entries?: DiaryEntry[];
    custom_fonts?: CustomFontAsset[];
  }) {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.stories.clear();
    this.sources.clear();
    this.books.clear();
    this.settings.clear();
    this.blobs.clear();
    this.diaryEntries.clear();
    this.customFonts.clear();

    for (const bg of data.backgrounds) this.backgrounds.set(bg.id, structuredClone(bg));
    for (const ch of data.characters) this.characters.set(ch.id, structuredClone(ch));
    for (const sc of data.scenes) this.scenes.set(sc.id, structuredClone(sc));
    for (const st of data.imported_stories) this.stories.set(st.id, structuredClone(st));
    for (const src of data.imported_sources) this.sources.set(src.id, structuredClone(src));
    for (const bk of data.books) this.books.set(bk.id, structuredClone(bk));
    for (const s of data.settings) this.settings.set(s.key, structuredClone(s.value));
    for (const b of data.blobs || []) this.blobs.set(b.id, b.blob);
    for (const d of data.diary_entries || []) this.diaryEntries.set(d.id, structuredClone(d));
    for (const f of data.custom_fonts || []) this.customFonts.set(f.id, structuredClone(f));
  }

  async exportPackage(): Promise<ExportPackage> {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      backgrounds: [],
      characters: [],
      scenes: [],
    };
  }
  async importPackage() {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1000, percent: 0 };
  }
  async clearAll() {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.stories.clear();
    this.sources.clear();
    this.books.clear();
    this.settings.clear();
    this.blobs.clear();
    this.diaryEntries.clear();
    this.customFonts.clear();
  }
}

function makeBookAndStory(id: string, title: string, dateStr?: string, timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night') {
  const now = 1700000000000;
  const storyId = `story_${id}`;
  const book: BookRecord = {
    id,
    title,
    description: `${title} story`,
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    activeStoryId: storyId,
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    ...(dateStr
      ? {
          storyTimeline: {
            enabled: true,
            unitLabel: 'Year',
            currentYearLabel: '5th Year',
            currentStoryYear: parseInt(dateStr.slice(0, 4), 10) || 1995,
            currentStoryDate: dateStr,
            ...(timeOfDay ? { currentTimeOfDay: timeOfDay } : {}),
            appliedEvents: [],
          },
        }
      : {}),
  };

  const story: ImportedStoryRecord = {
    id: storyId,
    title: `${title} Story`,
    createdAt: now,
    updatedAt: now,
    transcriptFileName: 'story.json',
    originalTranscriptJson: '{}',
    parsedMessages: [
      {
        id: `msg_${id}_1`,
        role: 'assistant',
        speaker: 'Luna Lovegood',
        content: 'The carriages roll gently along the misty lane.',
        timestamp: now,
      },
    ],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Luna Lovegood'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Luna Lovegood',
      lastDialogue: 'The carriages roll gently along the misty lane.',
      backgroundId: 'hogwarts_express',
      lighting: timeOfDay === 'night' ? 'night' : 'day',
      characters: [],
    },
  };

  return { book, story };
}

async function runTests() {
  console.log('Running Personal Diary, Custom Fonts & @time Test Suite...');

  // ---------------------------------------------------------------------------
  // 1 & 2. Exact Uploaded Parchment Asset Verification & Aspect Ratio Config
  // ---------------------------------------------------------------------------
  const parchmentDiskPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/parchment_paper_fc39f694.jpg'
  );
  assert(fs.existsSync(parchmentDiskPath), 'Uploaded parchment_paper_fc39f694.jpg must exist on disk');
  const parchmentStat = fs.statSync(parchmentDiskPath);
  assert(parchmentStat.size > 50_000, 'Uploaded parchment image must be intact and non-empty');

  const viewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Diary/PersonalDiaryView.tsx'),
    'utf8'
  );
  assert(
    viewSource.includes('DEFAULT_PARCHMENT_IMAGE_PATH') &&
      viewSource.includes('<img') &&
      viewSource.includes('object-contain') &&
      viewSource.includes('1400 / 1870') &&
      viewSource.includes('naturalWidth') &&
      viewSource.includes('naturalHeight'),
    'PersonalDiaryView must directly display the uploaded parchment image with natural aspect ratio preserved'
  );
  assert(
    DEFAULT_PARCHMENT_IMAGE_PATH === '/assets/aistudio/parchment_paper_fc39f694.jpg',
    'Default parchment image path must reference the exact uploaded file'
  );

  // ---------------------------------------------------------------------------
  // 3. Diary Entries CRUD, Line Breaks, Search, Multi-Entry Per Same Date
  // ---------------------------------------------------------------------------
  const repo = new InMemoryDiaryRepo();
  const { book: bookA, story: storyA } = makeBookAndStory('book_a', '5th Year', '1995-09-01', 'afternoon');
  const { book: bookB, story: storyB } = makeBookAndStory('book_b', '1st Year', '1991-10-31', 'evening');
  await repo.saveImportedStory(storyA);
  await repo.saveBook(bookA);
  await repo.saveImportedStory(storyB);
  await repo.saveBook(bookB);

  const origParchmentBytes = fs.readFileSync(parchmentDiskPath);
  await repo.saveBlob(
    DEFAULT_PARCHMENT_BLOB_ID,
    new Blob([origParchmentBytes], { type: 'image/jpeg' })
  );

  const e1 = await createDiaryEntry(
    bookA.id,
    {
      title: 'Arrival at Hogwarts',
      content: 'Line 1: Boarded the train.\n\nLine 2: Met Luna in the carriage.',
      inBookDateTime: 'Sep. 1, 1995, Friday, afternoon',
      createdAt: 1000,
    },
    repo
  );
  const e2 = await createDiaryEntry(
    bookA.id,
    {
      title: 'Evening Reflection',
      content: 'Same in-book day, second entry after sorting.',
      inBookDateTime: 'Sep. 1, 1995, Friday, afternoon',
      createdAt: 2000,
    },
    repo
  );
  const e3 = await createDiaryEntry(
    bookB.id,
    {
      title: 'Halloween Feast',
      content: 'A troll entered the dungeons!',
      inBookDateTime: 'Oct. 31, 1991, Thursday, evening',
      createdAt: 1500,
    },
    repo
  );

  // Edit entry & verify line breaks preserved
  await saveDiaryEntryRecord(
    {
      ...e1,
      content: `${e1.content}\nLine 3: Thestrals pulled the carriages.`,
    },
    repo
  );

  const bookAEntries = await getBookDiaryEntries(bookA.id, repo);
  assert(bookAEntries.length === 2, 'Book A must have 2 independent entries on same in-book date');
  const reloadedE1 = bookAEntries.find((e) => e.id === e1.id)!;
  assert(
    reloadedE1.content.includes('\n\nLine 2:') && reloadedE1.content.includes('\nLine 3:'),
    'Diary entries must preserve exact line breaks across save/reload'
  );

  const searchByTitle = searchDiaryEntries(bookAEntries, 'sorting');
  assert(searchByTitle.length === 1 && searchByTitle[0].id === e2.id, 'Search must match entry content');
  const searchByContent = searchDiaryEntries(bookAEntries, 'arrival');
  assert(searchByContent.length === 1 && searchByContent[0].id === e1.id, 'Search must match entry title');

  await deleteDiaryEntryRecord(e2.id, repo);
  const afterDeleteA = await getBookDiaryEntries(bookA.id, repo);
  assert(afterDeleteA.length === 1 && afterDeleteA[0].id === e1.id, 'Delete must remove only target entry');

  // ---------------------------------------------------------------------------
  // 4 & 5. Client-Side Font Validation, Storage, Deduplication & Fallbacks
  // ---------------------------------------------------------------------------
  assert(
    getDiaryFontFamilyCss(null) === DIARY_CURSIVE_FALLBACK_STACK,
    'Default cursive fallback must apply when no custom font is selected'
  );

  // Invalid extension & corrupted files rejected cleanly
  const badExt = validateFontBinary('malicious.exe', new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
  assert(!badExt.valid, 'Unsupported extension .exe must be rejected');

  const htmlAsTtf = validateFontBinary('fake.ttf', new TextEncoder().encode('<!DOCTYPE html><html>not a font</html>'));
  assert(!htmlAsTtf.valid, 'HTML masquerading as .ttf must be rejected');

  await assertRejects(
    () => uploadCustomFontFromFile(makeMockFontFile('corrupt.woff2', new TextEncoder().encode('BAD_HDR_DATA_12345')), repo),
    'invalid or corrupted',
    'Corrupted WOFF2 rejection'
  );

  // Upload TTF, OTF, WOFF2 valid fonts
  const ttfBytes = makeFakeFontBytes('ttf', 'QuillScript');
  const otfBytes = makeFakeFontBytes('otf', 'HogwartsInk');
  const woff2Bytes = makeFakeFontBytes('woff2', 'ParchmentHand');

  const up1 = await uploadCustomFontFromFile(makeMockFontFile('Quill_Script.ttf', ttfBytes), repo);
  assert(!up1.deduplicated && up1.font.format === 'ttf', 'TTF upload must succeed');
  const up1Dup = await uploadCustomFontFromFile(makeMockFontFile('Quill_Script_Copy.ttf', ttfBytes), repo);
  assert(up1Dup.deduplicated && up1Dup.font.id === up1.font.id, 'Identical font binary must deduplicate via SHA-256');

  const up2 = await uploadCustomFontFromFile(makeMockFontFile('Hogwarts-Ink.otf', otfBytes), repo);
  assert(up2.font.format === 'otf', 'OTF upload must succeed');
  const up3 = await uploadCustomFontFromFile(makeMockFontFile('ParchmentHand.woff2', woff2Bytes), repo);
  assert(up3.font.format === 'woff2', 'WOFF2 upload must succeed');

  const storedFonts = await listCustomFonts(repo);
  assert(storedFonts.length === 3, 'Workspace must persist 3 unique uploaded fonts');
  assert(Boolean(await repo.getBlob(up1.font.blobId)), 'Font binary blob must persist in repository');

  // Restore fonts simulation (page refresh)
  const restoredFonts = await restoreAllCustomFonts(repo);
  assert(restoredFonts.length === 3, 'Persisted fonts must reload after simulated page refresh');

  // ---------------------------------------------------------------------------
  // 6. Per-Book Font Selection Isolation & Deletion Safety
  // ---------------------------------------------------------------------------
  const updatedBookA = await updateBookDiarySettings(bookA.id, { selectedFontId: up1.font.id }, repo);
  const updatedBookB = await updateBookDiarySettings(bookB.id, { selectedFontId: up3.font.id }, repo);
  assert(
    updatedBookA?.diarySettings?.selectedFontId === up1.font.id &&
      updatedBookB?.diarySettings?.selectedFontId === up3.font.id,
    'Book A and Book B must store independent selected font preferences'
  );
  assert(
    getDiaryFontFamilyCss(up1.font).includes(up1.font.familyName),
    'CSS font-family must include active custom font familyName + cursive fallback'
  );

  // Deleting up2 leaves Book A & B intact; deleting up1 clears only Book A's selectedFontId
  await deleteCustomFontAsset(up2.font.id, repo);
  assert((await listCustomFonts(repo)).length === 2, 'Deleting unused font must remove it cleanly');
  await deleteCustomFontAsset(up1.font.id, repo);
  const refreshedA = await repo.getBook(bookA.id);
  const refreshedB = await repo.getBook(bookB.id);
  assert(refreshedA?.diarySettings?.selectedFontId === null, 'Deleting active font must fall back to null on affected book');
  assert(refreshedB?.diarySettings?.selectedFontId === up3.font.id, 'Deleting Book A font must not affect Book B font');

  // Re-assign up3 to Book A too (we'll test export/backup with Book A having up3 selected)
  await updateBookDiarySettings(bookA.id, { selectedFontId: up3.font.id }, repo);

  // ---------------------------------------------------------------------------
  // 7. @time Fictional Timeline Resolution, Accurate Weekdays & Cursor Safety
  // ---------------------------------------------------------------------------
  // Accurate Gregorian weekdays
  assert(computeGregorianWeekday(1995, 9, 1) === 'Friday', 'Sep. 1, 1995 is Friday');
  assert(computeGregorianWeekday(1991, 10, 31) === 'Thursday', 'Oct. 31, 1991 is Thursday');
  assert(computeGregorianWeekday(1996, 2, 29) === 'Thursday', '1996 leap day is Thursday');
  assert(parseFictionalCalendarDate('1995-02-29') === null, 'Invalid non-leap date 1995-02-29 must be rejected');

  const resolvedA = resolveCurrentInBookTimeline(await repo.getBook(bookA.id), storyA);
  assert(
    resolvedA.hasExactDate && resolvedA.formattedTimestamp === 'Sep. 1, 1995, Friday, afternoon',
    `Expected "Sep. 1, 1995, Friday, afternoon", got "${resolvedA.formattedTimestamp}"`
  );

  // Ambiguous lighting ('day') with no time cue in narration -> omits fabricated time-of-day
  const { book: bookAmbiguous, story: storyAmbiguous } = makeBookAndStory('book_amb', 'Ambiguous Time', '1993-09-01');
  const resolvedAmbiguous = resolveCurrentInBookTimeline(bookAmbiguous, storyAmbiguous);
  assert(
    resolvedAmbiguous.formattedTimestamp === 'Sep. 1, 1993, Wednesday',
    `Ambiguous time of day should omit guessed period cleanly, got "${resolvedAmbiguous.formattedTimestamp}"`
  );

  // No fictional date -> never uses real-world system date
  const { book: bookNoDate, story: storyNoDate } = makeBookAndStory('book_nodate', 'Undated');
  const resolvedNoDate = resolveCurrentInBookTimeline(bookNoDate, storyNoDate);
  assert(
    !resolvedNoDate.hasExactDate &&
      !resolvedNoDate.formattedTimestamp.includes(String(new Date().getFullYear())),
    'Unavailable timeline date must never fall back to real-world year'
  );

  // Turn narration date + time cue extraction when storyTimeline has no explicit currentStoryDate
  const { book: bookFromTurn, story: storyFromTurn } = makeBookAndStory('book_turn', 'Turn Date');
  storyFromTurn.parsedMessages.push({
    id: 'm_turn_date',
    role: 'assistant',
    speaker: 'Narrator',
    content: 'On October 31, 1994, in the evening, the Goblet of Fire flickered in the Great Hall.',
  });
  const resolvedTurnDate = resolveCurrentInBookTimeline(bookFromTurn, storyFromTurn);
  assert(
    resolvedTurnDate.formattedTimestamp === 'Oct. 31, 1994, Monday, evening',
    `Expected "Oct. 31, 1994, Monday, evening", got "${resolvedTurnDate.formattedTimestamp}"`
  );

  // @time cursor replacement: beginning, middle, end, repeated
  const beginRes = applyAtTimeShortcutOnTextChange({
    value: '@time - arrived.',
    selectionStart: 5,
    selectionEnd: 5,
    formattedTimestamp: resolvedA.formattedTimestamp,
  });
  assert(
    beginRes.nextText === 'Sep. 1, 1995, Friday, afternoon - arrived.' &&
      beginRes.nextSelectionStart === 'Sep. 1, 1995, Friday, afternoon'.length,
    '@time at beginning must preserve cursor right after inserted timestamp'
  );

  const midRes = applyAtTimeShortcutOnTextChange({
    value: 'Note (@time) later',
    selectionStart: 11,
    selectionEnd: 11,
    formattedTimestamp: resolvedA.formattedTimestamp,
  });
  assert(
    midRes.nextText === 'Note (Sep. 1, 1995, Friday, afternoon) later' &&
      midRes.nextSelectionStart === 'Note (Sep. 1, 1995, Friday, afternoon'.length,
    '@time in middle must adjust cursor cleanly'
  );

  const multiRes = applyAtTimeShortcutOnTextChange({
    value: '@time first\n@time',
    selectionStart: 17,
    selectionEnd: 17,
    formattedTimestamp: resolvedA.formattedTimestamp,
  });
  assert(
    multiRes.replacedCount === 2 &&
      multiRes.nextText ===
        'Sep. 1, 1995, Friday, afternoon first\nSep. 1, 1995, Friday, afternoon' &&
      multiRes.nextSelectionStart === multiRes.nextText.length,
    'Multiple @time shortcuts in one entry must all expand cleanly'
  );

  const buttonInsert = insertTimestampAtSelection('Dear Diary,\n', 12, 12, resolvedA.formattedTimestamp);
  assert(
    buttonInsert.nextText === 'Dear Diary,\nSep. 1, 1995, Friday, afternoon',
    'Insert button helper must insert at caret'
  );

  // Advancing timeline later must NOT alter past written entries
  const latestBookA = (await repo.getBook(bookA.id))!;
  await repo.saveBook({
    ...latestBookA,
    storyTimeline: {
      ...latestBookA.storyTimeline!,
      currentStoryDate: '1995-12-25',
      currentTimeOfDay: 'morning',
    },
  });
  const e1AfterTimelineMove = (await getBookDiaryEntries(bookA.id, repo)).find((e) => e.id === e1.id)!;
  assert(
    e1AfterTimelineMove.inBookDateTime === 'Sep. 1, 1995, Friday, afternoon',
    'Advancing book timeline must NEVER alter existing diary entries or past timestamps'
  );

  // ---------------------------------------------------------------------------
  // 8. Individual Book Export/Import & Full Workspace Backup/Restore
  // ---------------------------------------------------------------------------
  const bookPkg = await BookManagerService.exportBookPackage(bookA.id, repo);
  assert(
    bookPkg.diaryEntries?.length === 1 &&
      bookPkg.customFonts?.length === 1 &&
      Boolean(bookPkg.diaryBackgroundBase64),
    '.novelcraft book export must include diary entries, selected custom font, and parchment background'
  );

  // Import into a brand-new clean repo -> font, entries, and parchment must all restore
  const freshRepo = new InMemoryDiaryRepo();
  const importedFromPkg = await BookManagerService.importBookPackage(bookPkg, true, freshRepo);
  const importedDiary = await getBookDiaryEntries(importedFromPkg.book.id, freshRepo);
  const importedFonts = await listCustomFonts(freshRepo);
  assert(
    importedDiary.length === 1 &&
      importedDiary[0].content === e1AfterTimelineMove.content &&
      importedFonts.length === 1 &&
      importedFromPkg.book.diarySettings?.selectedFontId === importedFonts[0].id &&
      Boolean(await freshRepo.getBlob(DEFAULT_PARCHMENT_BLOB_ID)),
    'Importing .novelcraft book package must restore diary entries, font asset, per-book font preference, and parchment background'
  );

  // Upload a second font so workspace backup tests multi-font export, replace, and partial SHA-256 merge dedup
  const up4 = await uploadCustomFontFromFile(
    makeMockFontFile('Moon_Quill.otf', makeFakeFontBytes('otf', 'MoonQuill')),
    repo
  );
  assert(!up4.deduplicated, 'Additional workspace font upload must succeed');

  // Full Workspace Backup & Restore (Replace & Merge with SHA-256 font deduplication)
  const backupOut = await exportFullWorkspaceBackup({ repo, storage: null });
  assert(
    backupOut.counts.diaryEntries === 2 && backupOut.counts.customFonts === 2,
    `Expected 2 diaryEntries & 2 customFonts in workspace backup, got ${JSON.stringify(backupOut.counts)}`
  );

  // Replace mode into empty repo
  const replaceTargetRepo = new InMemoryDiaryRepo();
  const replaceResult = await restoreFullWorkspaceBackup(backupOut.blob, {
    mode: 'replace',
    repo: replaceTargetRepo,
    storage: null,
  });
  assert(
    replaceResult.imported.diaryEntries === 2 &&
      replaceResult.imported.customFonts === 2 &&
      (await getBookDiaryEntries(bookA.id, replaceTargetRepo)).length === 1 &&
      (await getBookDiaryEntries(bookB.id, replaceTargetRepo)).length === 1 &&
      Boolean(await replaceTargetRepo.getBlob(up3.font.blobId)) &&
      Boolean(await replaceTargetRepo.getBlob(up4.font.blobId)) &&
      Boolean(await replaceTargetRepo.getBlob(DEFAULT_PARCHMENT_BLOB_ID)),
    'Full workspace replace restore must preserve all diary entries, custom fonts, and blobs'
  );

  // Merge mode into freshRepo (which already has up3 font with same SHA-256) -> must deduplicate up3 and import up4!
  const mergeResult = await restoreFullWorkspaceBackup(backupOut.blob, {
    mode: 'merge',
    repo: freshRepo,
    storage: null,
  });
  const fontsAfterMerge = await listCustomFonts(freshRepo);
  assert(
    fontsAfterMerge.length === 2 &&
      fontsAfterMerge.some((f) => f.sha256 === up3.font.sha256) &&
      fontsAfterMerge.filter((f) => f.sha256 === up3.font.sha256).length === 1 &&
      (mergeResult.skipped.customFonts || 0) === 1 &&
      (mergeResult.imported.customFonts || 0) === 1,
    'Workspace merge restore must deduplicate identical custom font binaries by SHA-256'
  );

  // Deleting Book A cleans up Book A's diary entries without touching Book B or fonts
  await BookManagerService.deleteBook(bookA.id, repo);
  assert((await getBookDiaryEntries(bookA.id, repo)).length === 0, 'Deleting book must delete its diary entries');
  assert((await getBookDiaryEntries(bookB.id, repo)).length === 1, 'Deleting Book A must preserve Book B diary');
  assert((await listCustomFonts(repo)).length === 2, 'Deleting Book A must preserve shared custom fonts');

  // ---------------------------------------------------------------------------
  // 9. Strict AI & Story Isolation Guarantee
  // ---------------------------------------------------------------------------
  const storyAAfter = (await replaceTargetRepo.getImportedStory(storyA.id))!;
  assert(
    storyAAfter.parsedMessages.length === 1 &&
      !JSON.stringify(storyAAfter).includes('Thestrals pulled the carriages'),
    'Diary entries must remain strictly isolated and never enter story transcript or AI history'
  );

  console.log('✅ All Personal Diary, Custom Font, @time, Export & Backup tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test runner failed:', err);
  process.exit(1);
});
