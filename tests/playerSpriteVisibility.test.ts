import assert from 'node:assert/strict';
import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  InteractionAsset,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';
import {
  isCharacterAssetPlayer,
  isPlayerSpriteVisibleForBook,
  resolvePlayerCharacterIdentity,
  setPlayerSpriteVisibilityForBook,
} from '../src/services/playerCharacterProfileService';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import { buildSceneSyncDiagnostics } from '../src/services/beatSceneSyncService';
import { BookManagerService } from '../src/services/bookManager';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import { ImportedSourceRecord, AiProviderConfig } from '../src/types/vn';

class InMemoryTestRepository implements IAssetRepository {
  backgrounds = new Map<string, BackgroundAsset>();
  characters = new Map<string, CharacterAsset>();
  scenes = new Map<string, SceneConfig>();
  stories = new Map<string, ImportedStoryRecord>();
  books = new Map<string, BookRecord>();
  sources = new Map<string, ImportedSourceRecord>();
  interactions = new Map<string, InteractionAsset>();
  blobs = new Map<string, Blob>();
  settings = new Map<string, any>();
  activeBookId: string | null = null;
  activeStoryId: string | null = null;
  aiSettings: AiProviderConfig | null = null;

  async saveBackground(asset: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(asset.id, asset);
    if (blob) this.blobs.set(asset.blobId, blob);
  }
  async getBackground(id: string) { return this.backgrounds.get(id) || null; }
  async getBackgrounds() { return Array.from(this.backgrounds.values()); }
  async deleteBackground(id: string) { this.backgrounds.delete(id); }
  async saveCharacter(asset: CharacterAsset) { this.characters.set(asset.id, asset); }
  async saveCharacterExpression() {}
  async deleteCharacterExpression() {}
  async getCharacter(id: string) { return this.characters.get(id) || null; }
  async getCharacters() { return Array.from(this.characters.values()); }
  async deleteCharacter(id: string) { this.characters.delete(id); }
  async getBlob(blobId: string) { return this.blobs.get(blobId) || null; }
  async getBlobUrl() { return null; }
  async saveBlob(blobId: string, blob: Blob) { this.blobs.set(blobId, blob); }
  async deleteBlob(blobId: string) { this.blobs.delete(blobId); }
  async getAllBlobIds() { return Array.from(this.blobs.keys()); }
  async saveScene(scene: SceneConfig) { this.scenes.set(scene.id, scene); }
  async getScene(id: string) { return this.scenes.get(id) || null; }
  async getScenes() { return Array.from(this.scenes.values()); }
  async deleteScene(id: string) { this.scenes.delete(id); }
  async saveBook(book: BookRecord) { this.books.set(book.id, JSON.parse(JSON.stringify(book))); }
  async getBook(id: string) { const b = this.books.get(id); return b ? JSON.parse(JSON.stringify(b)) : null; }
  async getBooks() { return Array.from(this.books.values()); }
  async deleteBook(id: string) { this.books.delete(id); }
  async getActiveBookId() { return this.activeBookId; }
  async setActiveBookId(id: string | null) { this.activeBookId = id; }
  async saveImportedStory(story: ImportedStoryRecord) { this.stories.set(story.id, JSON.parse(JSON.stringify(story))); }
  async getImportedStory(id: string) { const s = this.stories.get(id); return s ? JSON.parse(JSON.stringify(s)) : null; }
  async getImportedStories() { return Array.from(this.stories.values()); }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getActiveStoryId() { return this.activeStoryId; }
  async setActiveStoryId(id: string | null) { this.activeStoryId = id; }
  async saveImportedSource(src: ImportedSourceRecord) { this.sources.set(src.id, src); }
  async getImportedSource(id: string) { return this.sources.get(id) || null; }
  async getImportedSources() { return Array.from(this.sources.values()); }
  async deleteImportedSource(id: string) { this.sources.delete(id); }
  async saveInteraction(inter: InteractionAsset) { this.interactions.set(inter.id, inter); }
  async getInteraction(id: string) { return this.interactions.get(id) || null; }
  async getInteractions() { return Array.from(this.interactions.values()); }
  async deleteInteraction(id: string) { this.interactions.delete(id); }
  async getAiSettings() { return this.aiSettings; }
  async saveAiSettings(cfg: AiProviderConfig) { this.aiSettings = cfg; }
  async getSetting<T>(key: string) { return (this.settings.get(key) as T) ?? null; }
  async saveSetting<T>(key: string, value: T) { this.settings.set(key, value); }
  async deleteSetting(key: string) { this.settings.delete(key); }
  async getAllSettings() { return Array.from(this.settings.entries()).map(([key, value]) => ({ key, value })); }
  async repairPollutedStories() { return { repairedCount: 0 }; }
  async migrateToUnifiedBookSources() { return { migratedCount: 0, backupKey: '' }; }
  async backupPreMigration() { return { timestamp: Date.now(), storyCount: this.stories.size, backupKey: '' }; }
  async getPreMigrationBackup() { return null; }
  async migrateExistingStoryToBook1() { return null; }
  async exportPackage() { return { version: 1, exportedAt: new Date().toISOString(), backgrounds: [], characters: [], scenes: [] }; }
  async importPackage() { return { importedBgs: 0, importedChars: 0, importedScenes: 0 }; }
  async getStorageEstimate() { return { usedBytes: 0, quotaBytes: 1000, percent: 0 }; }
  async clearAll() {}
}

const now = Date.now();

const fionaChar: CharacterAsset = {
  id: 'fiona_lorenz',
  name: 'Fiona Lorenz',
  role: 'Student',
  aliases: ['Fiona'],
  tags: ['student', 'slytherin'],
  defaultExpression: 'neutral',
  expressions: {
    neutral: { expression: 'neutral', blobId: 'blob_fiona_neutral', label: 'Neutral', mimeType: 'image/png', updatedAt: now },
    happy: { expression: 'happy', blobId: 'blob_fiona_happy', label: 'Happy', mimeType: 'image/png', updatedAt: now },
  },
  defaultScale: 1.0,
  defaultPosition: 'left',
  isShared: true,
  updatedAt: now,
};

const dracoChar: CharacterAsset = {
  id: 'draco_malfoy',
  name: 'Draco Malfoy',
  role: 'Student',
  aliases: ['Draco', 'Malfoy'],
  tags: ['student', 'slytherin'],
  defaultExpression: 'neutral',
  expressions: {
    neutral: { expression: 'neutral', blobId: 'blob_draco_neutral', label: 'Neutral', mimeType: 'image/png', updatedAt: now },
    smirk: { expression: 'smirk', blobId: 'blob_draco_smirk', label: 'Smirk', mimeType: 'image/png', updatedAt: now },
  },
  defaultScale: 1.0,
  defaultPosition: 'right',
  isShared: true,
  updatedAt: now,
};

const ronChar: CharacterAsset = {
  id: 'ron_weasley',
  name: 'Ron Weasley',
  role: 'Student',
  aliases: ['Ron'],
  tags: ['student', 'gryffindor'],
  defaultExpression: 'neutral',
  expressions: {
    neutral: { expression: 'neutral', blobId: 'blob_ron_neutral', label: 'Neutral', mimeType: 'image/png', updatedAt: now },
  },
  defaultScale: 1.0,
  defaultPosition: 'right',
  isShared: true,
  updatedAt: now,
};

const hermioneChar: CharacterAsset = {
  id: 'hermione_granger',
  name: 'Hermione Granger',
  role: 'Student',
  aliases: ['Hermione'],
  tags: ['student', 'gryffindor'],
  defaultExpression: 'neutral',
  expressions: {
    neutral: { expression: 'neutral', blobId: 'blob_hermione_neutral', label: 'Neutral', mimeType: 'image/png', updatedAt: now },
  },
  defaultScale: 1.0,
  defaultPosition: 'right',
  isShared: true,
  updatedAt: now,
};

const allCharacters: CharacterAsset[] = [fionaChar, dracoChar, ronChar, hermioneChar];

const courtyardBg: BackgroundAsset = {
  id: 'hogwarts_courtyard',
  name: 'Hogwarts Courtyard',
  blobId: 'blob_bg_courtyard',
  tags: ['outdoor'],
  scaleMode: 'cover',
  focalPoint: { x: 50, y: 50 },
  zoom: 1,
  mimeType: 'image/png',
  fileSize: 100,
  isShared: true,
  updatedAt: now,
};

function makeBook(id: string, displayPlayerSprite?: boolean): BookRecord {
  return {
    id,
    title: `Book ${id}`,
    description: 'Test book',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    activeStoryId: `story_${id}`,
    characterIds: allCharacters.map((c) => c.id),
    backgroundIds: [courtyardBg.id],
    sceneIds: [],
    playerCharacterProfile: {
      name: 'Fiona Lorenz',
      characterId: 'fiona_lorenz',
      attributes: { House: 'Slytherin' },
      confirmedAt: now,
    },
    ...(displayPlayerSprite !== undefined ? { displayPlayerSprite } : {}),
  };
}

function makeStory(bookId: string): ImportedStoryRecord {
  return {
    id: `story_${bookId}`,
    title: `Story ${bookId}`,
    createdAt: now,
    updatedAt: now,
    transcriptFileName: 'test.json',
    originalTranscriptJson: '[]',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Fiona Lorenz', 'Draco Malfoy'],
    potentialConflicts: [],
    continuationPoint: {
      backgroundId: courtyardBg.id,
      locationName: courtyardBg.name,
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'Are you coming, Fiona?',
      narration: 'Draco glances back.',
      characters: [
        { characterId: 'fiona_lorenz', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      choices: [],
    },
    playerCharacterProfile: {
      name: 'Fiona Lorenz',
      characterId: 'fiona_lorenz',
      attributes: { House: 'Slytherin' },
      confirmedAt: now,
    },
  };
}

const baseScene: SceneConfig = {
  id: 'scene_courtyard',
  bookId: 'book_a',
  name: 'Hogwarts Courtyard',
  backgroundId: courtyardBg.id,
  characters: [
    { characterId: 'fiona_lorenz', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: false },
    { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true },
  ],
  lighting: 'day',
  createdAt: now,
  updatedAt: now,
};

const baseTurn: StoryTurn = {
  backgroundId: courtyardBg.id,
  locationName: courtyardBg.name,
  speaker: 'Draco Malfoy',
  dialogue: 'You promised to meet me before Potions, Fiona.',
  narration: 'Draco leans against the stone archway watching you arrive.',
  characters: [
    { characterId: 'fiona_lorenz', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: false },
    { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'smirk', position: 'right', isSpeaking: true },
  ],
  choices: [],
};

const typeAPlayerDraco: InteractionAsset = {
  id: 'inter_type_a_fiona_draco',
  name: 'Fiona & Draco Handshake',
  type: 'character_sprite',
  blobId: 'blob_inter_a_fd',
  description: 'Fiona and Draco shake hands.',
  participantIds: ['protagonist', 'draco_malfoy'],
  triggerTags: ['handshake'],
  positioning: { x: 50, y: 56, scale: 1.0, flipped: false },
  enabled: true,
  mimeType: 'image/png',
  fileSize: 100,
  isShared: true,
  createdAt: now,
  updatedAt: now,
};

const typeANpcPair: InteractionAsset = {
  id: 'inter_type_a_ron_hermione',
  name: 'Ron & Hermione Arguing',
  type: 'character_sprite',
  blobId: 'blob_inter_a_rh',
  description: 'Ron and Hermione argue near the archway.',
  participantIds: ['ron_weasley', 'hermione_granger'],
  triggerTags: ['argue'],
  positioning: { x: 50, y: 56, scale: 1.0, flipped: false },
  enabled: true,
  mimeType: 'image/png',
  fileSize: 100,
  isShared: true,
  createdAt: now,
  updatedAt: now,
};

const typeBFullScene: InteractionAsset = {
  id: 'inter_type_b_duel',
  name: 'Courtyard Duel CG',
  type: 'full_scene',
  blobId: 'blob_inter_b_duel',
  description: 'Full-scene duel between Fiona and Draco.',
  participantIds: ['protagonist', 'draco_malfoy'],
  triggerTags: ['duel'],
  positioning: { scaleMode: 'cover' },
  enabled: true,
  mimeType: 'image/png',
  fileSize: 100,
  isShared: true,
  createdAt: now,
  updatedAt: now,
};

async function runTests() {
  // 1. Default visibility is enabled for existing books (undefined -> true)
  const bookDefault = makeBook('book_default');
  assert.equal(isPlayerSpriteVisibleForBook(bookDefault), true, 'Default visibility should be enabled');
  assert.equal(isPlayerSpriteVisibleForBook(null), true, 'Null book defaults to visible');

  const bookHidden = setPlayerSpriteVisibilityForBook(bookDefault, false);
  assert.equal(bookHidden.displayPlayerSprite, false);
  assert.equal(isPlayerSpriteVisibleForBook(bookHidden), false);
  // Original book object is not mutated
  assert.equal(isPlayerSpriteVisibleForBook(bookDefault), true);

  // 2. Editor Visibility section targeting: ONLY player character, NEVER NPCs
  const storyDefault = makeStory('book_default');
  assert.equal(
    isCharacterAssetPlayer({
      character: fionaChar,
      characters: allCharacters,
      activeBook: bookDefault,
      activeStory: storyDefault,
    }),
    true,
    'Fiona Lorenz should be recognized as the player character'
  );
  for (const npc of [dracoChar, ronChar, hermioneChar]) {
    assert.equal(
      isCharacterAssetPlayer({
        character: npc,
        characters: allCharacters,
        activeBook: bookDefault,
        activeStory: storyDefault,
      }),
      false,
      `NPC ${npc.name} must NOT receive the player visibility setting`
    );
  }

  // 3. Default enabled: both Fiona (LEFT) and Draco (RIGHT) render
  const stageDefault = directStoryPlayStage({
    turn: baseTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookDefault,
    activeStory: storyDefault,
    playerCharacterProfile: bookDefault.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: baseTurn.dialogue,
    effectiveNarration: baseTurn.narration || '',
  });
  assert.deepEqual(
    stageDefault.renderedCharacters.map((c) => c.characterId),
    ['fiona_lorenz', 'draco_malfoy'],
    'Default enabled state renders Fiona (LEFT) and Draco (RIGHT)'
  );
  assert.equal(stageDefault.diagnostics.playerSpriteHidden, false);

  // 4. Disabled: Fiona hidden in conversation with Draco; Draco unaffected; no empty slot/placeholder
  const stageHiddenPartner = directStoryPlayStage({
    turn: baseTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
    playerCharacterProfile: bookHidden.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: baseTurn.dialogue,
    effectiveNarration: baseTurn.narration || '',
  });
  assert.deepEqual(
    stageHiddenPartner.renderedCharacters.map((c) => c.characterId),
    ['draco_malfoy'],
    'When hidden, ONLY Draco renders on stage with no empty slot for Fiona'
  );
  assert.equal(stageHiddenPartner.renderedCharacters.length, 1);
  assert.equal(stageHiddenPartner.diagnostics.renderedSlots.length, 1);
  assert.equal(stageHiddenPartner.diagnostics.renderedSlots[0].slot, 'RIGHT');
  assert.equal(stageHiddenPartner.diagnostics.protagonistId, 'fiona_lorenz');
  assert.equal(stageHiddenPartner.diagnostics.protagonistName, 'Fiona Lorenz');
  assert.equal(stageHiddenPartner.diagnostics.playerSpriteHidden, true);
  assert.ok(
    stageHiddenPartner.diagnostics.conversationParticipantIds.includes('fiona_lorenz'),
    'Player remains a conversation participant even when sprite is hidden'
  );

  // Verify SceneSyncDiagnostics reports clean sync with zero missing sprite warnings
  const syncDiag = buildSceneSyncDiagnostics({
    beatId: 'seg_0',
    segmentIndex: 0,
    totalSegments: 1,
    expectedBackgroundId: courtyardBg.id,
    expectedBackgroundName: courtyardBg.name,
    currentBackground: courtyardBg,
    stageDiagnostics: stageHiddenPartner.diagnostics,
    stagedCharacters: stageHiddenPartner.renderedCharacters,
    allCharacters,
  });
  assert.equal(syncDiag.charactersMatch, true);
  assert.equal(syncDiag.skippedOrFailedUpdates.length, 0);

  // 5. Disabled: Fiona speaking solo -> empty renderedCharacters (no placeholder), identity & speaker intact
  const soloPlayerTurn: StoryTurn = {
    backgroundId: courtyardBg.id,
    locationName: courtyardBg.name,
    speaker: 'Fiona Lorenz',
    dialogue: 'I should head down to the dungeons before Snape locks the door.',
    narration: 'You adjust your satchel and look across the empty courtyard.',
    characters: [
      { characterId: 'fiona_lorenz', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: true },
    ],
    choices: [],
  };
  const stageHiddenSolo = directStoryPlayStage({
    turn: soloPlayerTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
    playerCharacterProfile: bookHidden.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Fiona Lorenz',
    effectiveDialogue: soloPlayerTurn.dialogue,
    effectiveNarration: soloPlayerTurn.narration || '',
  });
  assert.deepEqual(
    stageHiddenSolo.renderedCharacters,
    [],
    'Solo player beat with hidden sprite renders zero sprites (no empty slot or placeholder)'
  );
  assert.equal(stageHiddenSolo.diagnostics.protagonistId, 'fiona_lorenz');
  assert.equal(stageHiddenSolo.diagnostics.protagonistName, 'Fiona Lorenz');
  assert.equal(stageHiddenSolo.diagnostics.activeSpeaker, 'Fiona Lorenz');
  assert.equal(stageHiddenSolo.diagnostics.playerSpriteHidden, true);

  // Identity resolution still resolves Fiona cleanly when displayPlayerSprite is false
  const identityHidden = resolvePlayerCharacterIdentity({
    characters: allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
  });
  assert.equal(identityHidden.characterId, 'fiona_lorenz');
  assert.equal(identityHidden.displayName, 'Fiona Lorenz');

  // 6. Type A interaction (NPC + NPC): player sprite stays hidden instead of appearing on LEFT
  const npcPairTurn: StoryTurn = {
    backgroundId: courtyardBg.id,
    locationName: courtyardBg.name,
    speaker: 'Ron Weasley',
    dialogue: 'Honestly, Hermione, you are overreacting!',
    narration: 'Ron and Hermione argue beside you in the courtyard.',
    characters: [
      { characterId: 'fiona_lorenz', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: false },
      { characterId: 'ron_weasley', characterName: 'Ron Weasley', expression: 'neutral', position: 'right', isSpeaking: true },
      { characterId: 'hermione_granger', characterName: 'Hermione Granger', expression: 'neutral', position: 'right', isSpeaking: false },
    ],
    choices: [],
  };
  const stageTypeANpcPairHidden = directStoryPlayStage({
    turn: npcPairTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
    playerCharacterProfile: bookHidden.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Ron Weasley',
    effectiveDialogue: npcPairTurn.dialogue,
    effectiveNarration: npcPairTurn.narration || '',
    activeInteraction: {
      interactionId: typeANpcPair.id,
      interactionName: typeANpcPair.name,
      interactionType: 'character_sprite',
      lifecycleState: 'active',
      participantIds: ['ron_weasley', 'hermione_granger'],
      startedAt: now,
    },
    allInteractions: [typeAPlayerDraco, typeANpcPair, typeBFullScene],
  });
  assert.equal(stageTypeANpcPairHidden.activeInteractionRender?.interaction.id, typeANpcPair.id);
  assert.equal(stageTypeANpcPairHidden.activeInteractionRender?.mode, 'character_sprite');
  assert.equal(
    stageTypeANpcPairHidden.renderedCharacters.some((c) => c.characterId === 'fiona_lorenz'),
    false,
    'Type A NPC+NPC interaction must NOT make the hidden player sprite visible on LEFT'
  );

  // 7. Type A interaction (Protagonist + Draco): interaction works, individual sprites hidden,
  //    and after Type A ends and restores scene state, Fiona remains hidden while Draco returns
  const stageTypeAPlayerHidden = directStoryPlayStage({
    turn: baseTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
    playerCharacterProfile: bookHidden.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Fiona Lorenz',
    effectiveDialogue: 'Deal, Draco.',
    effectiveNarration: 'You shake Draco’s hand firmly.',
    activeInteraction: {
      interactionId: typeAPlayerDraco.id,
      interactionName: typeAPlayerDraco.name,
      interactionType: 'character_sprite',
      lifecycleState: 'active',
      participantIds: ['protagonist', 'draco_malfoy'],
      startedAt: now,
      previousSceneState: {
        backgroundId: courtyardBg.id,
        characters: baseTurn.characters,
      },
    },
    allInteractions: [typeAPlayerDraco, typeANpcPair, typeBFullScene],
  });
  assert.equal(stageTypeAPlayerHidden.activeInteractionRender?.interaction.id, typeAPlayerDraco.id);
  assert.equal(stageTypeAPlayerHidden.activeInteractionRender?.isSpeaking, true);
  assert.deepEqual(stageTypeAPlayerHidden.renderedCharacters, []);

  // After Type A ends -> previousSceneState restored with both Fiona & Draco in turn.characters
  const stageAfterTypeAEnds = directStoryPlayStage({
    turn: baseTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
    playerCharacterProfile: bookHidden.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: 'Good. Then it is settled.',
    effectiveNarration: 'Draco lets go and steps back.',
    activeInteraction: null,
    allInteractions: [typeAPlayerDraco, typeANpcPair, typeBFullScene],
  });
  assert.equal(stageAfterTypeAEnds.activeInteractionRender, null);
  assert.deepEqual(
    stageAfterTypeAEnds.renderedCharacters.map((c) => c.characterId),
    ['draco_malfoy'],
    'Ending Type A interaction must NOT accidentally make the hidden player sprite visible again'
  );

  // 8. Type B interaction (Full Scene): renders cleanly and ending it keeps Fiona hidden
  const stageTypeBHidden = directStoryPlayStage({
    turn: baseTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
    playerCharacterProfile: bookHidden.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: 'Raise your wand, Fiona!',
    effectiveNarration: 'Sparks crackle between you across the courtyard.',
    activeInteraction: {
      interactionId: typeBFullScene.id,
      interactionName: typeBFullScene.name,
      interactionType: 'full_scene',
      lifecycleState: 'active',
      participantIds: ['protagonist', 'draco_malfoy'],
      startedAt: now,
      previousSceneState: {
        backgroundId: courtyardBg.id,
        characters: baseTurn.characters,
      },
    },
    allInteractions: [typeAPlayerDraco, typeANpcPair, typeBFullScene],
  });
  assert.equal(stageTypeBHidden.activeInteractionRender?.interaction.id, typeBFullScene.id);
  assert.equal(stageTypeBHidden.activeInteractionRender?.mode, 'full_scene');
  assert.deepEqual(stageTypeBHidden.renderedCharacters, []);

  // After Type B ends -> Fiona still hidden, Draco visible
  const stageAfterTypeBEnds = directStoryPlayStage({
    turn: baseTurn,
    authoritativeScene: baseScene,
    allCharacters,
    activeBook: bookHidden,
    activeStory: storyDefault,
    playerCharacterProfile: bookHidden.playerCharacterProfile,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: 'Not bad for a first-year.',
    effectiveNarration: 'Draco lowers his wand.',
    activeInteraction: null,
    allInteractions: [typeAPlayerDraco, typeANpcPair, typeBFullScene],
  });
  assert.equal(stageAfterTypeBEnds.activeInteractionRender, null);
  assert.deepEqual(
    stageAfterTypeBEnds.renderedCharacters.map((c) => c.characterId),
    ['draco_malfoy'],
    'Ending Type B full-scene interaction must NOT make the hidden player sprite visible again'
  );

  // 9. Per-book persistence & .novelcraft export/import round-trip
  const repo = new InMemoryTestRepository();
  const tinyPng = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' });
  await repo.saveBlob(courtyardBg.blobId, tinyPng);
  await repo.saveBlob('blob_fiona_neutral', tinyPng);
  await repo.saveBlob('blob_fiona_happy', tinyPng);
  await repo.saveBlob('blob_draco_neutral', tinyPng);
  await repo.saveBlob('blob_draco_smirk', tinyPng);
  await repo.saveBackground(courtyardBg);
  await repo.saveCharacter(fionaChar);
  await repo.saveCharacter(dracoChar);

  const bookA = makeBook('book_alpha', false);
  const storyA = makeStory('book_alpha');
  const bookB = makeBook('book_beta', true);
  const storyB = makeStory('book_beta');
  await repo.saveImportedStory(storyA);
  await repo.saveBook(bookA);
  await repo.saveImportedStory(storyB);
  await repo.saveBook(bookB);

  // Verify reload from repo preserves per-book isolation
  const reloadedA = await repo.getBook('book_alpha');
  const reloadedB = await repo.getBook('book_beta');
  assert.equal(reloadedA?.displayPlayerSprite, false);
  assert.equal(reloadedB?.displayPlayerSprite, true);

  // Export Book A as .novelcraft package and re-import as copy
  const exportedPkgA = await BookManagerService.exportBookPackage('book_alpha', repo);
  assert.equal(exportedPkgA.book.displayPlayerSprite, false, 'Exported .novelcraft package preserves displayPlayerSprite: false');

  const importedA = await BookManagerService.importBookPackage(exportedPkgA, true, repo);
  assert.equal(importedA.book.displayPlayerSprite, false, 'Imported .novelcraft book preserves displayPlayerSprite: false');
  assert.equal(isPlayerSpriteVisibleForBook(importedA.book), false);

  // Confirm Book B was untouched
  const stillBookB = await repo.getBook('book_beta');
  assert.equal(isPlayerSpriteVisibleForBook(stillBookB), true);

  console.log('ALL PLAYER SPRITE VISIBILITY TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
