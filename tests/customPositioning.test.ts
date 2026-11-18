import * as fs from 'fs';
import * as path from 'path';
import {
  getCharacterStageLayout,
  clampStagePercentage,
  clampStageCoordinate,
  clampStageScale,
  resolveCanvasCoordinates,
  DEFAULT_CHARACTER_Y,
} from '../src/services/stagePositioning';
import { BookManagerService } from '../src/services/bookManager';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  deleteSceneForBook,
  filterScenesForBook,
  findAuthoritativeSceneForPlay,
  persistSceneForBook,
  resolveInitialSceneForBook,
} from '../src/services/scenePersistenceService';
import {
  clearAllSceneOverrides,
  getCharacterGlobalDefaultStaging,
  migrateLegacyStagingData,
  persistGlobalCharacterStagingDefault,
  persistSceneCharacterOverride,
  resolveCharacterStaging,
  resolveStagePlacementsForPlay,
  revertSceneCharacterToDefault,
} from '../src/services/characterStagingService';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ExportPackage,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneCharacterPlacement,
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
    return Array.from(this.backgrounds.values());
  }
  async getBackground(id: string) {
    return this.backgrounds.get(id) || null;
  }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, { ...bg });
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) {
    this.backgrounds.delete(id);
  }

  async getCharacters() {
    return Array.from(this.characters.values());
  }
  async getCharacter(id: string) {
    return this.characters.get(id) || null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, JSON.parse(JSON.stringify(char)));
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
    return this.blobs.has(blobId) ? `blob://${blobId}` : null;
  }
  async saveBlob(id: string, blob: Blob) {
    this.blobs.set(id, blob);
  }
  async deleteBlob(id: string) {
    this.blobs.delete(id);
  }

  async getScenes() {
    return Array.from(this.scenes.values()).map((s) => JSON.parse(JSON.stringify(s)));
  }
  async getScene(id: string) {
    const s = this.scenes.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, JSON.parse(JSON.stringify(scene)));
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values());
  }
  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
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
    const list = Array.from(this.sources.values());
    return bookId ? list.filter((s) => s.bookId === bookId) : list;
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
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'noop' };
  }

  async getBooks() {
    return Array.from(this.books.values()).map((b) => JSON.parse(JSON.stringify(b)));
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
  }
  async getActiveBookId() {
    return this.settings.get('active_book_id') || null;
  }
  async setActiveBookId(id: string | null) {
    if (id) this.settings.set('active_book_id', id);
    else this.settings.delete('active_book_id');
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

  async getAiSettings() {
    return (this.settings.get('ai_config') as AiProviderConfig) || null;
  }
  async saveAiSettings(s: AiProviderConfig) {
    this.settings.set('ai_config', s);
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (this.settings.get(key) as T) : null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
  }
  async exportPackage(): Promise<ExportPackage> {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      backgrounds: [],
      characters: [],
      scenes: Array.from(this.scenes.values()),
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
    this.blobs.clear();
    this.stories.clear();
    this.books.clear();
    this.sources.clear();
    this.settings.clear();
  }
}

async function runTests() {
  console.log('🧪 Running Character Staging Architecture & Acceptance Tests (A-F)...\n');

  // 0. Core clamp & center-anchored coordinate resolution
  assert(clampStagePercentage(-10) === 0, 'Clamps legacy stage percentage below 0');
  assert(clampStagePercentage(125) === 100, 'Clamps legacy stage percentage above 100');
  assert(clampStageCoordinate(-25) === -25, 'Allows partial left off-canvas (-25%)');
  assert(clampStageCoordinate(125) === 125, 'Allows partial right off-canvas (125%)');
  assert(clampStageScale(1.304) === 1.3, 'Rounds scale cleanly to 2 decimals');
  assert(clampStageScale(3.0) === 1.8, 'Caps scale at 1.8');
  assert(clampStageScale(0.1) === 0.4, 'Floors scale at 0.4');

  // =========================================================================
  // TEST A — Independent Position and Scale (Zero Perspective/Y Scaling)
  // =========================================================================
  const dracoInitial: SceneCharacterPlacement = {
    characterId: 'draco',
    expression: 'neutral',
    position: 'custom',
    x: 20,
    y: 20,
    coordinateVersion: 2,
    scale: 1.0,
    flipped: false,
  };
  const moveHorizontal = { ...dracoInitial, x: 80, y: 20 };
  const moveVertical = { ...moveHorizontal, x: 80, y: 80 };
  const moveDiagonal = { ...dracoInitial, x: 85, y: 78 };

  const layoutInit = getCharacterStageLayout(dracoInitial);
  const layoutHoriz = getCharacterStageLayout(moveHorizontal);
  const layoutVert = getCharacterStageLayout(moveVertical);
  const layoutDiag = getCharacterStageLayout(moveDiagonal);

  assert(
    layoutInit.scale === 1.0 &&
      layoutHoriz.scale === 1.0 &&
      layoutVert.scale === 1.0 &&
      layoutDiag.scale === 1.0,
    'TEST A1: Moving horizontally, vertically, or diagonally NEVER alters scale (always 1.0)'
  );
  assert(
    layoutHoriz.transformStyle.left === '80%' &&
      layoutHoriz.transformStyle.top === '20%' &&
      layoutHoriz.transformStyle.transformOrigin === '50% 50%' &&
      layoutHoriz.transformStyle.transform === 'translate(-50%, -50%) scale(1)',
    'TEST A2: Horizontal move updates left% cleanly with fixed center origin & 1.0 scale'
  );
  assert(
    layoutDiag.transformStyle.left === '85%' &&
      layoutDiag.transformStyle.top === '78%' &&
      layoutDiag.transformStyle.transform === 'translate(-50%, -50%) scale(1)',
    'TEST A3: Diagonal move tracks exact (X, Y) independently of scale'
  );

  const manualResized = { ...moveDiagonal, scale: 1.2 };
  const layoutResized = getCharacterStageLayout(manualResized);
  assert(
    layoutResized.x === 85 &&
      layoutResized.y === 78 &&
      layoutResized.scale === 1.2 &&
      layoutResized.transformStyle.transform === 'translate(-50%, -50%) scale(1.2)',
    'TEST A4: Manual resize to 120% updates scale cleanly without shifting X (85%) or Y (78%)'
  );
  console.log('✓ TEST A Passed: Position (X, Y) and Scale are 100% independent.');

  // Shared fixtures for TEST B - TEST E
  const repo = new InMemoryAssetRepository();
  const dracoAsset: CharacterAsset = {
    id: 'draco',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: {},
    defaultExpression: 'neutral',
    defaultPosition: 'right',
    defaultScale: 1.35, // Intentionally non-1.0 legacy defaultScale to prove no double-multiplication
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const hermioneAsset: CharacterAsset = {
    id: 'hermione',
    name: 'Hermione Granger',
    aliases: ['Hermione'],
    expressions: {},
    defaultExpression: 'neutral',
    defaultPosition: 'left',
    defaultScale: 1.0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await repo.saveCharacter(dracoAsset);
  await repo.saveCharacter(hermioneAsset);

  const created = await BookManagerService.createOptionABook(
    {
      title: 'Hogwarts Staging Book',
      genre: 'Fantasy',
      universe: 'Harry Potter',
      description: 'Testing global character defaults and sparse scene overrides',
    },
    repo
  );
  let activeBook = created.book;
  const allChars = [dracoAsset, hermioneAsset];

  const sceneGreatHall: SceneConfig = {
    id: 'scene_great_hall',
    name: 'Great Hall',
    bookId: activeBook.id,
    backgroundId: 'great_hall',
    characters: [
      { characterId: 'draco', expression: 'neutral', position: 'center', isSpeaking: true },
    ],
    characterOverrides: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const sceneHogwartsExpress: SceneConfig = {
    id: 'scene_hogwarts_express',
    name: 'Hogwarts Express',
    bookId: activeBook.id,
    backgroundId: 'hogwarts_express',
    characters: [
      { characterId: 'draco', expression: 'neutral', position: 'center', isSpeaking: true },
    ],
    characterOverrides: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const sceneForbiddenForest: SceneConfig = {
    id: 'scene_forbidden_forest',
    name: 'Forbidden Forest',
    bookId: activeBook.id,
    backgroundId: 'forbidden_forest',
    characters: [
      { characterId: 'draco', expression: 'neutral', position: 'center', isSpeaking: false },
    ],
    characterOverrides: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await repo.saveScene(sceneGreatHall);
  await repo.saveScene(sceneHogwartsExpress);
  await repo.saveScene(sceneForbiddenForest);

  // =========================================================================
  // TEST B — Global Default Behavior Across Multiple Scenes
  // =========================================================================
  const globalSave = await persistGlobalCharacterStagingDefault(
    'draco',
    { x: 75, y: 70, scale: 1.0, flipped: false },
    activeBook,
    allChars,
    repo
  );
  activeBook = globalSave.updatedBook!;

  const ghResB = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: sceneGreatHall,
    allCharacters: allChars,
    activeBook,
  });
  const heResB = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: sceneHogwartsExpress,
    allCharacters: allChars,
    activeBook,
  });
  const ffResB = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: sceneForbiddenForest,
    allCharacters: allChars,
    activeBook,
  });

  assert(
    ghResB.config.x === 75 &&
      ghResB.config.y === 70 &&
      ghResB.config.scale === 1.0 &&
      !ghResB.hasSceneOverride &&
      heResB.config.x === 75 &&
      heResB.config.y === 70 &&
      heResB.config.scale === 1.0 &&
      !heResB.hasSceneOverride &&
      ffResB.config.x === 75 &&
      ffResB.config.y === 70 &&
      ffResB.config.scale === 1.0 &&
      !ffResB.hasSceneOverride,
    'TEST B: Global default (75%, 70%, 100%) applies across Great Hall, Hogwarts Express, and Forbidden Forest'
  );
  console.log('✓ TEST B Passed: Global default positioning applies across all non-overridden scenes.');

  // =========================================================================
  // TEST C — Sparse Scene Override Behavior + Revert / Clear
  // =========================================================================
  const ghOverrideSave = await persistSceneCharacterOverride(
    sceneGreatHall,
    'draco',
    { x: 30, y: 60, scale: 1.2 },
    activeBook,
    allChars,
    repo
  );
  const savedGreatHall = ghOverrideSave.savedScene;
  activeBook = ghOverrideSave.updatedBook!;

  const ghResC = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: await repo.getScene(savedGreatHall.id),
    allCharacters: allChars,
    activeBook,
  });
  const heResC = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: await repo.getScene(sceneHogwartsExpress.id),
    allCharacters: allChars,
    activeBook,
  });

  assert(
    ghResC.hasSceneOverride &&
      ghResC.config.x === 30 &&
      ghResC.config.y === 60 &&
      ghResC.config.scale === 1.2,
    'TEST C1: Great Hall override stores and resolves (30%, 60%, 120%)'
  );
  assert(
    !heResC.hasSceneOverride &&
      heResC.config.x === 75 &&
      heResC.config.y === 70 &&
      heResC.config.scale === 1.0,
    'TEST C2: Hogwarts Express remains untouched on Global Default (75%, 70%, 100%)'
  );

  // Also test Revert to Default and clearAllSceneOverrides cleanly on Forbidden Forest first
  const tempRevertScene = (
    await persistSceneCharacterOverride(
      sceneForbiddenForest,
      'draco',
      { x: 10, y: 45 },
      activeBook,
      allChars,
      repo
    )
  ).savedScene;
  const revertedFF = (
    await revertSceneCharacterToDefault(tempRevertScene, 'draco', activeBook, allChars, repo)
  ).savedScene;
  const ffRevertedRes = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: revertedFF,
    allCharacters: allChars,
    activeBook,
  });
  assert(
    !ffRevertedRes.hasSceneOverride && ffRevertedRes.config.x === 75 && ffRevertedRes.config.y === 70,
    'TEST C3: Revert to Default restores Global Default and clears override badge'
  );
  console.log('✓ TEST C Passed: Scene overrides stay isolated per scene & revert cleanly to Global Default.');

  // =========================================================================
  // TEST D — Global Update With Existing Override + Sparse Inheritance
  // =========================================================================
  // Create a partial override in Forbidden Forest overriding ONLY x: 18 (so y & scale stay inherited!)
  const ffPartialSave = await persistSceneCharacterOverride(
    revertedFF,
    'draco',
    { x: 18 },
    activeBook,
    allChars,
    repo
  );
  const savedFFPartial = ffPartialSave.savedScene;

  // Now update Global Default Y from 70% -> 55% (never touching scene overrides!)
  const globalUpdateY = await persistGlobalCharacterStagingDefault(
    'draco',
    { y: 55 },
    activeBook,
    allChars,
    repo
  );
  activeBook = globalUpdateY.updatedBook!;

  const ghAfterGlobalY = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: await repo.getScene(savedGreatHall.id),
    allCharacters: allChars,
    activeBook,
  });
  const heAfterGlobalY = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: await repo.getScene(sceneHogwartsExpress.id),
    allCharacters: allChars,
    activeBook,
  });
  const ffAfterGlobalY = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: await repo.getScene(savedFFPartial.id),
    allCharacters: allChars,
    activeBook,
  });

  assert(
    ghAfterGlobalY.hasSceneOverride &&
      ghAfterGlobalY.config.x === 30 &&
      ghAfterGlobalY.config.y === 60 &&
      ghAfterGlobalY.config.scale === 1.2,
    'TEST D1: Great Hall preserves its explicit override (30%, 60%, 120%) untouched when global Y updates'
  );
  assert(
    !heAfterGlobalY.hasSceneOverride &&
      heAfterGlobalY.config.x === 75 &&
      heAfterGlobalY.config.y === 55 &&
      heAfterGlobalY.config.scale === 1.0,
    'TEST D2: Hogwarts Express (no override) dynamically receives updated global Y (55%)'
  );
  assert(
    ffAfterGlobalY.hasSceneOverride &&
      ffAfterGlobalY.overriddenFields.length === 1 &&
      ffAfterGlobalY.overriddenFields[0] === 'x' &&
      ffAfterGlobalY.config.x === 18 &&
      ffAfterGlobalY.config.y === 55 &&
      ffAfterGlobalY.config.scale === 1.0,
    'TEST D3: Partial override (only X=18%) keeps X=18% while dynamically inheriting updated global Y=55%!'
  );
  console.log('✓ TEST D Passed: Global edits propagate to non-overridden fields while preserving scene overrides.');

  // =========================================================================
  // TEST E — StoryPlay Synchronization + Refresh + .novelcraft Export/Import
  // =========================================================================
  // 1) Runtime AI scene in Hogwarts Express (without explicit override) uses global default (75, 55, 1.0)
  const playExpressPlacements = resolveStagePlacementsForPlay({
    turnCharacters: [
      {
        characterId: 'Draco Malfoy', // alias / display name instead of slug to test canonical key matching
        expression: 'smirk',
        position: 'left', // AI fallback preset must NOT win over global default!
        isSpeaking: true,
      },
    ],
    authoritativeScene: await repo.getScene(sceneHogwartsExpress.id),
    allCharacters: allChars,
    activeBook,
    storyUpdatedAt: Date.now() + 5000,
    activeSpeaker: 'Draco Malfoy',
  });
  assert(
    playExpressPlacements[0].x === 75 &&
      playExpressPlacements[0].y === 55 &&
      playExpressPlacements[0].scale === 1.0 &&
      playExpressPlacements[0].expression === 'smirk',
    'TEST E1: StoryPlay renders Hogwarts Express using Global Default (75%, 55%, 100%) & preserves live AI expression'
  );

  // 2) StoryPlay in Great Hall uses exact scene override (30, 60, 1.2)
  const playGreatHallPlacements = resolveStagePlacementsForPlay({
    turnCharacters: [
      {
        characterId: 'draco',
        expression: 'angry',
        position: 'right',
        isSpeaking: true,
      },
    ],
    authoritativeScene: await repo.getScene(savedGreatHall.id),
    allCharacters: allChars,
    activeBook,
    storyUpdatedAt: Date.now() + 5000,
    activeSpeaker: 'Draco Malfoy',
  });
  assert(
    playGreatHallPlacements[0].x === 30 &&
      playGreatHallPlacements[0].y === 60 &&
      playGreatHallPlacements[0].scale === 1.2 &&
      playGreatHallPlacements[0].expression === 'angry',
    'TEST E2: StoryPlay renders Great Hall using exact Scene Override (30%, 60%, 120%) & live expression'
  );

  // 3) Unseen AI-generated scene (no SceneConfig saved yet e.g. King's Cross) still resolves Global Default!
  const playNewAiScene = resolveStagePlacementsForPlay({
    turnCharacters: [
      {
        characterId: 'draco',
        expression: 'uncertain',
        position: 'right',
        isSpeaking: true,
      },
    ],
    authoritativeScene: null,
    allCharacters: allChars,
    activeBook,
    activeSpeaker: 'Draco',
  });
  assert(
    playNewAiScene[0].x === 75 &&
      playNewAiScene[0].y === 55 &&
      playNewAiScene[0].scale === 1.0,
    'TEST E3: Newly generated AI locations without scene overrides automatically use Global Default'
  );

  // 4) Clear whole scene override -> Great Hall reverts immediately to Global Default
  const clearedGH = (
    await clearAllSceneOverrides(
      (await repo.getScene(savedGreatHall.id))!,
      activeBook,
      allChars,
      repo
    )
  ).savedScene;
  const playGHAfterClear = resolveStagePlacementsForPlay({
    turnCharacters: [
      { characterId: 'draco', expression: 'neutral', position: 'left', isSpeaking: true },
    ],
    authoritativeScene: clearedGH,
    allCharacters: allChars,
    activeBook,
  });
  assert(
    playGHAfterClear[0].x === 75 &&
      playGHAfterClear[0].y === 55 &&
      playGHAfterClear[0].scale === 1.0,
    'TEST E4: Remove Scene Override reverts Great Hall immediately in StoryPlay to Global Default (75%, 55%, 100%)'
  );

  // 5) Restore Great Hall override, export .novelcraft, import into new book, verify both defaults and overrides survive
  await persistSceneCharacterOverride(
    clearedGH,
    'draco',
    { x: 30, y: 60, scale: 1.2 },
    activeBook,
    allChars,
    repo
  );
  const pkg = await BookManagerService.exportBookPackage(activeBook.id, repo);
  const importedCopy = await BookManagerService.importBookPackage(pkg, true, repo);
  const importedScenes = filterScenesForBook(await repo.getScenes(), importedCopy.book);
  const importedGH = findAuthoritativeSceneForPlay(importedScenes, importedCopy.book, {
    backgroundId: 'great_hall',
  });
  const importedHE = findAuthoritativeSceneForPlay(importedScenes, importedCopy.book, {
    backgroundId: 'hogwarts_express',
  });

  const impGhRes = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: importedGH,
    allCharacters: await repo.getCharacters(),
    activeBook: importedCopy.book,
  });
  const impHeRes = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: importedHE,
    allCharacters: await repo.getCharacters(),
    activeBook: importedCopy.book,
  });
  assert(
    impGhRes.hasSceneOverride &&
      impGhRes.config.x === 30 &&
      impGhRes.config.y === 60 &&
      impGhRes.config.scale === 1.2 &&
      !impHeRes.hasSceneOverride &&
      impHeRes.config.x === 75 &&
      impHeRes.config.y === 55,
    'TEST E5: .novelcraft export & import preserves both Global Defaults and Sparse Scene Overrides cleanly'
  );
  console.log('✓ TEST E Passed: StoryPlay and Scene Editor stay 100% synchronized across AI turns and export/import.');

  // =========================================================================
  // TEST F — Dialogue Box Z-Index Hierarchy & Safe Idempotent Migration
  // =========================================================================
  const stageSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Stage/StageRenderer.tsx'),
    'utf-8'
  );
  const storyEngineSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
    'utf-8'
  );
  const sceneEditorSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SceneEditor/SceneEditor.tsx'),
    'utf-8'
  );
  const dialogueBoxSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Stage/StageDialogueBox.tsx'),
    'utf-8'
  );

  assert(
    stageSource.includes('isolate') &&
      stageSource.includes('zIndex: isSpeaking ? 20 + index : 10 + index') &&
      !stageSource.includes('charDef?.defaultScale') &&
      storyEngineSource.includes('relative z-0 isolate') &&
      storyEngineSource.includes('<StageDialogueBox') &&
      sceneEditorSource.includes('relative z-0 isolate') &&
      sceneEditorSource.includes('<StageDialogueBox') &&
      dialogueBoxSource.includes('md:right-4 z-50'),
    'TEST F1: Verified strict isolated stage (z-0 isolate), sprites (<30), shared StageDialogueBox (z-50), and zero defaultScale double-multiplication'
  );

  // Safe idempotent migration test for legacy pre-v2 book
  const migRepo = new InMemoryAssetRepository();
  await migRepo.saveCharacter({
    ...dracoAsset,
    id: 'draco',
  });
  const legacyBookCreated = await BookManagerService.createOptionABook(
    {
      title: 'Legacy Pre-V2 Book',
      genre: 'Fantasy',
      universe: 'Hogwarts',
      description: 'Legacy custom scene migration verification',
    },
    migRepo
  );
  await migRepo.saveScene({
    id: 'legacy_scene_1',
    name: 'Legacy Dorms',
    bookId: legacyBookCreated.book.id,
    backgroundId: 'bedroom_night',
    characters: [
      {
        characterId: 'draco',
        expression: 'concerned',
        position: 'custom',
        customX: 76,
        customY: 65,
        scale: 1.15,
        flipped: true,
        isSpeaking: true,
      },
    ],
    createdAt: 1000,
    updatedAt: 2000,
  });
  await migRepo.saveScene({
    id: 'legacy_scene_2',
    name: 'Legacy Great Hall',
    bookId: legacyBookCreated.book.id,
    backgroundId: 'great_hall',
    characters: [
      {
        characterId: 'draco',
        expression: 'smirk',
        position: 'custom',
        customX: 25,
        customY: 50,
        scale: 0.9,
        flipped: false,
        isSpeaking: false,
      },
    ],
    createdAt: 1000,
    updatedAt: 1500, // older than legacy_scene_1 -> scene_1 sets global default, scene_2 retained as override
  });

  const migResult1 = await migrateLegacyStagingData(migRepo);
  assert(
    migResult1.migratedBooks === 1 && migResult1.migratedScenes === 2,
    'TEST F2: Legacy migration upgrades unmigrated book and its 2 legacy scenes'
  );

  const migratedBook = await migRepo.getBook(legacyBookCreated.book.id);
  const migratedScene1 = await migRepo.getScene('legacy_scene_1');
  const migratedScene2 = await migRepo.getScene('legacy_scene_2');
  const expectedCoords1 = resolveCanvasCoordinates({
    position: 'custom',
    customX: 76,
    customY: 65,
  });
  const expectedCoords2 = resolveCanvasCoordinates({
    position: 'custom',
    customX: 25,
    customY: 50,
  });

  const migDefGlobal = getCharacterGlobalDefaultStaging('draco', undefined, [dracoAsset], migratedBook);
  assert(
    Math.abs(migDefGlobal.x - expectedCoords1.x) < 0.2 &&
      Math.abs(migDefGlobal.y - expectedCoords1.y) < 0.2 &&
      migDefGlobal.scale === 1.15 &&
      migDefGlobal.flipped === true,
    'TEST F3: Latest customized scene seeds book global default accurately'
  );
  assert(
    migratedScene1?.characters[0]?.expression === 'concerned' &&
      migratedScene2?.characters[0]?.expression === 'smirk',
    'TEST F4: Migration preserves existing character expressions/sprites untouched'
  );
  const migRes2 = resolveCharacterStaging({
    characterId: 'draco',
    authoritativeScene: migratedScene2,
    allCharacters: [dracoAsset],
    activeBook: migratedBook,
  });
  assert(
    migRes2.hasSceneOverride &&
      Math.abs(migRes2.config.x - expectedCoords2.x) < 0.2 &&
      migRes2.config.scale === 0.9,
    'TEST F5: Distinct legacy scene customization is preserved cleanly as sparse scene override'
  );

  const migResult2 = await migrateLegacyStagingData(migRepo);
  assert(
    migResult2.migratedBooks === 0 && migResult2.migratedScenes === 0,
    'TEST F6: Migration is strictly idempotent on repeat startup runs'
  );

  // Clean up test check for deleteSceneForBook compatibility
  const delBook = await deleteSceneForBook(migratedScene2!.id, migratedBook, migRepo);
  assert(delBook !== null && !delBook.sceneIds?.includes(migratedScene2!.id), 'Scene delete cleans book index');

  console.log('✓ TEST F Passed: Layering invariants and idempotent legacy migration verified.');
  console.log(`\n✅ All Character Staging Acceptance Tests (A-F) Passed! (Default Y: ${DEFAULT_CHARACTER_Y}%)`);
}

runTests();
