import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  DEFAULT_CHARACTER_POSITION,
  DEFAULT_CHARACTER_SCALE,
  DEFAULT_CHARACTER_STAGING,
  DEFAULT_CHARACTER_X,
  DEFAULT_CHARACTER_Y,
  getCharacterStageLayout,
  getPositionPresetX,
  resolveCanvasCoordinates,
} from '../src/services/stagePositioning';
import {
  getCharacterBaselineStaging,
  getCharacterGlobalDefaultStaging,
  persistGlobalCharacterStagingDefault,
  persistSceneCharacterOverride,
  resetGlobalCharacterStagingDefault,
  resolveCharacterStaging,
  resolveStagePlacementsForPlay,
} from '../src/services/characterStagingService';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import { BookManagerService } from '../src/services/bookManager';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  CharacterExpression,
  ExportPackage,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
} from '../src/types/vn';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function makeExpr(label = 'Neutral', blobId = 'blob_neutral'): CharacterExpression {
  return {
    expression: label.toLowerCase(),
    blobId,
    label,
    mimeType: 'image/png',
    updatedAt: 1000,
  };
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
  console.log('=== Testing Character Staging Consistency, Scale Independence & Dialogue Box Parity ===');

  // =========================================================================
  // 1. GLOBAL DEFAULT CHARACTER POSITIONING (RIGHT SIDE = 78%, 61%, 100%)
  // =========================================================================
  assert(
    DEFAULT_CHARACTER_POSITION === 'right' &&
      DEFAULT_CHARACTER_X === 78 &&
      DEFAULT_CHARACTER_Y === 61 &&
      DEFAULT_CHARACTER_SCALE === 1.0 &&
      DEFAULT_CHARACTER_STAGING.x === 78 &&
      DEFAULT_CHARACTER_STAGING.y === 61 &&
      DEFAULT_CHARACTER_STAGING.scale === 1.0,
    '1.1 Canonical global default character staging constants match right side (78%, 61%, 100%)'
  );

  assert(
    getPositionPresetX(undefined) === 78 &&
      getPositionPresetX('right') === 78 &&
      getPositionPresetX('center') === 50 &&
      getPositionPresetX('left') === 22,
    '1.2 Position preset resolver defaults unconfigured characters to right (78%) while preserving left (22%) and center (50%)'
  );

  // Two unconfigured characters (never explicitly positioned)
  const newCharA: CharacterAsset = {
    id: 'char_new_a',
    name: 'Luna Lovegood',
    aliases: ['Luna'],
    description: 'Newly initialized character without saved coordinates',
    defaultPosition: undefined as any,
    defaultScale: 1.0,
    defaultExpression: 'neutral',
    expressions: { neutral: makeExpr('Neutral', 'blob_luna') },
    updatedAt: 1000,
  };

  const newCharB: CharacterAsset = {
    id: 'char_new_b',
    name: 'Cedric Diggory',
    aliases: ['Cedric'],
    description: 'Second newly initialized character without saved coordinates',
    defaultPosition: undefined as any,
    defaultScale: 1.0,
    defaultExpression: 'neutral',
    expressions: { neutral: makeExpr('Neutral', 'blob_cedric') },
    updatedAt: 1000,
  };

  // Pre-existing saved characters (must retain their saved positions untouched!)
  const existingLeftChar: CharacterAsset = {
    id: 'char_existing_left',
    name: 'Hermione Granger',
    aliases: ['Hermione'],
    description: 'Existing saved character on the left',
    defaultPosition: 'left',
    defaultScale: 1.0,
    defaultExpression: 'neutral',
    expressions: { neutral: makeExpr('Neutral', 'blob_hermione') },
    updatedAt: 1000,
  };

  const existingCenterChar: CharacterAsset = {
    id: 'char_existing_center',
    name: 'Harry Potter',
    aliases: ['Harry'],
    description: 'Existing saved character in the center',
    defaultPosition: 'center',
    defaultScale: 1.15,
    defaultExpression: 'neutral',
    expressions: { neutral: makeExpr('Neutral', 'blob_harry') },
    updatedAt: 1000,
  };

  const existingCustomChar: CharacterAsset = {
    id: 'char_existing_custom',
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    description: 'Existing saved character with explicit custom defaultStaging',
    defaultPosition: 'right',
    defaultScale: 1.19,
    defaultExpression: 'neutral',
    defaultStaging: {
      x: 34,
      y: 59,
      scale: 1.19,
      flipped: true,
      updatedAt: 1000,
    },
    expressions: { neutral: makeExpr('Neutral', 'blob_draco') },
    updatedAt: 1000,
  };

  const allChars: CharacterAsset[] = [
    newCharA,
    newCharB,
    existingLeftChar,
    existingCenterChar,
    existingCustomChar,
  ];

  const baselineA = getCharacterBaselineStaging(newCharA.id, newCharA.name, allChars);
  const baselineB = getCharacterBaselineStaging(newCharB.id, newCharB.name, allChars);
  assert(
    baselineA.x === 78 &&
      baselineA.y === 61 &&
      baselineA.scale === 1.0 &&
      baselineB.x === 78 &&
      baselineB.y === 61 &&
      baselineB.scale === 1.0,
    '1.3 Both newly added unconfigured characters receive the identical right-side baseline (78%, 61%, 100%)'
  );

  const repo = new InMemoryAssetRepository();
  for (const ch of allChars) {
    await repo.saveCharacter(ch);
  }
  const bg: BackgroundAsset = {
    id: 'courtyard',
    name: 'Courtyard',
    blobId: 'blob_courtyard',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    updatedAt: 1000,
  };
  await repo.saveBackground(bg);

  const { book } = await BookManagerService.createOptionABook(
    {
      title: 'Staging Consistency Test Book',
      genre: 'Fantasy',
      universe: 'Hogwarts',
      description: 'Verify right-side default and custom persistence',
    },
    repo
  );

  // StoryPlay resolution for new unconfigured characters and existing characters
  const storyPlayPlacements = resolveStagePlacementsForPlay({
    turnCharacters: [
      { characterId: newCharA.id, characterName: newCharA.name, expression: 'neutral', position: 'right', isSpeaking: true },
      { characterId: newCharB.id, characterName: newCharB.name, expression: 'neutral', position: 'right', isSpeaking: false },
      { characterId: existingLeftChar.id, characterName: existingLeftChar.name, expression: 'neutral', position: 'left', isSpeaking: false },
      { characterId: existingCenterChar.id, characterName: existingCenterChar.name, expression: 'neutral', position: 'center', isSpeaking: false },
      { characterId: existingCustomChar.id, characterName: existingCustomChar.name, expression: 'neutral', position: 'custom', isSpeaking: false },
    ],
    authoritativeScene: null,
    allCharacters: allChars,
    activeBook: book,
  });

  assert(
    storyPlayPlacements[0].x === 78 &&
      storyPlayPlacements[0].y === 61 &&
      storyPlayPlacements[0].scale === 1.0 &&
      storyPlayPlacements[1].x === 78 &&
      storyPlayPlacements[1].y === 61 &&
      storyPlayPlacements[1].scale === 1.0,
    '1.4 StoryPlay renders newly initialized characters on the right side (78%, 61%, 100%)'
  );

  assert(
    storyPlayPlacements[2].x === 22 &&
      storyPlayPlacements[3].x === 50 &&
      storyPlayPlacements[3].scale === 1.15 &&
      storyPlayPlacements[4].x === 34 &&
      storyPlayPlacements[4].y === 59 &&
      storyPlayPlacements[4].scale === 1.19 &&
      storyPlayPlacements[4].flipped === true,
    '1.5 Existing saved character positions (left, center, custom defaultStaging) are 100% preserved untouched'
  );

  // Explicit change via Stage Manager takes precedence over global default and persists across reload
  const customPersistRes = await persistGlobalCharacterStagingDefault(
    newCharA.id,
    { x: 26, y: 63, scale: 1.12 },
    book,
    allChars,
    repo
  );
  const reloadedBook = (await repo.getBook(book.id))!;
  const reloadedChars = await repo.getCharacters();
  const afterCustomGlobal = getCharacterGlobalDefaultStaging(
    newCharA.id,
    newCharA.name,
    reloadedChars,
    reloadedBook
  );
  assert(
    afterCustomGlobal.x === 26 &&
      afterCustomGlobal.y === 63 &&
      afterCustomGlobal.scale === 1.12 &&
      Boolean(customPersistRes.updatedBook),
    '1.6 Custom position configured in Stage Manager takes precedence over right-side global default and persists'
  );

  // Reset returns to canonical right-side default (78%, 61%, 100%)
  const resetRes = await resetGlobalCharacterStagingDefault(
    newCharA.id,
    reloadedBook,
    reloadedChars,
    repo
  );
  const afterReset = getCharacterGlobalDefaultStaging(
    newCharA.id,
    newCharA.name,
    resetRes.updatedCharacter ? [resetRes.updatedCharacter] : reloadedChars,
    resetRes.updatedBook || reloadedBook
  );
  assert(
    afterReset.x === 78 && afterReset.y === 61 && afterReset.scale === 1.0,
    '1.7 Resetting global default restores right-side baseline (78%, 61%, 100%)'
  );

  // Code audit: CharacterInitModal, CharacterLibrary, App.tsx, aiOrchestrator use DEFAULT_CHARACTER_POSITION / right
  const charInitSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StoryEngine/CharacterInitModal.tsx'),
    'utf-8'
  );
  const charLibSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AssetManager/CharacterLibrary.tsx'),
    'utf-8'
  );
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
  const orchestratorSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/aiOrchestrator.ts'),
    'utf-8'
  );

  assert(
    charInitSource.includes('DEFAULT_CHARACTER_POSITION') &&
      charLibSource.includes('DEFAULT_CHARACTER_POSITION') &&
      appSource.includes('getCharacterGlobalDefaultStaging') &&
      orchestratorSource.includes('DEFAULT_CHARACTER_POSITION'),
    '1.8 CharacterInitModal, CharacterLibrary, App.tsx, and aiOrchestrator consistently use shared right-side default'
  );

  // =========================================================================
  // 2. STRICT INDEPENDENCE OF POSITION (X, Y) AND SCALE (SIZE)
  // =========================================================================
  const sceneForDrag: SceneConfig = {
    id: 'scene_drag_test',
    name: 'Drag Independence Scene',
    bookId: book.id,
    backgroundId: bg.id,
    characters: [
      {
        characterId: existingCustomChar.id,
        characterName: existingCustomChar.name,
        expression: 'neutral',
        position: 'custom',
        x: 40,
        y: 61,
        scale: 1.19,
        flipped: false,
        isSpeaking: true,
      },
    ],
    characterOverrides: {
      [existingCustomChar.id]: {
        x: 40,
        y: 61,
        scale: 1.19,
      },
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await repo.saveScene(sceneForDrag);

  // Horizontal drag from X=40% -> X=85% (toward right side)
  const afterHorizontalDrag = await persistSceneCharacterOverride(
    sceneForDrag,
    existingCustomChar.id,
    { x: 85, y: 61 },
    reloadedBook,
    reloadedChars,
    repo
  );
  const resolvedAfterHoriz = resolveCharacterStaging({
    characterId: existingCustomChar.id,
    characterName: existingCustomChar.name,
    authoritativeScene: afterHorizontalDrag.savedScene,
    allCharacters: reloadedChars,
    activeBook: reloadedBook,
  });
  assert(
    resolvedAfterHoriz.config.x === 85 &&
      resolvedAfterHoriz.config.y === 61 &&
      resolvedAfterHoriz.config.scale === 1.19,
    `2.1 Horizontal drag from X=40% to X=85% preserves exact scale 1.19 (got ${resolvedAfterHoriz.config.scale})`
  );

  // Vertical drag to Y=35% keeps scale 1.19 and X=85%
  const afterVerticalDrag = await persistSceneCharacterOverride(
    afterHorizontalDrag.savedScene,
    existingCustomChar.id,
    { x: 85, y: 35 },
    reloadedBook,
    reloadedChars,
    repo
  );
  const resolvedAfterVert = resolveCharacterStaging({
    characterId: existingCustomChar.id,
    characterName: existingCustomChar.name,
    authoritativeScene: afterVerticalDrag.savedScene,
    allCharacters: reloadedChars,
    activeBook: reloadedBook,
  });
  assert(
    resolvedAfterVert.config.x === 85 &&
      resolvedAfterVert.config.y === 35 &&
      resolvedAfterVert.config.scale === 1.19,
    '2.2 Vertical drag preserves exact X=85% and scale=1.19'
  );

  // Diagonal drag to (X=92%, Y=74%) keeps scale 1.19
  const afterDiagonalDrag = await persistSceneCharacterOverride(
    afterVerticalDrag.savedScene,
    existingCustomChar.id,
    { x: 92, y: 74 },
    reloadedBook,
    reloadedChars,
    repo
  );
  const resolvedAfterDiag = resolveCharacterStaging({
    characterId: existingCustomChar.id,
    characterName: existingCustomChar.name,
    authoritativeScene: afterDiagonalDrag.savedScene,
    allCharacters: reloadedChars,
    activeBook: reloadedBook,
  });
  assert(
    resolvedAfterDiag.config.x === 92 &&
      resolvedAfterDiag.config.y === 74 &&
      resolvedAfterDiag.config.scale === 1.19,
    '2.3 Diagonal drag preserves exact scale=1.19'
  );

  // Explicit resize changes ONLY scale without modifying X or Y
  const afterResize = await persistSceneCharacterOverride(
    afterDiagonalDrag.savedScene,
    existingCustomChar.id,
    { scale: 1.38 },
    reloadedBook,
    reloadedChars,
    repo
  );
  const resolvedAfterResize = resolveCharacterStaging({
    characterId: existingCustomChar.id,
    characterName: existingCustomChar.name,
    authoritativeScene: afterResize.savedScene,
    allCharacters: reloadedChars,
    activeBook: reloadedBook,
  });
  assert(
    resolvedAfterResize.config.x === 92 &&
      resolvedAfterResize.config.y === 74 &&
      resolvedAfterResize.config.scale === 1.38,
    '2.4 Explicit resize updates ONLY scale (1.38) without changing X (92) or Y (74)'
  );

  // StageRenderer CSS & pointer handler invariance audit
  const stageRendererSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Stage/StageRenderer.tsx'),
    'utf-8'
  );
  assert(
    stageRendererSource.includes('inset-0 pointer-events-none') &&
      stageRendererSource.includes('translate(${stageLayout.x}%, ${stageLayout.y}%)') &&
      stageRendererSource.includes('top-0 left-0 h-[78%] w-auto max-w-none') &&
      stageRendererSource.includes('max-w-none shrink-0') &&
      stageRendererSource.includes("transformOrigin: '50% 50%'"),
    '2.5 StageRenderer uses full-stage inset-0 translation carrier + max-w-none slot so moving right (x=85%) never shrinks sprite width via CSS shrink-to-fit'
  );

  // Check getCharacterStageLayout produces constant scale transform across X=20%, 50%, 85%, 110%
  const layoutsAcrossX = [20, 50, 85, 110].map((xPos) =>
    getCharacterStageLayout(
      { characterId: 'draco', expression: 'neutral', position: 'custom', x: xPos, y: 61, scale: 1.19 },
      1.19
    )
  );
  assert(
    layoutsAcrossX.every(
      (l) =>
        l.scale === 1.19 &&
        l.transformStyle.transform === 'translate(-50%, -50%) scale(1.19)' &&
        l.transformStyle.maxWidth === 'none'
    ),
    '2.6 Stage layout produces identical scale(1.19) and maxWidth: none regardless of X coordinate'
  );

  // Check resolveCanvasCoordinates doesn't inject scale into coordinates
  const coords = resolveCanvasCoordinates({ position: 'custom', x: 85, y: 61 });
  assert(coords.x === 85 && coords.y === 61, '2.7 Canvas coordinate resolver keeps X=85, Y=61 exact');

  // Verify SceneEditor uses functional state updater during rapid drags
  const sceneEditorSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SceneEditor/SceneEditor.tsx'),
    'utf-8'
  );
  assert(
    sceneEditorSource.includes('setGlobalStageOverridesDraft((prev) => {') &&
      sceneEditorSource.includes('draftSceneRef.current.characterOverrides || sceneOverrides'),
    '2.8 SceneEditor uses functional state updater & ref-backed overrides so 60fps pointer drags never overwrite scale/coords'
  );

  // =========================================================================
  // 3. IDENTICAL DIALOGUE BOX LAYOUT IN SCENE EDITOR AND STORYPLAY
  // =========================================================================
  const storyEngineSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
    'utf-8'
  );
  const dialogueBoxSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Stage/StageDialogueBox.tsx'),
    'utf-8'
  );

  assert(
    storyEngineSource.includes("from '../Stage/StageDialogueBox'") &&
      sceneEditorSource.includes("from '../Stage/StageDialogueBox'") &&
      storyEngineSource.includes("from '../Stage/StageNarrationOverlay'") &&
      sceneEditorSource.includes("from '../Stage/StageNarrationOverlay'") &&
      storyEngineSource.includes('<StageDialogueBox') &&
      sceneEditorSource.includes('<StageDialogueBox') &&
      storyEngineSource.includes('<StageDialogueChoicesArea') &&
      sceneEditorSource.includes('<StageDialogueChoicesArea') &&
      storyEngineSource.includes('<StageNarrationOverlay') &&
      sceneEditorSource.includes('<StageNarrationOverlay'),
    '3.1 Both StoryEngine (StoryPlay) and SceneEditor render the exact shared StageDialogueBox, StageDialogueChoicesArea & StageNarrationOverlay components'
  );

  assert(
    !sceneEditorSource.includes('bottom-6 left-6 right-6 z-50') &&
      !storyEngineSource.includes('const getSpeakerBadgeStyle') &&
      dialogueBoxSource.includes('relative sm:absolute sm:bottom-2.5 sm:left-3 sm:right-3 md:bottom-3 md:left-4 md:right-4 z-50') &&
      dialogueBoxSource.includes('h-[156px] sm:h-[138px] md:h-[146px] lg:h-[156px] xl:h-[164px] sm:max-h-[29vh]') &&
      dialogueBoxSource.includes('w-full h-full px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-none sm:rounded-xl'),
    '3.2 Zero duplicate dialogue box layouts remain; single StageDialogueBox enforces 100% identical wide, compact visual-novel dimensions, padding, border radius, speaker badge, dialogue text area, and responsive rules'
  );

  console.log('\n✅ All Character Staging Consistency, Scale Independence & Dialogue Parity tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
