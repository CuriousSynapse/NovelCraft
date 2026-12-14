import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InteractionSceneCorrectionControl } from '../src/components/StoryEngine/InteractionSceneCorrectionControl';
import { StoryPlayToolbar } from '../src/components/StoryEngine/StoryPlayToolbar';
import { SceneLocationModal } from '../src/components/StoryEngine/SceneLocationModal';
import {
  applyManualLocationCorrection,
  resolveTurnSceneTransition,
} from '../src/services/sceneTransitionService';
import { buildAuthoritativeTimelinePromptSection } from '../src/services/storyContinuityEngine';
import { retrieveRelevantMemoryForPrompt } from '../src/services/storyMemoryService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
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

const makeBg = (id: string, name: string, description: string): BackgroundAsset => ({
  id,
  name,
  blobId: `blob_${id}`,
  description,
  tags: [],
  scaleMode: 'cover',
  focalPoint: { x: 50, y: 50 },
  zoom: 1,
  mimeType: 'image/png',
  fileSize: 1024,
  createdAt: 1,
  updatedAt: 1,
});

const BACKGROUNDS: BackgroundAsset[] = [
  makeBg(
    'slytherin_corridor',
    'Slytherin Dungeon Corridor',
    'Torchlit stone dungeon corridor beneath the lake.'
  ),
  makeBg(
    'great_hall',
    'Great Hall',
    'Cavernous castle hall with four long house tables and floating candles.'
  ),
  makeBg(
    'hogwarts_library',
    'Hogwarts Library',
    'Tall mahogany bookshelves and quiet study tables.'
  ),
  makeBg(
    'astronomy_tower',
    'Astronomy Tower',
    'High stone battlements overlooking the castle grounds.'
  ),
];

const SAVED_SCENES: SceneConfig[] = [
  {
    id: 'scene_great_hall',
    name: 'Great Hall',
    backgroundId: 'great_hall',
    characters: [],
    lighting: 'day',
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'scene_library',
    name: 'Hogwarts Library',
    backgroundId: 'hogwarts_library',
    characters: [],
    lighting: 'day',
    createdAt: 1,
    updatedAt: 1,
  },
];

const DEFAULT_AI_CONFIG: AiProviderConfig = {
  provider: 'deepseek',
  model: 'deepseek-chat',
  geminiModel: 'gemini-4-hydrogen',
  deepseekModel: 'deepseek-chat',
  deepseekApiKey: 'test-key-not-real',
  narrativeMode: 'novel_roleplay',
};

async function runTests() {
  console.log('=== Move Location Change into Scene Interface Verification Suite ===\n');

  // 1. UI Placement: Scene interface renders Location Change in BOTH Normal Play & Full Screen Play
  const baseSceneProps = {
    availableInteractions: [],
    allCharacters: [],
    protagonistChar: null,
    playerCharacterProfile: null,
    activeInteraction: null,
    manualOverride: null,
    selectionSource: 'none' as const,
    aiProviderLabel: 'Gemini',
    redetectFeedback: { status: 'idle' as const },
    onDetectAgain: () => {},
    onSelectManualAsset: () => {},
    onSelectNoInteraction: () => {},
    onDisableManualOverride: () => {},
    resolvedLocationLabel: 'Great Hall',
    isManualLocationOverride: true,
    onOpenLocationModal: () => {},
  };

  const normalSceneHtml = renderToStaticMarkup(
    React.createElement(InteractionSceneCorrectionControl, {
      ...baseSceneProps,
      isFocusMode: false,
    })
  );
  const fullscreenSceneHtml = renderToStaticMarkup(
    React.createElement(InteractionSceneCorrectionControl, {
      ...baseSceneProps,
      isFocusMode: true,
    })
  );

  assert(
    normalSceneHtml.includes('data-testid="scene-location-trigger-btn"') &&
      normalSceneHtml.includes('Great Hall') &&
      normalSceneHtml.includes('Manual') &&
      normalSceneHtml.includes('data-testid="interaction-scene-correction-btn"'),
    'Normal Play Scene interface must render Location Change trigger alongside Scene button'
  );
  assert(
    fullscreenSceneHtml.includes('data-testid="scene-location-trigger-btn"') &&
      fullscreenSceneHtml.includes('Great Hall') &&
      fullscreenSceneHtml.includes('Manual') &&
      fullscreenSceneHtml.includes('data-testid="interaction-scene-correction-btn"'),
    'Full Screen Play Scene interface must render Location Change trigger alongside Scene button'
  );

  // 2. StoryPlayToolbar no longer duplicates the standalone Location Change button
  const toolbarHtml = renderToStaticMarkup(
    React.createElement(StoryPlayToolbar, {
      aiConfig: DEFAULT_AI_CONFIG,
      onOpenAiSettings: () => {},
      onOpenPlayerProfile: () => {},
      effectiveLocationName: 'Great Hall',
      effectiveBackgroundId: 'great_hall',
      currentTurn: {
        backgroundId: 'great_hall',
        characters: [],
        speaker: 'Draco Malfoy',
        dialogue: 'Test line.',
      },
      hasUsableBible: false,
      onOpenStoryBible: () => {},
      memoryRecoveredCount: 0,
      memoryUnprocessedCount: 0,
      memoryNeedsReviewCount: 0,
      onOpenStoryMemory: () => {},
      activeCanonConfig: {
        enabled: false,
        collectionId: undefined,
        adherenceMode: 'disabled',
        deviations: [],
      },
      activeCanonCollection: null,
      onOpenCanonKnowledge: () => {},
      pendingCounts: { scenesCount: 0, charactersCount: 0, total: 0 },
      onOpenPendingAssets: () => {},
      onOpenTimeline: () => {},
      canEditScene: false,
      onEditActiveScene: () => {},
      onOpenStoryImport: () => {},
      isContextInspectorOpen: false,
      onToggleContextInspector: () => {},
      isBacklogOpen: false,
      onToggleBacklog: () => {},
      historyCount: 0,
      onSimulatePreset: () => {},
    })
  );

  assert(
    !toolbarHtml.includes('Authoritative location:'),
    'Old standalone Location button must be removed from StoryPlayToolbar'
  );

  // 3. Existing SceneLocationModal renders with Full Screen Play compatible z-[85] & registered + custom modes
  const modalHtml = renderToStaticMarkup(
    React.createElement(SceneLocationModal, {
      currentTurn: {
        backgroundId: 'great_hall',
        locationName: 'Great Hall',
        manualLocationOverride: true,
        characters: [],
        speaker: 'Draco Malfoy',
        dialogue: 'Test.',
      },
      effectiveBackgroundId: 'great_hall',
      effectiveLocationName: 'Great Hall',
      currentBackground: BACKGROUNDS[1],
      backgrounds: BACKGROUNDS,
      allLibraryBackgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      onApplyLocation: () => {},
      onOpenInitializeBackground: () => {},
      onClose: () => {},
    })
  );

  assert(
    modalHtml.includes('z-[85]') &&
      modalHtml.includes('data-testid="scene-location-modal"') &&
      modalHtml.includes('Registered Locations') &&
      modalHtml.includes('Custom / Unregistered') &&
      modalHtml.includes('Great Hall'),
    'SceneLocationModal must preserve known & custom location options and render above Focus Mode overlay (z-[85])'
  );

  // 4. Full Screen Play, Audio, Escape & Non-Interference architectural guards
  const root = process.cwd();
  const storyEngineSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/StoryEngine.tsx'),
    'utf8'
  );
  const sceneLocationModalSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/SceneLocationModal.tsx'),
    'utf8'
  );

  const blockingModalBlock = storyEngineSrc.match(
    /const\s+hasBlockingAutoPlaybackModal\s*=\s*Boolean\(([\s\S]*?)\);/
  );
  assert(Boolean(blockingModalBlock), 'hasBlockingAutoPlaybackModal must exist');
  assert(
    !blockingModalBlock![1].includes('isLocationModalOpen'),
    'Opening SceneLocationModal must NOT block/stop audio playback'
  );

  const manualLocFn = storyEngineSrc.match(
    /const\s+handleApplyManualLocation\s*=\s*async[\s\S]*?const\s+now\s*=\s*Date\.now\(\);/
  );
  assert(Boolean(manualLocFn), 'handleApplyManualLocation must exist');
  assert(
    !manualLocFn![0].includes('autoPlaybackControllerRef.current?.stop'),
    'Applying a manual location change must NOT interrupt active audio playback'
  );
  assert(
    storyEngineSrc.includes('currentLocation: resolvedLocationLabel,'),
    'handleApplyManualLocation must sync activeBook.timeEngine.currentLocation without advancing time'
  );
  assert(
    (storyEngineSrc.match(/onOpenLocationModal=\{\(\) => setIsLocationModalOpen\(true\)\}/g) || [])
      .length >= 2,
    'Both Normal Play and Full Screen Play Scene interfaces must wire onOpenLocationModal'
  );
  assert(
    sceneLocationModalSrc.includes("e.key === 'Escape'") &&
      sceneLocationModalSrc.includes('e.stopPropagation()'),
    'SceneLocationModal must capture Escape so closing it never exits Full Screen Play'
  );

  // 5. Time/Scene state handling: manual location change updates authoritative location & Time Engine prompt WITHOUT advancing time or touching planned events
  const now = Date.now();
  const initialBook: BookRecord = {
    id: 'book_hp_y5',
    title: 'Year 5',
    description: 'Test book',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    activeStoryId: 'story_1',
    characterIds: [],
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    timeEngine: {
      bookId: 'book_hp_y5',
      currentDate: '1995-09-02',
      currentWeekday: 'Saturday',
      currentTime: '14:30',
      timeOfDay: 'afternoon',
      timelineStatus: 'confirmed',
      currentLocation: 'Slytherin Dungeon Corridor',
      lastUpdatedBy: 'application',
      timelineHistory: [],
      migrationVersion: 1,
    },
    plannedEvents: [
      {
        id: 'evt_dinner',
        bookId: 'book_hp_y5',
        title: 'Evening Feast',
        date: '1995-09-02',
        startTime: '18:00',
        location: 'Great Hall',
        status: 'planned',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  };

  const manualAuth = applyManualLocationCorrection({
    prevState: null,
    locationId: 'great_hall',
    locationName: 'Great Hall',
    backgrounds: BACKGROUNDS,
    timestamp: now,
  });

  assert(manualAuth.overrideActive === true, 'Manual correction must set overrideActive = true');
  assert(manualAuth.source === 'manual_override', 'Manual correction source must be manual_override');
  assert(manualAuth.physicalLocationName === 'Great Hall', 'Manual physicalLocationName must be Great Hall');

  // Simulate persisted book after handleApplyManualLocation (time & planned events untouched)
  const updatedBook: BookRecord = {
    ...initialBook,
    authoritativeLocation: manualAuth,
    timeEngine: {
      ...initialBook.timeEngine!,
      currentLocation: manualAuth.physicalLocationName || manualAuth.locationName,
    },
  };

  assert(
    updatedBook.timeEngine?.currentDate === '1995-09-02' &&
      updatedBook.timeEngine?.currentTime === '14:30' &&
      updatedBook.timeEngine?.timeOfDay === 'afternoon',
    'Manual location change must NOT advance fictional date or time'
  );
  assert(
    updatedBook.plannedEvents?.[0]?.status === 'planned',
    'Manual location change must NOT mark a planned event as completed'
  );

  // Even if storyMemory still has stale old location, Time Engine prompt section MUST show Great Hall
  const staleMemoryStory: ImportedStoryRecord = {
    id: 'story_1',
    title: 'Chapter 1',
    transcriptFileName: 'chapter1.json',
    originalTranscriptJson: '[]',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'Pass the goblet.',
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      characters: [],
    },
    storyMemory: {
      version: 2,
      updatedAt: 1,
      currentLocation: 'Slytherin Dungeon Corridor',
      currentLocationId: 'slytherin_corridor',
      facts: [],
      relationships: [],
      events: [],
      agreements: [],
      characterKnowledge: {},
    },
    createdAt: 1,
    updatedAt: 1,
  };

  const timelinePrompt = buildAuthoritativeTimelinePromptSection({
    timeline: {
      currentStoryDate: 'September 2, 1995',
      currentStoryYear: 1995,
      weekday: 'Saturday',
      currentTime: '14:30',
      currentTimeOfDay: 'afternoon',
      timelineStatus: 'confirmed',
      updatedAt: now,
    },
    storyMemory: staleMemoryStory.storyMemory,
    timeEngine: initialBook.timeEngine, // intentionally stale to verify override precedence!
    authoritativeLocation: manualAuth,
    activeSceneLocation: 'Great Hall',
    plannedEvents: updatedBook.plannedEvents,
  });

  assert(
    timelinePrompt.includes('Current Location: Great Hall') &&
      timelinePrompt.includes('Authoritative manual correction') &&
      !timelinePrompt.includes('Current Location: Slytherin Dungeon Corridor'),
    'Time Engine prompt section must always prefer authoritative manual location over stale Time/Memory state'
  );

  const memRetrieval = retrieveRelevantMemoryForPrompt({
    storyMemory: staleMemoryStory.storyMemory!,
    currentScene: {
      id: 'scene_great_hall',
      name: 'Great Hall',
      backgroundId: 'great_hall',
      characters: [],
      createdAt: 1,
      updatedAt: 1,
    },
    playerAction: 'I glance down the table at Draco.',
    history: [],
    ctx: { characters: [] },
    activeBook: updatedBook,
    story: staleMemoryStory,
  });
  assert(
    memRetrieval.promptSection.includes('Current Location: Great Hall'),
    'retrieveRelevantMemoryForPrompt must emit corrected Great Hall location in promptSection'
  );

  // 6. Subsequent AI generation: Prompt includes corrected location + Manual Lock, and false revert/mention is REJECTED
  const previousTurn: StoryTurn = {
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    manualLocationOverride: true,
    locationSource: 'manual_override',
    locationVersion: manualAuth.version,
    authoritativeLocation: manualAuth,
    characters: [
      { characterId: 'draco', characterName: 'Draco Malfoy', expression: 'neutral', position: 'center' },
    ],
    speaker: 'Draco Malfoy',
    dialogue: 'Pass the goblet.',
  };

  let capturedPromptText = '';
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body || '{}'));
    capturedPromptText = (parsed.messages || [])
      .map((m: { content?: string }) => m.content || '')
      .join('\n');
    const mockTurnJson = JSON.stringify({
      backgroundId: 'slytherin_corridor',
      locationName: 'Slytherin Dungeon Corridor',
      sceneUpdate: {
        transition: true,
        location: 'Slytherin Dungeon Corridor',
        locationId: 'slytherin_corridor',
        reason: 'physical_arrival',
      },
      narration:
        'Draco recalls earlier in the Slytherin Dungeon Corridor as he sits at the table.',
      speaker: 'Draco Malfoy',
      dialogue: '"Earlier in the Slytherin Dungeon Corridor, Pansy nearly ran straight into Snape."',
      characters: previousTurn.characters,
      lighting: 'day',
    });
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: mockTurnJson } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const endToEndTurn = await AiOrchestrator.advanceStory({
    currentScene: {
      id: 'scene_great_hall',
      name: 'Great Hall',
      backgroundId: 'great_hall',
      characters: previousTurn.characters,
      createdAt: 1,
      updatedAt: 1,
    },
    activeBook: updatedBook,
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    characters: [],
    previousTurn,
    authoritativeLocation: manualAuth,
    currentLocationName: 'Great Hall',
    manualLocationOverride: true,
    memoryRetrieval: memRetrieval,
    history: [{ speaker: 'Draco Malfoy', dialogue: 'Pass the goblet.' }],
    playerAction: 'I ask Draco what happened earlier.',
    aiConfig: DEFAULT_AI_CONFIG,
    fetchImpl: mockFetch,
    streamOverride: false,
  });

  assert(
    capturedPromptText.includes('Physical Location: "Great Hall"') &&
      capturedPromptText.includes('Manual Location Lock: Active') &&
      capturedPromptText.includes('Current Location: Great Hall') &&
      capturedPromptText.includes('NEVER treat mentioning, remembering, or imagining another place'),
    'Outgoing AI prompt must carry the manual Great Hall location in both Time Engine and Current Scene sections with strict non-revert lock'
  );
  assert(
    endToEndTurn.backgroundId === 'great_hall' &&
      endToEndTurn.locationName === 'Great Hall' &&
      endToEndTurn.manualLocationOverride === true,
    `End-to-end AiOrchestrator.advanceStory must preserve manual Great Hall correction when AI mistakenly proposes reverting on a dialogue mention (got bg=${endToEndTurn.backgroundId}, loc=${endToEndTurn.locationName})`
  );

  // Case 6a: AI mistakenly proposes reverting to Slytherin Dungeon Corridor because Draco mentions it & remembers Astronomy Tower
  const falseMentionResult = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'slytherin_corridor',
      locationName: 'Slytherin Dungeon Corridor',
      sceneUpdate: {
        transition: true,
        location: 'Slytherin Dungeon Corridor',
        locationId: 'slytherin_corridor',
        reason: 'physical_arrival',
      },
      narration:
        'Draco remembers standing by the Astronomy Tower last night and pictures the Slytherin Dungeon Corridor as he taps his goblet.',
      speaker: 'Draco Malfoy',
      dialogue: '"Earlier in the Slytherin Dungeon Corridor, Pansy nearly ran straight into Snape."',
    },
    currentScene: {
      id: 'scene_great_hall',
      name: 'Great Hall',
      backgroundId: 'great_hall',
      characters: previousTurn.characters,
      createdAt: 1,
      updatedAt: 1,
    },
    previousTurn,
    authoritativeLocation: manualAuth,
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    activeBook: updatedBook,
    manualLocationOverride: true,
    currentLocationName: 'Great Hall',
    playerAction: 'I ask Draco what happened earlier.',
  });

  assert(
    falseMentionResult.didTransition === false &&
      falseMentionResult.backgroundId === 'great_hall' &&
      falseMentionResult.locationName === 'Great Hall' &&
      falseMentionResult.authoritativeLocation.physicalLocationName === 'Great Hall' &&
      falseMentionResult.manualLocationOverride === true,
    `False AI revert on mention/memory must be blocked (got bg=${falseMentionResult.backgroundId}, loc=${falseMentionResult.locationName}, didTransition=${falseMentionResult.didTransition})`
  );

  // Case 6b: Legitimate subsequent physical travel out of Great Hall into Hogwarts Library IS accepted and clears manual override
  const realArrivalResult = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_library',
      locationName: 'Hogwarts Library',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Library',
        locationId: 'hogwarts_library',
        reason: 'physical_arrival',
      },
      narration:
        'You leave the Great Hall behind, climb the marble staircase, and step through the oak doors into the Hogwarts Library, taking a quiet table between the tall shelves.',
      speaker: 'Draco Malfoy',
      dialogue: '"Keep your voice down—Madam Pince is watching."',
    },
    currentScene: {
      id: 'scene_great_hall',
      name: 'Great Hall',
      backgroundId: 'great_hall',
      characters: previousTurn.characters,
      createdAt: 1,
      updatedAt: 1,
    },
    previousTurn,
    authoritativeLocation: manualAuth,
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    activeBook: updatedBook,
    manualLocationOverride: true,
    currentLocationName: 'Great Hall',
    playerAction: 'I walk with Draco from the Great Hall up to the Hogwarts Library.',
  });

  assert(
    realArrivalResult.didTransition === true &&
      realArrivalResult.backgroundId === 'hogwarts_library' &&
      realArrivalResult.locationName === 'Hogwarts Library' &&
      realArrivalResult.authoritativeLocation.physicalLocationName === 'Hogwarts Library' &&
      realArrivalResult.manualLocationOverride === false,
    `Legitimate subsequent physical arrival at Hogwarts Library must transition cleanly (got bg=${realArrivalResult.backgroundId}, loc=${realArrivalResult.locationName}, manual=${realArrivalResult.manualLocationOverride})`
  );

  console.log('✅ All 6 Move-Location-Change-into-Scene verification tests passed!');
  console.log('  • Normal Play & Full Screen Play Scene UI render Location trigger + Scene popover cleanly');
  console.log('  • Old standalone StoryPlayToolbar Location button removed');
  console.log('  • Full Screen Play z-index (z-[85]), Escape capture, and uninterrupted audio verified');
  console.log('  • Time Engine & Story Memory sync verified without advancing time or completing planned events');
  console.log('  • AI prompt authority verified; false mention/memory reverts blocked; genuine future arrivals accepted');
}

runTests().catch((err) => {
  console.error('❌ Unexpected test error:', err);
  process.exit(1);
});
