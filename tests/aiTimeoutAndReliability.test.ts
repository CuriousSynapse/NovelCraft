import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  buildExplicitGeminiFallbackConfig,
  createGenerationFailureInfo,
  executeStoryProgression,
  StoryGenerationPhase,
} from '../src/services/storyProgressionController';
import {
  boundedHistorySlice,
  computeChunkTimingMetrics,
  formatFailureStateLabel,
  redactSensitiveDetails,
  resolveTimeoutConfig,
  StoryGenerationError,
} from '../src/services/streamReliability';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  LiveGenerationTelemetry,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryStoryRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();
  public storySaveCalls = 0;
  public failNextStorySave = false;

  async saveImportedStory(story: ImportedStoryRecord) {
    this.storySaveCalls += 1;
    if (this.failNextStorySave) {
      this.failNextStorySave = false;
      throw new Error('IndexedDB quota exceeded');
    }
    this.stories.set(story.id, structuredClone(story));
  }

  async saveBook(book: BookRecord) {
    this.books.set(book.id, structuredClone(book));
  }
}

function makeTestAssets(): {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  book: BookRecord;
  story: ImportedStoryRecord;
  initialTurn: StoryTurn;
} {
  const backgrounds: BackgroundAsset[] = [
    {
      id: 'hospital_wing',
      name: 'Hospital Wing',
      tags: ['hogwarts', 'infirmary'],
      blobId: 'blob_bg_1',
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      mimeType: 'image/png',
      fileSize: 1024,
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];

  const characters: CharacterAsset[] = [
    {
      id: 'draco',
      name: 'Draco Malfoy',
      defaultExpression: 'neutral',
      defaultPosition: 'right',
      defaultScale: 1,
      expressions: {
        neutral: {
          expression: 'neutral',
          blobId: 'blob_draco_neutral',
          label: 'Neutral',
          mimeType: 'image/png',
          updatedAt: 1000,
        },
        uncertain: {
          expression: 'uncertain',
          blobId: 'blob_draco_uncertain',
          label: 'Uncertain',
          mimeType: 'image/png',
          updatedAt: 1000,
        },
      },
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'hermione',
      name: 'Hermione Granger',
      defaultExpression: 'neutral',
      defaultPosition: 'left',
      defaultScale: 1,
      expressions: {
        neutral: {
          expression: 'neutral',
          blobId: 'blob_hermione_neutral',
          label: 'Neutral',
          mimeType: 'image/png',
          updatedAt: 1000,
        },
        worried: {
          expression: 'worried',
          blobId: 'blob_hermione_worried',
          label: 'Worried',
          mimeType: 'image/png',
          updatedAt: 1000,
        },
      },
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];

  const book: BookRecord = {
    id: 'book_1',
    title: 'Silver & Ember',
    description: 'Interactive Hogwarts visual novel',
    genre: 'Fantasy',
    universe: 'Wizarding World',
    status: 'in_progress',
    activeStoryId: 'story_1',
    backgroundIds: ['hospital_wing'],
    characterIds: ['draco', 'hermione'],
    sceneIds: [],
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
  };

  const story: ImportedStoryRecord = {
    id: 'story_1',
    title: 'Silver & Ember',
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: 'transcript.json',
    originalTranscriptJson: '[]',
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Do not pretend you care, Granger.',
        narrative: 'Moonlight spills across the quiet stone floor of the Hospital Wing.',
        classification: 'dialogue',
        timestamp: 1000,
      },
    ],
    hasStoryBible: true,
    originalStoryBibleText: 'Draco Malfoy and Hermione Granger are reluctant allies during sixth year.',
    editedStoryBibleText: 'Draco Malfoy and Hermione Granger are reluctant allies during sixth year.',
    editableSummary: 'Night watch in the Hospital Wing.',
    extractedContinuityRules: ['Keep character voices sharp and understated.'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco Malfoy', 'Hermione Granger'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'Do not pretend you care, Granger.',
      narration: 'Moonlight spills across the quiet stone floor of the Hospital Wing.',
      backgroundId: 'hospital_wing',
      characters: [
        {
          characterId: 'draco',
          characterName: 'Draco Malfoy',
          expression: 'uncertain',
          position: 'right',
          isSpeaking: true,
        },
      ],
      choices: [],
    },
  };

  const initialTurn: StoryTurn = {
    backgroundId: 'hospital_wing',
    characters: story.continuationPoint.characters,
    speaker: 'Draco Malfoy',
    dialogue: 'Do not pretend you care, Granger.',
    narration: 'Moonlight spills across the quiet stone floor of the Hospital Wing.',
    choices: [],
  };

  return { backgrounds, characters, book, story, initialTurn };
}

function encodeSseEvents(events: { event: string; data: unknown; delayMs?: number }[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const item of events) {
        if (item.delayMs && item.delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, item.delayMs));
        }
        const frame = `event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`;
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
}

function makeSseResponse(
  events: { event: string; data: unknown; delayMs?: number }[],
  status = 200
): Response {
  return new Response(encodeSseEvents(events), {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

async function runTests() {
  console.log('🧪 Running AI Story Generation Timeout & Reliability Acceptance Tests...');

  const { backgrounds, characters, book, story, initialTurn } = makeTestAssets();
  const baseDeepSeekConfig: AiProviderConfig = {
    provider: 'deepseek',
    deepseekApiKey: 'sk-secret-test-key-123456789',
    deepseekBaseUrl: 'https://api.deepseek.com',
    deepseekModel: 'deepseek-reasoner',
    thinkingMode: true,
    reasoningEffort: 'high',
    narrativeMode: 'novel_roleplay',
    maxOutputTokens: 4096,
    requestTimeoutSeconds: 180,
    streamInactivityTimeoutSeconds: 60,
  };

  // Sanity check: key redaction & timeout normalization
  const redacted = redactSensitiveDetails('Auth Bearer sk-mysecretkey9999999 failed at ?key=AIzaSyTest1234567890');
  assert(!redacted.includes('sk-mysecretkey9999999'), 'Redacts sk- secrets');
  assert(!redacted.includes('AIzaSyTest1234567890'), 'Redacts Google API keys');
  const resolvedDefaultTimeouts = resolveTimeoutConfig(baseDeepSeekConfig);
  assert(resolvedDefaultTimeouts.totalTimeoutMs === 180_000, 'Default request timeout is 180s');
  assert(resolvedDefaultTimeouts.inactivityTimeoutMs === 60_000, 'Default stream inactivity timeout is 60s');

  // Test 1: Normal short response (with SSE streaming diagnostics)
  {
    const telemetryLog: LiveGenerationTelemetry[] = [];
    const fetchMock: typeof fetch = async () =>
      makeSseResponse([
        { event: 'meta', data: { provider: 'gemini', model: 'gemini-4-hydrogen', streamingActive: true } },
        { event: 'progress', data: { phase: 'streaming', chunksReceived: 1, charsReceived: 42 } },
        {
          event: 'complete',
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
              narrative: 'Draco lowers his gaze to the tall arched window.',
              dialogue: [{ speaker: 'Draco Malfoy', text: 'Then stay silent and listen.' }],
              choices: [],
            },
            chunksReceived: 1,
            charsReceived: 42,
          },
        },
      ]);

    const turn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      currentScene: {
        id: 'scene_1',
        name: 'Hospital Wing',
        backgroundId: 'hospital_wing',
        characters: initialTurn.characters,
        createdAt: 1000,
        updatedAt: 1000,
      },
      history: [{ speaker: 'Draco Malfoy', dialogue: 'Do not pretend you care, Granger.' }],
      playerAction: 'I step closer to the bed.',
      aiConfig: { ...baseDeepSeekConfig, provider: 'gemini', model: 'gemini-4-hydrogen' },
      onTelemetry: (t) => telemetryLog.push(t),
      fetchImpl: fetchMock,
    });

    assert(turn.dialogue === 'Then stay silent and listen.', 'Test 1: Normal short dialogue extracted');
    assert(turn.narration?.includes('tall arched window') === true, 'Test 1: Normal short narration extracted');
    assert(turn.diagnostics?.streamingActive === true, 'Test 1: Diagnostics reports streamingActive');
    assert(typeof turn.diagnostics?.elapsedMs === 'number', 'Test 1: Diagnostics records elapsedMs');
    assert(turn.diagnostics?.timeoutLimitMs === 180_000, 'Test 1: Diagnostics records configured timeoutLimitMs');
    assert(telemetryLog.some((t) => t.phase === 'streaming' && t.chunksReceived >= 1), 'Test 1: Telemetry streamed progress');
  }

  // Test 2: Long roleplay response & bounded history prompt metrics
  {
    const hugeHistory = Array.from({ length: 18 }, (_, i) => ({
      speaker: i % 2 === 0 ? 'Draco Malfoy' : 'Hermione Granger',
      dialogue: 'L'.repeat(1800),
      narration: 'N'.repeat(1800),
    }));
    const bounded = boundedHistorySlice(hugeHistory);
    assert(bounded.length <= 10, 'Test 2: Bounded history caps turn count to <= 10');
    const totalBoundedChars = bounded.reduce((acc, h) => acc + h.dialogue.length + (h.narration?.length || 0), 0);
    assert(totalBoundedChars <= 9500, `Test 2: Bounded history total chars kept safe (${totalBoundedChars})`);

    const longNarration =
      'The candles along the high vaulted ceiling flickered as a draft swept across the stone flagstones. '.repeat(6).trim();
    const longSpeech =
      'If you truly believe I chose any of this willingly, you have paid far less attention than I thought. '.repeat(5).trim();

    const fetchMock: typeof fetch = async () =>
      makeSseResponse([
        { event: 'meta', data: { provider: 'deepseek', model: 'deepseek-reasoner', streamingActive: true } },
        { event: 'progress', data: { phase: 'thinking', chunksReceived: 1, charsReceived: 240 } },
        { event: 'progress', data: { phase: 'streaming', chunksReceived: 2, charsReceived: 680 } },
        {
          event: 'complete',
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true }],
              narrative: longNarration,
              dialogue: [{ speaker: 'Draco Malfoy', text: longSpeech }],
              choices: [
                { text: 'Ask about the vanishing cabinet', promptHint: 'Ask Draco about the cabinet' },
                { text: 'Leave him to rest', promptHint: 'Step back toward the doorway' },
              ],
            },
            chunksReceived: 3,
            charsReceived: longNarration.length + longSpeech.length,
          },
        },
      ]);

    const turn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      history: hugeHistory,
      playerAction: 'Tell me what really happened tonight.',
      aiConfig: baseDeepSeekConfig,
      fetchImpl: fetchMock,
    });

    assert(turn.narration === longNarration, 'Test 2: Full long roleplay narration preserved');
    assert(turn.dialogue === longSpeech, 'Test 2: Full long roleplay dialogue preserved');
    assert((turn.choices || []).length === 2, 'Test 2: Long roleplay decision choices preserved');
    assert((turn.diagnostics?.promptChars || 0) > 0, 'Test 2: Prompt char count tracked in diagnostics');
  }

  // Test 3: Narrative-only response (no dialogue)
  {
    const fetchMock: typeof fetch = async () =>
      makeSseResponse([
        { event: 'meta', data: { provider: 'gemini', model: 'gemini-4-hydrogen', streamingActive: true } },
        {
          event: 'complete',
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: false }],
              narrative: 'Draco turns toward the shadows and closes his eyes without speaking a word.',
              dialogue: [],
              choices: [],
            },
          },
        },
      ]);

    const turn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      history: [{ speaker: 'Hermione Granger', dialogue: 'Get some sleep.' }],
      playerAction: 'Wait quietly beside the bed.',
      aiConfig: { ...baseDeepSeekConfig, provider: 'gemini' },
      fetchImpl: fetchMock,
    });

    assert(turn.dialogue === '', 'Test 3: Narrative-only response leaves dialogue empty');
    assert(turn.speaker === '', 'Test 3: Narrative-only response does not fabricate speaker');
    assert(
      turn.narration === 'Draco turns toward the shadows and closes his eyes without speaking a word.',
      'Test 3: Narrative-only response preserves narration'
    );
  }

  // Test 4: Response containing multiple dialogue segments
  {
    const fetchMock: typeof fetch = async () =>
      makeSseResponse([
        { event: 'meta', data: { provider: 'deepseek', model: 'deepseek-chat', streamingActive: true } },
        {
          event: 'complete',
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [
                { characterId: 'hermione', expression: 'worried', position: 'left', isSpeaking: true },
                { characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true },
              ],
              narrative: 'Hermione steps forward before Draco can reach for his wand.',
              dialogue: [
                { speaker: 'Hermione Granger', text: 'Put the wand down, Malfoy.' },
                {
                  speaker: 'Draco Malfoy',
                  text: 'Lower your voice before Madam Pomfrey wakes.',
                  narrative: 'He glances toward the darkened office door.',
                },
              ],
              choices: [],
            },
          },
        },
      ]);

    const turn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      history: [],
      playerAction: 'Step between them.',
      aiConfig: { ...baseDeepSeekConfig, thinkingMode: false, deepseekModel: 'deepseek-chat' },
      fetchImpl: fetchMock,
    });

    assert(Array.isArray(turn.segments) && turn.segments.length === 2, 'Test 4: Preserves multiple dialogue segments');
    assert(turn.segments![0].speaker === 'Hermione Granger', 'Test 4: Segment 0 speaker preserved');
    assert(turn.segments![1].speaker === 'Draco Malfoy', 'Test 4: Segment 1 speaker preserved');
    assert(turn.segments![1].text === 'Lower your voice before Madam Pomfrey wakes.', 'Test 4: Segment 1 text preserved');
  }

  // Test 5: Genuinely slow API response (active streaming succeeds past single-chunk idle window; true stall fails cleanly)
  {
    // 5a: 4 chunks spaced 50ms apart = 200ms total, while inactivityTimeoutMs = 90ms and totalTimeoutMs = 600ms.
    // Because each chunk resets the inactivity watchdog, this MUST succeed!
    const slowActiveFetch: typeof fetch = async () =>
      makeSseResponse([
        { event: 'meta', data: { provider: 'deepseek', model: 'deepseek-reasoner', streamingActive: true } },
        { event: 'progress', delayMs: 50, data: { phase: 'thinking', chunksReceived: 1, charsReceived: 120 } },
        { event: 'progress', delayMs: 50, data: { phase: 'thinking', chunksReceived: 2, charsReceived: 260 } },
        { event: 'progress', delayMs: 50, data: { phase: 'streaming', chunksReceived: 3, charsReceived: 400 } },
        {
          event: 'complete',
          delayMs: 50,
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
              narrative: 'After a long weighted pause, he finally answers.',
              dialogue: [{ speaker: 'Draco Malfoy', text: 'I stayed because you asked.' }],
              choices: [],
            },
          },
        },
      ]);

    const slowActiveTurn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      history: [],
      playerAction: 'Wait for him to speak.',
      aiConfig: baseDeepSeekConfig,
      timeoutOverrides: { connectTimeoutMs: 200, inactivityTimeoutMs: 90, totalTimeoutMs: 600 },
      fetchImpl: slowActiveFetch,
    });
    assert(
      slowActiveTurn.dialogue === 'I stayed because you asked.',
      'Test 5a: Actively streaming slow response succeeds instead of prematurely timing out'
    );
    assert((slowActiveTurn.diagnostics?.chunksReceived || 0) >= 3, 'Test 5a: Received multi-chunk streaming telemetry');

    // 5b: True stream stall after initial chunk (stalls longer than inactivityTimeoutMs=80ms)
    const stalledStreamFetch: typeof fetch = async (_url, init) => {
      const encoder = new TextEncoder();
      const stalledStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(`event: meta\ndata: ${JSON.stringify({ provider: 'deepseek', model: 'deepseek-reasoner', streamingActive: true })}\n\n`)
          );
          controller.enqueue(
            encoder.encode(`event: progress\ndata: ${JSON.stringify({ phase: 'thinking', chunksReceived: 1, charsReceived: 50 })}\n\n`)
          );
          init?.signal?.addEventListener('abort', () => {
            controller.error(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        },
      });
      return new Response(stalledStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    let stallErr: any = null;
    try {
      await AiOrchestrator.advanceStory({
        backgrounds,
        characters,
        history: [],
        playerAction: 'Speak carefully.',
        aiConfig: baseDeepSeekConfig,
        timeoutOverrides: { connectTimeoutMs: 200, inactivityTimeoutMs: 80, totalTimeoutMs: 500 },
        fetchImpl: stalledStreamFetch,
      });
    } catch (e) {
      stallErr = e;
    }
    assert(stallErr instanceof StoryGenerationError, 'Test 5b: Stalled stream throws StoryGenerationError');
    assert(stallErr.category === 'response_timeout', `Test 5b: Classified as response_timeout (got ${stallErr.category})`);
    assert(stallErr.diagnostics.streamingActive === true && stallErr.diagnostics.chunksReceived === 1, 'Test 5b: Preserves chunk progress before stall');

    // 5c: Connection timeout before headers arrive
    const hungConnectFetch: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        });
      });

    let connErr: any = null;
    try {
      await AiOrchestrator.advanceStory({
        backgrounds,
        characters,
        history: [],
        playerAction: 'Open the door.',
        aiConfig: baseDeepSeekConfig,
        timeoutOverrides: { connectTimeoutMs: 60, inactivityTimeoutMs: 120, totalTimeoutMs: 400 },
        fetchImpl: hungConnectFetch,
      });
    } catch (e) {
      connErr = e;
    }
    assert(connErr instanceof StoryGenerationError, 'Test 5c: Hung connection throws StoryGenerationError');
    assert(connErr.category === 'connection_timeout', `Test 5c: Classified as connection_timeout (got ${connErr.category})`);
  }

  // Test 6: Disconnected network preserves story & classifies as network_error without leaking keys
  {
    const repo = new InMemoryStoryRepo();
    await repo.saveImportedStory(story);
    await repo.saveBook(book);
    const originalMsgCount = story.parsedMessages.length;

    const offlineFetch: typeof fetch = async () => {
      throw new TypeError('Failed to fetch: net::ERR_INTERNET_DISCONNECTED sk-secret-test-key-123456789');
    };

    let offlineErr: any = null;
    try {
      await executeStoryProgression({
        requestId: 'req_offline_1',
        isRequestActive: () => true,
        actionText: 'Check the corridor outside.',
        currentTurn: initialTurn,
        history: [],
        backgrounds,
        characters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: initialTurn.characters,
        effectiveBackgroundId: 'hospital_wing',
        aiConfig: baseDeepSeekConfig,
        repository: repo,
        fetchImpl: offlineFetch,
      });
    } catch (e) {
      offlineErr = e;
    }

    assert(offlineErr instanceof StoryGenerationError, 'Test 6: Offline request throws StoryGenerationError');
    assert(offlineErr.category === 'network_error', `Test 6: Classified as network_error (got ${offlineErr.category})`);
    const failureInfo = createGenerationFailureInfo(offlineErr, 'Check the corridor outside.', baseDeepSeekConfig);
    assert(failureInfo.pendingAction === 'Check the corridor outside.', 'Test 6: Pending action preserved');
    assert(!failureInfo.message.includes('sk-secret-test-key-123456789'), 'Test 6: Never leaks API key in error');
    assert(
      (repo.stories.get('story_1')?.parsedMessages.length || 0) === originalMsgCount,
      'Test 6: Last valid persisted story state untouched'
    );
  }

  // Test 7: Timeout followed by a retry (preserves pending action, zero duplicate turns)
  {
    const repo = new InMemoryStoryRepo();
    await repo.saveImportedStory(story);
    await repo.saveBook(book);
    const chosenAction = 'Demand to know why he came here tonight.';

    let attemptCount = 0;
    const timeoutThenSucceedFetch: typeof fetch = async () => {
      attemptCount += 1;
      if (attemptCount === 1) {
        return makeSseResponse([
          {
            event: 'error',
            data: {
              error: 'Response stream stalled with no new chunks for 60s.',
              status: 504,
              failureCategory: 'response_timeout',
            },
          },
        ]);
      }
      return makeSseResponse([
        { event: 'meta', data: { provider: 'deepseek', model: 'deepseek-reasoner', streamingActive: true } },
        {
          event: 'complete',
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true }],
              narrative: 'His jaw tightens before he finally answers your demand.',
              dialogue: [{ speaker: 'Draco Malfoy', text: 'Because there was nowhere else safe to go.' }],
              choices: [],
            },
          },
        },
      ]);
    };

    const phasesAttempt1: StoryGenerationPhase[] = [];
    let firstFailure: ReturnType<typeof createGenerationFailureInfo> | null = null;
    try {
      await executeStoryProgression({
        requestId: 'req_retry_1',
        isRequestActive: () => true,
        actionText: chosenAction,
        currentTurn: initialTurn,
        history: [{ speaker: 'Draco Malfoy', dialogue: 'Do not pretend you care, Granger.' }],
        backgrounds,
        characters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: initialTurn.characters,
        effectiveBackgroundId: 'hospital_wing',
        aiConfig: baseDeepSeekConfig,
        repository: repo,
        onPhaseChange: (p) => phasesAttempt1.push(p),
        fetchImpl: timeoutThenSucceedFetch,
      });
    } catch (e) {
      firstFailure = createGenerationFailureInfo(e, chosenAction, baseDeepSeekConfig);
    }

    assert(firstFailure !== null && firstFailure.category === 'response_timeout', 'Test 7: First attempt records response_timeout');
    assert(firstFailure!.pendingAction === chosenAction, 'Test 7: Exact choice/action preserved for retry');
    assert(phasesAttempt1[phasesAttempt1.length - 1] === 'error', 'Test 7: First attempt lands cleanly in error phase');
    assert(repo.stories.get('story_1')!.parsedMessages.length === 1, 'Test 7: No partial messages persisted on timeout');

    // Retry using preserved pendingAction
    const retryResult = await executeStoryProgression({
      requestId: 'req_retry_2',
      isRequestActive: () => true,
      actionText: firstFailure!.pendingAction,
      currentTurn: initialTurn,
      history: [{ speaker: 'Draco Malfoy', dialogue: 'Do not pretend you care, Granger.' }],
      backgrounds,
      characters,
      activeStory: repo.stories.get('story_1')!,
      activeBook: book,
      stagedCharacters: initialTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: baseDeepSeekConfig,
      repository: repo,
      fetchImpl: timeoutThenSucceedFetch,
    });

    assert(retryResult.status === 'committed', 'Test 7: Retry commits successfully');
    if (retryResult.status === 'committed') {
      const msgs = retryResult.updatedStory!.parsedMessages;
      assert(msgs.length === 3, `Test 7: Exactly 1 initial + 1 player + 1 assistant turn (got ${msgs.length}, zero duplicates)`);
      assert(msgs[1].content === chosenAction, 'Test 7: Persisted player message matches exact preserved action');
      assert(msgs[2].content === 'Because there was nowhere else safe to go.', 'Test 7: Assistant turn persisted cleanly');
    }
  }

  // Test 8: Explicit switch to built-in Gemini after failed DeepSeek request
  {
    const repo = new InMemoryStoryRepo();
    await repo.saveImportedStory(story);
    await repo.saveBook(book);
    const playerChoiceAction = 'Offer Draco a truce until dawn.';

    let providerCalledUrl = '';
    const failingDeepSeekFetch: typeof fetch = async (url) => {
      providerCalledUrl = String(url);
      return makeSseResponse([
        {
          event: 'error',
          data: {
            error: 'DeepSeek stream timed out.',
            status: 504,
            failureCategory: 'response_timeout',
          },
        },
      ]);
    };

    let dsErr: any = null;
    try {
      await executeStoryProgression({
        requestId: 'req_switch_1',
        isRequestActive: () => true,
        actionText: playerChoiceAction,
        currentTurn: initialTurn,
        history: [{ speaker: 'Draco Malfoy', dialogue: 'Do not pretend you care, Granger.' }],
        backgrounds,
        characters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: initialTurn.characters,
        effectiveBackgroundId: 'hospital_wing',
        aiConfig: baseDeepSeekConfig,
        repository: repo,
        fetchImpl: failingDeepSeekFetch,
      });
    } catch (e) {
      dsErr = e;
    }
    assert(providerCalledUrl.includes('/api/story/deepseek-proxy'), 'Test 8: Failed request targeted DeepSeek explicitly');
    const failureInfo = createGenerationFailureInfo(dsErr, playerChoiceAction, baseDeepSeekConfig);

    // User clicks "Switch to Built-in Gemini & Continue"
    const switchedConfig = buildExplicitGeminiFallbackConfig(baseDeepSeekConfig);
    assert(switchedConfig.provider === 'gemini', 'Test 8: Explicit switch changes provider to gemini');
    assert(switchedConfig.model === 'gemini-4-hydrogen', 'Test 8: Explicit switch selects gemini-4-hydrogen');
    assert(switchedConfig.requestTimeoutSeconds === 180, 'Test 8: Explicit switch preserves timeout configuration');
    assert(switchedConfig.deepseekApiKey === baseDeepSeekConfig.deepseekApiKey, 'Test 8: Preserves DeepSeek backup key');

    let geminiCalledUrl = '';
    const geminiSuccessFetch: typeof fetch = async (url) => {
      geminiCalledUrl = String(url);
      return makeSseResponse([
        { event: 'meta', data: { provider: 'gemini', model: 'gemini-4-hydrogen', streamingActive: true } },
        {
          event: 'complete',
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true }],
              narrative: 'Surprise flickers briefly in his grey eyes before he nods once.',
              dialogue: [{ speaker: 'Draco Malfoy', text: 'Until dawn, then.' }],
              choices: [],
            },
          },
        },
      ]);
    };

    const switchedResult = await executeStoryProgression({
      requestId: 'req_switch_2',
      isRequestActive: () => true,
      actionText: failureInfo.pendingAction,
      currentTurn: initialTurn,
      history: [{ speaker: 'Draco Malfoy', dialogue: 'Do not pretend you care, Granger.' }],
      backgrounds,
      characters,
      activeStory: repo.stories.get('story_1')!,
      activeBook: repo.books.get('book_1')!,
      stagedCharacters: initialTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: switchedConfig,
      repository: repo,
      fetchImpl: geminiSuccessFetch,
    });

    assert(geminiCalledUrl.includes('/api/story/generate'), 'Test 8: Switched execution called built-in Gemini route');
    assert(switchedResult.status === 'committed', 'Test 8: Built-in Gemini switch commits turn');
    if (switchedResult.status === 'committed') {
      assert(switchedResult.nextTurn.diagnostics?.provider === 'gemini', 'Test 8: Diagnostics record gemini provider');
      assert(switchedResult.nextTurn.diagnostics?.model === 'gemini-4-hydrogen', 'Test 8: Diagnostics record gemini-4-hydrogen');
      assert(switchedResult.updatedBook?.id === 'book_1', 'Test 8: Current book preserved');
      const msgs = switchedResult.updatedStory!.parsedMessages;
      assert(msgs.length === 3, `Test 8: Conversation history preserved without duplicates (got ${msgs.length})`);
      assert(msgs[1].content === playerChoiceAction, 'Test 8: Pending action preserved across provider switch');
      assert(msgs[2].content === 'Until dawn, then.', 'Test 8: New Gemini turn persisted cleanly');
    }
  }

  // Bonus check: Persistence error isolated cleanly from AI/timeout errors
  {
    const repo = new InMemoryStoryRepo();
    await repo.saveImportedStory(story);
    await repo.saveBook(book);
    repo.failNextStorySave = true;

    let persistErr: any = null;
    try {
      await executeStoryProgression({
        requestId: 'req_persist_err',
        isRequestActive: () => true,
        actionText: 'Test save failure',
        currentTurn: initialTurn,
        history: [],
        backgrounds,
        characters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: initialTurn.characters,
        effectiveBackgroundId: 'hospital_wing',
        aiConfig: { ...baseDeepSeekConfig, provider: 'gemini' },
        repository: repo,
        generateTurn: async () => ({
          backgroundId: 'hospital_wing',
          characters: initialTurn.characters,
          speaker: 'Draco Malfoy',
          dialogue: 'Still here.',
          choices: [],
        }),
      });
    } catch (e) {
      persistErr = e;
    }

    assert(persistErr instanceof StoryGenerationError, 'Persistence error throws StoryGenerationError');
    assert(persistErr.category === 'persistence_error', `Classified as persistence_error (got ${persistErr.category})`);
    assert(persistErr.failureState === 'persistence_failed', `Persistence classified as State E persistence_failed (got ${persistErr.failureState})`);
  }

  // Test 9 (Requirement #1 & #5): Minimal Gemini Diagnostic & Multi-chunk Timing Metrics
  {
    const diagFetch: typeof fetch = async (url, init) => {
      assert(String(url).includes('/api/story/diagnostic'), 'Diagnostic calls /api/story/diagnostic');
      const body = JSON.parse(String(init?.body || '{}'));
      assert(body.prompt === 'Write one short sentence describing a Hogwarts classroom.', 'Diagnostic sends minimal classroom prompt');
      return new Response(
        JSON.stringify({
          success: true,
          provider: 'gemini',
          model: 'gemini-3.1-flash-lite',
          requestedModel: 'auto',
          streamingActive: true,
          fallbackUsed: true,
          samplePrompt: body.prompt,
          sampleResponseText: 'Dust motes danced in the candlelight above the ancient oak desks.',
          requestPrepDurationMs: 2,
          responseEstablishedMs: 420,
          timeToFirstChunkMs: 430,
          chunksReceived: 4,
          thoughtChunksReceived: 0,
          chunkTimings: { minGapMs: 12, maxGapMs: 85, avgGapMs: 41, lastGapMs: 30, sampleCount: 3 },
          totalDurationMs: 560,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const diagRes = await AiOrchestrator.runMinimalDiagnostic({ model: 'auto', fetchImpl: diagFetch });
    assert(diagRes.success === true, 'Minimal Gemini diagnostic returns success');
    assert(diagRes.chunksReceived === 4 && diagRes.timeToFirstChunkMs === 430, 'Minimal Gemini diagnostic records chunks & 1st chunk latency');

    const timings = computeChunkTimingMetrics([10, 45, 25]);
    assert(timings?.minGapMs === 10 && timings.maxGapMs === 45 && timings.avgGapMs === 27 && timings.lastGapMs === 25, 'Chunk timing stats computed accurately');
  }

  // Test 10 (Requirement #6, #7, #8, #10): Zero-chunk Heartbeat Guard (State B), Stream Stall (State C), Parsing Failure (State D), Not Submitted (State A), and Controlled Non-Streaming Fallback
  {
    // 10a: SSE Keepalive heartbeats (isHeartbeat: true) with 0 model chunks must still trigger State B no_first_chunk!
    const heartbeatOnlyZeroChunkFetch: typeof fetch = async (_url, init) => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(`event: meta\ndata: ${JSON.stringify({ provider: 'gemini', model: 'gemini-4-hydrogen', streamingActive: true })}\n\n`)
          );
          const interval = setInterval(() => {
            try {
              controller.enqueue(
                encoder.encode(`event: progress\ndata: ${JSON.stringify({ isHeartbeat: true, chunksReceived: 0, charsReceived: 0 })}\n\n`)
              );
            } catch {
              clearInterval(interval);
            }
          }, 25);
          init?.signal?.addEventListener('abort', () => {
            clearInterval(interval);
            controller.error(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };

    let zeroChunkErr: any = null;
    try {
      await AiOrchestrator.advanceStory({
        backgrounds,
        characters,
        history: [],
        playerAction: 'Look around the classroom.',
        aiConfig: { ...baseDeepSeekConfig, provider: 'gemini', geminiModel: 'gemini-4-hydrogen' },
        timeoutOverrides: { connectTimeoutMs: 200, inactivityTimeoutMs: 90, totalTimeoutMs: 500 },
        fetchImpl: heartbeatOnlyZeroChunkFetch,
      });
    } catch (e) {
      zeroChunkErr = e;
    }
    assert(zeroChunkErr instanceof StoryGenerationError, 'Zero-chunk stream with heartbeats throws StoryGenerationError');
    assert(zeroChunkErr.failureState === 'no_first_chunk', `Heartbeat-only 0-chunk timeout classified as State B no_first_chunk (got ${zeroChunkErr.failureState})`);
    assert(zeroChunkErr.diagnostics.chunksReceived === 0, 'Zero-chunk failure records chunksReceived === 0');
    assert(formatFailureStateLabel(zeroChunkErr.failureState).startsWith('B ·'), 'Formats State B label clearly');

    // 10b: State D parsing_failed when completed JSON has neither narrative nor dialogue prose
    const emptyProseCompleteFetch: typeof fetch = async () =>
      makeSseResponse([
        { event: 'meta', data: { provider: 'gemini', model: 'gemini-3.1-flash-lite', streamingActive: true } },
        { event: 'progress', data: { phase: 'streaming', chunksReceived: 1, charsReceived: 2 } },
        {
          event: 'complete',
          data: {
            payload: {
              backgroundId: 'hospital_wing',
              characters: [],
              narrative: '',
              dialogue: [],
              choices: [],
            },
            chunksReceived: 1,
            charsReceived: 2,
          },
        },
      ]);

    let parseErr: any = null;
    try {
      await AiOrchestrator.advanceStory({
        backgrounds,
        characters,
        history: [],
        playerAction: 'Listen closely.',
        aiConfig: { ...baseDeepSeekConfig, provider: 'gemini', geminiModel: 'gemini-3.1-flash-lite' },
        fetchImpl: emptyProseCompleteFetch,
      });
    } catch (e) {
      parseErr = e;
    }
    assert(parseErr instanceof StoryGenerationError, 'Empty-prose completed turn throws StoryGenerationError');
    assert(parseErr.failureState === 'parsing_failed', `Empty prose classified as State D parsing_failed (got ${parseErr.failureState})`);

    // 10c: State A not_submitted when server returns realApiCalled: false (e.g., missing key / pre-flight)
    const notSubmittedFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: 'DeepSeek API Key is missing.',
          realApiCalled: false,
          failureCategory: 'provider_error',
          failureState: 'not_submitted',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );

    let notSubErr: any = null;
    try {
      await AiOrchestrator.advanceStory({
        backgrounds,
        characters,
        history: [],
        playerAction: 'Speak.',
        aiConfig: { ...baseDeepSeekConfig, deepseekApiKey: '' },
        fetchImpl: notSubmittedFetch,
      });
    } catch (e) {
      notSubErr = e;
    }
    assert(notSubErr instanceof StoryGenerationError && notSubErr.failureState === 'not_submitted', `Missing key classified as State A not_submitted (got ${notSubErr?.failureState})`);

    // 10d: Controlled Non-Streaming Fallback (streamOverride: false) — sends stream: false and reports streamingActive: false + promptBreakdown
    let capturedBody: any = null;
    const bufferedJsonFetch: typeof fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          backgroundId: 'hospital_wing',
          characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
          narrative: 'A quiet pause hangs in the air.',
          dialogue: [{ speaker: 'Draco Malfoy', text: 'Buffered mode worked cleanly.' }],
          choices: [],
          _diagnostics: {
            provider: 'gemini',
            model: 'gemini-3.1-flash-lite',
            streamingActive: false,
            isFallback: true,
            chunksReceived: 0,
            charsReceived: 120,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const nonStreamTurn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      history: [{ speaker: 'Draco Malfoy', dialogue: 'Earlier line.' }],
      playerAction: 'Wait quietly.',
      aiConfig: { ...baseDeepSeekConfig, provider: 'gemini', geminiModel: 'gemini-3.1-flash-lite' },
      streamOverride: false,
      fetchImpl: bufferedJsonFetch,
    });
    assert(capturedBody?.stream === false, 'Controlled non-streaming fallback explicitly sends stream: false');
    assert(nonStreamTurn.diagnostics?.streamingActive === false, 'Non-streaming fallback NEVER pretends streamingActive === true');
    assert(nonStreamTurn.diagnostics?.isFallback === true, 'Non-streaming fallback preserves isFallback === true');
    assert((nonStreamTurn.diagnostics?.promptBreakdown?.totalPromptChars || 0) > 0, 'Includes PromptSizeBreakdown on turn diagnostics');
  }

  console.log('✅ All 10 AI Story Generation Timeout & Streaming Reliability Acceptance Tests Passed!');
}

runTests().catch((err) => {
  console.error('❌ Test suite crashed:', err);
  process.exit(1);
});
