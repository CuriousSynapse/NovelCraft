import { createInteractionAsset, PROTAGONIST_PARTICIPANT_ID } from '../src/services/interactionAssetService';
import {
  buildInteractionPromptSection,
  evaluateInteractionLifecycle,
  evaluateTurnInteractionLifecycle,
  formatInteractionsForPrompt,
  resolveActiveSegmentInteractionState,
  validateAssetParticipantRegistry,
} from '../src/services/interactionDetectionService';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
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

class MemoryRepo implements IAssetRepository {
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
    return Array.from(this.backgrounds.values());
  }
  async getBackground(id: string) {
    return this.backgrounds.get(id) || null;
  }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, bg);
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
  async saveCharacter(c: CharacterAsset) {
    this.characters.set(c.id, c);
  }
  async saveCharacterExpression() {}
  async deleteCharacterExpression() {}
  async deleteCharacter(id: string) {
    this.characters.delete(id);
  }
  async getBlob(id: string) {
    return this.blobs.get(id) || null;
  }
  async getBlobUrl(id: string) {
    return this.blobs.has(id) ? `blob://mem/${id}` : null;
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
    return Array.from(this.scenes.values());
  }
  async getScene(id: string) {
    return this.scenes.get(id) || null;
  }
  async saveScene(s: SceneConfig) {
    this.scenes.set(s.id, s);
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
  async saveImportedStory(s: ImportedStoryRecord) {
    this.stories.set(s.id, s);
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }
  async getImportedSources() {
    return [];
  }
  async getImportedSource() {
    return null;
  }
  async saveImportedSource() {}
  async deleteImportedSource() {}
  async getBooks() {
    return Array.from(this.books.values());
  }
  async getBook(id: string) {
    return this.books.get(id) || null;
  }
  async saveBook(b: BookRecord) {
    this.books.set(b.id, b);
  }
  async deleteBook(id: string) {
    this.books.delete(id);
  }
  async getActiveBookId() {
    return null;
  }
  async setActiveBookId() {}
  async getActiveStoryId() {
    return null;
  }
  async setActiveStoryId() {}
  async saveAiSettings() {}
  async getAiSettings() {
    return null;
  }
  async getSetting<T = any>(key: string) {
    return (this.settings.get(key) as T) ?? null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
  }
  async getAllSettings() {
    return [];
  }
  async deleteSetting(key: string) {
    this.settings.delete(key);
  }
  async getDiaryEntries() {
    return [];
  }
  async saveDiaryEntry() {}
  async deleteDiaryEntry() {}
  async getCustomFonts() {
    return [];
  }
  async saveCustomFont() {}
  async deleteCustomFont() {}
  async getInteractions() {
    return Array.from(this.interactions.values());
  }
  async getInteraction(id: string) {
    return this.interactions.get(id) || null;
  }
  async saveInteraction(i: InteractionAsset, blob?: Blob) {
    this.interactions.set(i.id, i);
    if (blob) this.blobs.set(i.blobId, blob);
  }
  async deleteInteraction(id: string) {
    this.interactions.delete(id);
  }
  async replaceWorkspaceStores() {}
  async backupPreMigration() {
    return { timestamp: 0, storyCount: 0, backupKey: 'b' };
  }
  async getPreMigrationBackup() {
    return null;
  }
  async migrateExistingStoryToBook1() {
    return null;
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'b' };
  }
  async exportPackage(): Promise<ExportPackage> {
    return { version: 1, exportedAt: '', backgrounds: [], characters: [], scenes: [] };
  }
  async importPackage() {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1, percent: 0 };
  }
  async clearAll() {}
}

function makeBlob(tag: string): Blob {
  return new Blob([tag], { type: 'image/png' });
}

function makeChar(id: string, name: string, aliases: string[] = [], isProtagonist = false): CharacterAsset {
  return {
    id,
    name,
    aliases,
    ...(isProtagonist ? { role: 'Protagonist', tags: ['protagonist'] } : {}),
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: `blob_${id}_neutral`,
        mimeType: 'image/png',
        updatedAt: Date.now(),
      },
      happy: {
        expression: 'happy',
        label: 'Happy',
        blobId: `blob_${id}_happy`,
        mimeType: 'image/png',
        updatedAt: Date.now(),
      },
    },
    defaultExpression: 'neutral',
    defaultPosition: isProtagonist ? 'left' : 'right',
    defaultScale: 1,
    isShared: true,
    updatedAt: Date.now(),
  };
}

async function runTests() {
  console.log('🧪 Running Interaction Timing & Exact Participant Matching Tests (Type A & Type B, 2/3/4 participants)...');
  const repo = new MemoryRepo();

  const book: BookRecord = {
    id: 'book_slytherin',
    title: 'Slytherin Common Room Tests',
    universe: 'Hogwarts',
    genre: 'Drama',
    description: 'Testing exact timing & participant validation.',
    status: 'in_progress',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lastPlayedAt: Date.now(),
    activeStoryId: 'story_slytherin_tests',
    characterIds: [
      'evelyn_protagonist',
      'blaise_zabini',
      'pansy_parkinson',
      'draco_malfoy',
      'theodore_nott',
    ],
    interactionIds: [],
  };
  await repo.saveBook(book);

  const commonRoomBg: BackgroundAsset = {
    id: 'slytherin_common_room',
    name: 'Slytherin Common Room',
    blobId: 'bg_slytherin',
    tags: ['common room', 'slytherin'],
    environment: 'indoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 64,
    isShared: true,
    updatedAt: Date.now(),
  };
  const corridorBg: BackgroundAsset = {
    id: 'dungeon_corridor',
    name: 'Dungeon Corridor',
    blobId: 'bg_corridor',
    tags: ['corridor'],
    environment: 'indoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 64,
    isShared: true,
    updatedAt: Date.now(),
  };
  const backgrounds = [commonRoomBg, corridorBg];

  const protagonist = makeChar('evelyn_protagonist', 'Evelyn Reed', ['Evelyn'], true);
  const blaise = makeChar('blaise_zabini', 'Blaise Zabini', ['Blaise']);
  const pansy = makeChar('pansy_parkinson', 'Pansy Parkinson', ['Pansy']);
  const draco = makeChar('draco_malfoy', 'Draco Malfoy', ['Draco']);
  const theo = makeChar('theodore_nott', 'Theodore Nott', ['Theo']);
  const characters = [protagonist, blaise, pansy, draco, theo];

  const savedScene: SceneConfig = {
    id: 'scene_slytherin_cr',
    name: 'Slytherin Common Room',
    backgroundId: 'slytherin_common_room',
    lighting: 'dim',
    characters: [
      { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left' },
      { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right' },
      { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right' },
    ],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  // Type A (2, 3, 4 participants) & Type B (2, 3, 4 participants)
  const blaiseTalkTypeA = await createInteractionAsset(
    {
      id: 'inter_blaise_talk_a',
      name: 'Blaise and Me Talking (Sprite)',
      type: 'character_sprite',
      description: 'Blaise and me talking quietly in the Slytherin common room.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini'],
      triggerTags: ['talking in the common room', 'talking with blaise', 'chatting by the fire'],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('blaise_a'),
    },
    repo
  );

  const blaiseTalkTypeB = await createInteractionAsset(
    {
      id: 'inter_blaise_talk_b',
      name: 'Blaise and Me Talking in the Common Room (Full Scene)',
      type: 'full_scene',
      description: 'Full scene composition of Blaise and the protagonist talking by the emerald hearth.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini'],
      triggerTags: ['talking by the emerald hearth', 'talking in the common room', 'fireside talk'],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('blaise_b'),
    },
    repo
  );

  const trioTalkTypeA = await createInteractionAsset(
    {
      id: 'inter_trio_talk_a',
      name: 'Trio Common Room Talk (Sprite)',
      type: 'character_sprite',
      description: 'Evelyn, Blaise, and Pansy huddled talking together in the common room.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini', 'pansy_parkinson'],
      triggerTags: ['huddled talking together', 'three of them talking', 'talking together'],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('trio_a'),
    },
    repo
  );

  const trioTalkTypeB = await createInteractionAsset(
    {
      id: 'inter_trio_talk_b',
      name: 'Trio Fireside Conversation (Full Scene)',
      type: 'full_scene',
      description: 'Full scene of Evelyn, Blaise, and Pansy sitting together talking by the common room fire.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini', 'pansy_parkinson'],
      triggerTags: ['fireside trio chat', 'huddled talking together', 'talking together'],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('trio_b'),
    },
    repo
  );

  const quadTalkTypeA = await createInteractionAsset(
    {
      id: 'inter_quad_talk_a',
      name: 'Slytherin Four Study Huddle (Sprite)',
      type: 'character_sprite',
      description: 'Evelyn, Blaise, Pansy, and Draco talking together around the study table.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini', 'pansy_parkinson', 'draco_malfoy'],
      triggerTags: ['studying together', 'around the study table', 'talking together'],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('quad_a'),
    },
    repo
  );

  const quadTalkTypeB = await createInteractionAsset(
    {
      id: 'inter_quad_talk_b',
      name: 'Slytherin Four Common Room Table (Full Scene)',
      type: 'full_scene',
      description: 'Full scene of Evelyn, Blaise, Pansy, and Draco discussing plans at the common room table.',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini', 'pansy_parkinson', 'draco_malfoy'],
      triggerTags: ['table discussion', 'discussing plans', 'around the study table'],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('quad_b'),
    },
    repo
  );

  const pairTypeAOnly = [blaiseTalkTypeA];
  const pairTypeBOnly = [blaiseTalkTypeB];

  // Shared prompt parity check (Gemini/server.ts & DeepSeek share buildInteractionPromptSection)
  const promptFormatted = formatInteractionsForPrompt({
    interactions: [blaiseTalkTypeA, blaiseTalkTypeB, trioTalkTypeA],
    characters,
    activeBook: book,
    activeInteraction: null,
  });
  const serverPromptCopy = buildInteractionPromptSection({
    registeredInteractions: promptFormatted.serialized,
    activeInteraction: null,
  });
  assert(
    promptFormatted.rulesSection === serverPromptCopy.rulesSection &&
      promptFormatted.contextSection === serverPromptCopy.contextSection &&
      promptFormatted.schemaField === serverPromptCopy.schemaField &&
      promptFormatted.rulesSection.includes('EXACT PARTICIPANT MATCH RULE') &&
      promptFormatted.rulesSection.includes('NO EARLY ACTIVATION') &&
      promptFormatted.schemaField.includes('participantIds') &&
      promptFormatted.schemaField.includes('startSegmentIndex'),
    'Gemini and DeepSeek must use identical shared interaction prompt rules and schema fields'
  );

  // ---------------------------------------------------------------------------
  // Scenario 1: Player & Blaise begin interacting -> matching 2-person assets activate (Type A & Type B)
  // ---------------------------------------------------------------------------
  const geminiRaw2PersonStart = DeepSeekParser.sanitizeLiveResponse(
    {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      sceneUpdate: { transition: false, location: 'Slytherin Common Room', locationId: 'slytherin_common_room', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      interactionUpdate: {
        action: 'start',
        interactionId: blaiseTalkTypeA.id,
        participantIds: ['protagonist', 'blaise_zabini'],
        reason: 'Evelyn and Blaise start talking quietly in the common room.',
      },
      narrative: 'You sink into the leather armchair beside Blaise and start talking in the common room about Slughorn.',
      dialogue: [{ speaker: 'Blaise Zabini', text: 'Did you hear what he told Potter after class?' }],
    },
    characters,
    protagonist.name
  );

  const scenario1A = AiOrchestrator.resolveAndSanitizeTurn(
    geminiRaw2PersonStart,
    backgrounds,
    characters,
    savedScene,
    { name: protagonist.name },
    book,
    { interactions: pairTypeAOnly, playerAction: 'Sit beside Blaise and talk with him.' }
  );
  assert(
    scenario1A.activeInteraction?.interactionId === blaiseTalkTypeA.id,
    'Scenario 1 (Type A): Player & Blaise starting conversation must activate 2-person Type A asset'
  );

  const scenario1B = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: blaiseTalkTypeB.id,
      participantIds: ['protagonist', 'blaise_zabini'],
    },
    availableInteractions: pairTypeBOnly,
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'You and Blaise settle by the emerald hearth, talking quietly in the common room.',
    dialogue: 'Wait until you hear the rest.',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario1B.activeInteraction?.interactionId === blaiseTalkTypeB.id,
    'Scenario 1 (Type B): Player & Blaise starting conversation must activate 2-person Type B asset'
  );

  // ---------------------------------------------------------------------------
  // Scenario 2: Player, Blaise, AND Pansy actively participate -> 2-person asset MUST NOT activate!
  // Tests BOTH Type A & Type B, AI proposal & contextual detection, PLUS 3-person & 4-person assets!
  // ---------------------------------------------------------------------------
  const scenario2TypeAReject = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: blaiseTalkTypeA.id,
      participantIds: ['protagonist', 'blaise_zabini'], // Even if AI forgets Pansy!
      reason: 'Blaise and Evelyn talking in common room.',
    },
    availableInteractions: pairTypeAOnly,
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'You and Blaise sit by the hearth talking in the common room, and Pansy pulls up a chair to join the discussion.',
    dialogue: 'Wait until you hear what Malfoy told me earlier.',
    speaker: 'Pansy Parkinson',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario2TypeAReject.activeInteraction === null &&
      scenario2TypeAReject.decision.aiProposalAccepted === false,
    'Scenario 2 (Type A): 2-person asset must NOT activate when Pansy also actively participates'
  );

  const scenario2TypeBReject = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: blaiseTalkTypeB.id,
      participantIds: ['protagonist', 'blaise_zabini', 'pansy_parkinson'],
    },
    availableInteractions: pairTypeBOnly,
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'You, Blaise, and Pansy huddle together by the emerald hearth talking in the common room.',
    dialogue: 'None of us should walk back alone.',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario2TypeBReject.activeInteraction === null &&
      scenario2TypeBReject.decision.aiProposalAccepted === false,
    'Scenario 2 (Type B): 2-person Type B asset must NOT activate when Pansy also actively participates'
  );

  // Also test ongoing 2-person asset ENDING when Pansy joins mid-scene!
  const scenario2OngoingBreaks = evaluateInteractionLifecycle({
    rawInteractionUpdate: undefined,
    availableInteractions: pairTypeAOnly,
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    previousTurn: scenario1A,
    narration: 'Pansy leans over from the next chair and joins your conversation with Blaise.',
    dialogue: 'You two really think Slughorn noticed?',
    speaker: 'Pansy Parkinson',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario2OngoingBreaks.activeInteraction === null &&
      scenario2OngoingBreaks.decision.action === 'end',
    'Scenario 2 (Ongoing): Active 2-person asset must end cleanly when a 3rd character actively joins the conversation'
  );

  // When a matching 3-person Type A OR Type B asset IS registered, 3 active participants activate ONLY the 3-person asset!
  const scenario2ThreePersonMatchA = evaluateInteractionLifecycle({
    rawInteractionUpdate: undefined, // Contextual test too!
    availableInteractions: [blaiseTalkTypeA, trioTalkTypeA],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'You, Blaise, and Pansy are huddled talking together beside the Slytherin hearth.',
    dialogue: 'Let us compare notes before Snape arrives.',
    speaker: 'Pansy Parkinson',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario2ThreePersonMatchA.activeInteraction?.interactionId === trioTalkTypeA.id,
    '3 active participants must activate matching 3-person Type A asset (not 2-person asset)'
  );

  const stage3PersonA = directStoryPlayStage({
    turn: {
      ...scenario1A,
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: false },
        { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'theodore_nott', characterName: 'Theodore Nott', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      activeInteraction: scenario2ThreePersonMatchA.activeInteraction,
    },
    authoritativeScene: savedScene,
    allCharacters: characters,
    activeBook: book,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Pansy Parkinson',
    effectiveDialogue: 'Let us compare notes.',
    effectiveNarration: '',
    activeInteraction: scenario2ThreePersonMatchA.activeInteraction,
    allInteractions: [blaiseTalkTypeA, trioTalkTypeA],
  });
  assert(
    stage3PersonA.activeInteractionRender?.interaction.id === trioTalkTypeA.id &&
      stage3PersonA.renderedCharacters.length === 1 &&
      stage3PersonA.renderedCharacters[0].characterId === 'theodore_nott',
    'Type A 3-person interaction must replace ONLY Evelyn, Blaise, & Pansy while keeping bystander Theo visible'
  );

  const scenario2ThreePersonMatchB = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: trioTalkTypeB.id,
      participantIds: ['protagonist', 'blaise_zabini', 'pansy_parkinson'],
    },
    availableInteractions: [blaiseTalkTypeB, trioTalkTypeB],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'Evelyn, Blaise, and Pansy sit huddled talking together in a fireside trio chat.',
    dialogue: 'Keep your voices down.',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario2ThreePersonMatchB.activeInteraction?.interactionId === trioTalkTypeB.id,
    '3 active participants must activate matching 3-person Type B asset'
  );

  // 4-participant tests (Type A & Type B): 2-person & 3-person rejected; 4-person activates!
  const scenarioFourPersonA = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: quadTalkTypeA.id,
      participantIds: ['protagonist', 'blaise_zabini', 'pansy_parkinson', 'draco_malfoy'],
    },
    availableInteractions: [blaiseTalkTypeA, trioTalkTypeA, quadTalkTypeA],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'Evelyn, Blaise, Pansy, and Draco lean around the study table, studying together and talking in hushed tones while Theodore reads by the wall.',
    dialogue: 'Check page twelve first.',
    speaker: 'Draco Malfoy',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenarioFourPersonA.activeInteraction?.interactionId === quadTalkTypeA.id,
    '4 active participants must activate matching 4-person Type A asset while ignoring background witness Theo'
  );

  const stage4PersonA = directStoryPlayStage({
    turn: {
      ...scenario1A,
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: false },
        { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right', isSpeaking: false },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'theodore_nott', characterName: 'Theodore Nott', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      activeInteraction: scenarioFourPersonA.activeInteraction,
    },
    authoritativeScene: savedScene,
    allCharacters: characters,
    activeBook: book,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: 'Check page twelve first.',
    effectiveNarration: '',
    activeInteraction: scenarioFourPersonA.activeInteraction,
    allInteractions: [quadTalkTypeA],
  });
  assert(
    stage4PersonA.renderedCharacters.length === 1 &&
      stage4PersonA.renderedCharacters[0].characterId === 'theodore_nott',
    'Type A 4-person interaction must hide all 4 participants and keep bystander Theodore visible'
  );

  const scenarioFourPersonB = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: quadTalkTypeB.id,
      participantIds: ['protagonist', 'blaise_zabini', 'pansy_parkinson', 'draco_malfoy'],
    },
    availableInteractions: [blaiseTalkTypeB, trioTalkTypeB, quadTalkTypeB],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'Evelyn, Blaise, Pansy, and Draco gather around the study table for a quiet table discussion.',
    dialogue: 'Nobody else knows yet.',
    speaker: 'Draco Malfoy',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenarioFourPersonB.activeInteraction?.interactionId === quadTalkTypeB.id,
    '4 active participants must activate matching 4-person Type B asset'
  );

  const stage4PersonB = directStoryPlayStage({
    turn: { ...scenario1A, activeInteraction: scenarioFourPersonB.activeInteraction },
    authoritativeScene: savedScene,
    allCharacters: characters,
    activeBook: book,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: 'Nobody else knows yet.',
    effectiveNarration: '',
    activeInteraction: scenarioFourPersonB.activeInteraction,
    allInteractions: [quadTalkTypeB],
  });
  assert(
    stage4PersonB.activeInteractionRender?.mode === 'full_scene' &&
      stage4PersonB.renderedCharacters.length === 0,
    'Type B 4-person interaction must replace entire scene and hide all ordinary sprites'
  );

  // 4-participant act must NOT activate a 2-person or 3-person asset when 4-person asset is absent
  const fourPersonRejects2And3 = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: trioTalkTypeA.id,
      participantIds: ['protagonist', 'blaise_zabini', 'pansy_parkinson', 'draco_malfoy'],
    },
    availableInteractions: [blaiseTalkTypeA, trioTalkTypeA],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'Evelyn, Blaise, Pansy, and Draco are huddled talking together around the table.',
    dialogue: 'All four of us agree.',
    speaker: 'Draco Malfoy',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    fourPersonRejects2And3.activeInteraction === null,
    '2-person and 3-person assets must NOT activate when 4 participants are actively interacting'
  );

  // ---------------------------------------------------------------------------
  // Scenario 3: Pansy is merely present in background and does NOT participate -> 2-person asset MAY activate!
  // ---------------------------------------------------------------------------
  const scenario3BackgroundObserverA = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: blaiseTalkTypeA.id,
      participantIds: ['protagonist', 'blaise_zabini'],
    },
    availableInteractions: pairTypeAOnly,
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters, // Pansy IS in the room/scene!
    currentScene: savedScene,
    narration: 'You and Blaise sit by the fire talking in the common room while Pansy reads silently by the window across the room.',
    dialogue: 'Do you think Moody noticed anything?',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario3BackgroundObserverA.activeInteraction?.interactionId === blaiseTalkTypeA.id,
    'Scenario 3 (Type A): Background Pansy reading quietly must NOT block 2-person Type A interaction'
  );

  const scenario3BackgroundObserverB = evaluateInteractionLifecycle({
    rawInteractionUpdate: undefined, // Also verify contextual matching with background Pansy!
    availableInteractions: pairTypeBOnly,
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    currentScene: savedScene,
    narration: 'Pansy sits alone across the room, buried in her textbook and paying no attention. Meanwhile, you and Blaise begin talking by the emerald hearth in the common room.',
    dialogue: 'Keep your voice low.',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    scenario3BackgroundObserverB.activeInteraction?.interactionId === blaiseTalkTypeB.id,
    'Scenario 3 (Type B): Background Pansy sitting alone across the room must NOT block 2-person Type B interaction'
  );

  // ---------------------------------------------------------------------------
  // Scenario 4: Mentioned as happening later / planned / anticipated / noun-only -> NO asset activates yet!
  // ---------------------------------------------------------------------------
  const earlyFutureCases = [
    {
      label: 'Explicit plan for later tonight',
      narration: 'You spot Blaise across the Slytherin common room and plan to talk with him later tonight after dinner.',
      dialogue: '',
    },
    {
      label: 'Going to / about to talk',
      narration: 'You walk into the common room, about to talk with Blaise before Filch bangs on the portrait.',
      dialogue: '',
    },
    {
      label: 'Invited / suggested talking later in dialogue',
      narration: 'Blaise glances up briefly before gathering his quill.',
      dialogue: 'Meet me by the hearth later so we can talk in the common room.',
    },
    {
      label: 'Noun-only co-presence without talking yet',
      narration: 'You step into the Slytherin common room where Blaise is standing near the mantlepiece.',
      dialogue: '',
    },
  ];

  for (const testCase of earlyFutureCases) {
    for (const assetSet of [pairTypeAOnly, pairTypeBOnly]) {
      const targetId = assetSet[0].id;
      const res = evaluateInteractionLifecycle({
        rawInteractionUpdate: {
          action: 'start',
          interactionId: targetId,
          participantIds: ['protagonist', 'blaise_zabini'],
          reason: testCase.label,
        },
        availableInteractions: assetSet,
        activeBook: book,
        allCharacters: characters,
        resolvedTurnCharacters: savedScene.characters,
        currentScene: savedScene,
        narration: testCase.narration,
        dialogue: testCase.dialogue,
        speaker: testCase.dialogue ? 'Blaise Zabini' : undefined,
        resolvedBackgroundId: 'slytherin_common_room',
      });
      assert(
        res.activeInteraction === null,
        `Scenario 4 (${assetSet[0].type} - ${testCase.label}): Must NOT activate before interaction actually begins`
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Scenario 5: Interaction actually begins in a later beat (later turn AND later segment in same turn!)
  // ---------------------------------------------------------------------------
  // 5a: Multi-turn (Turn 1 anticipates -> null; Turn 2 begins with "Minutes later..." -> activates!)
  const turn1Anticipate = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'dungeon_corridor',
      locationName: 'Dungeon Corridor',
      sceneUpdate: { transition: false, location: 'Dungeon Corridor', locationId: 'dungeon_corridor', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      interactionUpdate: {
        action: 'start',
        interactionId: blaiseTalkTypeB.id,
        participantIds: ['protagonist', 'blaise_zabini'],
        reason: 'Heading to common room to talk later',
      },
      narration: 'You and Blaise walk down the corridor, agreeing you will talk in the common room later once you get inside.',
      dialogue: [{ speaker: 'Blaise Zabini', text: 'Let us wait until we reach the fire.' }],
    },
    backgrounds,
    characters,
    null,
    { name: protagonist.name },
    book,
    { interactions: pairTypeBOnly, playerAction: 'Walk back toward the common room with Blaise.' }
  );
  assert(
    turn1Anticipate.activeInteraction === null && turn1Anticipate.backgroundId === 'dungeon_corridor',
    'Scenario 5a Turn 1: Heading toward common room to talk later keeps dungeon_corridor & does NOT activate Type B early'
  );

  const turn2ActualStart = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      sceneUpdate: { transition: true, location: 'Slytherin Common Room', previousLocation: 'Dungeon Corridor', locationId: 'slytherin_common_room', reason: 'physical_arrival' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      interactionUpdate: {
        action: 'start',
        interactionId: blaiseTalkTypeB.id,
        participantIds: ['protagonist', 'blaise_zabini'],
        reason: 'They arrive and begin talking by the hearth',
      },
      narration: 'Minutes later, inside the common room, you and Blaise sink into the armchairs and start talking about tomorrow’s Potions class.',
      dialogue: [{ speaker: 'Blaise Zabini', text: 'All right. Tell me everything Slughorn asked you.' }],
    },
    backgrounds,
    characters,
    null,
    { name: protagonist.name },
    book,
    {
      interactions: pairTypeBOnly,
      previousTurn: turn1Anticipate,
      playerAction: 'Step inside and sit with Blaise.',
    }
  );
  assert(
    turn2ActualStart.activeInteraction?.interactionId === blaiseTalkTypeB.id &&
      turn2ActualStart.activeInteraction?.previousSceneState?.backgroundId === 'slytherin_common_room',
    'Scenario 5a Turn 2: Arriving & starting conversation (even about "tomorrow’s Potions class") activates Type B cleanly'
  );

  // 5b: Multi-segment turn where Seg 0 is pre-interaction (planning/walking) and Seg 1 actually begins interaction!
  const multiSegParsed = DeepSeekParser.sanitizeLiveResponse(
    {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      sceneUpdate: { transition: false, location: 'Slytherin Common Room', locationId: 'slytherin_common_room', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      interactionUpdate: {
        action: 'start',
        interactionId: blaiseTalkTypeA.id,
        participantIds: ['protagonist', 'blaise_zabini'],
        reason: 'Interaction starts in second beat',
      },
      segments: [
        {
          type: 'narration',
          text: 'You step through the stone archway into the Slytherin common room, planning to talk with Blaise once he finishes putting away his books.',
        },
        {
          type: 'dialogue',
          speaker: 'Blaise Zabini',
          narrative: 'Moments later, Blaise closes his satchel, crosses to the hearth, and begins talking with you quietly while Pansy reads silently across the room.',
          text: 'Now we actually have a moment to talk.',
        },
      ],
    },
    characters,
    protagonist.name
  );

  const multiSegTurn = AiOrchestrator.resolveAndSanitizeTurn(
    multiSegParsed,
    backgrounds,
    characters,
    savedScene,
    { name: protagonist.name },
    book,
    { interactions: pairTypeAOnly }
  );
  assert(
    Boolean(multiSegTurn.segments && multiSegTurn.segments.length >= 2),
    'Multi-segment turn must retain segments'
  );
  const seg0State = resolveActiveSegmentInteractionState({
    turn: multiSegTurn,
    activeSegment: multiSegTurn.segments![0],
    segmentIndex: 0,
  });
  const seg1State = resolveActiveSegmentInteractionState({
    turn: multiSegTurn,
    activeSegment: multiSegTurn.segments![1],
    segmentIndex: 1,
  });
  assert(
    seg0State === null,
    'Scenario 5b Segment 0: Planning beat must have activeInteraction === null (NOT early activation!)'
  );
  assert(
    seg1State?.interactionId === blaiseTalkTypeA.id,
    'Scenario 5b Segment 1: Actual enactment beat must activate Type A interaction on Segment 1!'
  );

  const stageSeg0 = directStoryPlayStage({
    turn: multiSegTurn,
    activeSegment: multiSegTurn.segments![0],
    authoritativeScene: savedScene,
    allCharacters: characters,
    activeBook: book,
    isConversationStage: false,
    hasSpokenDialogue: false,
    effectiveSpeaker: '',
    effectiveDialogue: '',
    effectiveNarration: multiSegTurn.segments![0].narration || '',
    activeInteraction: seg0State,
    allInteractions: pairTypeAOnly,
  });
  assert(
    stageSeg0.activeInteractionRender == null && stageSeg0.renderedCharacters.length >= 1,
    'Stage Director on Segment 0 must show normal individual sprites before interaction begins'
  );

  const stageSeg1 = directStoryPlayStage({
    turn: multiSegTurn,
    activeSegment: multiSegTurn.segments![1],
    authoritativeScene: savedScene,
    allCharacters: characters,
    activeBook: book,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Blaise Zabini',
    effectiveDialogue: multiSegTurn.segments![1].text,
    effectiveNarration: multiSegTurn.segments![1].narration || '',
    activeInteraction: seg1State,
    allInteractions: pairTypeAOnly,
  });
  assert(
    stageSeg1.activeInteractionRender?.interaction.id === blaiseTalkTypeA.id &&
      stageSeg1.renderedCharacters.every((c) => c.characterId !== 'blaise_zabini' && c.characterId !== 'evelyn_protagonist'),
    'Stage Director on Segment 1 must switch to Type A sprite and hide participating Evelyn & Blaise'
  );

  // ---------------------------------------------------------------------------
  // Scenario 6: Interaction ends -> previous visual state restored cleanly (Type A & Type B, mid-turn & next-turn!)
  // ---------------------------------------------------------------------------
  const typeBActiveWithBystanderTurn = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      sceneUpdate: { transition: false, location: 'Slytherin Common Room', locationId: 'slytherin_common_room', reason: 'within_same_location' },
      characters: [
        { characterId: 'evelyn_protagonist', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      interactionUpdate: {
        action: 'start',
        interactionId: blaiseTalkTypeB.id,
        participantIds: ['protagonist', 'blaise_zabini'],
      },
      narration: 'You and Blaise sit talking by the emerald hearth while Pansy sits quietly across the room reading.',
      dialogue: [{ speaker: 'Blaise Zabini', text: 'Just keep an eye on Malfoy.' }],
    },
    backgrounds,
    characters,
    savedScene,
    { name: protagonist.name },
    book,
    { interactions: pairTypeBOnly }
  );
  assert(
    typeBActiveWithBystanderTurn.activeInteraction?.interactionId === blaiseTalkTypeB.id,
    'Type B setup active before ending'
  );

  const typeBEndRestoredTurn = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      sceneUpdate: { transition: false, location: 'Slytherin Common Room', locationId: 'slytherin_common_room', reason: 'within_same_location' },
      characters: [
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      interactionUpdate: {
        action: 'end',
        interactionId: blaiseTalkTypeB.id,
        reason: 'Blaise stands up and conversation ends.',
      },
      narration: 'Blaise stands up from the armchair and the conversation ends as he stretches his arms.',
      dialogue: [{ speaker: 'Blaise Zabini', text: 'I should turn in for the night.' }],
    },
    backgrounds,
    characters,
    savedScene,
    { name: protagonist.name },
    book,
    {
      interactions: pairTypeBOnly,
      previousTurn: typeBActiveWithBystanderTurn,
      activeInteraction: typeBActiveWithBystanderTurn.activeInteraction,
    }
  );
  assert(
    typeBEndRestoredTurn.activeInteraction === null &&
      typeBEndRestoredTurn.backgroundId === 'slytherin_common_room' &&
      typeBEndRestoredTurn.characters.some((c) => c.characterId === 'pansy_parkinson') &&
      typeBEndRestoredTurn.characters.some((c) => c.characterId === 'evelyn_protagonist') &&
      typeBEndRestoredTurn.characters.some((c) => c.characterId === 'blaise_zabini'),
    'Scenario 6 (Type B End): Must restore previous background, lighting, AND pre-interaction scene characters (including Pansy & protagonist)'
  );

  // Mid-turn Type A end inside segments: Seg 0 active -> Seg 1 pulls away -> Seg 1 restores null
  const midTurnEndEval = evaluateTurnInteractionLifecycle({
    availableInteractions: pairTypeAOnly,
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: savedScene.characters,
    previousTurn: scenario1A,
    segments: [
      { narration: 'Blaise continues talking quietly with you beside the fire.', text: 'That is all I know.' },
      { narration: 'Hearing footsteps on the stairs, Blaise stops talking and steps apart.', text: 'Later then.' },
    ],
    resolvedBackgroundId: 'slytherin_common_room',
  });
  assert(
    midTurnEndEval.segmentActiveInteractions[0]?.interactionId === blaiseTalkTypeA.id &&
      midTurnEndEval.segmentActiveInteractions[1] === null &&
      midTurnEndEval.activeInteraction === null,
    'Scenario 6 (Mid-turn end): Segment 0 keeps interaction active and Segment 1 ends it cleanly'
  );

  // ---------------------------------------------------------------------------
  // Scenario 7: Ambiguous or incomplete participant lists MUST NOT activate incorrectly!
  // ---------------------------------------------------------------------------
  const ambiguousAssets: InteractionAsset[] = [
    {
      ...blaiseTalkTypeA,
      id: 'ambig_display_name',
      name: 'Ambiguous Display Name Participant',
      participantIds: ['protagonist', 'Blaise Zabini'], // Display name, NOT stable character ID!
    },
    {
      ...blaiseTalkTypeA,
      id: 'ambig_single_entry',
      name: 'Incomplete Single Participant',
      participantIds: ['blaise_zabini'], // Fewer than 2!
    },
    {
      ...blaiseTalkTypeA,
      id: 'ambig_unknown_id',
      name: 'Unknown Participant ID',
      participantIds: ['protagonist', 'mystery_stranger_xyz'],
    },
    {
      ...blaiseTalkTypeA,
      id: 'ambig_duplicate_protagonist',
      name: 'Duplicate Protagonist',
      participantIds: ['protagonist', 'evelyn_protagonist'], // Both resolve to same character!
    },
    {
      ...blaiseTalkTypeA,
      id: 'ambig_pronoun',
      name: 'Pronoun Participant',
      participantIds: ['protagonist', 'she'],
    },
  ];

  for (const badAsset of ambiguousAssets) {
    const regCheck = validateAssetParticipantRegistry({
      interaction: badAsset,
      allCharacters: characters,
      protagonistChar: protagonist,
    });
    assert(
      !regCheck.ok,
      `Scenario 7: Registry validation must reject ambiguous/incomplete asset "${badAsset.id}"`
    );

    const evalCheck = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: badAsset.id,
      },
      availableInteractions: [badAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: savedScene.characters,
      currentScene: savedScene,
      narration: 'You and Blaise sit by the hearth talking in the common room.',
      dialogue: 'Did you hear?',
      speaker: 'Blaise Zabini',
      resolvedBackgroundId: 'slytherin_common_room',
    });
    assert(
      evalCheck.activeInteraction === null,
      `Scenario 7: Runtime evaluation must refuse activating ambiguous/incomplete asset "${badAsset.id}"`
    );
  }

  // Prompt serialization also excludes ambiguous assets cleanly
  const promptExcludingAmbiguous = formatInteractionsForPrompt({
    interactions: [...ambiguousAssets, blaiseTalkTypeA],
    characters,
    activeBook: book,
  });
  assert(
    promptExcludingAmbiguous.serialized.length === 1 &&
      promptExcludingAmbiguous.serialized[0].id === blaiseTalkTypeA.id,
    'Scenario 7: Prompt serialization must exclude ambiguous/incomplete assets and keep only valid stable-ID assets'
  );

  console.log('✅ All Interaction Timing & Exact Participant Matching Tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Interaction Timing & Participant tests failed:', err);
  process.exit(1);
});
