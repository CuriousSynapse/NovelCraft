import assert from 'node:assert/strict';
import {
  advanceHistoricalBeatView,
  buildNavigableBeatList,
  formatBeatDotTooltip,
  resolveBeatNavigationViewState,
  returnToLatestBeat,
  selectBeatDot,
} from '../src/services/beatNavigationService';
import {
  isInteractiveOrEditableElement,
  resolveStoryPresentationStage,
  shouldAdvanceDialogueOnKey,
  shouldDismissNarrativeOnKey,
} from '../src/services/storyPresentationState';
import {
  buildStorySyncKey,
  buildStoryTurnContentSignature,
  shouldKeepStoryEngineMounted,
  shouldResetStoryBeatOnSync,
} from '../src/services/storySessionPreservation';
import type { ImportedMessage, ImportedStoryRecord, StoryMemoryState, StoryTurn } from '../src/types/vn';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

function createFiveBeatFixture(): {
  story: ImportedStoryRecord;
  currentTurn: StoryTurn;
  memorySnapshot: string;
} {
  const memory: StoryMemoryState = {
    version: 2,
    agreements: [],
    facts: [
      {
        id: 'fact_1',
        category: 'settled_fact',
        summary: 'Fiona is with Blaise and left Draco to Pansy.',
        subjects: ['Fiona Lorenz', 'Blaise Zabini', 'Draco Malfoy'],
        knownBy: ['Fiona Lorenz', 'Draco Malfoy'],
        doNotRequestion: true,
        sourceTurnIds: ['turn_4'],
        sourceMessageIds: ['msg_t4_assistant_0'],
        confidence: 'confirmed',
        provenance: 'player_input',
        epistemicStatus: 'occurred',
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    events: [
      {
        id: 'evt_1',
        category: 'event',
        summary: 'Quiet conversation in the Slytherin common room.',
        participants: ['Fiona Lorenz', 'Draco Malfoy'],
        witnessedBy: ['Fiona Lorenz', 'Draco Malfoy'],
        resolved: false,
        sourceTurnIds: ['turn_5'],
        sourceMessageIds: ['msg_t5_assistant_0'],
        confidence: 'confirmed',
        createdAt: 2000,
        updatedAt: 2000,
      },
    ],
    characterKnowledge: {},
    relationships: [
      {
        id: 'rel_1',
        participants: ['Fiona Lorenz', 'Blaise Zabini'],
        type: 'romantic',
        stateKind: 'established_relationship',
        summary: 'Fiona and Blaise are together.',
        sourceTurnIds: ['turn_3'],
        sourceMessageIds: ['msg_t3_assistant_0'],
        confidence: 'confirmed',
        createdAt: 1500,
        updatedAt: 1500,
      },
    ],
    currentLocation: 'Slytherin Common Room',
    updatedAt: 2000,
  };

  const story: ImportedStoryRecord = {
    id: 'story_nav_test',
    title: 'Beat Navigation Test Story',
    transcriptFileName: 'test.json',
    originalTranscriptJson: '{}',
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    detectedCharacters: [],
    potentialConflicts: [],
    parsedMessages: [
      {
        id: 'msg_t1_assistant_0',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Beat 1 original dialogue from Draco.',
        narrative: 'Beat 1 original narration by the lake.',
        classification: 'dialogue',
        turnId: 'turn_1',
        timestamp: 101,
        presentationSnapshot: {
          backgroundId: 'black_lake',
          locationName: 'Black Lake',
          expression: 'neutral',
          emotion: 'calm',
        },
      },
      {
        id: 'msg_t2_assistant_0',
        role: 'assistant',
        speaker: 'Pansy Parkinson',
        content: 'Beat 2 original dialogue from Pansy.',
        narrative: 'Beat 2 original narration in the corridor.',
        classification: 'dialogue',
        turnId: 'turn_2',
        timestamp: 102,
        presentationSnapshot: {
          backgroundId: 'corridor',
          locationName: 'Dungeon Corridor',
          expression: 'serious',
        },
      },
      {
        id: 'msg_t3_assistant_0',
        role: 'assistant',
        speaker: 'Blaise Zabini',
        content: 'Beat 3 original dialogue from Blaise.',
        narrative: 'Beat 3 original narration by the hearth.',
        classification: 'dialogue',
        turnId: 'turn_3',
        timestamp: 103,
        presentationSnapshot: {
          backgroundId: 'slytherin_common_room',
          locationName: 'Slytherin Common Room',
          expression: 'warm',
        },
      },
      {
        id: 'msg_t4_assistant_0',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Beat 4 original dialogue from Draco.',
        narrative: 'Beat 4 original narration near the green fire.',
        classification: 'dialogue',
        turnId: 'turn_4',
        timestamp: 104,
        presentationSnapshot: {
          backgroundId: 'slytherin_common_room',
          locationName: 'Slytherin Common Room',
          expression: 'serious',
        },
      },
      {
        id: 'msg_t5_assistant_0',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Beat 5 latest live dialogue.',
        narrative: 'Beat 5 latest live narration.',
        classification: 'dialogue',
        turnId: 'turn_5',
        timestamp: 105,
        presentationSnapshot: {
          backgroundId: 'slytherin_common_room',
          locationName: 'Slytherin Common Room',
          expression: 'neutral',
        },
      },
    ],
    editableSummary: 'Summary',
    extractedCharacterProfiles: [],
    extractedContinuityRules: [],
    continuationPoint: {
      turnId: 'turn_5',
      backgroundId: 'slytherin_common_room',
      characters: [],
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'Beat 5 latest live dialogue.',
      narration: 'Beat 5 latest live narration.',
      locationName: 'Slytherin Common Room',
    },
    storyMemory: memory,
    createdAt: 100,
    updatedAt: 2000,
  };

  const currentTurn: StoryTurn = {
    backgroundId: 'slytherin_common_room',
    locationName: 'Slytherin Common Room',
    characters: [
      {
        characterId: 'draco_malfoy',
        characterName: 'Draco Malfoy',
        expression: 'neutral',
        position: 'right',
        isSpeaking: true,
      },
    ],
    speaker: 'Draco Malfoy',
    dialogue: 'Beat 5 latest live dialogue.',
    narration: 'Beat 5 latest live narration.',
    choices: [
      { id: 'c1', text: 'Answer calmly' },
      { id: 'c2', text: 'Change the subject' },
    ],
  };

  return { story, currentTurn, memorySnapshot: JSON.stringify(memory) };
}

console.log('\n=== Clickable Read-Only Beat Navigation Tests ===');

test('1-4. Navigate Beat 5 -> Beat 3 -> Beat 1 -> Return to Beat 5 with original stored content unchanged', () => {
  const { story, currentTurn } = createFiveBeatFixture();
  const list = buildNavigableBeatList({
    activeStory: story,
    currentTurn,
    turnKey: 'story_nav_test_2000',
    authoritativeSegmentIndex: 0,
    maxHistoryBeats: 20,
  });

  assert.equal(list.beats.length, 5, 'Should expose 5 deduplicated chronological beats');
  assert.equal(list.authoritativeBeatId, list.beats[4].id);
  assert.equal(list.latestBeatId, list.beats[4].id);

  // Start at Beat 5 (authoritative latest)
  const atBeat5 = resolveBeatNavigationViewState({
    ...list,
    viewingBeatId: null,
  });
  assert.equal(atBeat5.activeBeat?.beatNumber, 5);
  assert.equal(atBeat5.isViewingHistoricalBeat, false);
  assert.equal(atBeat5.isInteractiveLatestBeat, true);

  // Navigate Beat 5 -> Beat 3
  const clickBeat3 = selectBeatDot({
    beats: list.beats,
    authoritativeBeatId: list.authoritativeBeatId,
    targetBeatId: list.beats[2].id,
  });
  assert.equal(clickBeat3.shouldTriggerAiGeneration, false);
  assert.equal(clickBeat3.enteredHistoricalView, true);
  assert.equal(clickBeat3.nextViewingBeatId, 'msg_t3_assistant_0');
  assert.equal(clickBeat3.nextCurrentSegmentIndex, undefined);

  const atBeat3 = resolveBeatNavigationViewState({
    ...list,
    viewingBeatId: clickBeat3.nextViewingBeatId,
  });
  assert.equal(atBeat3.activeBeat?.beatNumber, 3);
  assert.equal(atBeat3.activeBeat?.speaker, 'Blaise Zabini');
  assert.equal(atBeat3.activeBeat?.dialogue, 'Beat 3 original dialogue from Blaise.');
  assert.equal(atBeat3.activeBeat?.narration, 'Beat 3 original narration by the hearth.');
  assert.equal(atBeat3.activeBeat?.locationName, 'Slytherin Common Room');
  assert.equal(atBeat3.isViewingHistoricalBeat, true);
  assert.equal(atBeat3.canReturnToLatest, true);
  assert.equal(atBeat3.isInteractiveLatestBeat, false);
  assert.equal(atBeat3.authoritativeBeat?.beatNumber, 5, 'Authoritative beat stays at Beat 5');

  // Navigate Beat 3 -> Beat 1
  const clickBeat1 = selectBeatDot({
    beats: list.beats,
    authoritativeBeatId: list.authoritativeBeatId,
    targetBeatId: list.beats[0].id,
  });
  assert.equal(clickBeat1.shouldTriggerAiGeneration, false);
  assert.equal(clickBeat1.nextViewingBeatId, 'msg_t1_assistant_0');

  const atBeat1 = resolveBeatNavigationViewState({
    ...list,
    viewingBeatId: clickBeat1.nextViewingBeatId,
  });
  assert.equal(atBeat1.activeBeat?.beatNumber, 1);
  assert.equal(atBeat1.activeBeat?.speaker, 'Draco Malfoy');
  assert.equal(atBeat1.activeBeat?.dialogue, 'Beat 1 original dialogue from Draco.');
  assert.equal(atBeat1.activeBeat?.narration, 'Beat 1 original narration by the lake.');
  assert.equal(atBeat1.activeBeat?.backgroundId, 'black_lake');
  assert.equal(atBeat1.activeBeat?.locationName, 'Black Lake');
  assert.equal(atBeat1.isViewingHistoricalBeat, true);
  assert.equal(atBeat1.isInteractiveLatestBeat, false);
  assert.equal(atBeat1.authoritativeBeat?.beatNumber, 5);

  // Return to Beat 5 via Return to Latest Beat
  const ret = returnToLatestBeat();
  assert.equal(ret.shouldTriggerAiGeneration, false);
  assert.equal(ret.nextViewingBeatId, null);

  const returnedTo5 = resolveBeatNavigationViewState({
    ...list,
    viewingBeatId: ret.nextViewingBeatId,
  });
  assert.equal(returnedTo5.activeBeat?.beatNumber, 5);
  assert.equal(returnedTo5.activeBeat?.dialogue, 'Beat 5 latest live dialogue.');
  assert.equal(returnedTo5.isViewingHistoricalBeat, false);
  assert.equal(returnedTo5.isInteractiveLatestBeat, true);

  // Also verify clicking Beat 5's dot directly exits history view
  const clickBeat5Dot = selectBeatDot({
    beats: list.beats,
    authoritativeBeatId: list.authoritativeBeatId,
    targetBeatId: list.beats[4].id,
  });
  assert.equal(clickBeat5Dot.nextViewingBeatId, null);
  assert.equal(clickBeat5Dot.enteredHistoricalView, false);
  assert.equal(clickBeat5Dot.shouldTriggerAiGeneration, false);
});

test('5-7. Multi-segment currentTurn navigation keeps authoritative pointer, Story Memory, and choices strictly intact', () => {
  const { story, memorySnapshot } = createFiveBeatFixture();
  const multiSegTurn: StoryTurn = {
    backgroundId: 'slytherin_common_room',
    locationName: 'Slytherin Common Room',
    characters: [],
    speaker: 'Draco Malfoy',
    dialogue: 'Seg 3 latest',
    narration: '',
    segments: [
      { id: 's0', speaker: 'Draco Malfoy', text: 'Seg 1 original', narration: 'Seg 1 narr' },
      { id: 's1', speaker: 'Blaise Zabini', text: 'Seg 2 original', narration: 'Seg 2 narr' },
      { id: 's2', speaker: 'Draco Malfoy', text: 'Seg 3 original', narration: 'Seg 3 narr' },
    ],
    choices: [{ id: 'ch_1', text: 'Respond to Draco' }],
  };

  let aiCalls = 0;
  const list = buildNavigableBeatList({
    activeStory: { ...story, parsedMessages: [] },
    currentTurn: multiSegTurn,
    turnKey: 'turn_multi',
    authoritativeSegmentIndex: 2, // Player is at latest Beat 3
  });
  assert.equal(list.beats.length, 3);

  // Click Beat 1 while authoritative is Beat 3
  const dec = selectBeatDot({
    beats: list.beats,
    authoritativeBeatId: list.authoritativeBeatId,
    targetBeatId: list.beats[0].id,
  });
  if (dec.shouldTriggerAiGeneration) aiCalls++;
  assert.equal(aiCalls, 0, 'Zero AI requests triggered on dot navigation');
  assert.equal(dec.nextCurrentSegmentIndex, undefined, 'Authoritative segment index NOT rolled back');

  const viewState = resolveBeatNavigationViewState({
    ...list,
    viewingBeatId: dec.nextViewingBeatId,
  });
  assert.equal(viewState.isViewingHistoricalBeat, true);
  assert.equal(viewState.isInteractiveLatestBeat, false, 'Choices disabled on historical beat');
  assert.equal(viewState.authoritativeIndex, 2, 'Authoritative index stays at Beat 3');
  assert.equal(viewState.activeBeat?.dialogue, 'Seg 1 original');

  // Verify Story Memory was NOT mutated in any way
  assert.equal(JSON.stringify(story.storyMemory), memorySnapshot);

  // Verify tooltips clearly distinguish viewed vs latest
  const viewedTip = formatBeatDotTooltip(list.beats[0], false, true);
  const latestTip = formatBeatDotTooltip(list.beats[2], true, false);
  assert.match(viewedTip, /Beat 1.*Draco Malfoy.*Viewing/);
  assert.match(latestTip, /Beat 3.*Draco Malfoy.*Latest/);
});

test('8. Beat navigation state is preserved when switching away from Story Mode (e.g. Asset tab) and returning', () => {
  const { story } = createFiveBeatFixture();

  // StoryEngine stays mounted when switching to Asset tab
  assert.equal(shouldKeepStoryEngineMounted(true, 'assets'), true);
  assert.equal(shouldKeepStoryEngineMounted(true, 'play'), true);

  // Returning from Asset tab with a metadata-only updatedAt bump does NOT reset the active beat or viewingBeatId
  const prevSyncKey = buildStorySyncKey('book_nav_test', story.id, story.updatedAt);
  const prevSig = buildStoryTurnContentSignature(story);
  const refreshedStory = { ...story, updatedAt: story.updatedAt + 5000 };
  const nextSyncKey = buildStorySyncKey('book_nav_test', refreshedStory.id, refreshedStory.updatedAt);
  const nextSig = buildStoryTurnContentSignature(refreshedStory);

  const shouldReset = shouldResetStoryBeatOnSync({
    previousSyncKey: prevSyncKey,
    nextSyncKey,
    previousBookId: 'book_nav_test',
    nextBookId: 'book_nav_test',
    previousStoryId: story.id,
    nextStoryId: refreshedStory.id,
    previousTurnSignature: prevSig,
    nextTurnSignature: nextSig,
    isHistoryPolluted: false,
    alreadyRepairedStory: false,
  });
  assert.equal(
    shouldReset,
    false,
    'Tab switch / metadata refresh must NOT reset beat navigation or active beat'
  );
});

test('9. Click & Space navigation from Beat 10 -> Beat 11 -> Beat 12 -> Latest Beat restores normal interaction without AI calls or state mutation', () => {
  const { story, memorySnapshot } = createFiveBeatFixture();
  const fourteenMessages: ImportedMessage[] = Array.from({ length: 14 }, (_, idx) => {
    const n = idx + 1;
    // Include dialogue-only, narration-only (Beat 11), and narration+dialogue beats
    const isNarrationOnly = n === 11;
    return {
      id: `msg_t${n}_assistant_0`,
      role: 'assistant',
      speaker: isNarrationOnly ? 'Narrator' : n % 2 === 0 ? 'Draco Malfoy' : 'Blaise Zabini',
      content: isNarrationOnly
        ? `Beat ${n} stored narration only.`
        : `Beat ${n} stored original dialogue.`,
      ...(isNarrationOnly ? {} : n === 12 ? { narrative: `Beat ${n} stored narration.` } : {}),
      classification: isNarrationOnly ? 'narration' : 'dialogue',
      turnId: `turn_${n}`,
      timestamp: 1000 + n,
      presentationSnapshot: {
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
      },
    };
  });

  const story14: ImportedStoryRecord = {
    ...story,
    parsedMessages: fourteenMessages,
    continuationPoint: {
      ...story.continuationPoint,
      turnId: 'turn_14',
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'Beat 14 stored original dialogue.',
      narration: undefined,
    },
  };

  const latestTurn: StoryTurn = {
    backgroundId: 'slytherin_common_room',
    locationName: 'Slytherin Common Room',
    characters: [],
    speaker: 'Draco Malfoy',
    dialogue: 'Beat 14 stored original dialogue.',
    narration: '',
    choices: [
      { id: 'c1', text: 'Answer calmly' },
      { id: 'c2', text: 'Step away' },
    ],
  };

  const list = buildNavigableBeatList({
    activeStory: story14,
    currentTurn: latestTurn,
    turnKey: 'turn_14_key',
    authoritativeSegmentIndex: 0,
    maxHistoryBeats: 20,
  });
  assert.equal(list.beats.length, 14);

  let aiGenerationCalls = 0;
  let playerSubmissions = 0;
  let viewingBeatId: string | null = null;
  let isNarrativeDismissed = false;

  const getView = () =>
    resolveBeatNavigationViewState({
      ...list,
      viewingBeatId,
    });

  // Helper replicating StoryEngine's shared click/Space progression path
  const triggerNormalAdvance = (via: 'click' | 'space') => {
    const view = getView();
    const beat = view.activeBeat!;
    const hasNarrative = Boolean(beat.narration.trim().length > 0);
    const hasSpoken = Boolean(beat.dialogue.trim().length > 0);
    const stage = resolveStoryPresentationStage({
      isGenerating: false,
      hasNarrative,
      isNarrativeDismissed,
      hasChoices: view.isInteractiveLatestBeat && (latestTurn.choices?.length || 0) > 0,
    });

    if (stage === 'NARRATIVE') {
      if (via === 'space') {
        const keyAllowed = shouldDismissNarrativeOnKey({
          key: ' ',
          code: 'Space',
          stage,
          isFadingOut: false,
          hasOpenModal: false,
        });
        assert.equal(keyAllowed, true, 'Space should dismiss active narrative overlay');
      }
      if (view.isViewingHistoricalBeat) {
        if (!hasSpoken) {
          const step = advanceHistoricalBeatView({
            beats: list.beats,
            authoritativeBeatId: list.authoritativeBeatId,
            viewingBeatId,
          });
          if (step.shouldTriggerAiGeneration) aiGenerationCalls++;
          if (step.shouldSubmitPlayerInput) playerSubmissions++;
          assert.equal(step.didAdvance, true);
          viewingBeatId = step.nextViewingBeatId;
          isNarrativeDismissed = false;
        } else {
          isNarrativeDismissed = true;
        }
      } else {
        isNarrativeDismissed = true;
      }
      return true;
    }

    const canAdvanceDialogueBox = Boolean(view.isViewingHistoricalBeat);
    if (via === 'space') {
      const keyAllowed = shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage,
        isGenerating: false,
        canAdvanceDialogue: canAdvanceDialogueBox,
        hasOpenModal: false,
        targetIsInteractiveOrEditable: false,
        activeElementIsInteractiveOrEditable: false,
      });
      if (!keyAllowed) return false;
    }

    if (view.isViewingHistoricalBeat) {
      const step = advanceHistoricalBeatView({
        beats: list.beats,
        authoritativeBeatId: list.authoritativeBeatId,
        viewingBeatId,
      });
      if (step.shouldTriggerAiGeneration) aiGenerationCalls++;
      if (step.shouldSubmitPlayerInput) playerSubmissions++;
      assert.equal(step.didAdvance, true);
      viewingBeatId = step.nextViewingBeatId;
      isNarrativeDismissed = false;
      return true;
    }

    return false;
  };

  // Step 1: Select Beat 10 using the dots
  const dot10 = selectBeatDot({
    beats: list.beats,
    authoritativeBeatId: list.authoritativeBeatId,
    targetBeatId: list.beats[9].id,
  });
  viewingBeatId = dot10.nextViewingBeatId;
  isNarrativeDismissed = false;
  assert.equal(getView().activeBeat?.beatNumber, 10);
  assert.equal(getView().isViewingHistoricalBeat, true);
  assert.equal(getView().isInteractiveLatestBeat, false);

  // Step 2: Click story display -> Beat 11 (narration-only stored beat) appears
  assert.equal(triggerNormalAdvance('click'), true);
  assert.equal(getView().activeBeat?.beatNumber, 11);
  assert.equal(getView().activeBeat?.narration, 'Beat 11 stored narration only.');
  assert.equal(getView().isViewingHistoricalBeat, true);

  // Step 3: Press Space on narration-only Beat 11 -> Beat 12 appears directly
  assert.equal(triggerNormalAdvance('space'), true);
  assert.equal(getView().activeBeat?.beatNumber, 12);
  assert.equal(getView().activeBeat?.narration, 'Beat 12 stored narration.');
  assert.equal(getView().activeBeat?.dialogue, 'Beat 12 stored original dialogue.');
  assert.equal(getView().isViewingHistoricalBeat, true);

  // Step 4: Beat 12 has narration + dialogue -> Space dismisses narration to show Beat 12 dialogue, then Space advances to Beat 13
  assert.equal(triggerNormalAdvance('space'), true);
  assert.equal(getView().activeBeat?.beatNumber, 12, 'First Space reveals Beat 12 dialogue');
  assert.equal(isNarrativeDismissed, true);
  assert.equal(triggerNormalAdvance('space'), true);
  assert.equal(getView().activeBeat?.beatNumber, 13, 'Second Space advances to Beat 13');
  assert.equal(getView().isViewingHistoricalBeat, true);

  // Step 5: Click on Beat 13 -> reaches latest generated beat (Beat 14) and restores normal mode
  assert.equal(triggerNormalAdvance('click'), true);
  const atLatest = getView();
  assert.equal(viewingBeatId, null, 'viewingBeatId clears automatically on reaching latest beat');
  assert.equal(atLatest.activeBeat?.beatNumber, 14);
  assert.equal(atLatest.isViewingHistoricalBeat, false);
  assert.equal(atLatest.isInteractiveLatestBeat, true, 'Normal Story Mode choices & input restored');
  assert.equal(atLatest.canReturnToLatest, false);

  // Step 6: Clicking or pressing Space again on latest player-input beat does NOT generate or submit
  assert.equal(triggerNormalAdvance('space'), false);
  assert.equal(triggerNormalAdvance('click'), false);
  assert.equal(aiGenerationCalls, 0, 'Zero AI generation calls during historical navigation');
  assert.equal(playerSubmissions, 0, 'Zero player input submissions during historical navigation');
  assert.equal(
    JSON.stringify(story14.storyMemory),
    memorySnapshot,
    'Story Memory completely unchanged'
  );
});

test('10. Multi-segment authoritative beat restores normal segment progression after catching up from history', () => {
  const { story } = createFiveBeatFixture();
  const multiSegTurn: StoryTurn = {
    backgroundId: 'slytherin_common_room',
    locationName: 'Slytherin Common Room',
    characters: [],
    speaker: 'Draco Malfoy',
    dialogue: 'Seg 1 live',
    narration: '',
    segments: [
      { id: 's0', speaker: 'Draco Malfoy', text: 'Seg 1 live', narration: '' },
      { id: 's1', speaker: 'Blaise Zabini', text: 'Seg 2 live', narration: '' },
      { id: 's2', speaker: 'Draco Malfoy', text: 'Seg 3 latest', narration: '' },
    ],
    choices: [{ id: 'ch_1', text: 'Reply' }],
  };

  // Authoritative story is at Seg 1 (index 0 of currentTurn, which is Beat 5 after 4 history beats)
  const list = buildNavigableBeatList({
    activeStory: { ...story, parsedMessages: story.parsedMessages.slice(0, 4) },
    currentTurn: multiSegTurn,
    turnKey: 'turn_multi_live',
    authoritativeSegmentIndex: 0,
  });
  assert.equal(list.beats.length, 7);
  assert.equal(list.authoritativeBeatId, list.beats[4].id);

  // Step from Beat 4 (history) -> lands on Beat 5 (authoritative Seg 1) and exits history mode
  const stepToAuth = advanceHistoricalBeatView({
    beats: list.beats,
    authoritativeBeatId: list.authoritativeBeatId,
    viewingBeatId: list.beats[3].id,
  });
  assert.equal(stepToAuth.didAdvance, true);
  assert.equal(stepToAuth.reachedAuthoritativeBeat, true);
  assert.equal(stepToAuth.reachedLatestBeat, false);
  assert.equal(stepToAuth.nextViewingBeatId, null);
  assert.equal(stepToAuth.shouldTriggerAiGeneration, false);
  assert.equal(stepToAuth.shouldMutateAuthoritativeState, false);

  // Once back on authoritative Beat 5, advanceHistoricalBeatView yields to normal Story Mode progression
  const atAuth = advanceHistoricalBeatView({
    beats: list.beats,
    authoritativeBeatId: list.authoritativeBeatId,
    viewingBeatId: null,
  });
  assert.equal(atAuth.didAdvance, false, 'Normal progression handles remaining live segments');
});

test('11. Spacebar & click guards prevent advancing when interacting with inputs, choices, buttons, dropdowns, or modals', () => {
  // Typing in input or textarea
  assert.equal(
    shouldAdvanceDialogueOnKey({
      key: ' ',
      code: 'Space',
      stage: 'DIALOGUE',
      isGenerating: false,
      canAdvanceDialogue: true,
      hasOpenModal: false,
      targetTagName: 'TEXTAREA',
    }),
    false,
    'Space must NOT advance while typing in textarea'
  );
  assert.equal(
    shouldAdvanceDialogueOnKey({
      key: ' ',
      code: 'Space',
      stage: 'DIALOGUE',
      isGenerating: false,
      canAdvanceDialogue: true,
      hasOpenModal: false,
      targetTagName: 'INPUT',
    }),
    false,
    'Space must NOT advance while typing in input'
  );
  assert.equal(
    shouldAdvanceDialogueOnKey({
      key: ' ',
      code: 'Space',
      stage: 'DIALOGUE',
      isGenerating: false,
      canAdvanceDialogue: true,
      hasOpenModal: false,
      targetIsContentEditable: true,
    }),
    false,
    'Space must NOT advance while editing contentEditable text'
  );
  // Focused choice button / dropdown / modal
  assert.equal(
    shouldAdvanceDialogueOnKey({
      key: ' ',
      code: 'Space',
      stage: 'CHOOSING',
      isGenerating: false,
      canAdvanceDialogue: true,
      hasOpenModal: false,
      activeElementIsInteractiveOrEditable: true,
    }),
    false,
    'Space must NOT advance when a choice button or dropdown is focused'
  );
  assert.equal(
    shouldAdvanceDialogueOnKey({
      key: ' ',
      code: 'Space',
      stage: 'DIALOGUE',
      isGenerating: false,
      canAdvanceDialogue: true,
      hasOpenModal: true,
    }),
    false,
    'Space must NOT advance when a modal or dropdown is open'
  );
  // Click target guard detects buttons/selects/inputs
  assert.equal(isInteractiveOrEditableElement({ tagName: 'BUTTON' } as HTMLElement), true);
  assert.equal(isInteractiveOrEditableElement({ tagName: 'SELECT' } as HTMLElement), true);
  assert.equal(isInteractiveOrEditableElement({ tagName: 'TEXTAREA' } as HTMLElement), true);
  assert.equal(isInteractiveOrEditableElement({ tagName: 'P' } as HTMLElement), false);
});

console.log(`\nAll ${passed} Clickable Beat Navigation tests passed!\n`);
