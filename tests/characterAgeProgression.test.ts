import {
  advanceCharacterAge,
  advanceTimelineForBook,
  applyCharacterAgePolicyDecision,
  computeAgeFromBirthAndStoryYear,
  deleteCharacterAgeExpression,
  ensureBaseSpritesLinkedToAge,
  formatAgeAppearanceNotification,
  hasPendingAgeAppearanceNotification,
  parseNumericAge,
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
} from '../src/services/characterAgeService';
import { BookManagerService } from '../src/services/bookManager';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookExportPackage,
  BookRecord,
  CharacterAsset,
  ExportPackage,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryAssetRepository implements IAssetRepository {
  public backgrounds: Map<string, BackgroundAsset> = new Map();
  public characters: Map<string, CharacterAsset> = new Map();
  public scenes: Map<string, SceneConfig> = new Map();
  public blobs: Map<string, Blob> = new Map();
  public stories: Map<string, ImportedStoryRecord> = new Map();
  public books: Map<string, BookRecord> = new Map();
  public sources: Map<string, ImportedSourceRecord> = new Map();
  public settings: Map<string, any> = new Map();

  async getBackgrounds() {
    return Array.from(this.backgrounds.values()).map((b) => ({ ...b }));
  }
  async getBackground(id: string) {
    const bg = this.backgrounds.get(id);
    return bg ? { ...bg } : null;
  }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, { ...bg });
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) {
    this.backgrounds.delete(id);
  }

  async getCharacters() {
    return Array.from(this.characters.values()).map((c) => JSON.parse(JSON.stringify(c)));
  }
  async getCharacter(id: string) {
    const c = this.characters.get(id);
    return c ? JSON.parse(JSON.stringify(c)) : null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, JSON.parse(JSON.stringify(char)));
  }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const char = this.characters.get(charId);
    if (char) {
      const blobId = `blob_${charId}_${slug}_${Date.now()}`;
      this.blobs.set(blobId, blob);
      char.expressions[slug] = {
        expression: slug,
        label,
        blobId,
        mimeType: 'image/png',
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
    return this.blobs.has(blobId) ? `blob://${blobId}` : null;
  }
  async saveBlob(blobId: string, blob: Blob) {
    this.blobs.set(blobId, blob);
  }
  async deleteBlob(blobId: string) {
    this.blobs.delete(blobId);
  }

  async getScenes() {
    return Array.from(this.scenes.values()).map((s) => ({ ...s }));
  }
  async getScene(id: string) {
    const s = this.scenes.get(id);
    return s ? { ...s } : null;
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, { ...scene });
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values());
  }
  async getImportedStory(id: string) {
    return this.stories.get(id) || null;
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, { ...story });
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }

  async getImportedSources(bookId?: string) {
    const list = Array.from(this.sources.values());
    return bookId ? list.filter((s) => s.bookId === bookId) : list;
  }
  async getImportedSourcesForBook(bookId: string) {
    return Array.from(this.sources.values()).filter((s) => s.bookId === bookId);
  }
  async getImportedSource(id: string) {
    return this.sources.get(id) || null;
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, { ...source });
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }

  async getBooks() {
    return Array.from(this.books.values());
  }
  async getBook(id: string) {
    return this.books.get(id) || null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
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
    this.settings.set('ai_settings', config);
  }
  async getAiSettings() {
    return this.settings.get('ai_settings') || null;
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (this.settings.get(key) as T) : null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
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
  }
}

async function runTests() {
  console.log('🧪 Running Age-Based Character Appearance & Sprite Progression Tests...');
  const repo = new InMemoryAssetRepository();

  // Create book + story (Draco Harry Potter timeline)
  const { book: hpBook } = await BookManagerService.createOptionABook(
    {
      title: 'Hogwarts Chronicle',
      universe: 'Harry Potter',
      genre: 'Fantasy',
      description: 'Multi-year Hogwarts timeline test.',
    },
    repo
  );

  // Seed Draco Malfoy at Age 11 (Book-scoped to test export/import cleanly!)
  const dracoInitial: CharacterAsset = {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: {},
    defaultExpression: 'neutral',
    age: '11',
    currentAge: 11,
    birthYear: 1980,
    birthDate: '1980-06-05',
    ageProgressionPolicy: 'require_new',
    defaultScale: 1.0,
    defaultPosition: 'center',
    bookId: hpBook.id,
    isShared: false,
    pronounHint: 'male',
    updatedAt: Date.now(),
  };
  await repo.saveCharacter(dracoInitial);

  // Also seed Hermione Granger & Harry Potter at age 11 + an ageless NPC
  const hermione: CharacterAsset = {
    id: 'hermione_granger',
    name: 'Hermione Granger',
    expressions: {},
    defaultExpression: 'neutral',
    currentAge: 11,
    birthYear: 1979,
    birthDate: '1979-09-19',
    ageProgressionPolicy: 'require_new',
    defaultScale: 1.0,
    defaultPosition: 'left',
    bookId: hpBook.id,
    isShared: false,
    pronounHint: 'female',
    updatedAt: Date.now(),
  };
  await repo.saveCharacter(hermione);

  const blobKeeperBase = new Blob(['keeper-base-sprite'], { type: 'image/png' });
  await repo.saveBlob('blob_keeper_base', blobKeeperBase);
  const agelessKeeper: CharacterAsset = {
    id: 'station_guard',
    name: 'Station Guard',
    expressions: {
      neutral: {
        expression: 'neutral',
        blobId: 'blob_keeper_base',
        label: 'Neutral',
        mimeType: 'image/png',
        updatedAt: Date.now(),
      },
    },
    defaultExpression: 'neutral',
    defaultScale: 1.0,
    defaultPosition: 'right',
    bookId: hpBook.id,
    isShared: false,
    updatedAt: Date.now(),
  };
  await repo.saveCharacter(agelessKeeper);

  await repo.saveBook({
    ...hpBook,
    characterIds: ['draco_malfoy', 'hermione_granger', 'station_guard'],
  });

  // =========================================================================
  // SCENARIO 1: Draco Malfoy Full Workflow (Steps 1–15)
  // =========================================================================
  // Steps 1-3: Age 11 -> upload Age 11 sprites (neutral + angry) -> Play -> renders Age 11 sprite
  const blobDraco11Neutral = new Blob(['draco-age-11-neutral'], { type: 'image/png' });
  const blobDraco11Angry = new Blob(['draco-age-11-angry'], { type: 'image/png' });

  let draco = await saveCharacterAgeAppearance(
    'draco_malfoy',
    {
      age: 11,
      label: 'First Year (Age 11)',
      appearanceDescription: 'Eleven years old, crisp first-year Slytherin robes.',
      newSpriteUploads: [
        { slug: 'neutral', label: 'Neutral', blob: blobDraco11Neutral },
        { slug: 'angry', label: 'Angry', blob: blobDraco11Angry },
      ],
      makeActive: true,
    },
    repo
  );

  assert(draco.currentAge === 11, 'Draco currentAge should be 11');
  assert(draco.currentAppearanceAge === 11, 'Draco currentAppearanceAge should be 11');

  const stage11 = resolveCharacterSpriteForStage(draco, 'neutral');
  assert(stage11.status === 'resolved', 'Stage should resolve Age 11 sprite');
  assert(stage11.displayAppearanceAge === 11, 'Displayed appearance age should be 11');
  assert(
    stage11.imageBlobId === draco.ageAppearances!['11'].expressions.neutral.blobId,
    'Resolved blobId should match Age 11 neutral sprite'
  );
  console.log('✓ Test 1: Draco Age 11 registered & resolved in Story Play');

  // Steps 4-7: Advance Draco to Age 12 -> verify no Age 12 sprite -> neutral silhouette + notification
  draco = advanceCharacterAge(draco, 12);
  await repo.saveCharacter(draco);

  assert(draco.currentAge === 12, 'Draco chronological age should advance to 12');
  assert(
    draco.currentAppearanceAge === 11,
    'Draco appearance age must stay 11 (stored separately from currentAge)'
  );
  assert(
    Boolean(draco.ageAppearances?.['11']?.expressions?.neutral),
    'Age 11 sprite must NEVER be deleted on age-up'
  );
  assert(
    (draco.appearanceHistory?.length || 0) >= 1 &&
      draco.appearanceHistory![0].age === 11,
    'Age 11 sprite must be archived in appearanceHistory'
  );
  assert(
    hasPendingAgeAppearanceNotification(draco) === true,
    'Pending age appearance notification must trigger for Age 12'
  );
  const notifText = formatAgeAppearanceNotification(draco);
  assert(
    notifText === 'Draco Malfoy has aged to 12. His new appearance has not been initialized.',
    `Unexpected notification text: ${notifText}`
  );

  const stage12Missing = resolveCharacterSpriteForStage(draco, 'neutral');
  assert(
    stage12Missing.status === 'silhouette' && stage12Missing.imageBlobId === null,
    'Missing Age 12 sprite with default require_new policy must show neutral silhouette (NOT Age 11)'
  );
  console.log('✓ Test 2: Advancing Draco 11 → 12 preserves Age 11, shows silhouette & exact notification');

  // Steps 8-10: Upload Age 12 sprite (only neutral, NO angry) -> immediately shows Age 12 sprite
  const blobDraco12Neutral = new Blob(['draco-age-12-neutral'], { type: 'image/png' });
  draco = await saveCharacterAgeAppearance(
    'draco_malfoy',
    {
      age: 12,
      label: 'Second Year (Age 12)',
      appearanceDescription: 'Twelve years old, taller frame and sharper gaze.',
      newSpriteUploads: [{ slug: 'neutral', label: 'Neutral', blob: blobDraco12Neutral }],
      makeActive: true,
    },
    repo
  );

  assert(draco.currentAge === 12, 'Current age remains 12');
  assert(draco.currentAppearanceAge === 12, 'Current appearance age updates immediately to 12');
  assert(!hasPendingAgeAppearanceNotification(draco), 'Notification cleared once Age 12 sprite is saved');

  const stage12Resolved = resolveCharacterSpriteForStage(draco, 'neutral');
  assert(stage12Resolved.status === 'resolved', 'Stage resolves Age 12 sprite immediately');
  assert(stage12Resolved.displayAppearanceAge === 12, 'Displayed appearance age is 12');
  assert(
    stage12Resolved.imageBlobId === draco.ageAppearances!['12'].expressions.neutral.blobId,
    'Stage uses Age 12 blobId'
  );

  // CRITICAL PART 7 CHECK: Request 'angry' expression on Age 12 (only Age 11 had 'angry')
  const stage12AngryFallback = resolveCharacterSpriteForStage(draco, 'angry');
  assert(
    stage12AngryFallback.status === 'resolved' &&
      stage12AngryFallback.imageBlobId === draco.ageAppearances!['12'].expressions.neutral.blobId &&
      stage12AngryFallback.imageBlobId !== draco.ageAppearances!['11'].expressions.angry.blobId,
    'Missing expression on Age 12 must fall back to Age 12 default, NEVER borrow Age 11 angry sprite!'
  );
  console.log('✓ Test 3: Age 12 sprite active & same-age expression fallback isolation verified');

  // Steps 11-12: Advance Draco to Age 13 -> choose Keep Previous Appearance -> Age 12 stays visible
  draco = advanceCharacterAge(draco, 13);
  assert(
    resolveCharacterSpriteForStage(draco, 'neutral').status === 'silhouette',
    'Before decision, Age 13 without sprite shows silhouette'
  );
  draco = applyCharacterAgePolicyDecision(draco, 'keep_previous');
  await repo.saveCharacter(draco);

  assert(draco.currentAge === 13, 'Draco actual age stays 13');
  assert(draco.currentAppearanceAge === 12, 'Draco kept appearance age remains 12');
  const stage13Kept = resolveCharacterSpriteForStage(draco, 'neutral');
  assert(
    stage13Kept.status === 'resolved' &&
      stage13Kept.displayAppearanceAge === 12 &&
      stage13Kept.imageBlobId === draco.ageAppearances!['12'].expressions.neutral.blobId,
    'Keep Previous Appearance keeps Age 12 sprite visible cleanly'
  );
  assert(
    Boolean(draco.ageAppearances?.['11']) && Boolean(draco.ageAppearances?.['12']),
    'Both Age 11 and Age 12 sprites remain preserved in ageAppearances'
  );
  console.log('✓ Test 4: Keep Previous Appearance at Age 13 keeps Age 12 visible & preserves Age 11+12');

  // Steps 13-14: Reload persistence check (re-read from repository) + Export / Import `.novelcraft`
  const reloadedDraco = await repo.getCharacter('draco_malfoy');
  assert(reloadedDraco !== null, 'Draco persists in repository');
  assert(reloadedDraco!.currentAge === 13, 'Reload preserves currentAge 13');
  assert(reloadedDraco!.currentAppearanceAge === 12, 'Reload preserves currentAppearanceAge 12');
  assert(
    Object.keys(reloadedDraco!.ageAppearances || {}).length === 2,
    'Reload preserves both age 11 and age 12 entries'
  );

  // Export and re-import as copy
  const exportedPkg: BookExportPackage = await BookManagerService.exportBookPackage(hpBook.id, repo);
  const { book: importedBook } = await BookManagerService.importBookPackage(exportedPkg, true, repo);
  const allCharsAfterImport = await repo.getCharacters();
  const importedDraco = allCharsAfterImport.find(
    (c) => c.bookId === importedBook.id && c.name === 'Draco Malfoy'
  );
  assert(Boolean(importedDraco), 'Imported book contains its own isolated Draco Malfoy copy');
  assert(importedDraco!.currentAge === 13, 'Imported Draco retains currentAge 13');
  assert(importedDraco!.currentAppearanceAge === 12, 'Imported Draco retains currentAppearanceAge 12');
  assert(
    Boolean(importedDraco!.ageAppearances?.['11']?.expressions?.angry) &&
      Boolean(importedDraco!.ageAppearances?.['12']?.expressions?.neutral),
    'Imported Draco retains all age-specific sprites (11 & 12)'
  );
  assert(
    (importedDraco!.appearanceHistory?.length || 0) >= 2,
    'Imported Draco retains archived appearanceHistory'
  );
  const importedBlob11 = await repo.getBlob(
    importedDraco!.ageAppearances!['11'].expressions.angry.blobId
  );
  assert(
    importedBlob11 !== null && importedBlob11.size > 0,
    'Imported Age 11 blob data restored cleanly'
  );
  console.log('✓ Test 5: Reload persistence + .novelcraft Export/Import preserves full age timeline & blobs');

  // =========================================================================
  // SCENARIO 2: Character with NO Known Age
  // =========================================================================
  const unknownAgeResolved = resolveCharacterSpriteForStage(agelessKeeper, 'neutral');
  assert(
    unknownAgeResolved.status === 'resolved' &&
      unknownAgeResolved.imageBlobId === 'blob_keeper_base' &&
      unknownAgeResolved.targetCurrentAge === null,
    'Character without known age works normally without inventing an age'
  );
  assert(
    parseNumericAge('') === undefined && parseNumericAge('14-16') === undefined,
    'Ambiguous or blank ages stay unspecified'
  );
  console.log('✓ Test 6: Ageless character works seamlessly without inventing an age');

  // =========================================================================
  // SCENARIO 3: Skipping Ages Directly (e.g. Age 11 -> upload Age 14 directly)
  // =========================================================================
  const blobHermione11 = new Blob(['hermione-11'], { type: 'image/png' });
  const blobHermione14 = new Blob(['hermione-14'], { type: 'image/png' });
  let h = await saveCharacterAgeAppearance(
    'hermione_granger',
    {
      age: 11,
      newSpriteUploads: [{ slug: 'neutral', label: 'Neutral', blob: blobHermione11 }],
      makeActive: true,
    },
    repo
  );
  h = await saveCharacterAgeAppearance(
    'hermione_granger',
    {
      age: 14,
      label: 'Fourth Year',
      newSpriteUploads: [{ slug: 'neutral', label: 'Neutral', blob: blobHermione14 }],
      makeActive: false,
    },
    repo
  );
  h = advanceCharacterAge(h, 14);
  const stageH14 = resolveCharacterSpriteForStage(h, 'neutral');
  assert(
    stageH14.status === 'resolved' &&
      stageH14.displayAppearanceAge === 14 &&
      stageH14.imageBlobId === h.ageAppearances!['14'].expressions.neutral.blobId,
    'Skipping intermediate ages (11 -> 14) activates Age 14 directly'
  );
  console.log('✓ Test 7: Skipping intermediate ages works cleanly');

  // =========================================================================
  // SCENARIO 4: Outfits Scoped to Age + 'ask' Policy + Legacy Migration without Duplication
  // =========================================================================
  const blobQuidditch = new Blob(['draco-12-quidditch'], { type: 'image/png' });
  draco = await saveCharacterAgeAppearance(
    'draco_malfoy',
    {
      age: 12,
      newOutfitUploads: [
        {
          outfitId: 'quidditch_robes',
          outfitName: 'Slytherin Quidditch Robes',
          expressionSlug: 'neutral',
          expressionLabel: 'Neutral',
          blob: blobQuidditch,
        },
      ],
      activeOutfitId: 'quidditch_robes',
      makeActive: true,
    },
    repo
  );
  const stage12Outfit = resolveCharacterSpriteForStage(draco, 'neutral', 'quidditch_robes');
  assert(
    stage12Outfit.status === 'resolved' &&
      stage12Outfit.outfitUsed === 'quidditch_robes' &&
      stage12Outfit.displayAppearanceAge === 12,
    'Age-12 outfit resolves cleanly for Age 12'
  );
  // Deleting one expression from Age 11 only removes unused blob and keeps Age 12 untouched
  const beforeAge12Blob = draco.ageAppearances!['12'].expressions.neutral.blobId;
  await deleteCharacterAgeExpression('draco_malfoy', 11, 'angry', repo);
  const afterDel = await repo.getCharacter('draco_malfoy');
  assert(
    afterDel!.ageAppearances!['12'].expressions.neutral.blobId === beforeAge12Blob,
    'Deleting Age 11 expression leaves Age 12 untouched'
  );

  // Legacy sprite linking without duplicating blobs
  const linkedLegacy = ensureBaseSpritesLinkedToAge(
    { ...agelessKeeper, currentAge: 45, age: '45' },
    45
  );
  assert(
    linkedLegacy.ageAppearances!['45'].expressions.neutral.blobId === 'blob_keeper_base',
    'Legacy base sprite linking reuses existing blobId without duplication'
  );
  console.log('✓ Test 8: Age-scoped outfits, isolated expression deletion, & zero-duplication migration verified');

  // =========================================================================
  // SCENARIO 5: Multiple Characters Aging via Book Timeline + Idempotency + No-Timeline Book
  // =========================================================================
  // Test book with NO timeline configured still renders cleanly
  const { book: plainBook } = await BookManagerService.createOptionABook(
    {
      title: 'Standalone Noir Detective',
      universe: 'Original Noir',
      genre: 'Mystery',
      description: 'No timeline configured.',
    },
    repo
  );
  assert(plainBook.storyTimeline === undefined, 'New book requires no timeline configuration');

  // Advance hpBook timeline for both draco_malfoy & hermione_granger simultaneously
  await repo.saveCharacter({ ...draco, currentAge: 13, ageProgressionPolicy: 'ask' });
  await repo.saveCharacter({ ...h, currentAge: 14 });
  const tRes1 = await advanceTimelineForBook(
    hpBook.id,
    {
      eventId: 'year_transition_event_1',
      label: 'Next Academic Year',
      yearsDelta: 1,
      unitLabel: 'School Year',
      characterIds: ['draco_malfoy', 'hermione_granger'],
    },
    repo
  );
  assert(!tRes1.skippedDuplicateEvent, 'First timeline event runs cleanly');
  assert(tRes1.updatedCharacters.length === 2, 'Both Draco (13→14) and Hermione (14→15) aged together');
  const dAfterT1 = await repo.getCharacter('draco_malfoy');
  const hAfterT1 = await repo.getCharacter('hermione_granger');
  assert(dAfterT1!.currentAge === 14, 'Draco aged 13 → 14');
  assert(
    dAfterT1!.pendingAppearanceStatus === 'ask_user',
    'Draco with ask policy enters ask_user state'
  );
  assert(hAfterT1!.currentAge === 15, 'Hermione aged 14 → 15');

  // Re-trigger same eventId (simulates page refresh / duplicate dispatch) -> idempotent no-op!
  const tResDup = await advanceTimelineForBook(
    hpBook.id,
    {
      eventId: 'year_transition_event_1',
      label: 'Next Academic Year',
      yearsDelta: 1,
      characterIds: ['draco_malfoy', 'hermione_granger'],
    },
    repo
  );
  assert(
    tResDup.skippedDuplicateEvent === true && tResDup.updatedCharacters.length === 0,
    'Duplicate timeline event must NEVER double-age characters'
  );

  // Birthday computation check
  const ageBeforeBday = computeAgeFromBirthAndStoryYear(1980, 1992, '1980-06-05', '1992-05-01');
  const ageAfterBday = computeAgeFromBirthAndStoryYear(1980, 1992, '1980-06-05', '1992-09-01');
  assert(ageBeforeBday === 11 && ageAfterBday === 12, 'Birthday calculation respects month/day boundary');
  console.log('✓ Test 9: Multi-character timeline aging, duplicate-event idempotency, birthdays, & timeline-free book verified');

  console.log('\n🎉 ALL AGE-BASED CHARACTER APPEARANCE & SPRITE PROGRESSION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test runner error:', err);
  process.exit(1);
});
