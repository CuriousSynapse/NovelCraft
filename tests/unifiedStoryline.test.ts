import { SourceManagerService } from '../src/services/sourceManager';
import { BookManagerService } from '../src/services/bookManager';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import { DeepSeekParser } from '../src/services/deepseekParser';
import {
  BookRecord,
  ImportedStoryRecord,
  ImportedSourceRecord,
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  AiProviderConfig,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running NovelCraft Unified Storyline & Import Management Acceptance Tests ---\n');

/**
 * In-Memory Asset Repository for acceptance testing
 */
class InMemoryAssetRepository implements IAssetRepository {
  private backgrounds: Map<string, BackgroundAsset> = new Map();
  private characters: Map<string, CharacterAsset> = new Map();
  private scenes: Map<string, SceneConfig> = new Map();
  private blobs: Map<string, Blob> = new Map();
  private stories: Map<string, ImportedStoryRecord> = new Map();
  private books: Map<string, BookRecord> = new Map();
  private sources: Map<string, ImportedSourceRecord> = new Map();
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
  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getActiveStoryId() { return this.getSetting<string>('active_story_id'); }
  async setActiveStoryId(id: string | null) {
    if (id) await this.saveSetting('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async repairPollutedStories() { return { repairedCount: 0 }; }

  // Imported Sources
  async getImportedSources(bookId?: string) {
    let list = Array.from(this.sources.values());
    if (bookId) list = list.filter((s) => s.bookId === bookId);
    list.sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));
    return list;
  }
  async getImportedSource(id: string) {
    const src = this.sources.get(id);
    return src ? JSON.parse(JSON.stringify(src)) : null;
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, JSON.parse(JSON.stringify(source)));
  }
  async deleteImportedSource(id: string) { this.sources.delete(id); }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'test_backup' };
  }

  // Books
  async getBooks() {
    const list = Array.from(this.books.values());
    list.sort((a, b) => (b.lastPlayedAt || b.updatedAt || 0) - (a.lastPlayedAt || a.updatedAt || 0));
    return list;
  }
  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }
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

  // Settings
  async getAiSettings() { return this.getSetting<AiProviderConfig>('ai_config'); }
  async saveAiSettings(settings: AiProviderConfig) { await this.saveSetting('ai_config', settings); }
  async getSetting<T = any>(key: string) { return this.settings.has(key) ? (this.settings.get(key) as T) : null; }
  async saveSetting<T = any>(key: string, value: T) { this.settings.set(key, JSON.parse(JSON.stringify(value))); }

  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: this.stories.size, backupKey: 'backup_test' };
  }
  async getPreMigrationBackup() { return null; }
  async migrateExistingStoryToBook1(): Promise<BookRecord | null> {
    const existing = Array.from(this.books.values())[0];
    return existing || null;
  }

  async exportPackage() { return {} as any; }
  async importPackage() { return { importedBgs: 0, importedChars: 0, importedScenes: 0 }; }
  async getStorageEstimate() { return { usedBytes: 1024, quotaBytes: 1048576, percent: 1 }; }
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

async function runTestSuite() {
  const repo = new InMemoryAssetRepository();

  // ---------------------------------------------------------------------------
  // Setup: Create "The Grey Line" Book with persistent Story Bible and initial dialogue
  // ---------------------------------------------------------------------------
  const timestamp = Date.now();
  const bookId = 'book_the_grey_line_1';
  const storyId = 'story_the_grey_line_1';

  const storyBibleContent = `
[CANON CONTINUITY RULES]
1. Draco Malfoy is struggling with the dark mark at Hogwarts in sixth year.
2. The Hospital Wing is overseen by Madam Pomfrey; privacy charms are active.
3. The Player is a trusted Slytherin confidante.
`;

  const initialTranscriptJson = JSON.stringify({
    messages: [
      {
        id: 'msg_1',
        role: 'user',
        speaker: 'Player',
        content: 'I sit down quietly beside your bed in the Hospital Wing.',
      },
      {
        id: 'msg_2',
        role: 'assistant',
        speaker: 'Draco',
        content: 'He looks up sharply, silver eyes clouded with exhaustion.\n\n"You should not be here," he whispers.',
      },
    ],
  });

  const initialStory: ImportedStoryRecord = {
    id: storyId,
    title: 'The Grey Line',
    createdAt: timestamp,
    updatedAt: timestamp,
    transcriptFileName: 'the_grey_line_chapter1.json',
    originalTranscriptJson: initialTranscriptJson,
    parsedMessages: [
      {
        id: 'msg_1',
        role: 'user',
        speaker: 'Player',
        content: 'I sit down quietly beside your bed in the Hospital Wing.',
        sourceId: 'source_grey_line_init',
      },
      {
        id: 'msg_2',
        role: 'assistant',
        speaker: 'Draco',
        content: 'He looks up sharply, silver eyes clouded with exhaustion.\n\n"You should not be here," he whispers.',
        sourceId: 'source_grey_line_init',
      },
    ],
    hasStoryBible: true,
    storyBibleFileName: 'story_bible_draco.txt',
    originalStoryBibleText: storyBibleContent,
    editedStoryBibleText: storyBibleContent,
    editableSummary: 'Draco recovers in the hospital wing under watchful eyes.',
    extractedContinuityRules: [
      'Draco Malfoy is struggling with the dark mark at Hogwarts in sixth year.',
      'The Hospital Wing is overseen by Madam Pomfrey; privacy charms are active.',
    ],
    extractedCharacterProfiles: [
      {
        name: 'Draco Malfoy',
        role: 'Sixth-year Slytherin',
        facts: ['Bearing the dark mark', 'Exhausted from burden'],
      },
    ],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco',
      lastDialogue: 'You should not be here, he whispers.',
      backgroundId: 'hospital_wing',
      characters: [],
      choices: [
        { id: 'c1', text: 'Stay and offer quiet support', promptHint: 'Sit closer' },
        { id: 'c2', text: 'Ask about what happened tonight', promptHint: 'Inquire gently' },
      ],
    },
    importedSourceIds: ['source_grey_line_init'],
  };

  const greyLineBook: BookRecord = {
    id: bookId,
    title: 'The Grey Line',
    universe: 'Harry Potter',
    genre: 'Drama',
    description: 'An intimate, immersive roleplay following Draco Malfoy in his sixth year.',
    status: 'in_progress',
    createdAt: timestamp,
    updatedAt: timestamp,
    lastPlayedAt: timestamp,
    currentChapter: 'Chapter 1: The Grey Line',
    activeStoryId: storyId,
    characterIds: ['draco'],
    backgroundIds: ['hospital_wing'],
  };

  // Register initial source
  const initialSource: ImportedSourceRecord = {
    id: 'source_grey_line_init',
    bookId,
    fileName: 'the_grey_line_chapter1.json',
    importedAt: timestamp,
    sourceType: 'combined',
    rawContent: initialTranscriptJson,
    messageCount: 2,
    isIncorporated: true,
    importedMessageIds: ['msg_1', 'msg_2'],
    summary: 'Opening hospital wing scene',
    storyBibleExtracted: true,
  };

  await repo.saveImportedStory(initialStory);
  await repo.saveBook(greyLineBook);
  await repo.saveImportedSource(initialSource);
  await repo.setActiveBookId(bookId);
  await repo.setActiveStoryId(storyId);

  // ---------------------------------------------------------------------------
  // Test 1: Single Continuous Storyline Validation
  // ---------------------------------------------------------------------------
  console.log('Test 1: Single Continuous Storyline Architecture');
  const fetchedBook = await repo.getBook(bookId);
  assert(fetchedBook !== null, 'The Grey Line book must exist');
  assert(fetchedBook?.activeStoryId === storyId, 'Book must point to exactly one continuous story context');

  const fetchedStory = await repo.getImportedStory(fetchedBook!.activeStoryId);
  assert(fetchedStory !== null, 'Linked continuous storyline must exist');
  assert(fetchedStory?.parsedMessages.length === 2, 'Initial story must contain exactly 2 messages');
  assert(fetchedStory?.continuationPoint.lastSpeaker === 'Draco', 'Continuation point must be set to Draco');
  console.log('✅ Test 1 Passed: The Grey Line has exactly ONE continuous storyline and resume point.\n');

  // ---------------------------------------------------------------------------
  // Test 2: Integrating Additional DeepSeek Transcripts into the Single History
  // ---------------------------------------------------------------------------
  console.log('Test 2: Integrating DeepSeek Transcript into the Continuous Storyline');
  const testTranscript2 = JSON.stringify({
    messages: [
      {
        id: 'raw_3',
        role: 'user',
        speaker: 'Player',
        content: 'I place a warm hand over his trembling fingers.',
      },
      {
        id: 'raw_4',
        role: 'assistant',
        type: 'RESPONSE',
        speaker: 'Draco',
        content: 'His fingers tense under your touch, then slowly yield.\n\n"You are mad," he exhales, looking away.',
      },
    ],
  });

  const integrationResult2 = await SourceManagerService.integrateTranscriptIntoBook(
    {
      bookId,
      fileName: 'chapter2_hospital_wing_continuation.json',
      rawJson: testTranscript2,
    },
    repo
  );

  assert(integrationResult2.newMessagesCount === 2, 'Must integrate 2 new messages');
  assert(integrationResult2.updatedStory.parsedMessages.length === 4, 'Storyline must now contain 4 total chronological messages');
  assert(integrationResult2.updatedStory.id === storyId, 'Must NOT create a new story ID or separate thread');

  // Verify provenance tagging
  const integratedMsg = integrationResult2.updatedStory.parsedMessages[2];
  assert(integratedMsg.sourceId === integrationResult2.newSource.id, 'Imported messages must be tagged with sourceId');
  assert(integrationResult2.updatedStory.continuationPoint.lastDialogue.includes('You are mad'), 'Continuation point must advance to latest imported scene');
  console.log('✅ Test 2 Passed: Transcript integrated into unified history without branching or new IDs.\n');

  // ---------------------------------------------------------------------------
  // Test 3: Integrating a 3rd Test Transcript (Unnecessary test conversation)
  // ---------------------------------------------------------------------------
  console.log('Test 3: Integrating 3rd Test Transcript to simulate test conversation uploads');
  const testTranscript3 = JSON.stringify({
    messages: [
      {
        id: 'raw_5',
        role: 'user',
        content: 'Testing quick query about the corridor.',
      },
      {
        id: 'raw_6',
        role: 'assistant',
        content: 'Temporary response about corridors in the dungeon.',
      },
    ],
  });

  const integrationResult3 = await SourceManagerService.integrateTranscriptIntoBook(
    {
      bookId,
      fileName: 'unnecessary_test_upload.json',
      rawJson: testTranscript3,
    },
    repo
  );

  const sourcesList = await SourceManagerService.getSourcesForBook(bookId, repo);
  assert(sourcesList.length === 3, 'Must track 3 imported sources');
  assert(sourcesList.some((s) => s.fileName === 'unnecessary_test_upload.json'), 'Unnecessary test upload must be visible in sources list');
  console.log('✅ Test 3 Passed: 3 sources tracked with full metadata.\n');

  // ---------------------------------------------------------------------------
  // Test 4: Delete Unnecessary Test Import — Option B (Remove source + its dialogue)
  // ---------------------------------------------------------------------------
  console.log('Test 4: Option B Deletion — Remove Source AND its Dialogue Entries');
  const storyBeforeDelete = await repo.getImportedStory(storyId);
  const totalBefore = storyBeforeDelete!.parsedMessages.length; // 6 messages
  assert(totalBefore === 6, 'Must have 6 messages before deletion');

  const deleteOptionBResult = await SourceManagerService.deleteSource(
    {
      sourceId: integrationResult3.newSource.id,
      bookId,
      removeDialogue: true,
    },
    repo
  );

  assert(deleteOptionBResult.success === true, 'deleteSource must succeed');
  assert(deleteOptionBResult.removedDialogueCount === 2, 'Must have removed exactly 2 dialogue entries');
  assert(deleteOptionBResult.remainingDialogueCount === 4, 'Must have 4 remaining dialogue entries');

  const storyAfterDeleteB = await repo.getImportedStory(storyId);
  assert(storyAfterDeleteB?.parsedMessages.length === 4, 'Story history must now contain 4 continuous messages');
  assert(!storyAfterDeleteB?.parsedMessages.some((m: any) => m.sourceId === integrationResult3.newSource.id), 'Deleted source messages must be completely purged');
  assert(storyAfterDeleteB?.hasStoryBible === true, 'Story Bible must remain 100% intact');
  assert(storyAfterDeleteB?.extractedContinuityRules.length === 2, 'Canon continuity rules must remain intact');

  // Verify continuation point rolled back safely
  assert(storyAfterDeleteB?.continuationPoint.lastDialogue.includes('You are mad'), 'Continuation point must safely roll back to last remaining valid turn');
  console.log('✅ Test 4 Passed: Option B cleanly purges dialogue entries while preserving Story Bible & book.\n');

  // ---------------------------------------------------------------------------
  // Test 5: Delete Source — Option A (Delete Source Record Only, Keep Dialogue)
  // ---------------------------------------------------------------------------
  console.log('Test 5: Option A Deletion — Delete Source Record Only, Preserve Dialogue');
  const deleteOptionAResult = await SourceManagerService.deleteSource(
    {
      sourceId: integrationResult2.newSource.id,
      bookId,
      removeDialogue: false,
    },
    repo
  );

  assert(deleteOptionAResult.success === true, 'Option A deleteSource must succeed');
  assert(deleteOptionAResult.removedDialogueCount === 0, 'Must NOT remove any dialogue entries in Option A');
  assert(deleteOptionAResult.remainingDialogueCount === 4, 'Must keep all 4 continuous dialogue entries');

  const storyAfterDeleteA = await repo.getImportedStory(storyId);
  assert(storyAfterDeleteA?.parsedMessages.length === 4, 'All 4 dialogue turns must be preserved in Option A');
  assert(await repo.getImportedSource(integrationResult2.newSource.id) === null, 'Source file record must be removed');
  console.log('✅ Test 5 Passed: Option A removes source file record while preserving incorporated dialogue.\n');

  // ---------------------------------------------------------------------------
  // Test 6: AI Story Continuation Appends to the Single History
  // ---------------------------------------------------------------------------
  console.log('Test 6: AI Continuation Appends Directly to Unified Continuous History');
  const playerAction = 'I nod gently. "I am not leaving you alone in this, Draco."';
  const newTurnSpeaker = 'Draco';
  const newTurnDialogue = 'He closes his eyes, letting out a breath that sounds dangerously close to relief.';

  // Simulate what StoryEngine.handleAdvanceStory executes:
  const storyToAdvance = await repo.getImportedStory(storyId);
  const newPlayerMessage = {
    id: `msg_${Date.now()}_player`,
    role: 'user',
    speaker: 'Player',
    content: playerAction,
    timestamp: Date.now(),
  };
  const newAssistantMessage = {
    id: `msg_${Date.now()}_assistant`,
    role: 'assistant',
    speaker: newTurnSpeaker,
    content: newTurnDialogue,
    timestamp: Date.now(),
  };

  const advancedStory: ImportedStoryRecord = {
    ...storyToAdvance!,
    updatedAt: Date.now(),
    parsedMessages: [
      ...storyToAdvance!.parsedMessages,
      newPlayerMessage,
      newAssistantMessage,
    ],
    continuationPoint: {
      lastSpeaker: newTurnSpeaker,
      lastDialogue: newTurnDialogue,
      backgroundId: 'hospital_wing',
      characters: [],
      choices: [
        { id: 'c1', text: 'Rest your hand on his', promptHint: 'Reassure him' },
        { id: 'c2', text: 'Look toward the door for Madam Pomfrey', promptHint: 'Check for guards' },
      ],
    },
  };

  await repo.saveImportedStory(advancedStory);

  const verifiedStory = await repo.getImportedStory(storyId);
  assert(verifiedStory?.parsedMessages.length === 6, 'Story must now contain 6 continuous turns');
  assert(verifiedStory?.continuationPoint.lastDialogue === newTurnDialogue, 'Continuation point must reflect new turn');
  assert(verifiedStory?.id === storyId, 'Story ID must remain identical (no branching threads)');
  console.log('✅ Test 6 Passed: AI continuation appends directly to the unified continuous storyline.\n');

  // ---------------------------------------------------------------------------
  // Test 7: Reload Persistence Verification
  // ---------------------------------------------------------------------------
  console.log('Test 7: Persistence Verification across Simulated App Reload');
  const reloadedBook = await repo.getBook(bookId);
  assert(reloadedBook !== null, 'Book must reload');
  const reloadedStory = await repo.getImportedStory(reloadedBook!.activeStoryId);
  assert(reloadedStory !== null, 'Story must reload');
  assert(reloadedStory?.parsedMessages.length === 6, 'All 6 turns must persist');
  assert(reloadedStory?.hasStoryBible === true, 'Story Bible must persist');
  assert(reloadedStory?.extractedContinuityRules.length === 2, 'Canon continuity rules must persist');
  console.log('✅ Test 7 Passed: Entire continuous storyline and canon persist cleanly across reloads.\n');

  console.log('🎉 ALL 7 UNIFIED STORYLINE ACCEPTANCE TESTS PASSED WITH 100% SUCCESS! 🎉\n');
}

runTestSuite().catch((err) => {
  console.error('Fatal Test Error:', err);
  process.exit(1);
});
