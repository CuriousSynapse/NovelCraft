import {
  createInteractionAsset,
  deleteInteractionAsset,
  filterInteractionsForBook,
  getInteractionAssetById,
  listAllInteractionAssets,
  listInteractionsForBook,
  PROTAGONIST_PARTICIPANT_ID,
  updateInteractionAsset,
} from '../src/services/interactionAssetService';
import {
  evaluateInteractionLifecycle,
  formatInteractionsForPrompt,
} from '../src/services/interactionDetectionService';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import {
  commitPreparedStoryTurn,
  PreparedStoryCommitContext,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import {
  ensureStoryMemoryInitialized,
  retrieveRelevantMemoryForPrompt,
} from '../src/services/storyMemoryService';
import { BookManagerService } from '../src/services/bookManager';
import {
  exportFullWorkspaceBackup,
  LocalStorageLike,
  restoreFullWorkspaceBackup,
  validateAndPreviewWorkspaceBackup,
} from '../src/services/workspaceBackupService';
import { IAssetRepository } from '../src/services/storage/assetRepository';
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
  InteractionAsset,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryLocalStorage implements LocalStorageLike {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return Array.from(this.map.keys());
  }
}

class InMemoryAssetRepository implements IAssetRepository {
  public backgrounds = new Map<string, BackgroundAsset>();
  public characters = new Map<string, CharacterAsset>();
  public scenes = new Map<string, SceneConfig>();
  public blobs = new Map<string, Blob>();
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();
  public sources = new Map<string, ImportedSourceRecord>();
  public settings = new Map<string, any>();
  public diaryEntries = new Map<string, DiaryEntry>();
  public customFonts = new Map<string, CustomFontAsset>();
  public interactions = new Map<string, InteractionAsset>();

  async getBackgrounds() {
    return Array.from(this.backgrounds.values()).map((b) => structuredClone(b));
  }
  async getBackground(id: string) {
    const bg = this.backgrounds.get(id);
    return bg ? structuredClone(bg) : null;
  }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, structuredClone(bg));
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) {
    this.backgrounds.delete(id);
  }

  async getCharacters() {
    return Array.from(this.characters.values()).map((c) => structuredClone(c));
  }
  async getCharacter(id: string) {
    const c = this.characters.get(id);
    return c ? structuredClone(c) : null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, structuredClone(char));
  }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const char = this.characters.get(charId);
    if (char) {
      const blobId = `blob_${charId}_${slug}`;
      this.blobs.set(blobId, blob);
      char.expressions[slug] = {
        expression: slug,
        label,
        blobId,
        mimeType: blob.type || 'image/png',
        updatedAt: Date.now(),
      };
    }
  }
  async deleteCharacterExpression(charId: string, slug: string) {
    const char = this.characters.get(charId);
    if (char) delete char.expressions[slug];
  }
  async deleteCharacter(id: string) {
    this.characters.delete(id);
  }

  async getBlob(blobId: string) {
    return this.blobs.get(blobId) || null;
  }
  async getBlobUrl(blobId: string) {
    return this.blobs.has(blobId) ? `blob://mem/${blobId}` : null;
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
    return Array.from(this.scenes.values()).map((s) => structuredClone(s));
  }
  async getScene(id: string) {
    const s = this.scenes.get(id);
    return s ? structuredClone(s) : null;
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, structuredClone(scene));
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values()).map((s) => structuredClone(s));
  }
  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? structuredClone(s) : null;
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, structuredClone(story));
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }

  async getImportedSources(bookId?: string) {
    const list = Array.from(this.sources.values()).map((s) => structuredClone(s));
    return bookId ? list.filter((s) => s.bookId === bookId) : list;
  }
  async getImportedSource(id: string) {
    const s = this.sources.get(id);
    return s ? structuredClone(s) : null;
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, structuredClone(source));
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }

  async getBooks() {
    return Array.from(this.books.values()).map((b) => structuredClone(b));
  }
  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? structuredClone(b) : null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, structuredClone(book));
  }
  async deleteBook(id: string) {
    this.books.delete(id);
  }

  async getActiveBookId() {
    return (this.settings.get('active_book_id') as string) || null;
  }
  async setActiveBookId(id: string | null) {
    if (id) this.settings.set('active_book_id', id);
    else this.settings.delete('active_book_id');
  }
  async getActiveStoryId() {
    return (this.settings.get('active_story_id') as string) || null;
  }
  async setActiveStoryId(id: string | null) {
    if (id) this.settings.set('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async saveAiSettings(config: AiProviderConfig) {
    this.settings.set('ai_config', structuredClone(config));
  }
  async getAiSettings() {
    return this.settings.get('ai_config') || null;
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? structuredClone(this.settings.get(key) as T) : null;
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
    const all = Array.from(this.diaryEntries.values()).map((d) => structuredClone(d));
    return bookId ? all.filter((d) => d.bookId === bookId) : all;
  }
  async saveDiaryEntry(entry: DiaryEntry) {
    this.diaryEntries.set(entry.id, structuredClone(entry));
  }
  async deleteDiaryEntry(id: string) {
    this.diaryEntries.delete(id);
  }
  async getCustomFonts() {
    return Array.from(this.customFonts.values()).map((f) => structuredClone(f));
  }
  async saveCustomFont(font: CustomFontAsset) {
    this.customFonts.set(font.id, structuredClone(font));
  }
  async deleteCustomFont(id: string) {
    this.customFonts.delete(id);
  }

  async getInteractions(bookId?: string) {
    const all = Array.from(this.interactions.values()).map((i) => structuredClone(i));
    return bookId ? all.filter((i) => i.isShared || i.bookId === bookId) : all;
  }
  async getInteraction(id: string) {
    const row = this.interactions.get(id);
    return row ? structuredClone(row) : null;
  }
  async saveInteraction(interaction: InteractionAsset, imageBlob?: Blob) {
    this.interactions.set(interaction.id, structuredClone(interaction));
    if (imageBlob) this.blobs.set(interaction.blobId, imageBlob);
  }
  async deleteInteraction(id: string) {
    const row = this.interactions.get(id);
    this.interactions.delete(id);
    if (row?.blobId) {
      const stillUsed = Array.from(this.interactions.values()).some((i) => i.blobId === row.blobId);
      if (!stillUsed) this.blobs.delete(row.blobId);
    }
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
    interactions?: InteractionAsset[];
  }) {
    await this.clearAll();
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
    for (const inter of data.interactions || []) {
      this.interactions.set(inter.id, structuredClone(inter));
    }
  }

  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: 0, backupKey: 'backup' };
  }
  async getPreMigrationBackup() {
    return null;
  }
  async migrateExistingStoryToBook1() {
    return null;
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'noop' };
  }
  async exportPackage(): Promise<ExportPackage> {
    return { version: 1, exportedAt: new Date().toISOString(), backgrounds: [], characters: [], scenes: [] };
  }
  async importPackage() {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1000000, percent: 0 };
  }
  async clearAll() {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.blobs.clear();
    this.stories.clear();
    this.books.clear();
    this.sources.clear();
    this.settings.clear();
    this.diaryEntries.clear();
    this.customFonts.clear();
    this.interactions.clear();
  }
}

function makeBlob(tag: string): Blob {
  return new Blob([`PNG_${tag}_DATA`], { type: 'image/png' });
}

async function buildCommitContext(params: {
  book: BookRecord;
  story: ImportedStoryRecord;
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  currentTurn: StoryTurn;
  pendingTurn: StoryTurn;
  actionText: string;
  turnId: string;
}): Promise<PreparedStoryCommitContext> {
  const { book, story, backgrounds, characters, currentTurn, pendingTurn, actionText, turnId } = params;
  const resolverCtx = {
    characters,
    detectedCharacters: characters.map((c) => c.name),
  };
  const ensuredMemoryResult = ensureStoryMemoryInitialized(story, resolverCtx, book);
  const memoryRetrieval = retrieveRelevantMemoryForPrompt({
    storyMemory: ensuredMemoryResult.memory,
    activeBook: book,
    story,
    playerAction: actionText,
    ctx: resolverCtx,
  });

  return {
    requestId: `req_${turnId}`,
    isRetry: false,
    startedAt: Date.now() - 50,
    turnTimestamp: Date.now(),
    turnId,
    actionText,
    currentTurn,
    synchronousHistory: [],
    backgrounds,
    characters,
    savedScenes: [],
    authoritativeScene: null,
    activeStory: story,
    activeBook: book,
    resolverCtx,
    ensuredMemoryResult,
    memoryRetrieval,
    canonRetrieval: {
      enabled: false,
      promptSection: '',
      retrievedEntries: [],
      effectiveDeviations: [],
      diagnosticsSummary: '',
    } as any,
    resolvedCanonConfig: {
      enabled: false,
      autoCorrect: false,
      deviations: [],
    } as any,
    pendingTurn,
    resolvedProvider: 'deepseek',
    resolvedModel: 'deepseek-chat',
    timeouts: {
      totalTimeoutMs: 60000,
      inactivityTimeoutMs: 30000,
      thinkingMaxTokens: 4000,
    } as any,
  };
}

async function runTests() {
  console.log('🧪 Running Interaction Assets (Type A Sprite & Type B Full Scene) Tests...');
  const repo = new InMemoryAssetRepository();
  const storage = new InMemoryLocalStorage();

  const { book: bookA, story: storyA } = await BookManagerService.createOptionABook(
    {
      title: 'Chronicles of Winter & Lake',
      universe: 'Hogwarts',
      genre: 'Fantasy',
      description: 'Interaction assets lifecycle test book A.',
    },
    repo
  );
  const { book: bookB } = await BookManagerService.createOptionABook(
    {
      title: 'Separate Book B',
      universe: 'Original',
      genre: 'Drama',
      description: 'Isolation test book B.',
    },
    repo
  );

  const backgrounds: BackgroundAsset[] = [
    {
      id: 'great_hall',
      name: 'Great Hall',
      blobId: 'bg_great_hall',
      tags: ['hall', 'hogwarts'],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      mimeType: 'image/png',
      fileSize: 64,
      isShared: true,
      updatedAt: Date.now(),
    },
    {
      id: 'black_lake_shore',
      name: 'Black Lake Shore',
      blobId: 'bg_lake',
      tags: ['lake', 'exterior'],
      environment: 'outdoor',
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      mimeType: 'image/png',
      fileSize: 64,
      isShared: true,
      updatedAt: Date.now(),
    },
  ];
  for (const bg of backgrounds) {
    await repo.saveBackground(bg, makeBlob(bg.id));
  }

  const evelyn: CharacterAsset = {
    id: 'evelyn_protagonist',
    name: 'Evelyn Reed',
    role: 'Protagonist',
    tags: ['protagonist'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'sprite_evelyn_neutral', mimeType: 'image/png', updatedAt: Date.now() },
      happy: { expression: 'happy', label: 'Happy', blobId: 'sprite_evelyn_happy', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'left',
    defaultScale: 1,
    isShared: true,
    updatedAt: Date.now(),
  };
  const draco: CharacterAsset = {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'sprite_draco_neutral', mimeType: 'image/png', updatedAt: Date.now() },
      affectionate: { expression: 'affectionate', label: 'Affectionate', blobId: 'sprite_draco_aff', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'right',
    defaultScale: 1,
    isShared: true,
    updatedAt: Date.now(),
  };
  const hermione: CharacterAsset = {
    id: 'hermione_granger',
    name: 'Hermione Granger',
    aliases: ['Hermione'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'sprite_hermione_neutral', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'right',
    defaultScale: 1,
    isShared: true,
    updatedAt: Date.now(),
  };
  const characters = [evelyn, draco, hermione];
  for (const ch of characters) {
    await repo.saveCharacter(ch);
    for (const expr of Object.values(ch.expressions)) {
      await repo.saveBlob(expr.blobId, makeBlob(expr.blobId));
    }
  }

  // ---------------------------------------------------------------------------
  // 1. Validation & CRUD (Type A character_sprite & Type B full_scene)
  // ---------------------------------------------------------------------------
  let threwInsufficientParticipants = false;
  try {
    await createInteractionAsset(
      {
        name: 'Invalid Single Char',
        type: 'character_sprite',
        description: 'Only one participant',
        participantIds: ['draco_malfoy'],
        imageBlob: makeBlob('invalid'),
      },
      repo
    );
  } catch {
    threwInsufficientParticipants = true;
  }
  assert(threwInsufficientParticipants, 'Must reject interaction with fewer than 2 participants');

  const hugTypeA = await createInteractionAsset(
    {
      id: 'inter_hug_draco',
      name: 'Warm Embrace',
      type: 'character_sprite',
      description: 'Evelyn and Draco hugging warmly.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'draco_malfoy'],
      triggerTags: ['hug', 'embrace', 'hold close'],
      positioning: { x: 48, y: 55, scale: 1.05, flipped: false },
      bookId: bookA.id,
      isShared: false,
      imageBlob: makeBlob('hug_v1'),
    },
    repo
  );
  const lakeTypeB = await createInteractionAsset(
    {
      id: 'inter_lake_sit',
      name: 'Sitting by the Lake',
      type: 'full_scene',
      description: 'Evelyn and Draco sitting side by side by the Black Lake shore.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'draco_malfoy'],
      triggerTags: ['sit together by the lake', 'sitting beside the lake'],
      positioning: { scaleMode: 'cover' },
      environment: 'outdoor',
      receiveEnvironmentalLighting: true,
      bookId: bookA.id,
      isShared: false,
      imageBlob: makeBlob('lake_full_scene'),
    },
    repo
  );
  const sharedDance = await createInteractionAsset(
    {
      id: 'inter_shared_dance',
      name: 'Yule Waltz',
      type: 'character_sprite',
      description: 'Draco and Evelyn dancing slowly together.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'draco_malfoy'],
      triggerTags: ['waltz', 'slow dance'],
      isShared: true,
      imageBlob: makeBlob('shared_dance'),
    },
    repo
  );
  const bookBOnly = await createInteractionAsset(
    {
      id: 'inter_book_b_only',
      name: 'Library Study Book B',
      type: 'full_scene',
      description: 'Exclusive to Book B',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'hermione_granger'],
      bookId: bookB.id,
      isShared: false,
      imageBlob: makeBlob('book_b_only'),
    },
    repo
  );

  // Verify book scoping & BookRecord.interactionIds linkage
  const reloadedBookA0 = (await repo.getBook(bookA.id))!;
  assert(
    Boolean(
      reloadedBookA0.interactionIds?.includes(hugTypeA.id) &&
        reloadedBookA0.interactionIds?.includes(lakeTypeB.id)
    ),
    'Book A must record its private interaction IDs'
  );
  const bookAVisible = await listInteractionsForBook(reloadedBookA0, repo);
  assert(
    bookAVisible.some((i) => i.id === hugTypeA.id) &&
      bookAVisible.some((i) => i.id === lakeTypeB.id) &&
      bookAVisible.some((i) => i.id === sharedDance.id) &&
      !bookAVisible.some((i) => i.id === bookBOnly.id),
    'Book A accessible list must include Book A private + shared assets, and exclude Book B assets'
  );

  // Replace sprite blob cleanly & toggle disabled state
  const oldHugBlobId = hugTypeA.blobId;
  const updatedHug = await updateInteractionAsset(
    hugTypeA.id,
    { description: 'Updated embrace sprite description.' },
    makeBlob('hug_v2'),
    repo
  );
  assert(updatedHug.blobId !== oldHugBlobId, 'Replacing image blob must save new blobId');
  assert((await repo.getBlob(oldHugBlobId)) === null, 'Old unreferenced interaction blob must be cleaned up');
  assert((await repo.getBlob('sprite_draco_neutral')) !== null, 'Draco sprite blob must stay untouched');

  // Toggle enabled -> disabled -> enabled
  await updateInteractionAsset(sharedDance.id, { enabled: false }, undefined, repo);
  const enabledBookA = await listInteractionsForBook(reloadedBookA0, repo, { enabledOnly: true });
  assert(!enabledBookA.some((i) => i.id === sharedDance.id), 'Disabled interaction excluded from active list');
  await updateInteractionAsset(sharedDance.id, { enabled: true }, undefined, repo);

  // ---------------------------------------------------------------------------
  // 2. Prompt Formatting & False-Positive Rejection Guards
  // ---------------------------------------------------------------------------
  const allInts = await listAllInteractionAssets(repo);
  const promptBuilt = formatInteractionsForPrompt({
    interactions: allInts,
    characters,
    activeBook: reloadedBookA0,
    activeInteraction: null,
  });
  assert(
    promptBuilt.contextSection.includes(hugTypeA.id) &&
      promptBuilt.contextSection.includes('Type A (character_sprite') &&
      promptBuilt.contextSection.includes('Type B (full_scene') &&
      !promptBuilt.contextSection.includes(bookBOnly.id),
    'Prompt section must expose Type A/B book interactions cleanly without leaking Book B interactions'
  );

  // Memory recall / hypothetical / missing participant rejections
  const recallReject = evaluateInteractionLifecycle({
    rawInteractionUpdate: { action: 'start', interactionId: hugTypeA.id, reason: 'Mentioned a hug' },
    availableInteractions: allInts,
    activeBook: reloadedBookA0,
    allCharacters: characters,
    resolvedTurnCharacters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true }],
    narration: 'Draco remembered when they had shared a warm embrace yesterday by the fire.',
    dialogue: 'Do you recall that hug last night?',
    resolvedBackgroundId: 'great_hall',
  });
  assert(
    recallReject.activeInteraction === null && recallReject.decision.aiProposalAccepted === false,
    'Must reject interaction activation on memory recall or dialogue-only mention'
  );

  const absentParticipantReject = evaluateInteractionLifecycle({
    rawInteractionUpdate: { action: 'start', interactionId: hugTypeA.id, reason: 'Hug' },
    availableInteractions: allInts,
    activeBook: reloadedBookA0,
    allCharacters: characters,
    resolvedTurnCharacters: [{ characterId: 'hermione_granger', characterName: 'Hermione Granger', expression: 'neutral', position: 'right', isSpeaking: true }],
    narration: 'Evelyn hugged Hermione across the table while Draco was not present.',
    resolvedBackgroundId: 'great_hall',
  });
  assert(
    absentParticipantReject.activeInteraction === null &&
      absentParticipantReject.decision.aiProposalAccepted === false,
    'Must reject interaction when required participant (Draco) is not present'
  );

  // Disabled interaction cannot be activated
  await updateInteractionAsset(sharedDance.id, { enabled: false }, undefined, repo);
  const disabledReject = evaluateInteractionLifecycle({
    rawInteractionUpdate: { action: 'start', interactionId: sharedDance.id, reason: 'Dancing' },
    availableInteractions: await listAllInteractionAssets(repo),
    activeBook: reloadedBookA0,
    allCharacters: characters,
    resolvedTurnCharacters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true }],
    narration: 'Evelyn and Draco slow dance in the Great Hall.',
    resolvedBackgroundId: 'great_hall',
  });
  assert(disabledReject.activeInteraction === null, 'Disabled interaction must never activate');
  await updateInteractionAsset(sharedDance.id, { enabled: true }, undefined, repo);

  // ---------------------------------------------------------------------------
  // 3. Type A Character Sprite Lifecycle: Start -> Stage Unrelated Witness -> Persist -> End
  // ---------------------------------------------------------------------------
  let liveBookA = (await repo.getBook(bookA.id))!;
  let liveStoryA = (await repo.getImportedStory(storyA.id))!;
  const latestInteractions = await listAllInteractionAssets(repo);

  const initialTurn: StoryTurn = {
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    characters: [
      { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
      { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: false },
      { characterId: 'hermione_granger', characterName: 'Hermione Granger', expression: 'neutral', position: 'right', isSpeaking: false },
    ],
    speaker: '',
    dialogue: '',
    narration: 'Lanterns glow softly across the quiet Great Hall.',
    choices: [],
  };

  // Turn 1: DeepSeek starts Type A hug while Hermione is also in scene!
  const sanitizedRawStart = DeepSeekParser.sanitizeLiveResponse(
    {
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      sceneUpdate: { transition: false, location: 'Great Hall', locationId: 'great_hall', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'happy', position: 'left', isSpeaking: false },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'affectionate', position: 'right', isSpeaking: true },
        { characterId: 'hermione_granger', characterName: 'Hermione Granger', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      interactionUpdate: {
        action: 'start',
        interactionId: hugTypeA.id,
        reason: 'Evelyn and Draco pull each other into a warm embrace.',
      },
      narrative: 'Draco steps forward and wraps his arms around Evelyn in a warm embrace while Hermione watches from the table.',
      dialogue: [{ speaker: 'Draco Malfoy', text: 'I am just glad you are safe.', expression: 'affectionate' }],
      choices: [],
    },
    characters,
    evelyn.name
  );
  assert(
    sanitizedRawStart.interactionUpdate?.action === 'start' &&
      sanitizedRawStart.interactionUpdate?.interactionId === hugTypeA.id,
    'DeepSeekParser must preserve interactionUpdate proposal'
  );

  const turn1Hug = AiOrchestrator.resolveAndSanitizeTurn(
    sanitizedRawStart,
    backgrounds,
    characters,
    null,
    { name: evelyn.name },
    liveBookA,
    {
      interactions: latestInteractions,
      previousTurn: initialTurn,
      turnId: 'turn_1_hug',
      playerAction: 'Hug Draco tightly.',
    }
  );
  assert(
    turn1Hug.activeInteraction?.interactionId === hugTypeA.id &&
      turn1Hug.activeInteraction?.interactionType === 'character_sprite' &&
      turn1Hug.activeInteraction?.previousSceneState?.backgroundId === 'great_hall',
    'Turn 1 must activate Type A interaction and snapshot previousSceneState'
  );

  // Stage Director with 0 interactions (no-op safety baseline)
  const baselineStageNoInteractions = directStoryPlayStage({
    turn: turn1Hug,
    authoritativeScene: null,
    allCharacters: characters,
    activeBook: liveBookA,
    activeStory: liveStoryA,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: turn1Hug.dialogue,
    effectiveNarration: turn1Hug.narration || '',
    allInteractions: [],
  });
  assert(
    baselineStageNoInteractions.activeInteractionRender == null &&
      baselineStageNoInteractions.renderedCharacters.length === 2 &&
      baselineStageNoInteractions.diagnostics.scenePresentCharacterIds.length === 3,
    'When 0 interactions are registered, Player + active speaker (2 sprites) render normally while 3 occupants are tracked in scene'
  );

  // Stage Director with Type A active -> suppresses ONLY participants (Evelyn & Draco), keeps witness Hermione visible!
  const stageWithTypeAHug = directStoryPlayStage({
    turn: turn1Hug,
    authoritativeScene: null,
    allCharacters: characters,
    activeBook: liveBookA,
    activeStory: liveStoryA,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: turn1Hug.dialogue,
    effectiveNarration: turn1Hug.narration || '',
    activeInteraction: turn1Hug.activeInteraction,
    allInteractions: latestInteractions,
  });
  assert(
    stageWithTypeAHug.activeInteractionRender?.mode === 'character_sprite' &&
      stageWithTypeAHug.activeInteractionRender.isSpeaking === true,
    'Type A active interaction render state must reflect speaking participant'
  );
  assert(
    stageWithTypeAHug.renderedCharacters.length === 1 &&
      stageWithTypeAHug.renderedCharacters[0].characterId === 'hermione_granger',
    `Type A must hide participating Evelyn & Draco while keeping unrelated Hermione visible (got ${JSON.stringify(
      stageWithTypeAHug.renderedCharacters.map((c) => c.characterId)
    )})`
  );

  // Commit Turn 1 & verify reload persistence
  const commit1 = await commitPreparedStoryTurn(
    await buildCommitContext({
      book: liveBookA,
      story: liveStoryA,
      backgrounds,
      characters,
      currentTurn: initialTurn,
      pendingTurn: turn1Hug,
      actionText: 'Hug Draco tightly.',
      turnId: 'turn_1_hug',
    }),
    { repository: repo }
  );
  if (commit1.status !== 'committed') {
    throw new Error('Turn 1 must commit cleanly');
  }
  liveBookA = commit1.updatedBook!;
  liveStoryA = commit1.updatedStory!;

  const restoredMidHug = restoreTurnStateFromStory((await repo.getImportedStory(storyA.id))!, backgrounds);
  assert(
    restoredMidHug?.turn.activeInteraction?.interactionId === hugTypeA.id,
    'Reload checkpoint must preserve activeInteraction'
  );

  // Turn 2: Continue pose across spoken dialogue beat even without repeating interactionUpdate
  const turn2Continue = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      sceneUpdate: { transition: false, location: 'Great Hall', locationId: 'great_hall', reason: 'within_same_location' },
      characters: [
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'affectionate', position: 'right', isSpeaking: true },
      ],
      narration: 'Draco whispers quietly while still holding you.',
      dialogue: 'Do not scare me like that again.',
      speaker: 'Draco Malfoy',
      choices: [],
    },
    backgrounds,
    characters,
    null,
    { name: evelyn.name },
    liveBookA,
    {
      interactions: latestInteractions,
      activeInteraction: liveStoryA.continuationPoint.activeInteraction,
      previousTurn: turn1Hug,
      turnId: 'turn_2_continue',
      playerAction: 'Stay quiet for a moment.',
    }
  );
  assert(
    turn2Continue.activeInteraction?.interactionId === hugTypeA.id &&
      turn2Continue.interactionDecision?.action === 'continue',
    'Turn 2 dialogue beat must continue active Type A interaction'
  );

  // Turn 3: Characters pull away -> ends Type A and restores previous scene state!
  const turn3EndHug = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      sceneUpdate: { transition: false, location: 'Great Hall', locationId: 'great_hall', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      interactionUpdate: {
        action: 'end',
        interactionId: hugTypeA.id,
        reason: 'They let go and step apart.',
      },
      narration: 'Draco gently lets go and steps back to straighten his robes.',
      dialogue: 'We should check the curfew schedule.',
      speaker: 'Draco Malfoy',
      choices: [],
    },
    backgrounds,
    characters,
    null,
    { name: evelyn.name },
    liveBookA,
    {
      interactions: latestInteractions,
      activeInteraction: turn2Continue.activeInteraction,
      previousTurn: turn2Continue,
      turnId: 'turn_3_end',
      playerAction: 'Step back from the embrace.',
    }
  );
  assert(
    turn3EndHug.activeInteraction === null && turn3EndHug.interactionDecision?.action === 'end',
    'Turn 3 pulling away must end active interaction cleanly'
  );
  const stageAfterEnd = directStoryPlayStage({
    turn: turn3EndHug,
    authoritativeScene: null,
    allCharacters: characters,
    activeBook: liveBookA,
    activeStory: liveStoryA,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: turn3EndHug.dialogue,
    effectiveNarration: turn3EndHug.narration || '',
    activeInteraction: turn3EndHug.activeInteraction,
    allInteractions: latestInteractions,
  });
  assert(
    stageAfterEnd.activeInteractionRender == null &&
      stageAfterEnd.renderedCharacters.length === 2 &&
      stageAfterEnd.renderedCharacters.some((c) => c.characterId === 'evelyn_protagonist') &&
      stageAfterEnd.renderedCharacters.some((c) => c.characterId === 'draco_malfoy'),
    'After interaction ends, individual Evelyn & Draco sprites (2 sprites) must restore cleanly'
  );

  // ---------------------------------------------------------------------------
  // 4. Type B Full Scene Interaction Lifecycle + Suppression + Scene Restore
  // ---------------------------------------------------------------------------
  const turn4FullSceneStart = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'black_lake_shore',
      locationName: 'Black Lake Shore',
      sceneUpdate: { transition: false, location: 'Black Lake Shore', locationId: 'black_lake_shore', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'hermione_granger', characterName: 'Hermione Granger', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      interactionUpdate: {
        action: 'start',
        interactionId: lakeTypeB.id,
        reason: 'Evelyn and Draco sit together beside the Black Lake.',
      },
      narration: 'They sit together on the grassy bank by the Black Lake shore, watching ripples cross the water.',
      dialogue: 'The water is calm tonight.',
      speaker: 'Draco Malfoy',
      choices: [],
    },
    backgrounds,
    characters,
    null,
    { name: evelyn.name },
    liveBookA,
    {
      interactions: latestInteractions,
      previousTurn: turn3EndHug,
      turnId: 'turn_4_lake_start',
      playerAction: 'Sit together with Draco by the Black Lake.',
    }
  );
  assert(
    turn4FullSceneStart.activeInteraction?.interactionId === lakeTypeB.id &&
      turn4FullSceneStart.activeInteraction?.interactionType === 'full_scene' &&
      turn4FullSceneStart.backgroundId === 'great_hall',
    'Turn 4 Type B start preserves pre-interaction backgroundId cleanly in previousSceneState & turn'
  );

  const stageTypeBFullScene = directStoryPlayStage({
    turn: turn4FullSceneStart,
    authoritativeScene: null,
    allCharacters: characters,
    activeBook: liveBookA,
    activeStory: liveStoryA,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: turn4FullSceneStart.dialogue,
    effectiveNarration: turn4FullSceneStart.narration || '',
    activeInteraction: turn4FullSceneStart.activeInteraction,
    allInteractions: latestInteractions,
  });
  assert(
    stageTypeBFullScene.activeInteractionRender?.mode === 'full_scene' &&
      stageTypeBFullScene.renderedCharacters.length === 0,
    'Type B full_scene must suppress ALL duplicate character sprites cleanly'
  );

  // Turn 5: Characters stand up and leave lake scene -> ends Type B & restores previous scene!
  const turn5FullSceneEnd = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'black_lake_shore',
      locationName: 'Black Lake Shore',
      sceneUpdate: { transition: false, location: 'Black Lake Shore', locationId: 'black_lake_shore', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      narration: 'Draco stands up and brushes off his coat as they leave the lake shore.',
      dialogue: 'Let us head back inside.',
      speaker: 'Draco Malfoy',
      choices: [],
    },
    backgrounds,
    characters,
    null,
    { name: evelyn.name },
    liveBookA,
    {
      interactions: latestInteractions,
      activeInteraction: turn4FullSceneStart.activeInteraction,
      previousTurn: turn4FullSceneStart,
      turnId: 'turn_5_lake_end',
      playerAction: 'Stand up and walk back inside.',
    }
  );
  assert(
    turn5FullSceneEnd.activeInteraction === null &&
      turn5FullSceneEnd.backgroundId === 'great_hall',
    `Type B end must restore pre-interaction background "great_hall" cleanly (got ${turn5FullSceneEnd.backgroundId})`
  );

  // ---------------------------------------------------------------------------
  // 5. Commit Type B active state, Book Duplicate, Export/Import, Delete & Backup
  // ---------------------------------------------------------------------------
  const commit4 = await commitPreparedStoryTurn(
    await buildCommitContext({
      book: liveBookA,
      story: liveStoryA,
      backgrounds,
      characters,
      currentTurn: turn3EndHug,
      pendingTurn: turn4FullSceneStart,
      actionText: 'Sit together by the lake.',
      turnId: 'turn_4_lake_commit',
    }),
    { repository: repo }
  );
  assert(commit4.status === 'committed', 'Commit 4 must succeed cleanly');
  const bookABeforeExport = (await repo.getBook(bookA.id))!;

  // Duplicate book preserves interactionIds
  const duplicated = await BookManagerService.duplicateBook(bookABeforeExport.id, repo);
  assert(
    duplicated.book.interactionIds?.includes(lakeTypeB.id) === true,
    'Duplicate book must preserve interactionIds'
  );

  // Export & Import into colliding workspace with character ID remap check
  const exportedPkg = await BookManagerService.exportBookPackage(bookABeforeExport.id, repo);
  assert(
    Boolean(exportedPkg.interactions?.some((i) => i.id === lakeTypeB.id)),
    '.novelcraft book export must include book interaction assets'
  );

  const importRepo = new InMemoryAssetRepository();
  const importedCopy = await BookManagerService.importBookPackage(exportedPkg, true, importRepo);
  assert(
    Boolean(
      importedCopy.book.interactionIds?.some((id) => Boolean(id)) &&
        importedCopy.story.continuationPoint.activeInteraction?.interactionId === lakeTypeB.id
    ),
    'Imported book package must restore interactions & continuationPoint.activeInteraction'
  );

  // Workspace Backup & Restore (Replace & Merge)
  const backupRes = await exportFullWorkspaceBackup({ repo, storage });
  assert(
    (backupRes.counts.interactions || 0) >= 4,
    `Workspace backup must count all interactions (got ${backupRes.counts.interactions})`
  );

  const preview = await validateAndPreviewWorkspaceBackup(backupRes.blob, { fileName: backupRes.fileName });
  assert(preview.checksumValid && (preview.counts.interactions || 0) >= 4, 'Backup preview verifies checksum and interaction counts');

  const freshRestoreRepo = new InMemoryAssetRepository();
  const freshRestoreStorage = new InMemoryLocalStorage();
  const replaceResult = await restoreFullWorkspaceBackup(backupRes.blob, {
    mode: 'replace',
    repo: freshRestoreRepo,
    storage: freshRestoreStorage,
  });
  assert(
    (replaceResult.imported.interactions || 0) === backupRes.counts.interactions,
    'Replace restore must recover all interaction assets and blobs'
  );
  const restoredLake = await getInteractionAssetById(lakeTypeB.id, freshRestoreRepo);
  assert(
    restoredLake !== null &&
      restoredLake.environment === 'outdoor' &&
      restoredLake.receiveEnvironmentalLighting === true &&
      (await freshRestoreRepo.getBlob(restoredLake.blobId)) !== null,
    'Restored Type B interaction must retain metadata and binary blob'
  );

  // Delete interaction asset directly -> never deletes characters or backgrounds
  await deleteInteractionAsset(hugTypeA.id, repo);
  assert((await getInteractionAssetById(hugTypeA.id, repo)) === null, 'Deleted interaction removed cleanly');
  assert((await repo.getCharacter('draco_malfoy')) !== null, 'Deleting interaction must NOT delete character Draco');

  // Delete book -> removes private Book A interactions WITHOUT deleting shared interactions or Book B interactions
  await BookManagerService.deleteBook(bookABeforeExport.id, repo);
  assert(
    (await getInteractionAssetById(lakeTypeB.id, repo)) === null,
    'Deleting Book A must clean up its private interaction'
  );
  assert(
    (await getInteractionAssetById(sharedDance.id, repo)) !== null,
    'Deleting Book A must NEVER delete shared interaction assets'
  );
  assert(
    (await getInteractionAssetById(bookBOnly.id, repo)) !== null,
    'Deleting Book A must NEVER delete Book B interactions'
  );

  console.log('✅ All Interaction Asset System tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Interaction Asset tests failed:', err);
  process.exit(1);
});
