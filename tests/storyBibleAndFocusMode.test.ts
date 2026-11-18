import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import { BookManagerService } from '../src/services/bookManager';
import { SourceManagerService } from '../src/services/sourceManager';
import {
  getStoryBiblePolicyLabel,
  hasUsableStoryBibleText,
  resolveStoryBiblePolicy,
  shouldInjectStoryBibleIntoPrompt,
  shouldWarnMissingStoryBible,
  shouldWarnMissingTranscript,
} from '../src/services/storyBiblePolicy';
import { executeStoryProgression } from '../src/services/storyProgressionController';
import { GenerateStoryBeatParams } from '../src/services/aiOrchestrator';
import {
  exitFullscreenSafe,
  isBrowserFullscreenSupported,
  requestFullscreenSafe,
  resolveFocusShortcutAction,
} from '../src/services/focusModeUtils';

class InMemoryTestRepository implements IAssetRepository {
  backgrounds = new Map<string, BackgroundAsset>();
  characters = new Map<string, CharacterAsset>();
  scenes = new Map<string, SceneConfig>();
  stories = new Map<string, ImportedStoryRecord>();
  books = new Map<string, BookRecord>();
  sources = new Map<string, ImportedSourceRecord>();
  blobs = new Map<string, Blob>();
  settings = new Map<string, any>();
  activeBookId: string | null = null;
  activeStoryId: string | null = null;
  aiSettings: AiProviderConfig | null = null;

  async saveBackground(asset: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(asset.id, asset);
    if (blob) this.blobs.set(asset.blobId, blob);
  }
  async getBackground(id: string) {
    return this.backgrounds.get(id) || null;
  }
  async getBackgrounds() {
    return Array.from(this.backgrounds.values());
  }
  async deleteBackground(id: string) {
    this.backgrounds.delete(id);
  }
  async saveCharacter(asset: CharacterAsset) {
    this.characters.set(asset.id, asset);
  }
  async saveCharacterExpression() {}
  async deleteCharacterExpression() {}
  async getCharacter(id: string) {
    return this.characters.get(id) || null;
  }
  async getCharacters() {
    return Array.from(this.characters.values());
  }
  async deleteCharacter(id: string) {
    this.characters.delete(id);
  }
  async getBlob(blobId: string) {
    return this.blobs.get(blobId) || null;
  }
  async getBlobUrl() {
    return null;
  }
  async saveBlob(blobId: string, blob: Blob) {
    this.blobs.set(blobId, blob);
  }
  async deleteBlob(blobId: string) {
    this.blobs.delete(blobId);
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, scene);
  }
  async getScene(id: string) {
    return this.scenes.get(id) || null;
  }
  async getScenes() {
    return Array.from(this.scenes.values());
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }
  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
  async getBooks() {
    return Array.from(this.books.values());
  }
  async deleteBook(id: string) {
    this.books.delete(id);
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }
  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  async getImportedStories() {
    return Array.from(this.stories.values());
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, source);
  }
  async getImportedSources(bookId?: string) {
    const all = Array.from(this.sources.values());
    return bookId ? all.filter((s) => s.bookId === bookId) : all;
  }
  async getImportedSource(id: string) {
    return this.sources.get(id) || null;
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: '' };
  }
  async setActiveBookId(id: string | null) {
    this.activeBookId = id;
  }
  async getActiveBookId() {
    return this.activeBookId;
  }
  async setActiveStoryId(id: string | null) {
    this.activeStoryId = id;
  }
  async getActiveStoryId() {
    return this.activeStoryId;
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
  async saveAiSettings(settings: AiProviderConfig) {
    this.aiSettings = settings;
  }
  async getAiSettings() {
    return this.aiSettings;
  }
  async getSetting(key: string) {
    return this.settings.get(key) ?? null;
  }
  async saveSetting(key: string, value: any) {
    this.settings.set(key, value);
  }
  async clearAll() {}
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1000, percent: 0 };
  }
  async exportPackage() {
    return { version: 1, exportedAt: '', backgrounds: [], characters: [], scenes: [] };
  }
  async importPackage() {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
}

async function runTests() {
  console.log('\n🧪 Running Story Bible Optional Policy, Demo Removal & Focus Mode Tests...\n');

  const repo = new InMemoryTestRepository();
  await repo.saveBackground({
    id: 'city_rooftop',
    name: 'Neon Rooftop',
    blobId: 'blob_bg_1',
    description: 'Rain-slicked futuristic skyline',
    tags: ['city'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/svg+xml',
    fileSize: 120,
    updatedAt: Date.now(),
  });

  const baseAiConfig: AiProviderConfig = {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
  };

  // TEST 1: Newly created independent book has NO Story Bible and produces ZERO warnings
  const { book: indieBook, story: indieStory } = await BookManagerService.createOptionABook(
    {
      title: 'Neon Shadows',
      universe: 'Cyberpunk Original',
      genre: 'Sci-Fi Noir',
      description: 'An independent detective mystery with no external canon.',
    },
    repo
  );

  assert.strictEqual(resolveStoryBiblePolicy(indieBook, indieStory), 'optional');
  assert.strictEqual(hasUsableStoryBibleText(indieStory), false);
  assert.strictEqual(shouldWarnMissingStoryBible(indieBook, indieStory), false);
  assert.strictEqual(shouldWarnMissingTranscript(indieStory), false);
  assert.strictEqual(shouldInjectStoryBibleIntoPrompt(indieBook, indieStory), false);

  // Also ensure recoverLinkedStoryBible never synthesizes a fake Story Bible
  const recoveryCheck = await SourceManagerService.recoverLinkedStoryBible(
    indieBook,
    indieStory,
    repo
  );
  assert.strictEqual(recoveryCheck.recovered, false);
  assert.strictEqual(recoveryCheck.story?.hasStoryBible, false);
  assert.strictEqual(recoveryCheck.story?.editedStoryBibleText, '');

  // Play progression without Story Bible works cleanly and omits Story Bible prompt injection
  let capturedGenerateParams: GenerateStoryBeatParams | null = null;
  const mockGenerateTurn = async (params: GenerateStoryBeatParams): Promise<StoryTurn> => {
    capturedGenerateParams = params;
    return {
      backgroundId: 'city_rooftop',
      characters: [],
      speaker: 'Vance',
      dialogue: 'Rain blurs the neon signage across Sector 4.',
      narration: 'Water drips from the fire escape.',
      choices: [{ id: 'c1', text: 'Check the alley', promptHint: 'Look below' }],
      diagnostics: {
        timestamp: Date.now(),
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        includedStoryBible: Boolean(params.storyBibleText),
        storyBibleLength: (params.storyBibleText || '').length,
        includedSummary: false,
        includedRulesCount: params.continuityRules?.length || 0,
        includedCharacterProfilesCount: params.characterProfiles?.length || 0,
        includedRecentTurnsCount: params.history.length,
        lastPlayerAction: params.playerAction || '',
        promptPreview: '',
        realApiCalled: true,
      },
    };
  };

  const indieResult = await executeStoryProgression({
    requestId: 'req_indie_1',
    isRequestActive: () => true,
    actionText: 'Scan the rooftop perimeter',
    aiConfig: baseAiConfig,
    activeBook: indieBook,
    activeStory: indieStory,
    backgrounds: await repo.getBackgrounds(),
    characters: [],
    effectiveBackgroundId: 'city_rooftop',
    currentTurn: {
      backgroundId: 'city_rooftop',
      characters: [],
      speaker: '',
      dialogue: '',
      narration: 'The rain begins.',
    },
    history: [],
    stagedCharacters: [],
    repository: repo,
    generateTurn: mockGenerateTurn,
  });
  assert.strictEqual(indieResult.status, 'committed');
  assert.ok(capturedGenerateParams !== null);
  assert.strictEqual((capturedGenerateParams as GenerateStoryBeatParams).storyBibleText, undefined);
  assert.strictEqual((capturedGenerateParams as GenerateStoryBeatParams).continuityRules, undefined);
  console.log('✓ Test 1 Passed: New independent book defaults to Optional Story Bible with 0 warnings & clean AI play');

  // TEST 2: Book WITH attached Story Bible loads and supplies it normally
  const storyBibleContent = `# CANON RULES
- Magic leaves ozone scent in the air.
## CHARACTERS
### Aria Vance
- Personality: Sharp-eyed, skeptical.`;

  const { book: loreBook, story: loreStory } = await BookManagerService.createOptionABook(
    {
      title: 'Arcane Protocol',
      universe: 'Urban Fantasy',
      genre: 'Mystery',
      description: 'Lore-driven investigation.',
      storyBibleText: storyBibleContent,
      storyBibleFileName: 'Arcane_Bible.txt',
    },
    repo
  );

  assert.strictEqual(hasUsableStoryBibleText(loreStory), true);
  assert.strictEqual(shouldWarnMissingStoryBible(loreBook, loreStory), false);
  assert.strictEqual(shouldInjectStoryBibleIntoPrompt(loreBook, loreStory), true);

  capturedGenerateParams = null;
  await executeStoryProgression({
    requestId: 'req_lore_1',
    isRequestActive: () => true,
    actionText: 'Inspect the ward rune',
    aiConfig: baseAiConfig,
    activeBook: loreBook,
    activeStory: loreStory,
    backgrounds: await repo.getBackgrounds(),
    characters: [],
    effectiveBackgroundId: 'city_rooftop',
    currentTurn: {
      backgroundId: 'city_rooftop',
      characters: [],
      speaker: 'Aria Vance',
      dialogue: 'Do not touch the threshold.',
      narration: 'Blue sparks crackle.',
    },
    history: [],
    stagedCharacters: [],
    repository: repo,
    generateTurn: mockGenerateTurn,
  });
  assert.ok(capturedGenerateParams !== null);
  const loreCaptured = capturedGenerateParams as GenerateStoryBeatParams;
  assert.ok(
    loreCaptured.storyBibleText?.includes('Magic leaves ozone scent'),
    'Attached Story Bible should be injected into prompt'
  );
  assert.ok((loreCaptured.continuityRules?.length || 0) > 0);
  console.log('✓ Test 2 Passed: Attached Story Bible continues loading and injecting into AI context normally');

  // TEST 3: Explicit 'required' policy shows warning when Story Bible is missing/empty
  const { book: reqBook, story: reqStory } = await BookManagerService.createOptionABook(
    {
      title: 'Strict Canon Chronicle',
      universe: 'Canon World',
      genre: 'Fantasy',
      description: 'Requires canon rules.',
      storyBiblePolicy: 'required',
    },
    repo
  );
  assert.strictEqual(resolveStoryBiblePolicy(reqBook, reqStory), 'required');
  assert.strictEqual(getStoryBiblePolicyLabel('required'), 'Required');
  assert.strictEqual(shouldWarnMissingStoryBible(reqBook, reqStory), true);

  // Adding a Story Bible satisfies the required policy and clears the warning
  await SourceManagerService.integrateStoryBibleIntoBook(
    {
      bookId: reqBook.id,
      fileName: 'Canon.txt',
      bibleText: storyBibleContent,
    },
    repo
  );
  const updatedReqBook = await repo.getBook(reqBook.id);
  const updatedReqStory = await repo.getImportedStory(reqBook.activeStoryId);
  assert.strictEqual(updatedReqBook?.storyBiblePolicy, 'required');
  assert.strictEqual(shouldWarnMissingStoryBible(updatedReqBook, updatedReqStory), false);
  console.log('✓ Test 3 Passed: Required Story Bible policy warns when missing and clears when integrated');

  // TEST 4: Explicit 'none' policy shows zero warnings and never injects residual text
  const { book: noneBook, story: noneStory } = await BookManagerService.createOptionABook(
    {
      title: 'Pure Improv',
      universe: 'Improvised',
      genre: 'Comedy',
      description: 'No Story Bible needed.',
      storyBiblePolicy: 'none',
    },
    repo
  );
  assert.strictEqual(resolveStoryBiblePolicy(noneBook, noneStory), 'none');
  assert.strictEqual(shouldWarnMissingStoryBible(noneBook, noneStory), false);
  assert.strictEqual(shouldInjectStoryBibleIntoPrompt(noneBook, noneStory), false);
  console.log('✓ Test 4 Passed: "No Story Bible Needed" policy suppresses warnings & bible injection cleanly');

  // TEST 5: Option B sequel & .novelcraft package export/import preserve Story Bible config
  const { book: sequelBook, story: sequelStory } = await BookManagerService.createOptionBBook(
    {
      sourceBook: loreBook,
      sourceStory: loreStory,
      title: 'Arcane Protocol II',
      inheritStoryBible: true,
      inheritRules: true,
      inheritAssets: true,
      inheritNarrativeSettings: true,
    },
    repo
  );
  assert.strictEqual(sequelStory.hasStoryBible, true);
  assert.strictEqual(shouldWarnMissingStoryBible(sequelBook, sequelStory), false);
  assert.strictEqual(shouldWarnMissingTranscript(sequelStory), false);

  const exportedPkg = await BookManagerService.exportBookPackage(updatedReqBook!.id, repo);
  const { book: reimportedBook, story: reimportedStory } =
    await BookManagerService.importBookPackage(exportedPkg, true, repo);
  assert.strictEqual(reimportedBook.storyBiblePolicy, 'required');
  assert.strictEqual(reimportedStory.hasStoryBible, true);

  // Broken imported transcript with 0 parsed messages still warns when expected
  const brokenImportStory: ImportedStoryRecord = {
    ...indieStory,
    id: 'story_broken_import',
    transcriptFileName: 'chat_export.json',
    originalTranscriptJson: '{"unexpected": true}',
    parsedMessages: [],
  };
  assert.strictEqual(shouldWarnMissingTranscript(brokenImportStory), true);
  console.log('✓ Test 5 Passed: Sequel, package export/import, and legacy/imported transcript checks preserved');

  // TEST 6: Hospital Wing Demo UI completely removed while hospital_wing asset preserved
  const storyEngineSrc = fs.readFileSync(
    path.resolve('src/components/StoryEngine/StoryEngine.tsx'),
    'utf8'
  );
  const importModalSrc = fs.readFileSync(
    path.resolve('src/components/StoryImport/StoryImportModal.tsx'),
    'utf8'
  );
  const seedDataSrc = fs.readFileSync(
    path.resolve('src/services/seedData.ts'),
    'utf8'
  );
  assert.strictEqual(storyEngineSrc.includes('Hospital Wing Demo'), false);
  assert.strictEqual(storyEngineSrc.includes('handleLoadHospitalWingDemo'), false);
  assert.strictEqual(importModalSrc.includes('Load Hospital Wing Demo'), false);
  assert.strictEqual(seedDataSrc.includes('createDemoDeepSeekStoryRecord'), false);
  assert.strictEqual(seedDataSrc.includes("id: 'hospital_wing'"), true);
  console.log('✓ Test 6 Passed: Hospital Wing demo buttons & generators removed; hospital_wing assets preserved');

  // TEST 7: Focus Mode keyboard shortcut safety guards & browser Fullscreen API fallback
  assert.strictEqual(
    resolveFocusShortcutAction({
      event: { key: 'f', target: { tagName: 'DIV' } as any },
      isFocusMode: false,
      activeView: 'play',
    }),
    'toggle'
  );
  assert.strictEqual(
    resolveFocusShortcutAction({
      event: { key: 'F', target: { tagName: 'INPUT' } as any },
      isFocusMode: false,
      activeView: 'play',
    }),
    'none'
  );
  assert.strictEqual(
    resolveFocusShortcutAction({
      event: { key: 'f', target: { tagName: 'TEXTAREA' } as any },
      isFocusMode: true,
      activeView: 'play',
    }),
    'none'
  );
  assert.strictEqual(
    resolveFocusShortcutAction({
      event: { key: 'f', target: { isContentEditable: true } as any },
      isFocusMode: false,
      activeView: 'play',
    }),
    'none'
  );
  assert.strictEqual(
    resolveFocusShortcutAction({
      event: { key: 'Escape', target: { tagName: 'BODY' } as any },
      isFocusMode: true,
      activeView: 'play',
    }),
    'exit'
  );
  assert.strictEqual(
    resolveFocusShortcutAction({
      event: { key: 'Escape', target: { tagName: 'BODY' } as any },
      isFocusMode: false,
      activeView: 'play',
    }),
    'none'
  );
  assert.strictEqual(
    resolveFocusShortcutAction({
      event: { key: 'f', target: { tagName: 'DIV' } as any },
      isFocusMode: false,
      activeView: 'books',
    }),
    'none'
  );

  // Fullscreen fallback checks (unsupported & rejected)
  assert.strictEqual(isBrowserFullscreenSupported(undefined), false);
  const rejectedResult = await requestFullscreenSafe({
    requestFullscreen: () => Promise.reject(new Error('Disallowed in sandbox')),
  } as any);
  assert.strictEqual(rejectedResult, false);
  const grantedResult = await requestFullscreenSafe({
    requestFullscreen: () => Promise.resolve(),
  } as any);
  assert.strictEqual(grantedResult, true);
  const exitOk = await exitFullscreenSafe({
    fullscreenElement: {} as any,
    exitFullscreen: () => Promise.resolve(),
  } as any);
  assert.strictEqual(exitOk, true);
  console.log('✓ Test 7 Passed: Focus Mode keyboard shortcut guards & Fullscreen API fallback verified');

  // TEST 8: Single shared StoryEngine architecture check (no duplicated Play state/renderer)
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const storyEngineMounts = (appSrc.match(/<StoryEngine\b/g) || []).length;
  const stageRendererMounts = (storyEngineSrc.match(/<StageRenderer\b/g) || []).length;
  assert.strictEqual(storyEngineMounts, 1, 'App must mount exactly one shared StoryEngine instance');
  assert.strictEqual(stageRendererMounts, 1, 'StoryEngine must mount exactly one shared StageRenderer instance');
  assert.ok(storyEngineSrc.includes('Exit Focus'));
  assert.ok(storyEngineSrc.includes('Focus Mode'));
  console.log('✓ Test 8 Passed: Single-source StoryEngine & StageRenderer verified for Focus Mode\n');
  console.log('🎉 ALL STORY BIBLE POLICY, DEMO REMOVAL & FOCUS MODE ACCEPTANCE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
