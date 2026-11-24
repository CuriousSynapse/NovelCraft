import {
  exportFullWorkspaceBackup,
  validateAndPreviewWorkspaceBackup,
  restoreFullWorkspaceBackup,
  getLastWorkspaceBackupMetadata,
  readBlobLines,
  WORKSPACE_BACKUP_FORMAT,
  WORKSPACE_BACKUP_VERSION,
  LocalStorageLike,
} from '../src/services/workspaceBackupService';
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
import { FISH_AUDIO_SETTINGS_STORAGE_KEY } from '../src/config/characterVoices';
import { PLAYER_PROFILE_STORAGE_KEY_PREFIX } from '../src/services/playerCharacterProfileService';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

async function assertRejects(fn: () => Promise<any>, messageContains: string, label: string): Promise<void> {
  let rejected = false;
  try {
    await fn();
  } catch (err: any) {
    rejected = true;
    const msg = String(err?.message || err);
    assert(
      msg.toLowerCase().includes(messageContains.toLowerCase()),
      `${label}: expected error containing "${messageContains}", got "${msg}"`
    );
  }
  assert(rejected, `${label}: expected promise to reject`);
}

function makeFakeImageBlob(tag: string, mimeType = 'image/png'): Blob {
  // Deterministic non-empty binary payload with PNG-like header bytes + unique tag
  const encoder = new TextEncoder();
  const payload = encoder.encode(`PNG_MOCK_HDR:${tag}:${'A'.repeat(64)}`);
  return new Blob([payload], { type: mimeType });
}

async function blobBytesEqual(a: Blob | null, b: Blob | null): Promise<boolean> {
  if (!a || !b) return false;
  if (a.type !== b.type) return false;
  const bufA = new Uint8Array(await a.arrayBuffer());
  const bufB = new Uint8Array(await b.arrayBuffer());
  if (bufA.byteLength !== bufB.byteLength) return false;
  for (let i = 0; i < bufA.byteLength; i++) {
    if (bufA[i] !== bufB[i]) return false;
  }
  return true;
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
  private backgrounds = new Map<string, BackgroundAsset>();
  private characters = new Map<string, CharacterAsset>();
  private scenes = new Map<string, SceneConfig>();
  private blobs = new Map<string, Blob>();
  private stories = new Map<string, ImportedStoryRecord>();
  private sources = new Map<string, ImportedSourceRecord>();
  private books = new Map<string, BookRecord>();
  private settings = new Map<string, any>();

  async getBackgrounds() {
    return Array.from(this.backgrounds.values()).map((x) => structuredClone(x));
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
    return Array.from(this.characters.values()).map((x) => structuredClone(x));
  }
  async getCharacter(id: string) {
    const ch = this.characters.get(id);
    return ch ? structuredClone(ch) : null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, structuredClone(char));
  }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const ch = this.characters.get(charId);
    if (ch) {
      const blobId = `blob_${charId}_${slug}`;
      this.blobs.set(blobId, blob);
      ch.expressions[slug] = {
        expression: slug,
        label,
        blobId,
        mimeType: blob.type || 'image/png',
        updatedAt: Date.now(),
      };
    }
  }
  async deleteCharacterExpression(charId: string, slug: string) {
    const ch = this.characters.get(charId);
    if (ch) delete ch.expressions[slug];
  }
  async deleteCharacter(id: string) {
    this.characters.delete(id);
  }

  async getBlob(id: string) {
    return this.blobs.get(id) || null;
  }
  async getBlobUrl(id: string) {
    return this.blobs.has(id) ? `blob:mem/${id}` : null;
  }
  async saveBlob(id: string, blob: Blob) {
    this.blobs.set(id, blob);
  }
  async deleteBlob(id: string) {
    this.blobs.delete(id);
  }
  async getAllBlobIds() {
    return Array.from(this.blobs.keys());
  }

  async getScenes() {
    return Array.from(this.scenes.values()).map((x) => structuredClone(x));
  }
  async getScene(id: string) {
    const sc = this.scenes.get(id);
    return sc ? structuredClone(sc) : null;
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
    const st = this.stories.get(id);
    return st ? structuredClone(st) : null;
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, structuredClone(story));
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }
  async getActiveStoryId() {
    return this.getSetting<string>('active_story_id');
  }
  async setActiveStoryId(id: string | null) {
    if (id) await this.saveSetting('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }

  async getImportedSources(bookId?: string) {
    let list = Array.from(this.sources.values()).map((x) => structuredClone(x));
    if (bookId) list = list.filter((s) => s.bookId === bookId);
    list.sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));
    return list;
  }
  async getImportedSource(id: string) {
    const src = this.sources.get(id);
    return src ? structuredClone(src) : null;
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, structuredClone(source));
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'mem_backup' };
  }

  async getBooks() {
    const list = Array.from(this.books.values()).map((x) => structuredClone(x));
    list.sort((a, b) => (b.lastPlayedAt || b.updatedAt || 0) - (a.lastPlayedAt || a.updatedAt || 0));
    return list;
  }
  async getBook(id: string) {
    const bk = this.books.get(id);
    return bk ? structuredClone(bk) : null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, structuredClone(book));
  }
  async deleteBook(id: string) {
    this.books.delete(id);
    const active = await this.getActiveBookId();
    if (active === id) await this.setActiveBookId(null);
  }
  async getActiveBookId() {
    return this.getSetting<string>('active_book_id');
  }
  async setActiveBookId(id: string | null) {
    if (id) await this.saveSetting('active_book_id', id);
    else this.settings.delete('active_book_id');
  }
  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: this.stories.size, backupKey: 'backup_pre_book_migration' };
  }
  async getPreMigrationBackup() {
    return this.getSetting('backup_pre_book_migration');
  }
  async migrateExistingStoryToBook1() {
    return null;
  }

  async getAiSettings() {
    return this.getSetting<AiProviderConfig>('ai_config');
  }
  async saveAiSettings(settings: AiProviderConfig) {
    await this.saveSetting('ai_config', settings);
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (structuredClone(this.settings.get(key)) as T) : null;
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

  async replaceWorkspaceStores(data: {
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    scenes: SceneConfig[];
    imported_stories: ImportedStoryRecord[];
    imported_sources: ImportedSourceRecord[];
    books: BookRecord[];
    settings: Array<{ key: string; value: any }>;
    blobs?: Array<{ id: string; blob: Blob }>;
  }) {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.stories.clear();
    this.sources.clear();
    this.books.clear();
    this.settings.clear();
    this.blobs.clear();

    for (const bg of data.backgrounds) this.backgrounds.set(bg.id, structuredClone(bg));
    for (const ch of data.characters) this.characters.set(ch.id, structuredClone(ch));
    for (const sc of data.scenes) this.scenes.set(sc.id, structuredClone(sc));
    for (const st of data.imported_stories) this.stories.set(st.id, structuredClone(st));
    for (const src of data.imported_sources) this.sources.set(src.id, structuredClone(src));
    for (const bk of data.books) this.books.set(bk.id, structuredClone(bk));
    for (const s of data.settings) this.settings.set(s.key, structuredClone(s.value));
    for (const b of data.blobs || []) this.blobs.set(b.id, b.blob);
  }

  async exportPackage(): Promise<ExportPackage> {
    return {
      version: 2,
      exportedAt: new Date().toISOString(),
      backgrounds: [],
      characters: [],
      scenes: await this.getScenes(),
    };
  }
  async importPackage(): Promise<{ importedBgs: number; importedChars: number; importedScenes: number }> {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 1024, quotaBytes: 1024 * 1024, percent: 0.1 };
  }
  async clearAll() {
    await this.replaceWorkspaceStores({
      backgrounds: [],
      characters: [],
      scenes: [],
      imported_stories: [],
      imported_sources: [],
      books: [],
      settings: [],
      blobs: [],
    });
  }
}

async function seedRichSourceWorkspace(
  repo: InMemoryAssetRepository,
  storage: InMemoryLocalStorage
) {
  const now = 1_760_000_000_000;

  // Blobs
  const bgSharedBlob = makeFakeImageBlob('shared_hogwarts_hall');
  const bgPrivateBlob = makeFakeImageBlob('private_cyberpunk_alley', 'image/webp');
  const dracoNeutralBlob = makeFakeImageBlob('draco_neutral');
  const dracoYear4Blob = makeFakeImageBlob('draco_y4_cloak');
  const dracoHistBlob = makeFakeImageBlob('draco_y1_archive');
  const novaNeutralBlob = makeFakeImageBlob('nova_neutral');

  await repo.saveBlob('blob_bg_shared_hall', bgSharedBlob);
  await repo.saveBlob('blob_bg_private_alley', bgPrivateBlob);
  await repo.saveBlob('blob_draco_neutral', dracoNeutralBlob);
  await repo.saveBlob('blob_draco_y4_neutral', dracoYear4Blob);
  await repo.saveBlob('blob_draco_y1_hist', dracoHistBlob);
  await repo.saveBlob('blob_nova_neutral', novaNeutralBlob);

  // Backgrounds: 1 shared, 1 book-private
  const sharedBg: BackgroundAsset = {
    id: 'great_hall',
    name: 'Great Hall',
    aliases: ['Hogwarts Hall'],
    blobId: 'blob_bg_shared_hall',
    description: 'Candlelit castle dining hall',
    tags: ['shared', 'hogwarts'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 40 },
    zoom: 1.15,
    mimeType: 'image/png',
    fileSize: bgSharedBlob.size,
    isShared: true,
    updatedAt: now,
  };
  const privateBg: BackgroundAsset = {
    id: 'neon_alley',
    name: 'Neon Rain Alley',
    aliases: ['Sector 9'],
    blobId: 'blob_bg_private_alley',
    tags: ['cyberpunk', 'night'],
    scaleMode: 'cover',
    focalPoint: { x: 45, y: 55 },
    zoom: 1.0,
    mimeType: 'image/webp',
    fileSize: bgPrivateBlob.size,
    bookId: 'book_cyber',
    isShared: false,
    updatedAt: now,
  };
  await repo.saveBackground(sharedBg);
  await repo.saveBackground(privateBg);

  // Characters: 1 shared with ageAppearances + outfits + appearanceHistory + defaultStaging, 1 private
  const sharedChar: CharacterAsset = {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'blob_draco_neutral',
        mimeType: 'image/png',
        updatedAt: now,
      },
    },
    defaultExpression: 'neutral',
    defaultScale: 1.12,
    defaultPosition: 'right',
    defaultStaging: {
      x: 78,
      y: 52,
      scale: 1.12,
      flipped: true,
      expression: 'neutral',
      updatedAt: now,
    },
    isShared: true,
    currentAge: 14,
    currentAppearanceAge: 14,
    ageProgressionPolicy: 'require_new',
    ageAppearances: {
      '14': {
        age: 14,
        label: 'Fourth Year',
        expressions: {
          neutral: {
            expression: 'neutral',
            label: 'Neutral',
            blobId: 'blob_draco_y4_neutral',
            mimeType: 'image/png',
            updatedAt: now,
          },
        },
        defaultExpression: 'neutral',
        activeOutfitId: 'winter_cloak',
        outfits: {
          winter_cloak: {
            id: 'winter_cloak',
            name: 'Winter Cloak',
            expressions: {
              neutral: {
                expression: 'neutral',
                label: 'Cloaked',
                blobId: 'blob_draco_y4_neutral',
                mimeType: 'image/png',
                updatedAt: now,
              },
            },
            defaultExpression: 'neutral',
            updatedAt: now,
          },
        },
        createdAt: now,
        updatedAt: now,
      },
    },
    appearanceHistory: [
      {
        id: 'hist_draco_11',
        age: 11,
        label: 'First Year',
        expressionsSnapshot: {
          neutral: {
            expression: 'neutral',
            label: 'Young Draco',
            blobId: 'blob_draco_y1_hist',
            mimeType: 'image/png',
            updatedAt: now - 5000,
          },
        },
        defaultExpression: 'neutral',
        archivedAt: now - 1000,
        reason: 'aged_up',
      },
    ],
    updatedAt: now,
  };

  const privateChar: CharacterAsset = {
    id: 'nova_kestrel',
    name: 'Nova Kestrel',
    aliases: ['Nova'],
    bookId: 'book_cyber',
    isShared: false,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Focused',
        blobId: 'blob_nova_neutral',
        mimeType: 'image/png',
        updatedAt: now,
      },
    },
    defaultExpression: 'neutral',
    defaultScale: 0.95,
    defaultPosition: 'left',
    defaultStaging: {
      x: 24,
      y: 50,
      scale: 0.95,
      flipped: false,
      expression: 'neutral',
    },
    updatedAt: now,
  };
  await repo.saveCharacter(sharedChar);
  await repo.saveCharacter(privateChar);

  // Scenes with custom placements & characterOverrides
  const scene1: SceneConfig = {
    id: 'scene_hall_meeting',
    name: 'Great Hall Confrontation',
    bookId: 'book_wizard',
    backgroundId: 'great_hall',
    lighting: 'dim',
    characters: [
      {
        characterId: 'draco_malfoy',
        expression: 'neutral',
        position: 'custom',
        x: 74,
        y: 48,
        scale: 1.18,
        flipped: true,
        isSpeaking: true,
      },
    ],
    characterOverrides: {
      draco_malfoy: { x: 74, y: 48, scale: 1.18, flipped: true },
    },
    createdAt: now,
    updatedAt: now,
  };
  const scene2: SceneConfig = {
    id: 'scene_cyber_drop',
    name: 'Sector 9 Data Drop',
    bookId: 'book_cyber',
    backgroundId: 'neon_alley',
    lighting: 'night',
    characters: [
      {
        characterId: 'nova_kestrel',
        expression: 'neutral',
        position: 'custom',
        x: 31,
        y: 53,
        scale: 1.05,
        flipped: false,
        isSpeaking: false,
      },
    ],
    characterOverrides: {
      nova_kestrel: { x: 31, y: 53, scale: 1.05 },
    },
    createdAt: now,
    updatedAt: now,
  };
  await repo.saveScene(scene1);
  await repo.saveScene(scene2);

  // Stories (conversation history, choices, Story Bible, Game Bible, continuationPoint)
  const story1: ImportedStoryRecord = {
    id: 'story_wizard_main',
    title: 'Silver & Shadows',
    createdAt: now,
    updatedAt: now,
    transcriptFileName: 'wizard_log.json',
    originalTranscriptJson: '[]',
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Narrator',
        content: 'Candles drifted beneath the enchanted ceiling.',
        classification: 'narration',
        sourceId: 'src_wizard_1',
      },
      {
        id: 'm2',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'You are late to the Great Hall.',
        classification: 'dialogue',
        choices: [
          { id: 'c1', text: 'Ignore his taunt and sit down.' },
          { id: 'c2', text: 'Ask why he waited.' },
        ],
      },
    ],
    hasStoryBible: true,
    storyBiblePolicy: 'required',
    storyBibleFileName: 'canon_rules.txt',
    originalStoryBibleText: 'Magic obeys ancient pact rules.',
    editedStoryBibleText: 'Magic obeys ancient pact rules. Edited canon line.',
    storyBibleUpdatedAt: now,
    editableSummary: 'Year 4 autumn term begins with tension in the Great Hall.',
    extractedContinuityRules: ['Rule 1: Draco wears his winter cloak in October.'],
    extractedCharacterProfiles: [
      { name: 'Draco Malfoy', role: 'Rival', facts: ['Slytherin prefect'] },
    ],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],
    importedSourceIds: ['src_wizard_1'],
    continuationPoint: {
      sceneId: 'scene_hall_meeting',
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'You are late to the Great Hall.',
      narration: 'Candles drifted beneath the enchanted ceiling.',
      backgroundId: 'great_hall',
      lighting: 'dim',
      characters: [
        {
          characterId: 'draco_malfoy',
          expression: 'neutral',
          position: 'custom',
          customX: 74,
          customY: 48,
          scale: 1.18,
          flipped: true,
          isSpeaking: true,
        },
      ],
      choices: [
        { id: 'c1', text: 'Ignore his taunt and sit down.' },
        { id: 'c2', text: 'Ask why he waited.' },
      ],
    },
  };

  const story2: ImportedStoryRecord = {
    id: 'story_cyber_main',
    title: 'Neon Ledger',
    createdAt: now,
    updatedAt: now,
    transcriptFileName: '',
    originalTranscriptJson: '',
    parsedMessages: [
      {
        id: 'cm1',
        role: 'user',
        speaker: 'Player',
        content: 'Jack into the Sector 9 relay.',
        classification: 'action',
      },
      {
        id: 'cm2',
        role: 'assistant',
        speaker: 'Nova Kestrel',
        content: 'Keep your signal scrambled, runner.',
        classification: 'dialogue',
      },
    ],
    hasStoryBible: false,
    storyBiblePolicy: 'none',
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    hasGameBible: true,
    gameBibleFileName: 'cyber_rules.txt',
    gameBibleText: 'Track Heat Level (0-100) and Creds.',
    gameBibleConfig: {
      rawText: 'Track Heat Level (0-100) and Creds.',
      title: 'Neon Ledger RPG Rules',
      hasCharacterCreation: true,
      requiredAttributes: ['Handle', 'Specialty'],
      operationalRules: ['Never drop Heat below 0'],
    },
    editableSummary: 'An undercover infiltration in Sector 9.',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Nova Kestrel'],
    potentialConflicts: [],
    importedSourceIds: ['src_cyber_1'],
    continuationPoint: {
      sceneId: 'scene_cyber_drop',
      lastSpeaker: 'Nova Kestrel',
      lastDialogue: 'Keep your signal scrambled, runner.',
      backgroundId: 'neon_alley',
      lighting: 'night',
      characters: [
        {
          characterId: 'nova_kestrel',
          expression: 'neutral',
          position: 'custom',
          customX: 31,
          customY: 53,
          scale: 1.05,
          isSpeaking: true,
        },
      ],
    },
  };
  await repo.saveImportedStory(story1);
  await repo.saveImportedStory(story2);

  // Imported Sources
  await repo.saveImportedSource({
    id: 'src_wizard_1',
    bookId: 'book_wizard',
    fileName: 'wizard_log.json',
    importedAt: now,
    sourceType: 'transcript',
    rawContent: '{"messages":[]}',
    messageCount: 1,
    isIncorporated: true,
    importedMessageIds: ['m1'],
  });
  await repo.saveImportedSource({
    id: 'src_cyber_1',
    bookId: 'book_cyber',
    fileName: 'cyber_notes.txt',
    importedAt: now,
    sourceType: 'story_bible',
    rawContent: 'Cyberpunk lore notes.',
    messageCount: 0,
    isIncorporated: true,
    importedMessageIds: [],
  });

  // Books
  const book1: BookRecord = {
    id: 'book_wizard',
    title: 'Silver & Shadows',
    description: 'Fourth year magic mystery',
    genre: 'Fantasy',
    universe: 'Hogwarts AU',
    status: 'in_progress',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now + 500,
    activeStoryId: 'story_wizard_main',
    storyId: 'story_wizard_main',
    hasStoryBible: true,
    storyBiblePolicy: 'required',
    characterIds: ['draco_malfoy'],
    backgroundIds: ['great_hall'],
    sceneIds: ['scene_hall_meeting'],
    lastEditedSceneId: 'scene_hall_meeting',
    characterStagingDefaults: {
      draco_malfoy: { x: 78, y: 52, scale: 1.12, flipped: true, expression: 'neutral' },
    },
    storyTimeline: {
      enabled: true,
      unitLabel: 'Year',
      currentYearLabel: 'Year 4',
      currentStoryYear: 4,
      appliedEvents: [],
    },
    aiConfiguration: {
      provider: 'deepseek',
      deepseekModel: 'deepseek-reasoner',
      deepseekApiKey: 'sk-SECRET-BOOK-DEEPSEEK-KEY-999',
      fishAudioApiKey: 'fish-SECRET-BOOK-KEY-888',
      thinkingMode: true,
    },
  };

  const book2: BookRecord = {
    id: 'book_cyber',
    title: 'Neon Ledger',
    description: 'Rain-soaked cyber thriller',
    genre: 'Sci-Fi',
    universe: 'Original',
    status: 'in_progress',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now + 100,
    activeStoryId: 'story_cyber_main',
    storyId: 'story_cyber_main',
    hasStoryBible: false,
    storyBiblePolicy: 'none',
    hasGameBible: true,
    gameBibleText: 'Track Heat Level (0-100) and Creds.',
    characterIds: ['nova_kestrel'],
    backgroundIds: ['neon_alley'],
    sceneIds: ['scene_cyber_drop'],
    lastEditedSceneId: 'scene_cyber_drop',
    characterStagingDefaults: {
      nova_kestrel: { x: 24, y: 50, scale: 0.95, flipped: false, expression: 'neutral' },
    },
    playerCharacterProfile: {
      name: 'Vesper',
      creationMethod: 'manual',
      attributes: { Handle: 'Vesper-09', Specialty: 'Netrunner' },
      confirmedAt: now,
    },
    aiConfiguration: {
      provider: 'gemini',
      geminiModel: 'gemini-4-hydrogen',
      narrativeMode: 'novel_roleplay',
    },
  };
  await repo.saveBook(book1);
  await repo.saveBook(book2);

  // Settings (including secret keys + internal excluded snapshot)
  await repo.saveSetting('active_book_id', 'book_wizard');
  await repo.saveSetting('active_story_id', 'story_wizard_main');
  await repo.saveSetting('starter_pack_seeded_v1', true);
  await repo.saveSetting('book_migration_v1_complete', true);
  await repo.saveSetting('backup_pre_book_migration', { snapshot: 'internal_ignore_me' });
  await repo.saveAiSettings({
    provider: 'deepseek',
    deepseekModel: 'deepseek-chat',
    deepseekApiKey: 'sk-SECRET-GLOBAL-DEEPSEEK-12345',
    fishAudioApiKey: 'fish-SECRET-GLOBAL-AUDIO-67890',
    requestTimeoutSeconds: 180,
    streamInactivityTimeoutSeconds: 60,
  });

  // LocalStorage (Fish Audio + Player profiles + unrelated key that should not be backed up)
  storage.setItem(
    FISH_AUDIO_SETTINGS_STORAGE_KEY,
    JSON.stringify({
      model: 's2-pro',
      defaultVoiceId: 'voice_default_01',
      characterVoices: {
        'Draco Malfoy': { voiceId: 'voice_draco_01', label: 'Aristocratic Baritone' },
      },
    })
  );
  storage.setItem(
    `${PLAYER_PROFILE_STORAGE_KEY_PREFIX}_book_cyber`,
    JSON.stringify(book2.playerCharacterProfile)
  );
  storage.setItem('unrelated_third_party_key', 'should_not_be_exported');

  return {
    bgSharedBlob,
    bgPrivateBlob,
    dracoNeutralBlob,
    dracoYear4Blob,
    dracoHistBlob,
    novaNeutralBlob,
  };
}

async function runTests() {
  console.log('--- Running NovelCraft Full Workspace Backup & Restore Test Suite ---\n');

  // =========================================================================
  // SCENARIO 1 & 2: Export multi-book workspace & verify archive contents
  // =========================================================================
  console.log('Test 1 & 2: Exporting multi-book workspace and verifying archive completeness...');
  const sourceRepo = new InMemoryAssetRepository();
  const sourceStorage = new InMemoryLocalStorage();
  const seededBlobs = await seedRichSourceWorkspace(sourceRepo, sourceStorage);

  const exportRes = await exportFullWorkspaceBackup({
    repo: sourceRepo,
    storage: sourceStorage,
  });

  assert(
    /^novelcraft_workspace_backup_\d{4}-\d{2}-\d{2}\.novelcraft$/.test(exportRes.fileName),
    `Filename matches pattern, got ${exportRes.fileName}`
  );
  assert(exportRes.header.format === WORKSPACE_BACKUP_FORMAT, 'Header format matches');
  assert(exportRes.header.formatVersion === WORKSPACE_BACKUP_VERSION, 'Header formatVersion matches');
  assert(exportRes.counts.books === 2, 'Exported 2 books');
  assert(exportRes.counts.stories === 2, 'Exported 2 stories');
  assert(exportRes.counts.importedSources === 2, 'Exported 2 imported sources');
  assert(exportRes.counts.backgrounds === 2, 'Exported 2 backgrounds');
  assert(exportRes.counts.characters === 2, 'Exported 2 characters');
  assert(exportRes.counts.scenes === 2, 'Exported 2 scenes');
  assert(exportRes.counts.blobs === 6, 'Exported all 6 blobs');
  assert(exportRes.header.includesCredentials === false, 'Default export excludes credentials');

  const lastMeta = getLastWorkspaceBackupMetadata(sourceStorage);
  assert(lastMeta !== null && lastMeta.fileName === exportRes.fileName, 'Last export metadata persisted');

  // Inspect raw NDJSON lines directly to confirm API keys & excluded snapshots are NOT present
  const rawBackupText = await exportRes.blob.text();
  assert(!rawBackupText.includes('sk-SECRET-GLOBAL-DEEPSEEK-12345'), 'Global DeepSeek key excluded');
  assert(!rawBackupText.includes('fish-SECRET-GLOBAL-AUDIO-67890'), 'Global Fish Audio key excluded');
  assert(!rawBackupText.includes('sk-SECRET-BOOK-DEEPSEEK-KEY-999'), 'Book DeepSeek key excluded');
  assert(!rawBackupText.includes('fish-SECRET-BOOK-KEY-888'), 'Book Fish Audio key excluded');
  assert(!rawBackupText.includes('"key":"backup_pre_book_migration"'), 'Internal pre-migration snapshot setting excluded');
  assert(!rawBackupText.includes('internal_ignore_me'), 'Internal pre-migration snapshot data excluded');
  assert(!rawBackupText.includes('unrelated_third_party_key'), 'Non-NovelCraft localStorage key excluded');

  // Verify line count & checksum footer
  const seenTypes: string[] = [];
  await readBlobLines(exportRes.blob, (line) => {
    const obj = JSON.parse(line);
    seenTypes.push(obj.recordType || obj.format);
  });
  assert(seenTypes[0] === WORKSPACE_BACKUP_FORMAT, 'Line 1 is header');
  assert(seenTypes[seenTypes.length - 1] === 'checksum', 'Final line is checksum footer');
  console.log('✓ Test 1 & 2 passed.');

  // =========================================================================
  // SCENARIO 3, 4, 5, 6: Replace restore into fresh empty workspace
  // =========================================================================
  console.log('Test 3–6: Restoring backup into fresh workspace & verifying books, blobs, history, staging...');
  const freshRepo = new InMemoryAssetRepository();
  const freshStorage = new InMemoryLocalStorage();

  const preview = await validateAndPreviewWorkspaceBackup(exportRes.blob, {
    fileName: exportRes.fileName,
  });
  assert(preview.checksumValid === true, 'Preview validates SHA-256 checksum');
  assert(preview.counts.books === 2 && preview.counts.blobs === 6, 'Preview reports exact counts');

  const replaceResult = await restoreFullWorkspaceBackup(exportRes.blob, {
    mode: 'replace',
    repo: freshRepo,
    storage: freshStorage,
  });
  assert(replaceResult.mode === 'replace', 'Restore mode is replace');
  assert(replaceResult.imported.books === 2, '2 books imported');
  assert(replaceResult.imported.blobs === 6, '6 blobs imported');
  assert(replaceResult.credentialsRestored === false, 'Credentials not restored on unencrypted backup');

  // Verify books & blobs (Test 4)
  const restoredBook1 = await freshRepo.getBook('book_wizard');
  const restoredBook2 = await freshRepo.getBook('book_cyber');
  assert(restoredBook1 !== null && restoredBook1.title === 'Silver & Shadows', 'Book 1 restored');
  assert(restoredBook2 !== null && restoredBook2.title === 'Neon Ledger', 'Book 2 restored');
  assert(restoredBook1!.storyTimeline?.currentStoryYear === 4, 'Book 1 timeline preserved');
  assert(restoredBook2!.playerCharacterProfile?.name === 'Vesper', 'Book 2 player profile preserved');

  assert(
    await blobBytesEqual(await freshRepo.getBlob('blob_bg_shared_hall'), seededBlobs.bgSharedBlob),
    'Shared background blob bytes identical'
  );
  assert(
    await blobBytesEqual(await freshRepo.getBlob('blob_bg_private_alley'), seededBlobs.bgPrivateBlob),
    'Private background blob bytes & mime identical'
  );
  assert(
    await blobBytesEqual(await freshRepo.getBlob('blob_draco_y4_neutral'), seededBlobs.dracoYear4Blob),
    'Age appearance / outfit blob bytes identical'
  );
  assert(
    await blobBytesEqual(await freshRepo.getBlob('blob_draco_y1_hist'), seededBlobs.dracoHistBlob),
    'Archived history blob bytes identical'
  );

  // Verify conversation history, choices, Story Bible, Game Bible, imported_sources (Test 5)
  const restoredStory1 = await freshRepo.getImportedStory('story_wizard_main');
  const restoredStory2 = await freshRepo.getImportedStory('story_cyber_main');
  assert(restoredStory1 !== null && restoredStory1.parsedMessages.length === 2, 'Story 1 messages preserved');
  assert(restoredStory1!.parsedMessages[1].choices?.length === 2, 'Story 1 choices preserved');
  assert(
    restoredStory1!.editedStoryBibleText === 'Magic obeys ancient pact rules. Edited canon line.',
    'Story 1 edited Story Bible preserved'
  );
  assert(
    restoredStory1!.continuationPoint.lastDialogue === 'You are late to the Great Hall.',
    'Story 1 continuationPoint preserved'
  );
  assert(restoredStory2 !== null && Boolean(restoredStory2.gameBibleText?.includes('Heat Level')), 'Story 2 Game Bible preserved');
  const restoredSources = await freshRepo.getImportedSources();
  assert(restoredSources.length === 2, 'Imported sources restored');

  // Verify character staging, ageAppearances, outfits, appearanceHistory, scene configs & localStorage (Test 6)
  const restoredDraco = await freshRepo.getCharacter('draco_malfoy');
  assert(restoredDraco !== null, 'Draco character restored');
  assert(restoredDraco!.defaultStaging?.x === 78 && restoredDraco!.defaultStaging?.flipped === true, 'Character defaultStaging preserved');
  assert(restoredDraco!.ageAppearances?.['14']?.outfits?.['winter_cloak']?.name === 'Winter Cloak', 'Age outfit preserved');
  assert(restoredDraco!.appearanceHistory?.length === 1 && restoredDraco!.appearanceHistory[0].age === 11, 'Appearance history preserved');

  const restoredScene1 = await freshRepo.getScene('scene_hall_meeting');
  assert(restoredScene1 !== null && restoredScene1.characterOverrides?.['draco_malfoy']?.x === 74, 'Scene overrides preserved');
  assert(restoredScene1!.characters[0].scale === 1.18, 'Scene placement scale preserved');

  const restoredFishRaw = freshStorage.getItem(FISH_AUDIO_SETTINGS_STORAGE_KEY);
  assert(restoredFishRaw !== null && restoredFishRaw.includes('voice_draco_01'), 'Fish Audio voice mappings restored');
  const restoredProfileRaw = freshStorage.getItem(`${PLAYER_PROFILE_STORAGE_KEY_PREFIX}_book_cyber`);
  assert(restoredProfileRaw !== null && restoredProfileRaw.includes('Vesper-09'), 'Player profile LocalStorage restored');

  // Verify API keys were NOT restored (Test 11 part A)
  const restoredGlobalAi = await freshRepo.getAiSettings();
  assert(restoredGlobalAi !== null && restoredGlobalAi.deepseekModel === 'deepseek-chat', 'Global AI non-secret config preserved');
  assert(!restoredGlobalAi!.deepseekApiKey && !restoredGlobalAi!.fishAudioApiKey, 'Global API keys absent after default restore');
  assert(!restoredBook1!.aiConfiguration?.deepseekApiKey && !restoredBook1!.aiConfiguration?.fishAudioApiKey, 'Book API keys absent after default restore');
  console.log('✓ Test 3–6 passed.');

  // =========================================================================
  // SCENARIO 7 & 8: Merge into workspace with existing books, colliding IDs, shared assets
  // =========================================================================
  console.log('Test 7 & 8: Merging backup with colliding IDs & shared asset deduplication...');
  const targetRepo = new InMemoryAssetRepository();
  const targetStorage = new InMemoryLocalStorage();

  // Existing workspace has an unrelated book + a book colliding on `book_wizard` + existing shared character `draco_malfoy`
  const existingPrivateBlob = makeFakeImageBlob('existing_unique_bg');
  await targetRepo.saveBlob('blob_existing_bg', existingPrivateBlob);
  await targetRepo.saveBlob('blob_draco_neutral', makeFakeImageBlob('existing_draco_neutral'));

  await targetRepo.saveBackground({
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'blob_existing_bg',
    tags: ['starter'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: existingPrivateBlob.size,
    isShared: true,
    updatedAt: 1000,
  });
  await targetRepo.saveCharacter({
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    isShared: true,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'blob_draco_neutral',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1000,
  });
  await targetRepo.saveBook({
    id: 'book_wizard',
    title: 'My Original Local Wizard Book',
    description: 'Must not be overwritten during merge',
    genre: 'Fantasy',
    universe: 'Original',
    status: 'in_progress',
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 2000,
    activeStoryId: 'story_wizard_main',
    characterIds: ['draco_malfoy'],
    backgroundIds: ['great_hall'],
    sceneIds: [],
  });
  await targetRepo.saveImportedStory({
    id: 'story_wizard_main',
    title: 'Local Existing Story',
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: '',
    originalTranscriptJson: '',
    parsedMessages: [
      { id: 'local_1', role: 'assistant', speaker: 'Narrator', content: 'Local untouched text.' },
    ],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: 'Local untouched text.',
      backgroundId: 'great_hall',
      characters: [],
    },
  });
  await targetRepo.saveSetting('active_book_id', 'book_wizard');

  const mergeResult = await restoreFullWorkspaceBackup(exportRes.blob, {
    mode: 'merge',
    repo: targetRepo,
    storage: targetStorage,
  });

  assert(mergeResult.mode === 'merge', 'Merge mode reported');
  assert(mergeResult.duplicated.books === 1, `Expected 1 duplicated book, got ${mergeResult.duplicated.books}`);
  assert(mergeResult.imported.books === 1, `Expected 1 new book, got ${mergeResult.imported.books}`);
  assert(
    mergeResult.merged.backgrounds + mergeResult.skipped.backgrounds === 1 &&
      mergeResult.duplicated.backgrounds === 0 &&
      mergeResult.imported.backgrounds === 1,
    'Shared Great Hall background deduplicated safely without duplication while Neon Alley imported'
  );
  assert(
    (await targetRepo.getBackgrounds()).length === 2,
    'Total backgrounds after merge = existing shared Great Hall + imported Neon Alley'
  );
  assert(mergeResult.merged.characters + mergeResult.skipped.characters === 1 && mergeResult.duplicated.characters === 0, 'Shared Draco handled cleanly');

  const localUntouchedBook = await targetRepo.getBook('book_wizard');
  assert(
    localUntouchedBook?.title === 'My Original Local Wizard Book',
    'Existing colliding book_wizard was NOT overwritten'
  );
  const localUntouchedStory = await targetRepo.getImportedStory('story_wizard_main');
  assert(
    localUntouchedStory?.parsedMessages[0].content === 'Local untouched text.',
    'Existing colliding story_wizard_main was NOT overwritten'
  );

  const allMergedBooks = await targetRepo.getBooks();
  assert(allMergedBooks.length === 3, `Expected 3 total books after merge, got ${allMergedBooks.length}`);
  const restoredWizardDup = allMergedBooks.find((b) => b.id !== 'book_wizard' && b.title.includes('Silver & Shadows'));
  assert(restoredWizardDup !== undefined, 'Colliding backed-up book was added with renamed/remapped ID');
  assert(restoredWizardDup!.activeStoryId !== 'story_wizard_main', 'Remapped activeStoryId does not collide');
  const remappedStory = await targetRepo.getImportedStory(restoredWizardDup!.activeStoryId);
  assert(remappedStory !== null && remappedStory.parsedMessages.length === 2, 'Remapped story loads cleanly');
  assert((await targetRepo.getSetting('active_book_id')) === 'book_wizard', 'Existing active_book_id preserved');

  // Verify incompatible single-book & asset-only packages are rejected cleanly by workspace preview
  const singleBookPkg: BookExportPackage = {
    version: 2,
    exportedAt: new Date().toISOString(),
    type: 'novelcraft_book_package',
    book: restoredWizardDup!,
    story: remappedStory!,
  };
  await assertRejects(
    () => validateAndPreviewWorkspaceBackup(new Blob([JSON.stringify(singleBookPkg)])),
    'Individual Book package',
    'Reject individual book package cleanly'
  );
  const assetsOnlyPkg: ExportPackage = {
    version: 2,
    exportedAt: new Date().toISOString(),
    backgrounds: [],
    characters: [],
    scenes: [],
  };
  await assertRejects(
    () => validateAndPreviewWorkspaceBackup(new Blob([JSON.stringify(assetsOnlyPkg)])),
    'Assets-Only package',
    'Reject assets-only package cleanly'
  );
  console.log('✓ Test 7 & 8 passed.');

  // =========================================================================
  // SCENARIO 9: Corrupted / truncated / tampered backup files fail cleanly
  // =========================================================================
  console.log('Test 9: Verifying corrupted, tampered, and truncated backup files fail before mutating workspace...');
  const validLines = rawBackupText.trimEnd().split('\n');
  // Tamper one character in book line (line 1) -> SHA-256 checksum mismatch
  const tamperedLines = [...validLines];
  tamperedLines[1] = tamperedLines[1].replace('Silver & Shadows', 'Silver & Tamperd');
  const tamperedBlob = new Blob([tamperedLines.join('\n') + '\n']);

  const beforeBooksCount = (await targetRepo.getBooks()).length;
  await assertRejects(
    () => restoreFullWorkspaceBackup(tamperedBlob, { mode: 'replace', repo: targetRepo, storage: targetStorage }),
    'SHA-256',
    'Tampered payload rejected'
  );
  assert((await targetRepo.getBooks()).length === beforeBooksCount, 'Workspace untouched after failed validation');

  // Truncated file (missing checksum footer)
  const truncatedBlob = new Blob([validLines.slice(0, -1).join('\n') + '\n']);
  await assertRejects(
    () => validateAndPreviewWorkspaceBackup(truncatedBlob),
    'missing SHA-256 integrity checksum footer',
    'Truncated backup rejected'
  );

  // Corrupted blob payload (tampered base64 byte while header/footer test caught by per-blob SHA-256 check)
  const corruptedBlobLines = [...validLines];
  const blobLineIdx = corruptedBlobLines.findIndex((l) => l.includes('"recordType":"blob"'));
  assert(blobLineIdx !== -1, 'Found blob record line');
  const blobObj = JSON.parse(corruptedBlobLines[blobLineIdx]);
  blobObj.data.sha256 = '0'.repeat(64);
  corruptedBlobLines[blobLineIdx] = JSON.stringify(blobObj);
  await assertRejects(
    () => validateAndPreviewWorkspaceBackup(new Blob([corruptedBlobLines.join('\n') + '\n'])),
    'SHA-256 checksum mismatch',
    'Corrupted blob hash rejected'
  );
  console.log('✓ Test 9 passed.');

  // =========================================================================
  // SCENARIO 10: Simulate failure mid-Replace & verify automatic safety rollback
  // =========================================================================
  console.log('Test 10: Simulating failure mid-Replace and verifying automatic rollback...');
  const rollbackRepo = new InMemoryAssetRepository();
  const rollbackStorage = new InMemoryLocalStorage();
  await rollbackRepo.saveBook({
    id: 'book_precious_original',
    title: 'Precious Unlost Novel',
    description: 'Must survive failed replace',
    genre: 'Drama',
    universe: 'Original',
    status: 'in_progress',
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    activeStoryId: 'story_precious',
    characterIds: [],
    sceneIds: [],
  });
  await rollbackRepo.saveBlob('blob_precious', makeFakeImageBlob('precious_data'));
  rollbackStorage.setItem(
    FISH_AUDIO_SETTINGS_STORAGE_KEY,
    JSON.stringify({ model: 's2-pro', defaultVoiceId: 'precious_voice', characterVoices: {} })
  );

  await assertRejects(
    () =>
      restoreFullWorkspaceBackup(exportRes.blob, {
        mode: 'replace',
        repo: rollbackRepo,
        storage: rollbackStorage,
        __simulateFailureAfterClearForTest: () => {
          throw new Error('Simulated IndexedDB QuotaExceededError mid-restore');
        },
      }),
    'safely restored from the automatic safety snapshot',
    'Replace triggers rollback notice on failure'
  );

  const survivedBook = await rollbackRepo.getBook('book_precious_original');
  assert(survivedBook !== null && survivedBook.title === 'Precious Unlost Novel', 'Original book rolled back');
  assert((await rollbackRepo.getBook('book_wizard')) === null, 'Partial new book cleared by rollback');
  assert((await rollbackRepo.getBlob('blob_precious')) !== null, 'Original blob rolled back');
  assert(
    rollbackStorage.getItem(FISH_AUDIO_SETTINGS_STORAGE_KEY)?.includes('precious_voice') === true,
    'Original LocalStorage rolled back'
  );
  console.log('✓ Test 10 passed.');

  // =========================================================================
  // SCENARIO 11B: Opt-in AES-256-GCM passphrase-encrypted credential round-trip
  // =========================================================================
  console.log('Test 11: Verifying opt-in AES-256-GCM encrypted credentials backup & restore...');
  const encryptedExport = await exportFullWorkspaceBackup({
    repo: sourceRepo,
    storage: sourceStorage,
    includeEncryptedCredentials: true,
    passphrase: 'correct-horse-battery-staple',
  });
  assert(encryptedExport.header.hasEncryptedCredentials === true, 'Header flags encrypted credentials');
  const encryptedRaw = await encryptedExport.blob.text();
  assert(!encryptedRaw.includes('sk-SECRET-GLOBAL-DEEPSEEK-12345'), 'Plaintext API keys never appear in encrypted backup');
  assert(!encryptedRaw.includes('sk-SECRET-BOOK-DEEPSEEK-KEY-999'), 'Plaintext book keys never appear in encrypted backup');

  const encTargetRepo = new InMemoryAssetRepository();
  const encTargetStorage = new InMemoryLocalStorage();

  // Wrong passphrase fails cleanly before mutating
  await assertRejects(
    () =>
      restoreFullWorkspaceBackup(encryptedExport.blob, {
        mode: 'replace',
        repo: encTargetRepo,
        storage: encTargetStorage,
        passphrase: 'wrong-passphrase-value',
      }),
    'Incorrect passphrase',
    'Wrong passphrase fails decryption cleanly'
  );
  assert((await encTargetRepo.getBooks()).length === 0, 'Target repo untouched after wrong passphrase');

  // Correct passphrase restores both workspace data and API keys
  const encRestoreResult = await restoreFullWorkspaceBackup(encryptedExport.blob, {
    mode: 'replace',
    repo: encTargetRepo,
    storage: encTargetStorage,
    passphrase: 'correct-horse-battery-staple',
  });
  assert(encRestoreResult.credentialsRestored === true, 'Encrypted credentials restored with right passphrase');
  const restoredAiWithKeys = await encTargetRepo.getAiSettings();
  assert(
    restoredAiWithKeys?.deepseekApiKey === 'sk-SECRET-GLOBAL-DEEPSEEK-12345',
    'Global DeepSeek key restored from AES-GCM block'
  );
  assert(
    restoredAiWithKeys?.fishAudioApiKey === 'fish-SECRET-GLOBAL-AUDIO-67890',
    'Global Fish Audio key restored from AES-GCM block'
  );
  const restoredBookWithKeys = await encTargetRepo.getBook('book_wizard');
  assert(
    restoredBookWithKeys?.aiConfiguration?.deepseekApiKey === 'sk-SECRET-BOOK-DEEPSEEK-KEY-999',
    'Book DeepSeek key restored from AES-GCM block'
  );
  console.log('✓ Test 11 passed.');

  console.log('\n🎉 All 11 Full Workspace Backup & Restore tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test suite crashed:', err);
  process.exit(1);
});
