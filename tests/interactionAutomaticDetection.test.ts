import { createInteractionAsset, PROTAGONIST_PARTICIPANT_ID } from '../src/services/interactionAssetService';
import {
  evaluateInteractionLifecycle,
  evaluateTurnInteractionLifecycle,
  resolveActiveSegmentInteractionState,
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

  async getBackgrounds() { return Array.from(this.backgrounds.values()); }
  async getBackground(id: string) { return this.backgrounds.get(id) || null; }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, bg);
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) { this.backgrounds.delete(id); }
  async getCharacters() { return Array.from(this.characters.values()); }
  async getCharacter(id: string) { return this.characters.get(id) || null; }
  async saveCharacter(c: CharacterAsset) { this.characters.set(c.id, c); }
  async saveCharacterExpression() {}
  async deleteCharacterExpression() {}
  async deleteCharacter(id: string) { this.characters.delete(id); }
  async getBlob(id: string) { return this.blobs.get(id) || null; }
  async getBlobUrl(id: string) { return this.blobs.has(id) ? `blob://mem/${id}` : null; }
  async saveBlob(id: string, blob: Blob) { this.blobs.set(id, blob); }
  async deleteBlob(id: string) { this.blobs.delete(id); }
  async getAllBlobIds() { return Array.from(this.blobs.keys()); }
  async getScenes() { return Array.from(this.scenes.values()); }
  async getScene(id: string) { return this.scenes.get(id) || null; }
  async saveScene(s: SceneConfig) { this.scenes.set(s.id, s); }
  async deleteScene(id: string) { this.scenes.delete(id); }
  async getImportedStories() { return Array.from(this.stories.values()); }
  async getImportedStory(id: string) { return this.stories.get(id) || null; }
  async repairPollutedStories() { return { repairedCount: 0 }; }
  async saveImportedStory(s: ImportedStoryRecord) { this.stories.set(s.id, s); }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getImportedSources() { return []; }
  async getImportedSource() { return null; }
  async saveImportedSource() {}
  async deleteImportedSource() {}
  async getBooks() { return Array.from(this.books.values()); }
  async getBook(id: string) { return this.books.get(id) || null; }
  async saveBook(b: BookRecord) { this.books.set(b.id, b); }
  async deleteBook(id: string) { this.books.delete(id); }
  async getActiveBookId() { return null; }
  async setActiveBookId() {}
  async getActiveStoryId() { return null; }
  async setActiveStoryId() {}
  async saveAiSettings() {}
  async getAiSettings() { return null; }
  async getSetting<T = any>(key: string) { return (this.settings.get(key) as T) ?? null; }
  async saveSetting<T = any>(key: string, value: T) { this.settings.set(key, value); }
  async getAllSettings() { return []; }
  async deleteSetting(key: string) { this.settings.delete(key); }
  async getDiaryEntries() { return []; }
  async saveDiaryEntry() {}
  async deleteDiaryEntry() {}
  async getCustomFonts() { return []; }
  async saveCustomFont() {}
  async deleteCustomFont() {}
  async getInteractions() { return Array.from(this.interactions.values()); }
  async getInteraction(id: string) { return this.interactions.get(id) || null; }
  async saveInteraction(i: InteractionAsset, blob?: Blob) {
    this.interactions.set(i.id, i);
    if (blob) this.blobs.set(i.blobId, blob);
  }
  async deleteInteraction(id: string) { this.interactions.delete(id); }
  async replaceWorkspaceStores() {}
  async backupPreMigration() { return { timestamp: 0, storyCount: 0, backupKey: 'b' }; }
  async getPreMigrationBackup() { return null; }
  async migrateExistingStoryToBook1() { return null; }
  async migrateToUnifiedBookSources() { return { migratedCount: 0, backupKey: 'b' }; }
  async exportPackage(): Promise<ExportPackage> {
    return { version: 1, exportedAt: '', backgrounds: [], characters: [], scenes: [] };
  }
  async importPackage() { return { importedBgs: 0, importedChars: 0, importedScenes: 0 }; }
  async getStorageEstimate() { return { usedBytes: 0, quotaBytes: 1, percent: 0 }; }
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
  console.log('🧪 Running Automatic Interaction Asset Detection & Matching Tests (Type A & Type B, Gemini & DeepSeek)...');
  const repo = new MemoryRepo();

  const book: BookRecord = {
    id: 'book_auto_detect',
    title: 'Slytherin Nights',
    universe: 'Hogwarts',
    genre: 'Drama',
    description: 'Testing automatic app-level interaction detection.',
    status: 'in_progress',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lastPlayedAt: Date.now(),
    activeStoryId: 'story_auto_detect',
    characterIds: ['player_mc', 'blaise_zabini', 'pansy_parkinson', 'draco_malfoy'],
    interactionIds: [],
  };
  await repo.saveBook(book);

  const commonRoomBg: BackgroundAsset = {
    id: 'slytherin_common_room',
    name: 'Slytherin Common Room',
    blobId: 'bg_cr',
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
  const greatHallBg: BackgroundAsset = {
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'bg_gh',
    tags: ['great hall'],
    environment: 'indoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 64,
    isShared: true,
    updatedAt: Date.now(),
  };
  const libraryBg: BackgroundAsset = {
    id: 'hogwarts_library',
    name: 'Library',
    blobId: 'bg_lib',
    tags: ['library'],
    environment: 'indoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 64,
    isShared: true,
    updatedAt: Date.now(),
  };
  const backgrounds = [commonRoomBg, greatHallBg, libraryBg];

  const protagonist = makeChar('player_mc', 'Evelyn Reed', ['Evelyn'], true);
  const blaise = makeChar('blaise_zabini', 'Blaise Zabini', ['Blaise']);
  const pansy = makeChar('pansy_parkinson', 'Pansy Parkinson', ['Pansy']);
  const draco = makeChar('draco_malfoy', 'Draco Malfoy', ['Draco']);
  const characters = [protagonist, blaise, pansy, draco];

  const commonRoomScene: SceneConfig = {
    id: 'scene_slytherin_cr',
    name: 'Slytherin Common Room',
    backgroundId: 'slytherin_common_room',
    lighting: 'dim',
    characters: [
      { characterId: 'player_mc', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left' },
      { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right' },
      { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right' },
    ],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  // NOTE: triggerTags deliberately EMPTY to prove natural description + participant + location matching works with zero manual tags!
  const typeAAsset = await createInteractionAsset(
    {
      id: 'auto_blaise_cr_a',
      name: 'Common Room Chat (Type A)',
      type: 'character_sprite',
      description: 'Blaise and me talking in the common room',
      location: 'Common Room',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini'],
      triggerTags: [],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('auto_a'),
    },
    repo
  );

  const typeBAsset = await createInteractionAsset(
    {
      id: 'auto_blaise_cr_b',
      name: 'Common Room Chat (Type B)',
      type: 'full_scene',
      description: 'Blaise and me talking in the common room',
      location: 'Common Room',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini'],
      triggerTags: [],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('auto_b'),
    },
    repo
  );

  const libraryTalkAsset = await createInteractionAsset(
    {
      id: 'auto_blaise_lib_b',
      name: 'Library Study Chat (Type B)',
      type: 'full_scene',
      description: 'Blaise and me talking quietly in the library',
      location: 'Library',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini'],
      triggerTags: [],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('auto_lib'),
    },
    repo
  );

  const hugOtherActionAsset = await createInteractionAsset(
    {
      id: 'auto_blaise_hug_a',
      name: 'Comforting Hug with Blaise',
      type: 'character_sprite',
      description: 'Blaise and me hugging closely',
      location: 'Common Room',
      participantIds: [PROTAGONIST_PARTICIPANT_ID, 'blaise_zabini'],
      triggerTags: [],
      bookId: book.id,
      isShared: false,
      imageBlob: makeBlob('auto_hug'),
    },
    repo
  );

  // ---------------------------------------------------------------------------
  // Test 1 & 2: Explicit "(Me and Blaise talking in the common room)" + Natural Wording Variations
  // WITHOUT any AI interactionUpdate instruction, for BOTH Type A and Type B!
  // ---------------------------------------------------------------------------
  const naturalPhrasings = [
    '(Me and Blaise talking in the common room)',
    'Me and Blaise talking in the common room.',
    'You and Blaise are talking in the common room.',
    'Blaise sits beside you and starts talking.',
    'You spend some time talking with Blaise in the Slytherin common room.',
    'You and Blaise chat quietly beside the emerald fire in the common room.',
    'Blaise strikes up a conversation with you in the common room.',
  ];

  for (const phrasing of naturalPhrasings) {
    for (const assetSet of [[typeAAsset], [typeBAsset]]) {
      const target = assetSet[0];
      const res = evaluateInteractionLifecycle({
        rawInteractionUpdate: undefined, // AI omitted interactionUpdate completely!
        availableInteractions: assetSet,
        activeBook: book,
        allCharacters: characters,
        resolvedTurnCharacters: commonRoomScene.characters,
        currentScene: commonRoomScene,
        playerCharacterProfile: { name: protagonist.name, attributes: {}, confirmedAt: 1 },
        narration: phrasing,
        dialogue: 'Did you finish the Potions essay?',
        speaker: 'Blaise Zabini',
        resolvedBackgroundId: 'slytherin_common_room',
        resolvedLocationName: 'Slytherin Common Room',
      });

      assert(
        res.activeInteraction?.interactionId === target.id &&
          res.decision.action === 'start' &&
          res.decision.source === 'contextual' &&
          res.decision.activationSucceeded === true &&
          (res.decision.matchScore ?? 0) >= 3 &&
          Boolean(res.decision.currentBeatText) &&
          Boolean(res.decision.detectedAction?.includes('talking')) &&
          Boolean(res.decision.detectedParticipantIds?.includes('player_mc')) &&
          Boolean(res.decision.detectedParticipantIds?.includes('blaise_zabini')) &&
          Boolean(res.decision.candidateEvaluations?.some((c) => c.interactionId === target.id && c.accepted)),
        `Tests 1 & 2 (${target.type}) failed to auto-detect phrasing: "${phrasing}". Reason: ${res.decision.reason}`
      );
    }
  }

  // Test 2b: Even when wrong-action or other-location assets exist, priority picks Common Room Talking over Library Talking or Hugging
  const priorityTest = evaluateInteractionLifecycle({
    rawInteractionUpdate: undefined,
    availableInteractions: [libraryTalkAsset, hugOtherActionAsset, typeBAsset],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: commonRoomScene.characters,
    currentScene: commonRoomScene,
    narration: 'You and Blaise are talking quietly in the common room.',
    dialogue: 'What did Snape say?',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
    resolvedLocationName: 'Slytherin Common Room',
  });
  assert(
    priorityTest.activeInteraction?.interactionId === typeBAsset.id &&
      priorityTest.decision.candidateEvaluations?.find((c) => c.interactionId === libraryTalkAsset.id)?.accepted === false &&
      priorityTest.decision.candidateEvaluations?.find((c) => c.interactionId === hugOtherActionAsset.id)?.accepted === false,
    'Priority matching must choose Common Room Talking and reject Library/Hug assets with diagnostic reasons'
  );

  // Location guard: Common Room asset must NOT fire when explicitly in the Great Hall
  const wrongLocationTest = evaluateInteractionLifecycle({
    rawInteractionUpdate: undefined,
    availableInteractions: [typeAAsset, typeBAsset],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: commonRoomScene.characters,
    currentScene: null,
    narration: 'You and Blaise are talking across the bench.',
    dialogue: 'Pass the pumpkin juice.',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'great_hall',
    resolvedLocationName: 'Great Hall',
  });
  assert(
    wrongLocationTest.activeInteraction === null &&
      Boolean(wrongLocationTest.decision.candidateEvaluations?.every((c) => c.locationMatchOk === false)),
    'Asset with explicit Common Room location must reject when scene location is Great Hall'
  );

  // ---------------------------------------------------------------------------
  // Test 3: Player, Blaise, and Pansy actively interacting -> 2-person asset REJECTED (without AI instruction too!)
  // ---------------------------------------------------------------------------
  for (const assetSet of [[typeAAsset], [typeBAsset]]) {
    const trioRejected = evaluateInteractionLifecycle({
      rawInteractionUpdate: undefined,
      availableInteractions: assetSet,
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: commonRoomScene.characters,
      currentScene: commonRoomScene,
      narration: 'You, Blaise, and Pansy huddle together in the common room, talking over the Quidditch plan.',
      dialogue: 'Make sure neither Gryffindor chaser sees us.',
      speaker: 'Pansy Parkinson',
      resolvedBackgroundId: 'slytherin_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });
    assert(
      trioRejected.activeInteraction === null &&
        trioRejected.decision.activationSucceeded === false &&
        Boolean(trioRejected.decision.detectedParticipantIds?.includes('pansy_parkinson')) &&
        Boolean(trioRejected.decision.candidateEvaluations?.[0]?.participantMatchOk === false),
      `Test 3 (${assetSet[0].type}): 2-person asset must be rejected when Player, Blaise, and Pansy all actively interact`
    );
  }

  // ---------------------------------------------------------------------------
  // Test 4: Pansy is merely present in background -> 2-person asset STILL activates!
  // ---------------------------------------------------------------------------
  const passivePhrasings = [
    'You and Blaise are talking in the common room while Pansy reads quietly across the room.',
    'Pansy is standing quietly by the window, paying no mind. Meanwhile, you and Blaise start talking in the common room.',
  ];
  for (const phrasing of passivePhrasings) {
    for (const assetSet of [[typeAAsset], [typeBAsset]]) {
      const passiveOk = evaluateInteractionLifecycle({
        rawInteractionUpdate: undefined,
        availableInteractions: assetSet,
        activeBook: book,
        allCharacters: characters,
        resolvedTurnCharacters: commonRoomScene.characters,
        currentScene: commonRoomScene,
        narration: phrasing,
        dialogue: 'Let us review the charm.',
        speaker: 'Blaise Zabini',
        resolvedBackgroundId: 'slytherin_common_room',
        resolvedLocationName: 'Slytherin Common Room',
      });
      assert(
        passiveOk.activeInteraction?.interactionId === assetSet[0].id &&
          Boolean(passiveOk.decision.passiveParticipantIds?.includes('pansy_parkinson')),
        `Test 4 (${assetSet[0].type}): Background observer Pansy must NOT block 2-person asset for "${phrasing}"`
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Test 5 & 6: Mentioned as future event (no premature activation) -> activates on later beat when it begins!
  // ---------------------------------------------------------------------------
  const futureCheck = evaluateInteractionLifecycle({
    rawInteractionUpdate: undefined,
    availableInteractions: [typeAAsset, typeBAsset],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: commonRoomScene.characters,
    currentScene: commonRoomScene,
    narration: 'You wave to Blaise across the common room, planning to talk with him later tonight once everyone goes to bed.',
    dialogue: 'Let us talk in the common room later after curfew.',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
    resolvedLocationName: 'Slytherin Common Room',
  });
  assert(
    futureCheck.activeInteraction === null &&
      Boolean(futureCheck.decision.candidateEvaluations?.every((c) => c.timingMatchOk === false)),
    'Test 5: Future mention of talking must NOT activate prematurely'
  );

  // Multi-segment beat without AI interactionUpdate: Seg 0 future/arrival, Seg 1 actual start
  const multiSegAuto = evaluateTurnInteractionLifecycle({
    rawInteractionUpdate: undefined,
    availableInteractions: [typeBAsset],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: commonRoomScene.characters,
    currentScene: commonRoomScene,
    segments: [
      {
        narration: 'You walk into the Slytherin common room, about to talk with Blaise once he puts down his quill.',
        text: '',
      },
      {
        narration: '(Me and Blaise talking in the common room)',
        speaker: 'Blaise Zabini',
        text: 'Finally, a quiet moment to talk.',
      },
    ],
    resolvedBackgroundId: 'slytherin_common_room',
    resolvedLocationName: 'Slytherin Common Room',
  });
  assert(
    multiSegAuto.segmentActiveInteractions[0] === null &&
      multiSegAuto.segmentActiveInteractions[1]?.interactionId === typeBAsset.id &&
      multiSegAuto.segmentDecisions[1]?.activationSucceeded === true,
    'Test 6: Multi-segment turn must stay null on future Segment 0 and auto-activate on actual Segment 1'
  );

  // ---------------------------------------------------------------------------
  // Test 7 & 8: Gemini AND DeepSeek parity (including speaker:"Narrator" "(Me and Blaise talking in the common room)"),
  // ongoing stability (no re-trigger/flicker), Type A vs Type B stage rendering, and restoration on END!
  // ---------------------------------------------------------------------------
  // DeepSeek raw response with narrator parenthetical beat & NO interactionUpdate
  const deepseekRaw = DeepSeekParser.sanitizeLiveResponse(
    {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      characters: [
        { characterId: 'player_mc', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      dialogue: [
        { speaker: 'Narrator', text: '(Me and Blaise talking in the common room)' },
        { speaker: 'Blaise Zabini', text: 'So, what is our next move?' },
      ],
    },
    characters,
    protagonist.name
  );

  // Equivalent Gemini raw response with NO interactionUpdate
  const geminiRaw = DeepSeekParser.sanitizeLiveResponse(
    {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      characters: [
        { characterId: 'player_mc', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'pansy_parkinson', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      narration: '(Me and Blaise talking in the common room)',
      dialogue: [{ speaker: 'Blaise Zabini', text: 'So, what is our next move?' }],
    },
    characters,
    protagonist.name
  );

  assert(
    Boolean(deepseekRaw.segments?.some((s: any) => (s.narration || '').includes('Me and Blaise talking in the common room'))),
    'DeepSeek parser must preserve Narrator line as narration so "(Me and Blaise talking in the common room)" reaches interaction detection'
  );

  for (const [providerLabel, payload, asset] of [
    ['DeepSeek Type A', deepseekRaw, typeAAsset],
    ['Gemini Type A', geminiRaw, typeAAsset],
    ['DeepSeek Type B', deepseekRaw, typeBAsset],
    ['Gemini Type B', geminiRaw, typeBAsset],
  ] as const) {
    const startTurn = AiOrchestrator.resolveAndSanitizeTurn(
      payload,
      backgrounds,
      characters,
      commonRoomScene,
      { name: protagonist.name },
      book,
      { interactions: [asset], playerAction: 'Talk with Blaise in the common room' }
    );

    const activeSeg = startTurn.segments?.[startTurn.segments.length - 1] || null;
    const resolvedSegInter = resolveActiveSegmentInteractionState({
      turn: startTurn,
      activeSegment: activeSeg,
      segmentIndex: (startTurn.segments?.length || 1) - 1,
    });

    assert(
      resolvedSegInter?.interactionId === asset.id &&
        startTurn.interactionDecision?.action === 'start' &&
        startTurn.interactionDecision?.activationSucceeded === true,
      `${providerLabel}: Must auto-activate ${asset.type} without any AI interactionUpdate`
    );

    // Stage Director verification: Type A hides ONLY participants (keeps Pansy visible); Type B hides all ordinary sprites
    const stageActive = directStoryPlayStage({
      turn: startTurn,
      activeSegment: activeSeg,
      authoritativeScene: commonRoomScene,
      allCharacters: characters,
      activeBook: book,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Blaise Zabini',
      effectiveDialogue: 'So, what is our next move?',
      effectiveNarration: '(Me and Blaise talking in the common room)',
      activeInteraction: resolvedSegInter,
      allInteractions: [asset],
    });

    if (asset.type === 'character_sprite') {
      assert(
        stageActive.activeInteractionRender?.mode === 'character_sprite' &&
          stageActive.activeInteractionRender.interaction.id === asset.id &&
          stageActive.renderedCharacters.some((c) => c.characterId === 'pansy_parkinson') &&
          stageActive.renderedCharacters.every((c) => c.characterId !== 'player_mc' && c.characterId !== 'blaise_zabini'),
        `${providerLabel}: Type A must replace only Player & Blaise while preserving bystander Pansy & background`
      );
    } else {
      assert(
        stageActive.activeInteractionRender?.mode === 'full_scene' &&
          stageActive.activeInteractionRender.interaction.id === asset.id &&
          stageActive.renderedCharacters.length === 0,
        `${providerLabel}: Type B must replace entire scene composition and hide individual sprites`
      );
    }

    // Ongoing beat stability: follow-up line from protagonist keeps same activeInteraction cleanly (no flicker/switch)
    const continueTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        characters: [
          { characterId: 'player_mc', characterName: 'Evelyn Reed', expression: 'neutral', position: 'left', isSpeaking: true },
          { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: false },
        ],
        narration: 'You lean in closer, keeping your voice low.',
        dialogue: [{ speaker: protagonist.name, text: 'We wait until midnight.' }],
      },
      backgrounds,
      characters,
      commonRoomScene,
      { name: protagonist.name },
      book,
      {
        interactions: [asset],
        previousTurn: startTurn,
        activeInteraction: startTurn.activeInteraction,
      }
    );
    assert(
      continueTurn.activeInteraction?.interactionId === asset.id &&
        continueTurn.activeInteraction?.startedAt === startTurn.activeInteraction?.startedAt &&
        continueTurn.interactionDecision?.action === 'continue',
      `${providerLabel}: Continuing conversation must retain ongoing interaction cleanly without re-activating`
    );

    // End beat: interaction ends -> previous visual state restored!
    const endTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        characters: [
          { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        ],
        narration: 'Blaise stands up, says goodbye, and stops talking.',
        dialogue: [{ speaker: 'Blaise Zabini', text: 'See you tomorrow.' }],
      },
      backgrounds,
      characters,
      commonRoomScene,
      { name: protagonist.name },
      book,
      {
        interactions: [asset],
        previousTurn: continueTurn,
        activeInteraction: continueTurn.activeInteraction,
      }
    );
    assert(
      endTurn.activeInteraction === null &&
        endTurn.backgroundId === 'slytherin_common_room' &&
        endTurn.interactionDecision?.action === 'end' &&
        endTurn.characters.some((c) => c.characterId === 'pansy_parkinson') &&
        endTurn.characters.some((c) => c.characterId === 'player_mc'),
      `${providerLabel}: Ending interaction must restore previous background and scene characters`
    );
  }

  // Also test AI hallucinated wrong interactionId while a real valid asset matches:
  // App-level detector recovers the valid matching asset and logs aiProposalRejectionReason!
  const recoveryTest = evaluateInteractionLifecycle({
    rawInteractionUpdate: {
      action: 'start',
      interactionId: 'nonexistent_hallucinated_id',
      participantIds: ['protagonist', 'blaise_zabini'],
    },
    availableInteractions: [typeAAsset],
    activeBook: book,
    allCharacters: characters,
    resolvedTurnCharacters: commonRoomScene.characters,
    currentScene: commonRoomScene,
    narration: 'You and Blaise are talking in the common room.',
    dialogue: 'Wait a second.',
    speaker: 'Blaise Zabini',
    resolvedBackgroundId: 'slytherin_common_room',
    resolvedLocationName: 'Slytherin Common Room',
  });
  assert(
    recoveryTest.activeInteraction?.interactionId === typeAAsset.id &&
      recoveryTest.decision.aiProposalAccepted === false &&
      Boolean(recoveryTest.decision.aiProposalRejectionReason) &&
      recoveryTest.decision.source === 'contextual',
    'Application-level matcher must still activate valid matching asset even when AI emits an invalid interactionId'
  );

  console.log('✅ All Automatic Interaction Asset Detection & Matching tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Automatic Interaction Detection tests failed:', err);
  process.exit(1);
});
