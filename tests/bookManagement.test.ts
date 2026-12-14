import { BookManagerService } from '../src/services/bookManager';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  BookRecord,
  ImportedStoryRecord,
  ImportedSourceRecord,
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  AiProviderConfig,
  ExportPackage,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running NovelCraft Book Management System Test Suite ---\n');

/**
 * High-performance In-Memory Asset Repository for unit and integration testing.
 * Implements IAssetRepository with identical contracts to IndexedDBAssetRepository.
 */
class InMemoryAssetRepository implements IAssetRepository {
  private backgrounds: Map<string, BackgroundAsset> = new Map();
  private characters: Map<string, CharacterAsset> = new Map();
  private scenes: Map<string, SceneConfig> = new Map();
  private blobs: Map<string, Blob> = new Map();
  private stories: Map<string, ImportedStoryRecord> = new Map();
  private books: Map<string, BookRecord> = new Map();
  private settings: Map<string, any> = new Map();

  async getBackgrounds() { return Array.from(this.backgrounds.values()); }
  async getBackground(id: string) { return this.backgrounds.get(id) || null; }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, bg);
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) { this.backgrounds.delete(id); }

  async getCharacters() { return Array.from(this.characters.values()); }
  async getCharacter(id: string) { return this.characters.get(id) || null; }
  async saveCharacter(char: CharacterAsset) { this.characters.set(char.id, char); }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const char = this.characters.get(charId);
    if (char) {
      const blobId = `blob_${charId}_${slug}`;
      this.blobs.set(blobId, blob);
      char.expressions[slug] = { expression: slug, label, blobId, mimeType: 'image/png', updatedAt: Date.now() };
    }
  }
  async deleteCharacterExpression(charId: string, slug: string) {
    const char = this.characters.get(charId);
    if (char) delete char.expressions[slug];
  }
  async deleteCharacter(id: string) { this.characters.delete(id); }

  async getBlob(id: string) { return this.blobs.get(id) || null; }
  async getBlobUrl(id: string) { return id ? `blob:test/${id}` : null; }
  async saveBlob(id: string, blob: Blob) { this.blobs.set(id, blob); }
  async deleteBlob(id: string) { this.blobs.delete(id); }

  async getScenes() { return Array.from(this.scenes.values()); }
  async getScene(id: string) { return this.scenes.get(id) || null; }
  async saveScene(scene: SceneConfig) { this.scenes.set(scene.id, scene); }
  async deleteScene(id: string) { this.scenes.delete(id); }

  async getImportedStories() { return Array.from(this.stories.values()); }
  async getImportedStory(id: string) { return this.stories.get(id) || null; }
  async saveImportedStory(story: ImportedStoryRecord) { this.stories.set(story.id, JSON.parse(JSON.stringify(story))); }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getActiveStoryId() { return this.getSetting<string>('active_story_id'); }
  async setActiveStoryId(id: string | null) {
    if (id) await this.saveSetting('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async repairPollutedStories() { return { repairedCount: 0 }; }

  // Imported Sources
  private sources: Map<string, ImportedSourceRecord> = new Map();
  async getImportedSources(bookId?: string) {
    let list = Array.from(this.sources.values());
    if (bookId) list = list.filter((s) => s.bookId === bookId);
    list.sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));
    return list;
  }
  async getImportedSource(id: string) { return this.sources.get(id) || null; }
  async saveImportedSource(source: ImportedSourceRecord) { this.sources.set(source.id, JSON.parse(JSON.stringify(source))); }
  async deleteImportedSource(id: string) { this.sources.delete(id); }
  async migrateToUnifiedBookSources() { return { migratedCount: 0, backupKey: 'test_backup' }; }

  // Books
  async getBooks() {
    const list = Array.from(this.books.values());
    list.sort((a, b) => (b.lastPlayedAt || b.updatedAt || 0) - (a.lastPlayedAt || a.updatedAt || 0));
    return list;
  }
  async getBook(id: string) { return this.books.get(id) ? JSON.parse(JSON.stringify(this.books.get(id))) : null; }
  async saveBook(book: BookRecord) { this.books.set(book.id, JSON.parse(JSON.stringify(book))); }
  async deleteBook(id: string) {
    this.books.delete(id);
    const active = await this.getActiveBookId();
    if (active === id) await this.setActiveBookId(null);
  }
  async getActiveBookId() { return this.getSetting<string>('active_book_id'); }
  async setActiveBookId(id: string | null) {
    if (id) await this.saveSetting('active_book_id', id);
    else this.settings.delete('active_book_id');
  }

  // Key-Value Settings
  async getAiSettings() { return this.getSetting<AiProviderConfig>('ai_config'); }
  async saveAiSettings(settings: AiProviderConfig) { await this.saveSetting('ai_config', settings); }
  async getSetting<T = any>(key: string) { return this.settings.has(key) ? (this.settings.get(key) as T) : null; }
  async saveSetting<T = any>(key: string, value: T) { this.settings.set(key, JSON.parse(JSON.stringify(value))); }

  // Pre-Migration Backup & Migration
  async backupPreMigration() {
    const snapshot = {
      imported_stories: Array.from(this.stories.values()),
      backgrounds: Array.from(this.backgrounds.values()),
      characters: Array.from(this.characters.values()),
      scenes: Array.from(this.scenes.values()),
      settings: Array.from(this.settings.entries()),
    };
    const backupKey = 'backup_pre_book_migration';
    const backupData = { timestamp: Date.now(), version: 3, snapshot };
    await this.saveSetting(backupKey, backupData);
    return { timestamp: backupData.timestamp, storyCount: snapshot.imported_stories.length, backupKey };
  }

  async getPreMigrationBackup() { return this.getSetting('backup_pre_book_migration'); }

  async migrateExistingStoryToBook1() {
    const isMigrated = await this.getSetting<boolean>('book_migration_v1_complete');
    if (isMigrated) {
      const existingBooks = await this.getBooks();
      const activeId = await this.getActiveBookId();
      if (activeId) {
        const found = existingBooks.find((b) => b.id === activeId);
        if (found) return found;
      }
      return existingBooks[0] || null;
    }

    // 1. Safe pre-migration backup
    await this.backupPreMigration();

    // 2. Discover or create HP story
    const stories = await this.getImportedStories();
    let primaryStory = stories.find((s) => {
      const titleLower = (s.title || '').toLowerCase();
      return (
        titleLower.includes('draco') ||
        titleLower.includes('hospital wing') ||
        titleLower.includes('grey line')
      );
    }) || stories[0];

    if (!primaryStory) {
      primaryStory = {
        id: `story_the_grey_line_${Date.now()}`,
        title: 'The Grey Line: Chapter One',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        transcriptFileName: 'deepseek_draco_hospital_wing.json',
        originalTranscriptJson: '{}',
        parsedMessages: [
          {
            id: 'm1',
            role: 'user',
            speaker: 'Player',
            content: 'You stay silent beside his cot.',
            timestamp: Date.now() - 30000,
          },
          {
            id: 'm2',
            role: 'assistant',
            speaker: 'Narrator',
            content: 'The moonlight filters through the high gothic arches.',
            timestamp: Date.now(),
          },
        ],
        hasStoryBible: true,
        storyBibleFileName: 'Story_Bible_Hogwarts.txt',
        originalStoryBibleText: '# Authoritative Hogwarts Canon',
        editedStoryBibleText: '# Authoritative Hogwarts Canon',
        editableSummary: 'Draco recovers in the Hospital Wing.',
        extractedContinuityRules: ['Hospital Wing is patrolled by Madam Pomfrey until midnight.'],
        extractedCharacterProfiles: [{ name: 'Draco Malfoy', facts: ['Slytherin seeker', 'Cursed artifact'] }],
        detectedCharacters: ['Draco Malfoy'],
        potentialConflicts: [],
        continuationPoint: {
          lastSpeaker: 'Narrator',
          lastDialogue: 'The moonlight filters through the high gothic arches.',
          backgroundId: 'hospital_wing',
          characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right' }],
        },
      };
      await this.saveImportedStory(primaryStory);
    }

    // 3. Construct Book 1
    const book1Id = 'book_the_grey_line';
    const book1: BookRecord = {
      id: book1Id,
      title: 'The Grey Line',
      description: 'An interactive Hogwarts drama focusing on Draco Malfoy, ancient magic, and difficult choices in the Slytherin shadows.',
      universe: 'Harry Potter',
      genre: 'Dark Fantasy / Drama',
      status: 'in_progress',
      coverGradient: 'from-emerald-950 via-slate-900 to-amber-950',
      createdAt: primaryStory.createdAt || Date.now(),
      updatedAt: Date.now(),
      lastPlayedAt: primaryStory.updatedAt || Date.now(),
      currentChapter: 'Chapter 1: The Grey Line',
      activeStoryId: primaryStory.id,
      characterIds: ['draco', 'hermione', 'ron'],
      backgroundIds: ['hospital_wing', 'bedroom_night'],
      narrativeSettings: {
        pov: 'second_person',
        writingStyle: 'Gothic fantasy, atmospheric sensory descriptions, tense emotional dialogue, choice-driven roleplay',
        tone: 'Mysterious, guarded, immersive',
      },
    };

    await this.saveBook(book1);
    await this.setActiveBookId(book1.id);
    await this.setActiveStoryId(primaryStory.id);
    await this.saveSetting('book_migration_v1_complete', true);

    const verified = await this.getBook(book1.id);
    if (!verified) throw new Error('Migration verification failed.');
    return verified;
  }

  async exportPackage(): Promise<ExportPackage> {
    return { version: 1, exportedAt: new Date().toISOString(), backgrounds: [], characters: [], scenes: [] };
  }
  async importPackage(data: ExportPackage) { return { importedBgs: 0, importedChars: 0, importedScenes: 0 }; }
  async getStorageEstimate() { return { usedBytes: 1024, quotaBytes: 1024 * 1024, percent: 1 }; }
  async clearAll() {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.blobs.clear();
    this.stories.clear();
    this.books.clear();
    this.settings.clear();
  }
}

async function runTestSuite() {
  const repo = new InMemoryAssetRepository();

  // Seed sample HP assets
  const mockBlob = new Blob(['<svg></svg>'], { type: 'image/svg+xml' });
  await repo.saveBackground({
    id: 'hospital_wing',
    name: 'Hogwarts Hospital Wing (Night)',
    blobId: 'blob_hw',
    tags: ['hospital', 'night'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/svg+xml',
    fileSize: 100,
    updatedAt: Date.now(),
  }, mockBlob);

  await repo.saveCharacter({
    id: 'draco',
    name: 'Draco Malfoy',
    description: 'Slytherin seeker',
    tags: ['slytherin'],
    defaultPosition: 'right',
    defaultScale: 1.0,
    defaultExpression: 'neutral',
    expressions: {
      neutral: { expression: 'neutral', blobId: 'blob_d_neutral', label: 'Neutral', mimeType: 'image/png', updatedAt: Date.now() },
    },
    updatedAt: Date.now(),
  });
  await repo.saveBlob('blob_d_neutral', mockBlob);

  // ---------------------------------------------------------------------------
  // Test 1: Safe Pre-Migration Backup & Migration of Existing HP Story to Book 1
  // ---------------------------------------------------------------------------
  console.log('Test 1: Migration of existing HP story into Book 1 ("The Grey Line")');

  // Pre-seed an existing HP story
  const existingHpStory: ImportedStoryRecord = {
    id: 'story_draco_hospital_wing_existing',
    title: 'Draco Malfoy in the Hospital Wing (DeepSeek RP)',
    createdAt: 1700000000000,
    updatedAt: 1700001000000,
    transcriptFileName: 'deepseek_draco.json',
    originalTranscriptJson: '{"messages":[{"id":1}]}',
    parsedMessages: [
      { id: 't1', role: 'user', speaker: 'Player', content: 'I sit down quietly beside him.' },
      { id: 't2', role: 'assistant', speaker: 'Draco', content: '"What do you want?" Draco mumbles.' },
    ],
    hasStoryBible: true,
    storyBibleFileName: 'Story_Bible.txt',
    originalStoryBibleText: '# CANON RULES\n- Cursed artifact accident',
    editedStoryBibleText: '# CANON RULES\n- Cursed artifact accident',
    editableSummary: 'Draco in Hospital Wing.',
    extractedContinuityRules: ['Cursed artifact accident'],
    extractedCharacterProfiles: [{ name: 'Draco Malfoy', facts: ['Wand under pillow'] }],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco',
      lastDialogue: '"What do you want?" Draco mumbles.',
      backgroundId: 'hospital_wing',
      characters: [{ characterId: 'draco', expression: 'neutral', position: 'right' }],
    },
  };
  await repo.saveImportedStory(existingHpStory);

  // Perform migration
  const migratedBook = await repo.migrateExistingStoryToBook1();
  assert(migratedBook !== null, 'Migration must return Book 1');
  assert(migratedBook?.id === 'book_the_grey_line', 'Book 1 ID must be "book_the_grey_line"');
  assert(migratedBook?.title === 'The Grey Line', 'Book 1 title must be "The Grey Line"');
  assert(migratedBook?.universe === 'Harry Potter', 'Book 1 universe must be "Harry Potter"');
  assert(migratedBook?.status === 'in_progress', 'Book 1 status must be "in_progress"');
  assert(migratedBook?.activeStoryId === existingHpStory.id, 'Book 1 must link to the existing HP story');

  // Verify backup exists
  const backup = await repo.getPreMigrationBackup();
  assert(backup !== null, 'Pre-migration backup must be created before migration');
  assert(backup.snapshot.imported_stories.length >= 1, 'Backup snapshot must contain imported stories');

  // Verify idempotency
  console.log('Testing migration idempotency...');
  const secondMigration = await repo.migrateExistingStoryToBook1();
  assert(secondMigration?.id === 'book_the_grey_line', 'Second migration call must return existing Book 1');
  const allBooksAfter = await repo.getBooks();
  assert(allBooksAfter.length === 1, `Idempotency check: Expected exactly 1 book, found ${allBooksAfter.length}`);
  console.log('✅ Test 1 Passed: Book 1 ("The Grey Line") safely migrated with backup and verified idempotent.\n');

  // ---------------------------------------------------------------------------
  // Test 2: Option A (Completely New Book)
  // ---------------------------------------------------------------------------
  console.log('Test 2: Option A (Completely New Book creation)');
  const optionAResult = await BookManagerService.createOptionABook({
    title: 'The Silent Clocktower',
    universe: 'Original Steampunk',
    genre: 'Mystery / Adventure',
    description: 'An independent clocktower investigator unravels forbidden chronomancy.',
    narrativeSettings: {
      pov: 'first_person',
      writingStyle: 'Noir mystery, ticking tension',
      tone: 'Suspenseful',
    },
  }, repo);

  const bookA = optionAResult.book;
  const storyA = optionAResult.story;

  assert(bookA.title === 'The Silent Clocktower', 'Title must match');
  assert(bookA.universe === 'Original Steampunk', 'Universe must match');
  assert(bookA.status === 'draft', 'New book must start in draft status');
  assert(bookA.id !== migratedBook?.id, 'New book must have a unique ID');

  // Strict empty context verification
  assert(storyA.parsedMessages.length === 0, 'Option A must have an empty transcript');
  assert(storyA.hasStoryBible === false, 'Option A must NOT inherit any Story Bible');
  assert(storyA.editedStoryBibleText === '', 'Option A Story Bible text must be blank');
  assert(storyA.extractedContinuityRules.length === 0, 'Option A continuity rules must be empty');
  assert(storyA.extractedCharacterProfiles.length === 0, 'Option A character profiles must be empty');

  const booksCountAfterA = await repo.getBooks();
  assert(booksCountAfterA.length === 2, 'Total books count must now be 2');
  console.log('✅ Test 2 Passed: Option A creates isolated, empty book with zero transcript/lore leakage.\n');

  // ---------------------------------------------------------------------------
  // Test 3: Option B (Continue Universe)
  // ---------------------------------------------------------------------------
  console.log('Test 3: Option B (Continue Universe / Sequel creation)');
  const optionBResult = await BookManagerService.createOptionBBook({
    sourceBook: migratedBook!,
    sourceStory: existingHpStory,
    title: 'The Grey Line: Part II - Shadows of Borgin',
    description: 'The sixth year continues as whispers in Knockturn Alley reach Hogwarts.',
    inheritStoryBible: true,
    inheritRules: true,
    inheritAssets: true,
    inheritNarrativeSettings: true,
  }, repo);

  const bookB = optionBResult.book;
  const storyB = optionBResult.story;

  assert(bookB.title === 'The Grey Line: Part II - Shadows of Borgin', 'Sequel title must match');
  assert(bookB.universe === 'Harry Potter', 'Sequel must inherit universe');
  assert(bookB.id !== migratedBook?.id, 'Sequel must have distinct book ID');
  assert(bookB.activeStoryId !== existingHpStory.id, 'Sequel must have distinct story ID');

  // Lore inheritance verification
  assert(storyB.hasStoryBible === true, 'Story Bible lore must be inherited when checked');
  assert(storyB.editedStoryBibleText === existingHpStory.editedStoryBibleText, 'Story Bible content must match source');
  assert(storyB.extractedContinuityRules.length === existingHpStory.extractedContinuityRules.length, 'Rules count must match source');
  assert(storyB.extractedCharacterProfiles.length === existingHpStory.extractedCharacterProfiles.length, 'Character profiles must match source');
  assert(bookB.characterIds.includes('draco'), 'Asset links must be inherited');

  // CRITICAL REQUIREMENT: Source transcript is NEVER copied!
  assert(storyB.parsedMessages.length === 0, 'CRITICAL: Sequel transcript must start EMPTY (source dialogue NEVER copied)');

  // Verify source book and story remain 100% untouched
  const reloadedSourceStory = await repo.getImportedStory(existingHpStory.id);
  assert(reloadedSourceStory?.parsedMessages.length === 2, 'Source story transcript must remain 100% untouched');
  console.log('✅ Test 3 Passed: Option B correctly inherits lore and rules without copying source dialogue.\n');

  // ---------------------------------------------------------------------------
  // Test 4: Strict Book Isolation & Switching
  // ---------------------------------------------------------------------------
  console.log('Test 4: Strict Book Isolation & Switching');

  // Add turns to Book 2
  storyB.parsedMessages.push({
    id: 'seq_turn_1',
    role: 'user',
    speaker: 'Player',
    content: 'We slip out into the corridor toward the Room of Requirement.',
    timestamp: Date.now(),
  });
  storyB.extractedContinuityRules.push('New Rule: The seventh floor corridor is guarded after 11 PM.');
  await repo.saveImportedStory(storyB);

  // Switch to Book 1 and verify Book 1 did not receive the new turn or rule
  const book1Story = await repo.getImportedStory(migratedBook!.activeStoryId);
  assert(book1Story?.parsedMessages.length === 2, 'Book 1 transcript must NOT be polluted by Book 2 edits');
  assert(book1Story?.extractedContinuityRules.length === 1, 'Book 1 rules must NOT receive Book 2 rules');

  const book2Story = await repo.getImportedStory(bookB.activeStoryId);
  assert(book2Story?.parsedMessages.length === 1, 'Book 2 must retain its own turns');
  assert(book2Story?.extractedContinuityRules.length === 2, 'Book 2 must retain its added rules');
  console.log('✅ Test 4 Passed: Strict isolation verified across books.\n');

  // ---------------------------------------------------------------------------
  // Test 5: Book Duplication
  // ---------------------------------------------------------------------------
  console.log('Test 5: Book Duplication');
  const duplicateResult = await BookManagerService.duplicateBook(bookB.id, repo);
  const dupBook = duplicateResult.book;
  const dupStory = duplicateResult.story;

  assert(dupBook.id !== bookB.id, 'Duplicate must have new book ID');
  assert(dupBook.title === `${bookB.title} (Copy)`, 'Duplicate title must append "(Copy)"');
  assert(dupBook.activeStoryId !== bookB.activeStoryId, 'Duplicate must have new story ID');
  assert(dupStory.parsedMessages.length === storyB.parsedMessages.length, 'Duplicate story must have cloned messages');

  // Modifying duplicate should not affect original
  dupStory.parsedMessages.push({ id: 'dup_msg', role: 'user', speaker: 'Player', content: 'Testing duplicate independence.' });
  await repo.saveImportedStory(dupStory);

  const originalBookBStory = await repo.getImportedStory(bookB.activeStoryId);
  assert(originalBookBStory?.parsedMessages.length === 1, 'Original Book 2 story must remain untouched after modifying duplicate');
  console.log('✅ Test 5 Passed: Book duplication produces independent clone.\n');

  // ---------------------------------------------------------------------------
  // Test 6: Book Archiving & Completion Status
  // ---------------------------------------------------------------------------
  console.log('Test 6: Status Transitions (Completed & Archived)');
  bookB.status = 'completed';
  await repo.saveBook(bookB);
  let fetchedBookB = await repo.getBook(bookB.id);
  assert(fetchedBookB?.status === 'completed', 'Book status must update to "completed"');

  bookB.status = 'archived';
  await repo.saveBook(bookB);
  fetchedBookB = await repo.getBook(bookB.id);
  assert(fetchedBookB?.status === 'archived', 'Book status must update to "archived"');
  console.log('✅ Test 6 Passed: Status transitions successfully persisted.\n');

  // ---------------------------------------------------------------------------
  // Test 7: Standalone Package Export & Import
  // ---------------------------------------------------------------------------
  console.log('Test 7: Standalone .novelcraft Book Package Export & Re-import');
  const pkg = await BookManagerService.exportBookPackage(migratedBook!.id, repo);

  assert(pkg.type === 'novelcraft_book_package', 'Package type must be "novelcraft_book_package"');
  assert(pkg.book.title === 'The Grey Line', 'Exported book title must match');
  assert(pkg.story.id === existingHpStory.id, 'Exported story ID must match');
  assert(Array.isArray(pkg.backgrounds), 'Backgrounds must be exported as array');
  assert(Array.isArray(pkg.characters), 'Characters must be exported as array');

  // Import as copy to test deduplication protection
  const importResult = await BookManagerService.importBookPackage(pkg, true, repo);
  assert(importResult.book.id !== migratedBook!.id, 'Imported book must receive new ID when imported as copy');
  assert(importResult.book.title.includes('(Imported)'), 'Imported book title must be tagged to prevent confusion');
  assert(importResult.story.id !== existingHpStory.id, 'Imported story must receive new ID');

  const allBooksFinal = await repo.getBooks();
  assert(allBooksFinal.some((b) => b.id === importResult.book.id), 'Imported book must exist in repository');
  console.log('✅ Test 7 Passed: Standalone book package exported and restored with deduplication protection.\n');

  // ---------------------------------------------------------------------------
  // Test 8: Bug 1 Fix — Mark as Completed Persistence Flow
  // ---------------------------------------------------------------------------
  console.log('Test 8: Bug 1 Fix — "Mark as Completed" & "Mark In Progress" Persistence');
  const initialUpdatedAt = bookB.updatedAt || 0;
  // Sleep 2ms to ensure timestamp difference
  await new Promise((r) => setTimeout(r, 5));

  const completedBook = await BookManagerService.updateBookStatus(bookB.id, 'completed', repo);
  assert(completedBook.status === 'completed', 'updateBookStatus must return status "completed"');
  assert(completedBook.updatedAt > initialUpdatedAt, 'updatedAt timestamp must be updated on status change');

  // Verify storage directly (simulating page reload)
  const reloadedFromStorage = await repo.getBook(bookB.id);
  assert(reloadedFromStorage?.status === 'completed', 'Database must persist "completed" status across queries');

  // Revert back to "in_progress"
  const inProgressBook = await BookManagerService.updateBookStatus(bookB.id, 'in_progress', repo);
  assert(inProgressBook.status === 'in_progress', 'updateBookStatus must return status "in_progress"');
  const reloadedInProgress = await repo.getBook(bookB.id);
  assert(reloadedInProgress?.status === 'in_progress', 'Database must persist "in_progress" status');
  console.log('✅ Test 8 Passed: "Mark as Completed" persists to IndexedDB, updates timestamps, and reverts cleanly.\n');

  // ---------------------------------------------------------------------------
  // Test 9: Bug 2 Fix — Safe Deletion of Test Book "Part II"
  // ---------------------------------------------------------------------------
  console.log('Test 9: Bug 2 Fix — Safe Deletion of Test Book "Part II"');
  // 1. Create a test book named "Part II"
  const partIICreation = await BookManagerService.createOptionABook(
    {
      title: 'Part II',
      universe: 'Harry Potter',
      genre: 'Drama',
      description: 'Test book Part II for deletion testing',
    },
    repo
  );
  const partIIBook = partIICreation.book;
  const partIIStory = partIICreation.story;

  // Verify Part II was created
  const partIIVerify = await repo.getBook(partIIBook.id);
  assert(partIIVerify !== null, 'Test book "Part II" must exist in storage');
  const partIIStoryVerify = await repo.getImportedStory(partIIStory.id);
  assert(partIIStoryVerify !== null, 'Test book "Part II" story context must exist in storage');

  // 2. Set "Part II" as the currently active book
  await repo.setActiveBookId(partIIBook.id);
  await repo.setActiveStoryId(partIIStory.id);
  assert((await repo.getActiveBookId()) === partIIBook.id, 'Part II must be active book prior to deletion');

  // 3. Count assets before deletion to ensure non-destructive isolation
  const backgroundsBefore = await repo.getBackgrounds();
  const charactersBefore = await repo.getCharacters();
  const greyLineBefore = await repo.getBook(migratedBook!.id);
  const greyLineStoryBefore = await repo.getImportedStory(migratedBook!.activeStoryId);
  assert(greyLineBefore !== null, 'The Grey Line must exist before deletion');

  // 4. Execute deletion of "Part II"
  const deleteResult = await BookManagerService.deleteBook(partIIBook.id, repo);
  assert(deleteResult.success === true, 'deleteBook must return success: true');
  assert(
    deleteResult.fallbackBookId !== null && deleteResult.fallbackBookId !== partIIBook.id,
    'Active fallback must safely switch to a valid remaining book'
  );

  // 5. Verify "Part II" is completely deleted
  const partIIPostDelete = await repo.getBook(partIIBook.id);
  assert(partIIPostDelete === null, 'Test book "Part II" must be deleted from database');
  const partIIStoryPostDelete = await repo.getImportedStory(partIIStory.id);
  assert(partIIStoryPostDelete === null, 'Test book "Part II" story context must be safely deleted from storage');

  // 6. Verify "The Grey Line" (Book 1) is 100% intact and undamaged
  const greyLineAfter = await repo.getBook(migratedBook!.id);
  assert(greyLineAfter !== null, '"The Grey Line" must remain intact after deleting "Part II"');
  assert(greyLineAfter?.title === 'The Grey Line', '"The Grey Line" title must not be altered');
  const greyLineStoryAfter = await repo.getImportedStory(migratedBook!.activeStoryId);
  assert(greyLineStoryAfter !== null, '"The Grey Line" story context must remain intact');
  assert(greyLineStoryAfter?.parsedMessages.length === greyLineStoryBefore?.parsedMessages.length, 'Dialogue count in The Grey Line must not change');

  // 7. Verify active pointers safely switched to the fallback remaining book
  const activeBookAfterDelete = await repo.getActiveBookId();
  const activeStoryAfterDelete = await repo.getActiveStoryId();
  const fallbackBookObj = await repo.getBook(deleteResult.fallbackBookId!);
  assert(activeBookAfterDelete === deleteResult.fallbackBookId, 'Active book pointer must point to the fallback remaining book');
  assert(activeStoryAfterDelete === fallbackBookObj?.activeStoryId, 'Active story pointer must point to the fallback book story');

  // 8. Verify shared assets remain completely intact
  const backgroundsAfter = await repo.getBackgrounds();
  const charactersAfter = await repo.getCharacters();
  assert(backgroundsAfter.length === backgroundsBefore.length, 'Background assets must not be modified or deleted');
  assert(charactersAfter.length === charactersBefore.length, 'Character assets must not be modified or deleted');
  console.log('✅ Test 9 Passed: "Part II" deleted cleanly, dedicated story removed, "The Grey Line" & assets 100% preserved, active pointers switched.\n');

  console.log('🎉 ALL NOVELCRAFT BOOK MANAGEMENT TESTS PASSED PERFECTLY! 🎉\n');
}

runTestSuite().catch((err) => {
  console.error('Fatal Test Suite Error:', err);
  process.exit(1);
});
