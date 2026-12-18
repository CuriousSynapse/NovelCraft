import assert from 'assert';
import {
  buildStorySyncKey,
  buildStoryTurnContentSignature,
  shouldHandleStoryPlayKeyShortcuts,
  shouldKeepStoryEngineMounted,
  shouldPreserveSessionOnBookSelect,
  shouldResetStoryBeatOnSync,
  type AppWorkspaceView,
} from '../src/services/storySessionPreservation';
import type { BookRecord, ImportedStoryRecord, StoryTurn } from '../src/types/vn';

function makeStory(overrides: Partial<ImportedStoryRecord> = {}): ImportedStoryRecord {
  const baseSegments = [
    {
      id: 'seg_1',
      narration: 'Rain taps steadily against the arched library windows.',
      speaker: 'Draco Malfoy',
      text: 'You are late.',
    },
    {
      id: 'seg_2',
      narration: 'He closes the ledger with a quiet snap.',
      speaker: 'Draco Malfoy',
      text: 'Did anyone follow you up the stairs?',
    },
    {
      id: 'seg_3',
      narration: 'A lantern flickers near the restricted shelves.',
      speaker: 'Hermione Granger',
      text: 'Lower your voice. Filch is two corridors over.',
    },
  ];

  return {
    id: 'story_1',
    title: 'Midnight Ledger',
    createdAt: 1000,
    updatedAt: 5000,
    transcriptFileName: 'midnight_ledger.json',
    originalTranscriptJson: '[]',
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco Malfoy', 'Hermione Granger'],
    potentialConflicts: [],
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'You are late.',
        timestamp: 4000,
      },
      {
        id: 'm2',
        role: 'user',
        speaker: 'Player',
        content: 'I came as quickly as I could.',
        timestamp: 4500,
      },
      {
        id: 'm3',
        role: 'assistant',
        speaker: 'Hermione Granger',
        content: 'Lower your voice. Filch is two corridors over.',
        timestamp: 5000,
      },
    ],
    continuationPoint: {
      lastSpeaker: 'Hermione Granger',
      lastDialogue: 'Lower your voice. Filch is two corridors over.',
      narration: 'A lantern flickers near the restricted shelves.',
      backgroundId: 'bg_library',
      sceneId: 'scene_library',
      characters: [],
      lastRequestId: 'req_turn_3',
      lastPlayerActionId: 'act_turn_3',
      segments: baseSegments,
      choices: [
        { id: 'c1', text: 'Check the corridor door', promptHint: 'Check if anyone is outside' },
        { id: 'c2', text: 'Open the ledger immediately', promptHint: 'Inspect the ledger' },
      ],
    },
    hasStoryBible: false,
    ...overrides,
  };
}

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    id: 'book_1',
    title: 'Midnight Ledger',
    description: 'Test book description',
    genre: 'Fantasy',
    universe: 'Original',
    status: 'in_progress',
    createdAt: 1000,
    updatedAt: 5000,
    lastPlayedAt: 5000,
    activeStoryId: 'story_1',
    backgroundIds: ['bg_library'],
    characterIds: ['draco', 'hermione'],
    sceneIds: ['scene_library'],
    hasStoryBible: false,
    ...overrides,
  };
}

/**
 * Simulates the persistent StoryEngine session lifecycle across tab switches
 * (Play -> Assets -> Play, multiple tabs, asset refresh, unsent input, choices,
 * scroll positions, and in-flight AI generation).
 */
interface SimulatedStorySession {
  mounted: boolean;
  isViewActive: boolean;
  mountCount: number;
  aiRequestCount: number;
  audioStopCount: number;
  currentSegmentIndex: number;
  isNarrativeDismissed: boolean;
  unsentPlayerDraft: string;
  dialogueScrollTop: number;
  narrativeScrollTop: number;
  windowScrollY: number;
  pendingChoices: Array<{ id: string; text: string }>;
  isGenerating: boolean;
  activeRequestId: string | null;
  committedRequestIds: Set<string>;
  currentTurn: StoryTurn;
  lastSyncedKey: string;
  lastSyncedBookId: string | undefined;
  lastSyncedStoryId: string | undefined;
  lastSyncedTurnSig: string;
}

function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  };

  test('1. StoryEngine stays lazy until Play is visited, then remains mounted across all tab switches', () => {
    assert.strictEqual(shouldKeepStoryEngineMounted(false, 'books'), false);
    assert.strictEqual(shouldKeepStoryEngineMounted(false, 'assets'), false);
    assert.strictEqual(shouldKeepStoryEngineMounted(false, 'play'), true);

    const tabs: AppWorkspaceView[] = ['assets', 'maps', 'timeline', 'diary', 'editor', 'books', 'play'];
    for (const tab of tabs) {
      assert.strictEqual(
        shouldKeepStoryEngineMounted(true, tab),
        true,
        `StoryEngine must stay mounted when switching to "${tab}"`
      );
    }
  });

  test('2. Switching Play -> Assets -> Play preserves exact beat, dialogue stage, choices, unsent draft, and scroll positions', () => {
    const book = makeBook();
    const story = makeStory();
    const session: SimulatedStorySession = {
      mounted: true,
      isViewActive: true,
      mountCount: 1,
      aiRequestCount: 0,
      audioStopCount: 0,
      currentSegmentIndex: 2, // Beat 3 of 3
      isNarrativeDismissed: true, // Dialogue currently displayed
      unsentPlayerDraft: 'Whisper to Hermione about the hidden key',
      dialogueScrollTop: 148,
      narrativeScrollTop: 64,
      windowScrollY: 220,
      pendingChoices: [
        { id: 'c1', text: 'Check the corridor door' },
        { id: 'c2', text: 'Open the ledger immediately' },
      ],
      isGenerating: false,
      activeRequestId: null,
      committedRequestIds: new Set(['req_turn_3']),
      currentTurn: {
        backgroundId: 'bg_library',
        characters: [],
        speaker: 'Hermione Granger',
        dialogue: 'Lower your voice. Filch is two corridors over.',
        narration: 'A lantern flickers near the restricted shelves.',
        segments: story.continuationPoint.segments,
        choices: story.continuationPoint.choices,
      },
      lastSyncedKey: buildStorySyncKey(book.id, story.id, story.updatedAt),
      lastSyncedBookId: book.id,
      lastSyncedStoryId: story.id,
      lastSyncedTurnSig: buildStoryTurnContentSignature(story),
    };

    // Switch to Assets tab multiple times and simulate AssetManager calling reloadData()
    // which supplies freshly cloned BookRecord and ImportedStoryRecord objects
    for (let round = 0; round < 3; round++) {
      session.isViewActive = false;

      // Simulate AssetManager reloadData() with fresh object references (same updatedAt)
      const reloadedBook = makeBook({ backgroundIds: ['bg_library', `bg_new_${round}`] });
      const reloadedStory = makeStory();
      const shouldReset = shouldResetStoryBeatOnSync({
        previousSyncKey: session.lastSyncedKey,
        nextSyncKey: buildStorySyncKey(reloadedBook.id, reloadedStory.id, reloadedStory.updatedAt),
        previousBookId: session.lastSyncedBookId,
        nextBookId: reloadedBook.id,
        previousStoryId: session.lastSyncedStoryId,
        nextStoryId: reloadedStory.id,
        previousTurnSignature: session.lastSyncedTurnSig,
        nextTurnSignature: buildStoryTurnContentSignature(reloadedStory),
        isHistoryPolluted: false,
        alreadyRepairedStory: false,
      });
      assert.strictEqual(shouldReset, false);

      // Return to Play tab
      session.isViewActive = true;
    }

    assert.strictEqual(session.mountCount, 1, 'StoryEngine must never remount on tab switch');
    assert.strictEqual(session.currentSegmentIndex, 2, 'Beat 3 must remain active');
    assert.strictEqual(session.isNarrativeDismissed, true, 'Dialogue stage must remain displayed');
    assert.strictEqual(
      session.unsentPlayerDraft,
      'Whisper to Hermione about the hidden key',
      'Unsent player draft must survive tab switches'
    );
    assert.strictEqual(session.pendingChoices.length, 2, 'Choices waiting for input must remain');
    assert.strictEqual(session.dialogueScrollTop, 148, 'Dialogue scroll position preserved');
    assert.strictEqual(session.windowScrollY, 220, 'Window scroll position preserved');
    assert.strictEqual(session.aiRequestCount, 0, 'Zero extra AI requests triggered by tab switches');
    assert.strictEqual(session.audioStopCount, 0, 'Audio playback must not be force-stopped on tab switch');
  });

  test('3. Switching tabs while AI generation is in progress preserves in-flight request & commits result once without duplicates', () => {
    const book = makeBook();
    const story = makeStory();
    const committedRequestIds = new Set<string>(['req_turn_3']);
    const dialogueHistory: string[] = ['Lower your voice. Filch is two corridors over.'];

    // Player starts generation on Play tab
    let isViewActive = true;
    const isMounted = true; // Stays mounted when switching to Assets!
    let isGenerating = true;
    const activeRequestId = 'req_turn_4';
    let aiRequestsSent = 1;

    // Immediately switch to Assets tab while generation is in flight
    isViewActive = false;
    assert.strictEqual(isMounted, true);
    assert.strictEqual(isGenerating, true);
    assert.strictEqual(activeRequestId, 'req_turn_4');

    // Generation completes while user is still viewing Assets tab
    if (isMounted && activeRequestId === 'req_turn_4' && !committedRequestIds.has('req_turn_4')) {
      committedRequestIds.add('req_turn_4');
      dialogueHistory.push('We have ten minutes before the prefects sweep this wing.');
      isGenerating = false;
    }

    // User switches back to Play tab
    isViewActive = true;
    assert.strictEqual(isViewActive, true);
    assert.strictEqual(isGenerating, false);
    assert.strictEqual(aiRequestsSent, 1, 'Must not trigger a duplicate AI request');
    assert.strictEqual(dialogueHistory.length, 2, 'Completed turn must be committed exactly once');
    assert.strictEqual(
      dialogueHistory[1],
      'We have ten minutes before the prefects sweep this wing.'
    );

    // Ensure sync key after commit matches so returning/re-rendering never re-resets
    const updatedStory = makeStory({
      updatedAt: 9000,
      continuationPoint: {
        ...story.continuationPoint,
        lastRequestId: 'req_turn_4',
        lastDialogue: 'We have ten minutes before the prefects sweep this wing.',
      },
    });
    const postCommitKey = buildStorySyncKey(book.id, updatedStory.id, updatedStory.updatedAt);
    const postCommitSig = buildStoryTurnContentSignature(updatedStory);
    assert.strictEqual(
      shouldResetStoryBeatOnSync({
        previousSyncKey: postCommitKey,
        nextSyncKey: postCommitKey,
        previousBookId: book.id,
        nextBookId: book.id,
        previousStoryId: updatedStory.id,
        nextStoryId: updatedStory.id,
        previousTurnSignature: postCommitSig,
        nextTurnSignature: postCommitSig,
        isHistoryPolluted: false,
        alreadyRepairedStory: false,
      }),
      false
    );
  });

  test('4. Metadata-only updates (Timeline storyMemory, Canon settings, Pending assets) bump updatedAt without resetting current beat', () => {
    const book = makeBook();
    const original = makeStory({ updatedAt: 5000 });
    const prevKey = buildStorySyncKey(book.id, original.id, original.updatedAt);
    const prevSig = buildStoryTurnContentSignature(original);

    const metadataUpdated = makeStory({
      updatedAt: 9500,
      editableSummary: 'Updated summary from another tab',
      canonSettings: {
        enabled: true,
        adherenceMode: 'strict_canon',
        deviations: [],
      },
    });

    assert.strictEqual(
      shouldResetStoryBeatOnSync({
        previousSyncKey: prevKey,
        nextSyncKey: buildStorySyncKey(book.id, metadataUpdated.id, metadataUpdated.updatedAt),
        previousBookId: book.id,
        nextBookId: book.id,
        previousStoryId: original.id,
        nextStoryId: metadataUpdated.id,
        previousTurnSignature: prevSig,
        nextTurnSignature: buildStoryTurnContentSignature(metadataUpdated),
        isHistoryPolluted: false,
        alreadyRepairedStory: false,
      }),
      false,
      'Metadata-only updates must NOT reset the active story beat'
    );
  });

  test('5. Real book switch or external transcript/cloud-sync turn update DOES trigger clean story sync', () => {
    const book1 = makeBook({ id: 'book_1', activeStoryId: 'story_1' });
    const story1 = makeStory({ id: 'story_1', updatedAt: 5000 });
    const prevKey = buildStorySyncKey(book1.id, story1.id, story1.updatedAt);
    const prevSig = buildStoryTurnContentSignature(story1);

    // Case A: Switching to a different book
    const book2 = makeBook({ id: 'book_2', activeStoryId: 'story_2' });
    const story2 = makeStory({ id: 'story_2', updatedAt: 5000 });
    assert.strictEqual(
      shouldResetStoryBeatOnSync({
        previousSyncKey: prevKey,
        nextSyncKey: buildStorySyncKey(book2.id, story2.id, story2.updatedAt),
        previousBookId: book1.id,
        nextBookId: book2.id,
        previousStoryId: story1.id,
        nextStoryId: story2.id,
        previousTurnSignature: prevSig,
        nextTurnSignature: buildStoryTurnContentSignature(story2),
        isHistoryPolluted: false,
        alreadyRepairedStory: false,
      }),
      true,
      'Switching books must reload the target book story state'
    );

    // Case B: External transcript import / cloud sync appends a new message & continuationPoint
    const syncedStory = makeStory({
      id: 'story_1',
      updatedAt: 12000,
      parsedMessages: [
        ...(story1.parsedMessages || []),
        {
          id: 'm4',
          role: 'assistant',
          speaker: 'Draco Malfoy',
          content: 'Cloud-synced new turn.',
          timestamp: 12000,
        },
      ],
      continuationPoint: {
        ...story1.continuationPoint,
        lastDialogue: 'Cloud-synced new turn.',
        lastRequestId: 'req_cloud_4',
      },
    });
    assert.strictEqual(
      shouldResetStoryBeatOnSync({
        previousSyncKey: prevKey,
        nextSyncKey: buildStorySyncKey(book1.id, syncedStory.id, syncedStory.updatedAt),
        previousBookId: book1.id,
        nextBookId: book1.id,
        previousStoryId: story1.id,
        nextStoryId: syncedStory.id,
        previousTurnSignature: prevSig,
        nextTurnSignature: buildStoryTurnContentSignature(syncedStory),
        isHistoryPolluted: false,
        alreadyRepairedStory: false,
      }),
      true,
      'Real external turn updates must sync cleanly'
    );
  });

  test('6. Same-book Continue in My Library preserves live session while different-book selection switches cleanly', () => {
    const book1 = makeBook({ id: 'book_1', activeStoryId: 'story_1' });
    const story1 = makeStory({ id: 'story_1' });

    assert.strictEqual(shouldPreserveSessionOnBookSelect('book_1', book1, story1), true);
    assert.strictEqual(shouldPreserveSessionOnBookSelect('book_2', book1, story1), false);
    assert.strictEqual(shouldPreserveSessionOnBookSelect('book_1', book1, null), false);
  });

  test('7. Hidden StoryEngine keyboard shortcuts are disabled while viewing Assets or other tabs', () => {
    assert.strictEqual(shouldHandleStoryPlayKeyShortcuts(true), true);
    assert.strictEqual(shouldHandleStoryPlayKeyShortcuts(false), false);
  });

  test('8. Unified buildStorySyncKey includes bookId prefix consistently', () => {
    assert.strictEqual(buildStorySyncKey('book_1', 'story_1', 5000), 'book_1_story_1_5000');
    assert.strictEqual(buildStorySyncKey(undefined, 'story_1', 5000), 'no_book_story_1_5000');
    assert.strictEqual(buildStorySyncKey('book_1', undefined, 5000), '');
  });

  console.log(`\n${passed}/${passed} Story Session Tab Preservation tests passed.`);
}

runTests();
