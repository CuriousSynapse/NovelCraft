import fs from 'fs';
import path from 'path';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  buildPendingHistoryWithPlayerAction,
  buildRollingContinuitySummary,
  executeStoryProgression,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedMessage,
  ImportedStoryRecord,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

function makeSseResponse(
  events: Array<{ event: string; data: any }>
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const ev of events) {
        const chunk = `event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`;
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

class InMemoryRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();
  public storySaves = 0;

  async saveImportedStory(story: ImportedStoryRecord) {
    this.storySaves++;
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }

  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }
}

const backgrounds: BackgroundAsset[] = [
  {
    id: 'hospital_wing',
    name: 'Hospital Wing',
    blobId: 'b_hw',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'mars_dome',
    name: 'Mars Dome',
    blobId: 'b_md',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
];

const characters: CharacterAsset[] = [
  {
    id: 'draco',
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    expressions: {
      neutral: { expression: 'neutral', blobId: 'b_dn', label: 'Neutral', mimeType: 'image/png', updatedAt: 1 },
      uncertain: { expression: 'uncertain', blobId: 'b_du', label: 'Uncertain', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
];

const deepSeekConfig: AiProviderConfig = {
  provider: 'deepseek',
  deepseekApiKey: 'sk-secret-test-key-1234567890',
  deepseekModel: 'deepseek-chat',
  narrativeMode: 'novel_roleplay',
};

function makeStory(id: string, title: string, messages: ImportedMessage[]): ImportedStoryRecord {
  const last = messages[messages.length - 1];
  return {
    id,
    title,
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: 't.json',
    originalTranscriptJson: '[]',
    parsedMessages: messages,
    hasStoryBible: true,
    originalStoryBibleText: 'Canon: Preserve names, answered questions, and scene continuity.',
    editedStoryBibleText: 'Canon: Preserve names, answered questions, and scene continuity.',
    editableSummary: 'Opening story.',
    extractedContinuityRules: ['Never re-ask answered questions.'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: last?.speaker || '',
      lastDialogue: last?.content || '',
      narration: last?.narrative || '',
      backgroundId: 'hospital_wing',
      characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: Boolean(last?.content) }],
      choices: [],
    },
  };
}

function makeBook(id: string, storyId: string, title: string): BookRecord {
  return {
    id,
    title,
    description: title,
    genre: 'Drama',
    universe: 'Test',
    status: 'in_progress',
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    activeStoryId: storyId,
    characterIds: ['draco'],
    backgroundIds: ['hospital_wing'],
  };
}

async function runTests() {
  console.log('--- Running DeepSeek Continuity, Multi-Turn History & Deduplication Tests (1 - 8) ---\n');

  // 1. Q&A Continuity: Name asked -> Player answers -> Next DeepSeek request includes both & never duplicates playerAction
  {
    const repo = new InMemoryRepo();
    const story = makeStory('story_qa', 'Name QA Story', [
      {
        id: 'm_q1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Wait a second. What is your name?',
        narrative: 'Draco eyes you suspiciously from across the infirmary.',
        classification: 'dialogue',
        timestamp: 1000,
        turnId: 'turn_0',
      },
    ]);
    const book = makeBook('book_qa', story.id, 'Book QA');
    let restored = restoreTurnStateFromStory(story, backgrounds);

    const capturedPayloads: any[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedPayloads.push(body);
      const isSecondCall = capturedPayloads.length === 2;
      return new Response(
        JSON.stringify({
          id: `chatcmpl_ds_${capturedPayloads.length}`,
          backgroundId: 'hospital_wing',
          characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
          narrative: isSecondCall
            ? 'Draco nods once, filing the name away.'
            : 'Draco tilts his head slightly at your introduction.',
          dialogue: [
            {
              speaker: 'Draco Malfoy',
              text: isSecondCall
                ? 'Right, Fiona Vance. Follow me quietly.'
                : 'Fiona Vance? Keep your voice down in here.',
            },
          ],
          choices: [],
          _diagnostics: {
            requestId: body.requestId,
            playerActionId: body.playerActionId,
            providerResponseId: `chatcmpl_ds_${capturedPayloads.length}`,
            messagesSentCount: body.messages.length,
            streamingActive: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    // Turn 1: Player answers name
    const res1 = await executeStoryProgression({
      requestId: 'req_qa_1',
      playerActionId: 'act_qa_1',
      isRequestActive: () => true,
      actionText: 'My name is Fiona Vance.',
      currentTurn: restored.turn,
      history: restored.history,
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: restored.turn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });
    assert(res1.status === 'committed', 'Scenario 1 Turn 1 committed');
    if (res1.status !== 'committed') return;

    // Verify Turn 1 payload did NOT duplicate latest player action or expose frequency_penalty
    const payload1 = capturedPayloads[0];
    assert(payload1.frequency_penalty === undefined, 'Must not send frequency_penalty');
    const serializedBeforeLast1 = JSON.stringify(payload1.messages.slice(0, -1));
    assert(
      !serializedBeforeLast1.includes('My name is Fiona Vance.'),
      'Latest player action must NOT appear in prior conversation messages'
    );
    const lastUser1 = payload1.messages[payload1.messages.length - 1].content;
    assert(
      lastUser1.split('My name is Fiona Vance.').length - 1 === 1,
      'Latest player action must appear EXACTLY ONCE in final user prompt'
    );

    // Turn 2: Player asks follow-up question
    const res2 = await executeStoryProgression({
      requestId: 'req_qa_2',
      playerActionId: 'act_qa_2',
      isRequestActive: () => true,
      actionText: 'Why did Madam Pomfrey leave the ward?',
      currentTurn: res1.nextTurn,
      history: res1.nextHistory,
      backgrounds,
      characters,
      activeStory: res1.updatedStory!,
      activeBook: res1.updatedBook!,
      stagedCharacters: res1.nextTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });
    assert(res2.status === 'committed', 'Scenario 1 Turn 2 committed');
    if (res2.status !== 'committed') return;

    const payload2 = capturedPayloads[1];
    // Verify multi-turn alternation: system -> user -> assistant -> user -> assistant -> user
    assert(payload2.messages[0].role === 'system', 'Message 0 must be system');
    for (let i = 1; i < payload2.messages.length; i++) {
      const expectedRole = i % 2 === 1 ? 'user' : 'assistant';
      assert(
        payload2.messages[i].role === expectedRole,
        `Strict alternation expected ${expectedRole} at index ${i}, got ${payload2.messages[i].role}`
      );
    }
    const priorJoined2 = payload2.messages.slice(1, -1).map((m: any) => m.content).join('\n');
    assert(priorJoined2.includes('What is your name?'), 'Turn 2 must still contain original question');
    assert(priorJoined2.includes('My name is Fiona Vance.'), 'Turn 2 must contain player name answer');
    assert(priorJoined2.includes('Fiona Vance? Keep your voice down'), 'Turn 2 must contain previous assistant reply');

    // Redaction check
    const redactedPreviewStr = JSON.stringify(res2.nextTurn.diagnostics?.redactedRequestPreview || {});
    assert(!redactedPreviewStr.includes('sk-secret-test-key-1234567890'), 'Diagnostics must never expose API key');
    console.log('✅ Scenario 1 PASSED: Chronological Q&A preserved, alternating roles, no playerAction duplication, redacted diagnostics');
  }

  // 2. Multi-exchange Scene Continuation & No currentTurn Duplication
  {
    const currentTurn: StoryTurn = {
      turnId: 'turn_abc',
      backgroundId: 'hospital_wing',
      characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
      speaker: 'Draco Malfoy',
      dialogue: 'Stay near the brazier.',
      narration: 'Frost creeps across the stone arch.',
      choices: [],
    };
    const history = [
      {
        id: 'msg_1',
        role: 'assistant' as const,
        turnId: 'turn_abc',
        speaker: 'Draco Malfoy',
        dialogue: 'Stay   near  the brazier.',
        narration: 'Frost creeps across the stone arch.',
      },
    ];
    const pending = buildPendingHistoryWithPlayerAction(currentTurn, history, 'I step closer.', 'act_m1');
    assert(
      pending.length === 2,
      `Expected no duplicate of currentTurn (length 2), got ${pending.length}`
    );
    assert(pending[1].role === 'user' && pending[1].dialogue === 'I step closer.', 'Pending player beat appended once');
    console.log('✅ Scenario 2 PASSED: buildPendingHistoryWithPlayerAction prevents currentTurn duplication across turnId/whitespace');
  }

  // 3. Single Submission, Unique IDs & Concurrent/Duplicate Commit Prevention
  {
    const repo = new InMemoryRepo();
    const story = makeStory('story_dup', 'Dup Guard Story', []);
    const book = makeBook('book_dup', story.id, 'Dup Guard Book');
    const restored = restoreTurnStateFromStory(story, backgrounds);

    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (_u, init) => {
      fetchCalls++;
      const body = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_unique_3',
          backgroundId: 'hospital_wing',
          characters: [],
          narrative: 'You open the oak door slowly.',
          dialogue: [],
          choices: [],
          _diagnostics: { requestId: body.requestId, providerResponseId: 'chatcmpl_unique_3' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const first = await executeStoryProgression({
      requestId: 'req_dup_1',
      playerActionId: 'act_dup_1',
      isRequestActive: () => true,
      actionText: 'Open the door',
      currentTurn: restored.turn,
      history: restored.history,
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [],
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });
    assert(first.status === 'committed', 'First commit succeeds');
    if (first.status !== 'committed') return;
    assert(fetchCalls === 1, 'First submission triggers 1 upstream call');
    assert(first.updatedStory!.parsedMessages.length === 2, 'Committed 1 player + 1 assistant message');

    // Duplicate submission with same playerActionId
    const second = await executeStoryProgression({
      requestId: 'req_dup_2',
      playerActionId: 'act_dup_1',
      isRequestActive: () => true,
      actionText: 'Open the door',
      currentTurn: first.nextTurn,
      history: first.nextHistory,
      backgrounds,
      characters,
      activeStory: first.updatedStory!,
      activeBook: first.updatedBook!,
      stagedCharacters: [],
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });
    assert(second.status === 'duplicate_prevented', 'Duplicate playerActionId blocked before double commit');
    if (second.status !== 'duplicate_prevented') return;
    assert(fetchCalls === 1, 'Duplicate submission did not trigger a second API call');
    assert(second.nextTurn.diagnostics?.duplicateDetected === true, 'Diagnostics marks duplicateDetected=true');
    assert(second.nextTurn.diagnostics?.responseCommitted === false, 'Diagnostics marks responseCommitted=false');
    assert(second.updatedStory!.parsedMessages.length === 2, 'parsedMessages length untouched on duplicate');
    console.log('✅ Scenario 3 PASSED: Duplicate playerActionId/requestId blocked without extra API call or duplicate message');
  }

  // 4. Timeout + Retry Idempotency (same playerActionId, isRetry: true, plus providerResponseId dedup)
  {
    const repo = new InMemoryRepo();
    const story = makeStory('story_retry', 'Retry Story', []);
    const book = makeBook('book_retry', story.id, 'Retry Book');
    const restored = restoreTurnStateFromStory(story, backgrounds);

    let attempt = 0;
    const mockFetch: typeof fetch = async (_u, init) => {
      attempt++;
      const body = JSON.parse(String(init?.body || '{}'));
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'Upstream timeout' }), {
          status: 504,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_retry_ok',
          backgroundId: 'hospital_wing',
          characters: [],
          narrative: 'The torchlight steadies along the wall.',
          dialogue: [],
          choices: [],
          _diagnostics: {
            requestId: body.requestId,
            playerActionId: body.playerActionId,
            providerResponseId: 'chatcmpl_retry_ok',
            isRetry: body.isRetry,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    let failed = false;
    try {
      await executeStoryProgression({
        requestId: 'req_retry_1',
        playerActionId: 'act_retry_shared',
        isRetry: false,
        isRequestActive: () => true,
        actionText: 'Step inside',
        currentTurn: restored.turn,
        history: restored.history,
        backgrounds,
        characters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: [],
        effectiveBackgroundId: 'hospital_wing',
        aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
        repository: repo,
        fetchImpl: mockFetch,
        streamOverride: false,
      });
    } catch {
      failed = true;
    }
    assert(failed, 'Attempt 1 simulated HTTP 504 timeout');
    assert(repo.storySaves === 0, 'Failed attempt saved 0 times');

    const retryRes = await executeStoryProgression({
      requestId: 'req_retry_2',
      playerActionId: 'act_retry_shared',
      isRetry: true,
      isRequestActive: () => true,
      actionText: 'Step inside',
      currentTurn: restored.turn,
      history: restored.history,
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [],
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });
    assert(retryRes.status === 'committed', 'Retry with shared playerActionId commits cleanly');
    if (retryRes.status !== 'committed') return;
    assert(retryRes.nextTurn.diagnostics?.isRetry === true, 'Diagnostics records isRetry=true');
    assert(retryRes.nextTurn.diagnostics?.playerActionId === 'act_retry_shared', 'Diagnostics preserves shared playerActionId');
    assert(retryRes.updatedStory!.parsedMessages.length === 2, 'Exactly 2 messages persisted after retry');

    // Now simulate a new requestId/actionId receiving the EXACT same providerResponseId -> blocked at post-gen check
    const dupRespRes = await executeStoryProgression({
      requestId: 'req_retry_3',
      playerActionId: 'act_different',
      isRetry: true,
      isRequestActive: () => true,
      actionText: 'Look around',
      currentTurn: retryRes.nextTurn,
      history: retryRes.nextHistory,
      backgrounds,
      characters,
      activeStory: retryRes.updatedStory!,
      activeBook: retryRes.updatedBook!,
      stagedCharacters: [],
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });
    assert(
      dupRespRes.status === 'duplicate_prevented',
      'Duplicate DeepSeek providerResponseId blocked from double-committing'
    );
    console.log('✅ Scenario 4 PASSED: Timeout + retry reuses playerActionId cleanly & blocks duplicate providerResponseId');
  }

  // 5. Refresh Restoration (Retains deep history + turn metadata, zero automatic re-generation)
  {
    const msgs: ImportedMessage[] = [];
    for (let i = 0; i < 18; i++) {
      msgs.push({
        id: `m_u_${i}`,
        role: 'user',
        speaker: 'Player',
        content: `Player move ${i}`,
        classification: 'action',
        timestamp: 1000 + i * 2,
        turnId: `turn_${i}`,
      });
      msgs.push({
        id: `m_a_${i}`,
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: `Draco line ${i}`,
        classification: 'dialogue',
        timestamp: 1001 + i * 2,
        turnId: `turn_${i}`,
      });
    }
    const story = makeStory('story_refresh', 'Refresh Story', msgs);
    story.continuationPoint.turnId = 'turn_17';
    story.continuationPoint.lastRequestId = 'req_last_17';
    story.continuationPoint.lastPlayerActionId = 'act_last_17';
    story.continuationPoint.lastProviderResponseId = 'chatcmpl_last_17';

    const restored = restoreTurnStateFromStory(story, backgrounds);
    assert(
      restored.history.length === 36,
      `Refresh should restore >12 beats (expected 36, got ${restored.history.length})`
    );
    assert(restored.turn.turnId === 'turn_17', 'Refresh preserves continuation turnId');
    assert(restored.turn.playerActionId === 'act_last_17', 'Refresh preserves lastPlayerActionId');
    console.log('✅ Scenario 5 PASSED: Refresh restoration preserves deep history (36 beats) and idempotency IDs');
  }

  // 6. Long Conversation Beyond Active Window -> Rolling Established Facts Summary
  {
    const longMessages: ImportedMessage[] = [
      {
        id: 'old_q',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Before anything else, what is your name?',
        classification: 'dialogue',
        timestamp: 100,
      },
      {
        id: 'old_a',
        role: 'user',
        speaker: 'Player',
        content: 'My name is Fiona Vance and I am from Cornwall.',
        classification: 'action',
        timestamp: 101,
      },
    ];
    for (let i = 0; i < 40; i++) {
      longMessages.push({
        id: `mid_${i}`,
        role: i % 2 === 0 ? 'assistant' : 'user',
        speaker: i % 2 === 0 ? 'Draco Malfoy' : 'Player',
        content: `Ongoing corridor banter turn ${i}.`,
        classification: i % 2 === 0 ? 'dialogue' : 'action',
        timestamp: 200 + i,
      });
    }

    const summary = buildRollingContinuitySummary(longMessages, 32);
    assert(Boolean(summary), 'Rolling summary generated for >32 messages');
    assert(
      summary!.includes('What is your name?') || summary!.includes('Fiona Vance'),
      'Rolling summary retains early Q&A name fact after scrolling out of active window'
    );

    const repo = new InMemoryRepo();
    const story = makeStory('story_long', 'Long Story', longMessages);
    const book = makeBook('book_long', story.id, 'Long Book');
    const restored = restoreTurnStateFromStory(story, backgrounds);

    let capturedLastUser = '';
    const res = await executeStoryProgression({
      requestId: 'req_long_1',
      playerActionId: 'act_long_1',
      isRequestActive: () => true,
      actionText: 'Ask Draco if he remembers me.',
      currentTurn: restored.turn,
      history: restored.history,
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [],
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: (async (_u, init) => {
        const body = JSON.parse(String(init?.body || '{}'));
        capturedLastUser = body.messages[body.messages.length - 1].content;
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_long_1',
            backgroundId: 'hospital_wing',
            characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
            narrative: 'Draco raises an eyebrow.',
            dialogue: [{ speaker: 'Draco Malfoy', text: 'Of course I remember Fiona Vance from Cornwall.' }],
            choices: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch,
      streamOverride: false,
    });
    assert(res.status === 'committed', 'Long story progression committed');
    if (res.status !== 'committed') return;
    assert(
      capturedLastUser.includes('Fiona Vance') && capturedLastUser.includes('=== 3. STORY SO FAR ==='),
      'Evicted Q&A name fact injected into DeepSeek prompt via rolling continuity summary'
    );
    assert(
      Boolean(res.updatedStory?.rollingSummary?.includes('Fiona Vance')),
      'Updated story persists rollingSummary'
    );
    console.log('✅ Scenario 6 PASSED: Evicted Q&A facts preserved via rolling continuity summary');
  }

  // 7. Switching Books (Book A -> Fresh Book B has zero history leak)
  {
    const engineSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
      'utf-8'
    );
    assert(
      !engineSource.includes('if (effectiveStory.parsedMessages && effectiveStory.parsedMessages.length > 0) {\n      setHistory(restored.history);\n    }'),
      'StoryEngine must NOT skip setHistory when switching to a book with 0 parsedMessages'
    );

    const bookAStory = makeStory('story_book_a', 'Hogwarts Book A', [
      {
        id: 'a_1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Welcome to Slytherin dungeons, SecretTokenAlpha.',
        classification: 'dialogue',
        timestamp: 100,
      },
    ]);
    const bookBStory = makeStory('story_book_b', 'Mars Book B', []);
    bookBStory.continuationPoint.backgroundId = 'mars_dome';
    bookBStory.continuationPoint.lastSpeaker = '';
    bookBStory.continuationPoint.lastDialogue = '';
    bookBStory.continuationPoint.narration = 'Red dust swirls outside the dome.';
    bookBStory.continuationPoint.characters = [];
    const bookB = makeBook('book_b', bookBStory.id, 'Ares Botanica');

    const restoredB = restoreTurnStateFromStory(bookBStory, backgrounds);
    assert(restoredB.history.length === 0, 'Fresh Book B restores 0 history beats');
    assert(
      !JSON.stringify(restoredB).includes('SecretTokenAlpha'),
      'Book A token must not appear in Book B restored state'
    );

    let capturedBookBMessages = '';
    const repo = new InMemoryRepo();
    await executeStoryProgression({
      requestId: 'req_book_b',
      playerActionId: 'act_book_b',
      isRequestActive: () => true,
      actionText: 'Check oxygen reserves.',
      currentTurn: restoredB.turn,
      history: restoredB.history,
      backgrounds,
      characters: [],
      activeStory: bookBStory,
      activeBook: bookB,
      stagedCharacters: [],
      effectiveBackgroundId: 'mars_dome',
      aiConfig: { ...deepSeekConfig, preferNonStreamingFallback: true },
      repository: repo,
      fetchImpl: (async (_u, init) => {
        capturedBookBMessages = String(init?.body || '');
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_b',
            backgroundId: 'mars_dome',
            characters: [],
            narrative: 'Oxygen holds steady at ninety-four percent.',
            dialogue: [],
            choices: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch,
      streamOverride: false,
    });

    assert(!capturedBookBMessages.includes('SecretTokenAlpha'), 'Zero Book A history leaked into Book B request');
    assert(!bookAStory.parsedMessages.some((m) => m.content.includes('Oxygen')), 'Book A unaffected');
    console.log('✅ Scenario 7 PASSED: Strict book isolation verified across StoryEngine sync & DeepSeek payloads');
  }

  // 8. Streaming SSE Completion (Single Commit & Upstream providerResponseId Capture)
  {
    const repo = new InMemoryRepo();
    const story = makeStory('story_sse', 'SSE Story', []);
    const book = makeBook('book_sse', story.id, 'SSE Book');
    const restored = restoreTurnStateFromStory(story, backgrounds);

    const sseFetch: typeof fetch = async () =>
      makeSseResponse([
        { event: 'meta', data: { provider: 'deepseek', model: 'deepseek-chat', streamingActive: true } },
        { event: 'progress', data: { phase: 'streaming', chunksReceived: 2, charsReceived: 80 } },
        {
          event: 'complete',
          data: {
            providerResponseId: 'chatcmpl_sse_first',
            chunksReceived: 2,
            charsReceived: 80,
            payload: {
              backgroundId: 'hospital_wing',
              characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
              narrative: 'Lantern light sways overhead.',
              dialogue: [{ speaker: 'Draco Malfoy', text: 'First and only committed response.' }],
              choices: [],
              _diagnostics: {
                providerResponseId: 'chatcmpl_sse_first',
                streamingActive: true,
                chunksReceived: 2,
              },
            },
          },
        },
        // Duplicate stray complete event should be ignored by stream reader
        {
          event: 'complete',
          data: {
            providerResponseId: 'chatcmpl_sse_second',
            payload: {
              backgroundId: 'hospital_wing',
              characters: [],
              narrative: 'Should never commit.',
              dialogue: [],
              choices: [],
            },
          },
        },
      ]);

    const res = await executeStoryProgression({
      requestId: 'req_sse_1',
      playerActionId: 'act_sse_1',
      isRequestActive: () => true,
      actionText: 'Listen quietly',
      currentTurn: restored.turn,
      history: restored.history,
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [],
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: deepSeekConfig,
      repository: repo,
      fetchImpl: sseFetch,
      streamOverride: true,
    });

    assert(res.status === 'committed', 'SSE stream committed');
    if (res.status !== 'committed') return;
    assert(repo.storySaves === 1, 'SSE completion performed exactly 1 story save');
    assert(res.updatedStory!.parsedMessages.length === 2, 'SSE committed exactly 1 user + 1 assistant message');
    assert(
      res.nextTurn.dialogue === 'First and only committed response.',
      'First complete event preserved; duplicate complete ignored'
    );
    assert(
      res.nextTurn.diagnostics?.providerResponseId === 'chatcmpl_sse_first',
      'Upstream DeepSeek providerResponseId captured in diagnostics'
    );
    assert(res.nextTurn.diagnostics?.responseCommitted === true, 'responseCommitted=true');
    assert(res.nextTurn.diagnostics?.duplicateDetected === false, 'duplicateDetected=false');
    console.log('✅ Scenario 8 PASSED: SSE streaming commits strictly once and captures upstream providerResponseId');
  }

  // Scenario 9: Dev-mode diagnostic payload callback captures full history stack, Story Bible, Game Bible & redacts apiKey
  {
    const book = makeBook('book_diag', 'story_diag', 'Diagnostic Book');
    book.storyBiblePolicy = 'required';
    book.gameBibleText = 'GAME_BIBLE_RULE: Always maintain strict Hogwarts year-one inventory.';
    const story = makeStory('story_diag', 'Diagnostic Story', [
      {
        id: 'm1',
        role: 'user',
        speaker: 'Player',
        content: 'Check my wand pocket.',
        classification: 'action',
        timestamp: 1000,
        turnId: 'turn_1',
      },
      {
        id: 'm2',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'What are you looking for?',
        narrative: 'Draco narrows his eyes across the bench.',
        classification: 'dialogue',
        timestamp: 1001,
        turnId: 'turn_1',
      },
    ]);
    story.hasStoryBible = true;
    story.originalStoryBibleText = 'STORY_BIBLE_CANON: Filch patrols the third-floor corridor after 9 PM.';
    story.editedStoryBibleText = story.originalStoryBibleText;
    story.continuationPoint.lastSpeaker = 'Draco Malfoy';
    story.continuationPoint.lastDialogue = 'What are you looking for?';
    story.continuationPoint.narration = 'Draco narrows his eyes across the bench.';
    story.continuationPoint.turnId = 'turn_1';

    const repo = new InMemoryRepo();
    const restored = restoreTurnStateFromStory(story, backgrounds);
    let capturedDebugPayload: Record<string, any> | null = null;

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          backgroundId: 'hospital_wing',
          characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
          narrative: 'Torchlight flickers over the brass scales.',
          dialogue: [{ speaker: 'Draco Malfoy', text: 'Keep your voice down.' }],
          choices: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    await executeStoryProgression({
      requestId: 'req_diag_9',
      playerActionId: 'act_diag_9',
      isRequestActive: () => true,
      actionText: 'Pull out the crumpled parchment.',
      currentTurn: restored.turn,
      history: restored.history,
      backgrounds,
      characters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: [],
      effectiveBackgroundId: 'hospital_wing',
      aiConfig: deepSeekConfig,
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
      onDebugRequestPayload: (payload) => {
        capturedDebugPayload = payload;
      },
    });

    assert(Boolean(capturedDebugPayload), 'onDebugRequestPayload fired');
    assert(capturedDebugPayload!.provider === 'deepseek', 'provider recorded as deepseek');
    assert(
      capturedDebugPayload!.requestPayload?.apiKey === '[REDACTED]',
      'DeepSeek API key redacted in debug payload'
    );
    assert(
      Array.isArray(capturedDebugPayload!.conversationHistoryStack) &&
        capturedDebugPayload!.conversationHistoryStack.length === 2,
      'conversationHistoryStack contains prior turns'
    );
    assert(
      Array.isArray(capturedDebugPayload!.messages) && capturedDebugPayload!.messages.length >= 4,
      'Full outbound messages stack captured'
    );
    assert(
      String(capturedDebugPayload!.storyBible?.text || '').includes('STORY_BIBLE_CANON'),
      'Full Story Bible text included in debug payload'
    );
    assert(
      String(capturedDebugPayload!.gameBible?.text || '').includes('GAME_BIBLE_RULE'),
      'Full Game Bible text included in debug payload'
    );
    console.log('✅ Scenario 9 PASSED: Dev diagnostic payload outputs full history, Story Bible, Game Bible & redacted apiKey');
  }

  console.log('\n🎉 ALL 9 DEEPSEEK CONTINUITY & DEDUPLICATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
