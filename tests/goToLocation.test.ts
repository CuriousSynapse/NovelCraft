import fs from 'fs';
import path from 'path';
import {
  buildBookLocationDirectory,
  createCustomLocationTarget,
  formatExplicitLocationTransitionAction,
  formatExplicitLocationTransitionPromptDirective,
  isSameDestinationAsCurrent,
  toLocationTransitionTarget,
} from '../src/services/locationNavigationService';
import { resolveTurnSceneTransition } from '../src/services/sceneTransitionService';
import { findAuthoritativeSceneForPlay } from '../src/services/scenePersistenceService';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import { detectMissingAssetsForTurn } from '../src/services/assetMatcher';
import { executeStoryProgression } from '../src/services/storyProgressionController';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { createEmptyStoryMemoryState } from '../src/services/storyMemoryService';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();

  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }

  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }

  async getSetting(_key: string) {
    return null;
  }
}

const makeBg = (
  id: string,
  name: string,
  bookId: string,
  aliases: string[] = []
): BackgroundAsset => ({
  id,
  name,
  aliases,
  bookId,
  blobId: `blob_${id}`,
  tags: [],
  scaleMode: 'cover',
  focalPoint: { x: 50, y: 50 },
  zoom: 1,
  mimeType: 'image/png',
  fileSize: 100,
  updatedAt: 1,
});

const makeChar = (id: string, name: string, bookId: string): CharacterAsset => ({
  id,
  name,
  bookId,
  age: '15',
  currentAge: 15,
  currentAppearanceAge: 15,
  ageProgressionPolicy: 'keep_previous',
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'right',
  expressions: {
    neutral: {
      expression: 'neutral',
      label: 'Neutral',
      blobId: `blob_${id}_neutral`,
      mimeType: 'image/png',
      updatedAt: 1,
    },
  },
  tags: [],
  updatedAt: 1,
});

async function runTests() {
  console.log('🧪 Running Go To Location Tests...');

  const bookA: BookRecord = {
    id: 'book_a',
    title: 'Hogwarts Chronicles',
    description: 'Interactive Hogwarts novel',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    activeStoryId: 'story_a',
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    backgroundIds: ['great_hall', 'hogwarts_library', 'hogwarts_corridor', 'hogwarts_castle'],
    characterIds: ['harry', 'hermione', 'draco'],
    timeEngine: {
      bookId: 'book_a',
      migrationVersion: 1,
      currentDate: '1995-09-07',
      currentWeekday: 'Thursday',
      currentTime: '14:20',
      timeOfDay: 'afternoon',
      currentLocation: 'Great Hall',
      timelineStatus: 'confirmed',
      lastUpdatedBy: 'user',
      timelineHistory: [],
      lastConfirmedUpdate: {
        currentDate: '1995-09-07',
        currentTime: '14:20',
        timeOfDay: 'afternoon',
        timestamp: 1000,
      },
    },
  };

  const bgGreatHall = makeBg('great_hall', 'Great Hall', 'book_a', ['the great hall']);
  const bgLibrary = makeBg('hogwarts_library', 'Hogwarts Library', 'book_a', ['library']);
  const bgCorridor = makeBg('hogwarts_corridor', 'Hogwarts Corridor', 'book_a');
  const bgCastle = makeBg('hogwarts_castle', 'Hogwarts Castle', 'book_a');
  const bgOtherBook = makeBg('cyberpunk_bar', 'Neon Bar', 'book_other');
  const allBackgrounds = [bgGreatHall, bgLibrary, bgCorridor, bgCastle, bgOtherBook];

  const harry = makeChar('harry', 'Harry Potter', 'book_a');
  const hermione = makeChar('hermione', 'Hermione Granger', 'book_a');
  const draco = makeChar('draco', 'Draco Malfoy', 'book_a');
  const allChars = [harry, hermione, draco];

  const sceneGreatHall: SceneConfig = {
    id: 'scene_great_hall',
    name: 'Great Hall',
    bookId: 'book_a',
    backgroundId: 'great_hall',
    lighting: 'day',
    characters: [
      {
        characterId: 'draco',
        characterName: 'Draco Malfoy',
        expression: 'neutral',
        position: 'right',
      },
    ],
    createdAt: 1,
    updatedAt: 1,
  };

  const sceneLibrary: SceneConfig = {
    id: 'scene_library',
    name: 'Hogwarts Library',
    bookId: 'book_a',
    backgroundId: 'hogwarts_library',
    lighting: 'day',
    characters: [
      {
        characterId: 'hermione',
        characterName: 'Hermione Granger',
        expression: 'neutral',
        position: 'right',
      },
    ],
    createdAt: 2,
    updatedAt: 2,
  };

  const sceneOtherBook: SceneConfig = {
    id: 'scene_other',
    name: 'Neon Bar',
    bookId: 'book_other',
    backgroundId: 'cyberpunk_bar',
    characters: [],
    createdAt: 3,
    updatedAt: 3,
  };

  const savedScenesSnapshot = JSON.stringify([sceneGreatHall, sceneLibrary, sceneOtherBook]);
  const savedScenes = [sceneGreatHall, sceneLibrary, sceneOtherBook];

  const memory = createEmptyStoryMemoryState();
  memory.currentLocation = 'Great Hall';
  memory.currentLocationId = 'great_hall';
  memory.locationHistory = [
    {
      location: 'Hogwarts Corridor',
      locationId: 'hogwarts_corridor',
      previousLocation: 'Great Hall',
      turnId: 'turn_old_1',
      timestamp: 500,
    },
    {
      location: 'Astronomy Tower',
      locationId: 'astronomy_tower',
      previousLocation: 'Hogwarts Corridor',
      turnId: 'turn_old_2',
      timestamp: 800,
    },
  ];

  const storyA: ImportedStoryRecord = {
    id: 'story_a',
    title: 'Book A Story',
    transcriptFileName: 'story_a.json',
    originalTranscriptJson: '[]',
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    potentialConflicts: [],
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Staying for dinner?',
        narrative: 'Draco leans against the Slytherin table in the Great Hall.',
        timestamp: 900,
      },
    ],
    detectedCharacters: ['Draco Malfoy', 'Hermione Granger'],
    continuationPoint: {
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'Staying for dinner?',
      narration: 'Draco leans against the Slytherin table in the Great Hall.',
      sceneId: 'scene_great_hall',
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      manualLocationOverride: true, // Verify explicit Go To Location cleanly overrides stale manual lock
      characters: sceneGreatHall.characters,
      choices: [],
    },
    storyMemory: memory,
    createdAt: 1000,
    updatedAt: 1000,
  };

  // Test 1: Book-scoped directory, deduplication, recent locations, and sub-locations
  const directory = buildBookLocationDirectory({
    activeBook: bookA,
    activeStory: storyA,
    savedScenes,
    backgrounds: allBackgrounds,
    currentBackgroundId: 'great_hall',
    currentLocationName: 'Great Hall',
    currentSceneId: 'scene_great_hall',
    currentBackground: bgGreatHall,
  });

  assert(
    !directory.allDestinations.some((d) => d.destinationId === 'cyberpunk_bar'),
    'Other book scenes/backgrounds must not leak into active book directory'
  );
  assert(
    directory.knownLocations.some(
      (d) => d.destinationId === 'great_hall' && d.isCurrent && d.hasSavedScene
    ),
    'Current location (Great Hall) must be marked isCurrent with saved scene status'
  );
  assert(
    directory.knownLocations.some(
      (d) => d.destinationId === 'hogwarts_library' && !d.isCurrent && d.isInitialized
    ),
    'Known location (Hogwarts Library) must appear as initialized destination'
  );
  assert(
    directory.knownLocations.some((d) => d.destinationId === 'hogwarts_corridor') &&
      directory.knownLocations.some((d) => d.destinationId === 'hogwarts_castle'),
    'Distinct sub-locations (Hogwarts Corridor vs Hogwarts Castle) must not collapse'
  );
  assert(
    directory.recentLocations[0]?.destinationName === 'Astronomy Tower' &&
      !directory.recentLocations[0]?.isInitialized,
    'Recently visited uninitialized destination (Astronomy Tower) must appear in recentLocations ordered newest-first'
  );

  // Test 2: Current-location protection & Custom Destination resolution
  const libraryOpt = directory.knownLocations.find((d) => d.destinationId === 'hogwarts_library')!;
  const libraryTarget = toLocationTransitionTarget(libraryOpt);

  assert(
    isSameDestinationAsCurrent(
      { destinationName: 'Great Hall', backgroundId: 'great_hall' },
      directory.currentLocation
    ),
    'Selecting current location by name/id must be recognized as current'
  );
  assert(
    !isSameDestinationAsCurrent(libraryTarget, directory.currentLocation),
    'Selecting Hogwarts Library from Great Hall must NOT be blocked as current'
  );

  const customMatchedLib = createCustomLocationTarget('Library', directory);
  assert(
    Boolean(customMatchedLib && customMatchedLib.matchedExisting?.destinationId === 'hogwarts_library'),
    'Typing "Library" in Custom Destination should match existing Hogwarts Library asset'
  );
  assert(
    Boolean(createCustomLocationTarget('Great Hall', directory)?.isCurrent),
    'Typing current location in Custom Destination must flag isCurrent'
  );

  const customUninitialized = createCustomLocationTarget('Forbidden Forest Edge', directory);
  assert(
    Boolean(
      customUninitialized &&
        !customUninitialized.isCurrent &&
        !customUninitialized.target.isInitialized &&
        customUninitialized.target.backgroundId === 'forbidden_forest_edge'
    ),
    'Custom uninitialized location must generate clean canonical slug and isInitialized=false'
  );

  // Test 3: Prompt parity across DeepSeek & Gemini
  let capturedDeepSeekUserPrompt = '';
  const deepSeekConfig: AiProviderConfig = {
    provider: 'deepseek',
    deepseekApiKey: 'test-key',
    deepseekBaseUrl: 'https://api.deepseek.com',
    deepseekModel: 'deepseek-chat',
  };

  await AiOrchestrator.advanceStory({
    backgrounds: [bgGreatHall, bgLibrary, bgCorridor, bgCastle],
    characters: allChars,
    currentScene: sceneGreatHall,
    currentLocationName: 'Great Hall',
    manualLocationOverride: true,
    history: [{ speaker: 'Draco Malfoy', dialogue: 'Staying for dinner?' }],
    playerAction: formatExplicitLocationTransitionAction(libraryTarget),
    locationTransitionTarget: libraryTarget,
    aiConfig: deepSeekConfig,
    savedScenes,
    activeBook: bookA,
    streamOverride: false,
    onDebugRequestPayload: (payload) => {
      const msgs = (payload.messages as Array<{ role: string; content: string }>) || [];
      capturedDeepSeekUserPrompt = msgs[msgs.length - 1]?.content || '';
    },
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  backgroundId: 'hogwarts_library',
                  locationName: 'Hogwarts Library',
                  sceneUpdate: {
                    transition: true,
                    location: 'Hogwarts Library',
                    previousLocation: 'Great Hall',
                    locationId: 'hogwarts_library',
                    reason: 'physical_arrival',
                  },
                  protagonistEmotion: 'neutral',
                  protagonistExpression: 'neutral',
                  characters: [
                    {
                      characterId: 'hermione',
                      characterName: 'Hermione Granger',
                      emotion: 'neutral',
                      expression: 'neutral',
                      position: 'right',
                      isSpeaking: true,
                    },
                  ],
                  narrative:
                    'You leave the Great Hall behind and climb the quiet stone stairs into the Hogwarts Library.',
                  dialogue: [
                    {
                      speaker: 'Hermione Granger',
                      text: 'Over here—I saved a spot near the Arithmancy shelves.',
                      emotion: 'neutral',
                      expression: 'neutral',
                    },
                  ],
                  timeProposal: {
                    action: 'none',
                    narrativeCue: 'Short walk between rooms',
                    confidence: 'explicit',
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as any,
  });

  assert(
    capturedDeepSeekUserPrompt.includes('EXPLICIT PLAYER LOCATION TRANSITION REQUEST') &&
      capturedDeepSeekUserPrompt.includes('Hogwarts Library') &&
      capturedDeepSeekUserPrompt.includes('TIME & DATE CONSERVATION') &&
      capturedDeepSeekUserPrompt.includes('NON-TELEPORTATION') &&
      !capturedDeepSeekUserPrompt.includes('Manual Location Lock: Active'),
    'DeepSeek prompt must include transition rules and release prior manual location lock warning'
  );

  let capturedGeminiPayload: any = null;
  const geminiConfig: AiProviderConfig = {
    provider: 'gemini',
    geminiModel: 'gemini-4-hydrogen',
  };

  await AiOrchestrator.advanceStory({
    backgrounds: [bgGreatHall, bgLibrary, bgCorridor, bgCastle],
    characters: allChars,
    currentScene: sceneGreatHall,
    currentLocationName: 'Great Hall',
    history: [{ speaker: 'Draco Malfoy', dialogue: 'Staying for dinner?' }],
    playerAction: formatExplicitLocationTransitionAction(libraryTarget),
    locationTransitionTarget: libraryTarget,
    aiConfig: geminiConfig,
    savedScenes,
    activeBook: bookA,
    streamOverride: false,
    onDebugRequestPayload: (payload) => {
      capturedGeminiPayload = (payload.requestPayload as Record<string, any>) || null;
    },
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          backgroundId: 'hogwarts_library',
          locationName: 'Hogwarts Library',
          sceneUpdate: {
            transition: true,
            location: 'Hogwarts Library',
            previousLocation: 'Great Hall',
            locationId: 'hogwarts_library',
            reason: 'physical_arrival',
          },
          characters: [
            {
              characterId: 'hermione',
              characterName: 'Hermione Granger',
              emotion: 'neutral',
              expression: 'neutral',
              position: 'right',
              isSpeaking: true,
            },
          ],
          narrative: 'You step quietly through the oak doors of the Hogwarts Library.',
          dialogue: [
            {
              speaker: 'Hermione Granger',
              text: 'Quiet—Madam Pince is watching.',
              emotion: 'neutral',
              expression: 'neutral',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as any,
  });

  assert(
    Boolean(
      capturedGeminiPayload &&
        capturedGeminiPayload.locationTransitionTarget?.backgroundId === 'hogwarts_library' &&
        String(capturedGeminiPayload.locationTransitionPrompt || '').includes(
          'EXPLICIT PLAYER LOCATION TRANSITION REQUEST'
        )
    ),
    'Gemini request payload must include locationTransitionTarget and matching prompt directive'
  );

  // Test 4: Full progression execution (Great Hall -> Library) updates location, background, staging,
  // preserves fictional date/time, preserves saved SceneConfig, and prevents duplicates
  const repo = new InMemoryRepo();
  const currentGreatHallTurn: StoryTurn = {
    sceneId: 'scene_great_hall',
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    manualLocationOverride: true,
    characters: sceneGreatHall.characters.map((c) => ({
      ...c,
      isSpeaking: true,
    })),
    speaker: 'Draco Malfoy',
    dialogue: 'Staying for dinner?',
    narration: 'Draco leans against the Slytherin table in the Great Hall.',
  };

  const progResult = await executeStoryProgression({
    requestId: 'req_move_library_1',
    playerActionId: 'act_move_library_1',
    isRequestActive: () => true,
    actionText: formatExplicitLocationTransitionAction(libraryTarget),
    currentTurn: currentGreatHallTurn,
    history: [{ id: 'b1', speaker: 'Draco Malfoy', dialogue: 'Staying for dinner?' }],
    backgrounds: [bgGreatHall, bgLibrary, bgCorridor, bgCastle],
    characters: allChars,
    savedScenes,
    authoritativeScene: sceneGreatHall,
    activeStory: storyA,
    activeBook: bookA,
    stagedCharacters: sceneGreatHall.characters,
    effectiveBackgroundId: 'great_hall',
    aiConfig: geminiConfig,
    repository: repo as any,
    locationTransitionTarget: libraryTarget,
    // Simulate an AI that forgets transition:true -> deterministic transition service still moves cleanly!
    generateTurn: async (genParams) =>
      AiOrchestrator.resolveAndSanitizeTurn(
        {
          backgroundId: 'great_hall',
          locationName: 'Great Hall',
          sceneUpdate: {
            transition: false,
            location: 'Great Hall',
            locationId: 'great_hall',
            reason: 'scene_continuity',
          },
          narrative: 'You cross the entrance hall and enter the quiet Hogwarts Library.',
          dialogue: [
            {
              speaker: 'Hermione Granger',
              text: 'You made it just before curfew.',
              emotion: 'neutral',
              expression: 'neutral',
            },
          ],
          characters: [
            {
              characterId: 'hermione',
              characterName: 'Hermione Granger',
              expression: 'neutral',
              position: 'right',
              isSpeaking: true,
            },
          ],
          timeProposal: {
            action: 'advance_minutes',
            minutesDelta: 5,
            narrativeCue: 'Short walk from the Great Hall to the Library',
            confidence: 'explicit',
          },
        },
        genParams.backgrounds,
        genParams.characters,
        genParams.currentScene,
        genParams.playerCharacterProfile,
        genParams.activeBook,
        {
          savedScenes: genParams.savedScenes,
          manualLocationOverride: false,
          currentLocationName: genParams.currentLocationName,
          locationTransitionTarget: genParams.locationTransitionTarget,
        }
      ),
  });

  assert(progResult.status === 'committed', 'Transition to Library must commit cleanly');
  if (progResult.status === 'committed') {
    assert(
      progResult.nextTurn.backgroundId === 'hogwarts_library' &&
        progResult.nextTurn.locationName === 'Hogwarts Library' &&
        progResult.nextTurn.sceneId === 'scene_library' &&
        progResult.nextTurn.sceneUpdate?.transition === true &&
        !progResult.nextTurn.manualLocationOverride,
      'Resolved turn must land at Hogwarts Library with transition=true and clear old manual lock'
    );
    assert(
      progResult.updatedBook?.timeEngine?.currentDate === '1995-09-07' &&
        progResult.updatedBook?.timeEngine?.currentTime === '14:25',
      'Fictional date must be preserved while 5-minute walk advances clock from 14:20 to 14:25'
    );
    assert(
      progResult.updatedStory?.storyMemory?.currentLocation === 'Hogwarts Library' &&
        progResult.updatedStory?.storyMemory?.currentLocationId === 'hogwarts_library',
      'StoryMemory currentLocation must update to Hogwarts Library'
    );

    const destAuthScene = findAuthoritativeSceneForPlay(savedScenes, bookA, {
      explicitSceneId: progResult.nextTurn.sceneId,
      backgroundId: progResult.nextTurn.backgroundId,
      locationName: progResult.nextTurn.locationName,
    });
    assert(
      destAuthScene?.id === 'scene_library',
      'Authoritative SceneConfig lookup after arrival must resolve destination Library scene'
    );

    const stageDir = directStoryPlayStage({
      turn: progResult.nextTurn,
      activeSegment: null,
      authoritativeScene: destAuthScene,
      allCharacters: allChars,
      activeBook: progResult.updatedBook,
      activeStory: progResult.updatedStory,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: 'You made it just before curfew.',
      effectiveNarration: progResult.nextTurn.narration || '',
    });
    assert(
      stageDir.renderedCharacters.some((c) => c.characterId === 'hermione') &&
        !stageDir.renderedCharacters.some((c) => c.characterId === 'draco'),
      'Character staging after arrival must display Hermione at Library and not teleport Draco'
    );

    // Test 5: Duplicate request / action ID protection
    const dupResult = await executeStoryProgression({
      requestId: 'req_move_library_2',
      playerActionId: 'act_move_library_1',
      isRequestActive: () => true,
      actionText: formatExplicitLocationTransitionAction(libraryTarget),
      currentTurn: progResult.nextTurn,
      history: progResult.nextHistory,
      backgrounds: [bgGreatHall, bgLibrary, bgCorridor, bgCastle],
      characters: allChars,
      savedScenes,
      authoritativeScene: destAuthScene,
      activeStory: progResult.updatedStory,
      activeBook: progResult.updatedBook,
      stagedCharacters: progResult.nextTurn.characters,
      effectiveBackgroundId: 'hogwarts_library',
      aiConfig: geminiConfig,
      repository: repo as any,
      locationTransitionTarget: libraryTarget,
      generateTurn: async () => {
        throw new Error('Should never invoke AI for duplicate playerActionId');
      },
    });
    assert(
      dupResult.status === 'duplicate_prevented',
      'Duplicate playerActionId must prevent duplicate transition without calling AI'
    );
  }

  assert(
    JSON.stringify(savedScenes) === savedScenesSnapshot,
    'Previous saved SceneConfig records must never be modified or overwritten by transitions'
  );

  // Test 6: Uninitialized custom destination triggers existing missing-scene initialization detection
  const customRes = resolveTurnSceneTransition({
    rawTurn: {
      narrative: 'You step into the misty Courtyard.',
      dialogue: '',
    },
    currentScene: sceneLibrary,
    backgrounds: [bgGreatHall, bgLibrary],
    savedScenes,
    activeBook: bookA,
    locationTransitionTarget: {
      destinationName: 'Clocktower Courtyard',
      destinationId: 'clocktower_courtyard',
      backgroundId: 'clocktower_courtyard',
      isInitialized: false,
      source: 'custom',
    },
  });
  assert(
    customRes.backgroundId === 'clocktower_courtyard' &&
      customRes.locationName === 'Clocktower Courtyard' &&
      customRes.didTransition === true,
    'Uninitialized custom destination must resolve cleanly with canonical slug'
  );
  const missingForCustom = detectMissingAssetsForTurn(
    {
      backgroundId: customRes.backgroundId,
      locationName: customRes.locationName,
      characters: [],
      speaker: '',
      dialogue: '',
    },
    [bgGreatHall, bgLibrary],
    allChars,
    bookA,
    storyA
  );
  assert(
    missingForCustom.missingScene?.name === 'Clocktower Courtyard',
    'Uninitialized destination must surface in detectMissingAssetsForTurn for existing scene init workflow'
  );

  // Test 7: UI source wiring checks (Normal StoryPlay + Focus Mode shared bar & modal accessibility)
  const storyEngineSource = fs.readFileSync(
    path.resolve('src/components/StoryEngine/StoryEngine.tsx'),
    'utf-8'
  );
  const modalSource = fs.readFileSync(
    path.resolve('src/components/StoryEngine/LocationSelectorModal.tsx'),
    'utf-8'
  );
  assert(
    storyEngineSource.includes('data-testid="go-to-location-button"') &&
      storyEngineSource.includes('<LocationSelectorModal') &&
      storyEngineSource.includes('isGoToLocationOpen ||'),
    'StoryEngine must wire go-to-location button, LocationSelectorModal, and modal Escape/Spacebar guard'
  );
  assert(
    modalSource.includes('role="dialog"') &&
      modalSource.includes('aria-modal="true"') &&
      modalSource.includes('Recently Visited') &&
      modalSource.includes('Custom Destination'),
    'LocationSelectorModal must implement accessible dialog semantics, recent locations, and custom destination UI'
  );

  // Silence unused import lint check cleanly if any helper isn't asserted directly
  assert(
    typeof formatExplicitLocationTransitionPromptDirective === 'function',
    'Prompt directive formatter exported cleanly'
  );

  console.log('✅ All Go To Location tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failure:', err);
  process.exit(1);
});
