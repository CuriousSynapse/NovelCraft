import assert from 'node:assert/strict';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { AUTO_STORY_CONTINUE_PROMPT } from '../src/services/autoStoryPlaybackService';
import {
  buildContinuationDirective,
  CONTINUE_SCENE_CANONICAL_TEXT,
  createChoicePlayerAction,
  createContinueSceneAction,
  createManualPlayerAction,
  detectRepeatedTurnContent,
} from '../src/services/playerActionService';
import {
  executeStoryProgression,
  HistoryBeat,
} from '../src/services/storyProgressionController';
import { StoryGenerationError } from '../src/services/streamReliability';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  StoryTurn,
} from '../src/types/vn';

const BACKGROUNDS: BackgroundAsset[] = [
  {
    id: 'black_lake_dusk',
    name: 'Black Lake',
    blobId: 'blob_lake',
    tags: ['lake', 'grounds', 'dusk'],
    scaleMode: 'cover',
    focalPoint: { x: 0.5, y: 0.5 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    createdAt: 1000,
    updatedAt: 1000,
  },
];

const CHARACTERS: CharacterAsset[] = [
  {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    defaultExpression: 'neutral',
    defaultPosition: 'right',
    defaultScale: 1,
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'blob_draco_neutral', mimeType: 'image/png', updatedAt: 1000 },
      uncertain: { expression: 'uncertain', label: 'Uncertain', blobId: 'blob_draco_uncertain', mimeType: 'image/png', updatedAt: 1000 },
    },
    createdAt: 1000,
    updatedAt: 1000,
  },
];

function makeBaseStory(overrides?: Partial<ImportedStoryRecord>): ImportedStoryRecord {
  return {
    id: 'story_lake_01',
    title: 'Shadows by the Black Lake',
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: 'lake.json',
    originalTranscriptJson: '[]',
    parsedMessages: [
      {
        id: 'legacy_user_1',
        role: 'user',
        speaker: 'Player',
        content: 'Continue the scene naturally, developing the interaction and atmosphere.',
        classification: 'action',
        timestamp: 900,
      },
      {
        id: 'turn_0_assistant_0',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'The water is colder tonight than it was last October. You should have brought a heavier cloak.',
        narrative:
          'Ripples spread across the dark surface of the Black Lake as Draco skips a flat slate stone into the mist.',
        classification: 'dialogue',
        timestamp: 1000,
        turnId: 'turn_0',
      },
    ],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],
    editableSummary: 'Draco and the protagonist stand near the Black Lake at dusk.',
    continuationPoint: {
      turnId: 'turn_0',
      backgroundId: 'black_lake_dusk',
      locationName: 'Black Lake',
      lastSpeaker: 'Draco Malfoy',
      lastDialogue:
        'The water is colder tonight than it was last October. You should have brought a heavier cloak.',
      narration:
        'Ripples spread across the dark surface of the Black Lake as Draco skips a flat slate stone into the mist.',
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'neutral',
          position: 'right',
          isSpeaking: true,
        },
      ],
      choices: [],
    },
    ...overrides,
  };
}

function makeBaseBook(): BookRecord {
  return {
    id: 'book_lake_01',
    title: 'Black Lake Chronicle',
    description: 'An evening walk near the Black Lake.',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    characterIds: ['draco_malfoy'],
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    activeStoryId: 'story_lake_01',
  };
}

function makeInitialTurn(): StoryTurn {
  return {
    turnId: 'turn_0',
    backgroundId: 'black_lake_dusk',
    locationName: 'Black Lake',
    speaker: 'Draco Malfoy',
    dialogue:
      'The water is colder tonight than it was last October. You should have brought a heavier cloak.',
    narration:
      'Ripples spread across the dark surface of the Black Lake as Draco skips a flat slate stone into the mist.',
    characters: [
      {
        characterId: 'draco_malfoy',
        characterName: 'Draco Malfoy',
        expression: 'neutral',
        position: 'right',
        isSpeaking: true,
      },
    ],
    choices: [],
    isDecisionPoint: false,
  };
}

function makeDeepSeekConfig(): AiProviderConfig {
  return {
    provider: 'deepseek',
    deepseekApiKey: 'sk-test-deepseek-key',
    deepseekBaseUrl: 'https://api.deepseek.com',
    deepseekModel: 'deepseek-chat',
    preferNonStreamingFallback: true,
    narrativeMode: 'novel_roleplay',
  };
}

function makeGeminiConfig(): AiProviderConfig {
  return {
    provider: 'gemini',
    geminiModel: 'gemini-4-hydrogen',
    preferNonStreamingFallback: true,
    narrativeMode: 'novel_roleplay',
  };
}

function makeMockRepo() {
  const savedStories: ImportedStoryRecord[] = [];
  const savedBooks: BookRecord[] = [];
  return {
    savedStories,
    savedBooks,
    saveImportedStory: async (s: ImportedStoryRecord) => {
      savedStories.push(s);
    },
    saveBook: async (b: BookRecord) => {
      savedBooks.push(b);
    },
  };
}

function makeDeepSeekResponse(payloadObj: Record<string, unknown>, id = `cmpl_${Date.now()}`) {
  return new Response(
    JSON.stringify({
      id,
      model: 'deepseek-chat',
      choices: [
        {
          message: {
            role: 'assistant',
            content: JSON.stringify(payloadObj),
          },
        },
      ],
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

function makeGeminiResponse(payloadObj: Record<string, unknown>) {
  return new Response(JSON.stringify(payloadObj), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function runTests() {
  console.log('Running Continue Scene & Canonical Player Action tests...\n');

  // =========================================================================
  // TEST A1: Multiple Continue Scene clicks with choices: [] progress naturally
  //          and preserve canonical "Continue Scene" without leaking instructions
  // =========================================================================
  {
    const repo = makeMockRepo();
    let story = makeBaseStory();
    let book = makeBaseBook();
    let currentTurn = makeInitialTurn();
    let history: HistoryBeat[] = [
      {
        id: 'turn_0_assistant_0',
        role: 'assistant',
        turnId: 'turn_0',
        speaker: 'Draco Malfoy',
        dialogue: currentTurn.dialogue,
        narration: currentTurn.narration,
      },
    ];

    const capturedDeepSeekBodies: any[] = [];
    const progressiveResponses = [
      {
        backgroundId: 'black_lake_dusk',
        locationName: 'Black Lake',
        sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
        characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'uncertain', position: 'right', isSpeaking: true }],
        narrative:
          'Draco shoves his hands deeper into his wool coat pockets and glances toward the castle towers rising above the pines.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            text: 'Did you notice Professor Snape watching the Slytherin table during dinner, or was I imagining it?',
            expression: 'uncertain',
          },
        ],
        choices: [],
      },
      {
        backgroundId: 'black_lake_dusk',
        locationName: 'Black Lake',
        sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
        characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true }],
        narrative:
          'A lantern flickers along the boathouse pier as a cool breeze carries pine needles over the gravel shore.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            text: 'Either way, Filch will lock the oak doors in twenty minutes. Walk back with me before curfew hits.',
            expression: 'neutral',
          },
        ],
        choices: [],
      },
      {
        backgroundId: 'black_lake_dusk',
        locationName: 'Black Lake',
        sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
        characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true }],
        narrative:
          'He turns onto the torchlit gravel path leading uphill toward the castle entrance and slows his stride so you can keep pace beside him.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            text: 'If you have something to tell me about last night, say it before we reach the courtyard.',
            expression: 'neutral',
          },
        ],
        choices: [
          { text: '"I found the torn page behind the library hearth."' },
          { text: '"Nothing happened last night that you need to worry about."' },
        ],
      },
    ];

    let callIdx = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      assert.equal(String(input), '/api/story/deepseek-proxy', 'Must call DeepSeek proxy only');
      const body = JSON.parse(String(init?.body || '{}'));
      capturedDeepSeekBodies.push(body);
      const resp = progressiveResponses[callIdx++];
      return makeDeepSeekResponse(resp, `cmpl_seq_${callIdx}`);
    };

    for (let step = 0; step < 3; step++) {
      const continueAction = createContinueSceneAction();
      assert.equal(continueAction.text, 'Continue Scene');
      assert.equal(continueAction.kind, 'continue_scene');

      const res = await executeStoryProgression({
        requestId: `req_continue_${step}`,
        playerActionId: `act_continue_${step}`,
        isRequestActive: () => true,
        actionText: continueAction.text,
        canonicalAction: continueAction,
        currentTurn,
        history,
        backgrounds: BACKGROUNDS,
        characters: CHARACTERS,
        activeStory: story,
        activeBook: book,
        stagedCharacters: currentTurn.characters,
        effectiveBackgroundId: 'black_lake_dusk',
        aiConfig: makeDeepSeekConfig(),
        repository: repo,
        fetchImpl: mockFetch,
        streamOverride: false,
      });

      assert.equal(res.status, 'committed');
      if (res.status === 'committed') {
        currentTurn = res.nextTurn;
        history = res.nextHistory;
        story = res.updatedStory!;
        book = res.updatedBook!;
      }
    }

    assert.equal(capturedDeepSeekBodies.length, 3);
    // Every request must contain canonical "Continue Scene" in PLAYER ACTION and separated INTERNAL CONTINUATION DIRECTIVE
    for (let i = 0; i < 3; i++) {
      const msgs = capturedDeepSeekBodies[i].messages as Array<{ role: string; content: string }>;
      const finalUserMsg = msgs[msgs.length - 1].content;
      assert.ok(
        finalUserMsg.includes('=== 6. PLAYER ACTION ===\n"Continue Scene"'),
        `Turn ${i + 1} must send exact canonical "Continue Scene" as PLAYER ACTION`
      );
      assert.ok(
        finalUserMsg.includes('=== INTERNAL CONTINUATION DIRECTIVE (NOT PLAYER DIALOGUE) ==='),
        `Turn ${i + 1} must include separated internal continuation directive`
      );
      assert.ok(
        finalUserMsg.includes('LATEST COMPLETED BEAT (ALREADY HAPPENED'),
        `Turn ${i + 1} must anchor continuation to the immediately preceding completed beat`
      );
    }

    // Turn 2 must include Turn 1's assistant dialogue in prior messages AND anchor
    const turn2Messages = capturedDeepSeekBodies[1].messages as Array<{ role: string; content: string }>;
    assert.ok(
      turn2Messages.some(
        (m) => m.role === 'assistant' && m.content.includes('Professor Snape watching the Slytherin table')
      ),
      'Turn 2 must include Turn 1 persisted assistant turn in prior conversation history'
    );

    // Verify newly recorded user messages in parsedMessages and history are strictly "Continue Scene"
    const newUserMsgs = story.parsedMessages.filter((m) => m.role === 'user' && m.id !== 'legacy_user_1');
    assert.equal(newUserMsgs.length, 3);
    for (const msg of newUserMsgs) {
      assert.equal(msg.content, 'Continue Scene');
      assert.ok(!msg.content.includes('developing the interaction and atmosphere'));
      assert.ok(!msg.content.includes('INTERNAL CONTINUATION DIRECTIVE'));
    }

    // Verify historical legacy backlog entry was NOT overwritten or reset!
    const preservedLegacy = story.parsedMessages.find((m) => m.id === 'legacy_user_1');
    assert.ok(preservedLegacy, 'Historical backlog entry must be preserved');
    assert.equal(
      preservedLegacy!.content,
      'Continue the scene naturally, developing the interaction and atmosphere.',
      'Historical backlog entries must NOT be rewritten'
    );

    console.log('✅ Test A1 Passed: Multi-click Continue Scene progresses cleanly, preserves history, separates directives, and leaves legacy entries intact.');
  }

  // =========================================================================
  // TEST A2: Repetition Safeguard detects near-verbatim DeepSeek repeat & recovers
  //          via same-provider retry (ZERO fallback to Gemini!)
  // =========================================================================
  {
    const repo = makeMockRepo();
    const story = makeBaseStory();
    const book = makeBaseBook();
    const currentTurn = makeInitialTurn();
    const history: HistoryBeat[] = [
      {
        id: 'turn_0_assistant_0',
        role: 'assistant',
        turnId: 'turn_0',
        speaker: 'Draco Malfoy',
        dialogue: currentTurn.dialogue,
        narration: currentTurn.narration,
      },
    ];

    const calledUrls: string[] = [];
    const capturedPrompts: string[] = [];
    let attemptCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      calledUrls.push(String(input));
      const body = JSON.parse(String(init?.body || '{}'));
      const lastMsg = body.messages?.[body.messages.length - 1]?.content || '';
      capturedPrompts.push(lastMsg);
      attemptCount += 1;

      if (attemptCount === 1) {
        // DeepSeek repeats the previous beat almost verbatim under a fresh ID!
        return makeDeepSeekResponse(
          {
            backgroundId: 'black_lake_dusk',
            locationName: 'Black Lake',
            sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
            characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true }],
            narrative:
              'Ripples spread across the dark surface of the Black Lake as Draco skips another flat slate stone into the mist.',
            dialogue: [
              {
                speaker: 'Draco Malfoy',
                text: 'The water is colder tonight than it was last October. You should have brought a heavier cloak.',
                expression: 'neutral',
              },
            ],
            choices: [],
          },
          'cmpl_repeat_1'
        );
      }

      // Retry receives ANTI-REPETITION CORRECTION and generates genuinely new progression
      return makeDeepSeekResponse(
        {
          backgroundId: 'black_lake_dusk',
          locationName: 'Black Lake',
          sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
          characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'uncertain', position: 'right', isSpeaking: true }],
          narrative:
            'Draco pulls a folded parchment from inside his sleeve, hesitating as the wind tugs at its wax seal.',
          dialogue: [
            {
              speaker: 'Draco Malfoy',
              text: 'My owl arrived from the Manor an hour ago. Read this before we head back inside.',
              expression: 'uncertain',
            },
          ],
          choices: [],
        },
        'cmpl_fresh_2'
      );
    };

    const res = await executeStoryProgression({
      requestId: 'req_rep_recover',
      playerActionId: 'act_rep_recover',
      isRequestActive: () => true,
      actionText: CONTINUE_SCENE_CANONICAL_TEXT,
      canonicalAction: createContinueSceneAction(),
      currentTurn,
      history,
      backgrounds: BACKGROUNDS,
      characters: CHARACTERS,
      activeStory: story,
      activeBook: book,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'black_lake_dusk',
      aiConfig: makeDeepSeekConfig(),
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });

    assert.equal(res.status, 'committed');
    assert.equal(attemptCount, 2, 'Should trigger exactly 1 anti-repetition retry');
    assert.deepEqual(
      calledUrls,
      ['/api/story/deepseek-proxy', '/api/story/deepseek-proxy'],
      'Retry must stay on DeepSeek and NEVER silently fall back to Gemini'
    );
    assert.ok(
      capturedPrompts[1].includes('=== ANTI-REPETITION CORRECTION (MANDATORY) ==='),
      'Retry prompt must include mandatory anti-repetition correction feedback'
    );

    if (res.status === 'committed') {
      assert.ok(res.nextTurn.dialogue.includes('owl arrived from the Manor'));
      assert.equal(res.nextTurn.diagnostics?.repetitionGuard?.detected, true);
      assert.equal(res.nextTurn.diagnostics?.repetitionGuard?.regenerated, true);
      assert.equal(res.nextTurn.diagnostics?.repetitionGuard?.attempts, 1);
      assert.equal(res.nextTurn.diagnostics?.lastPlayerAction, 'Continue Scene');
    }

    console.log('✅ Test A2 Passed: Near-verbatim repeat detected and cleanly recovered via same-provider retry (zero Gemini fallback).');
  }

  // =========================================================================
  // TEST A3: Persistent infinite repeat is blocked cleanly without corrupting history
  // =========================================================================
  {
    const repo = makeMockRepo();
    const story = makeBaseStory();
    const book = makeBaseBook();
    const currentTurn = makeInitialTurn();
    const history: HistoryBeat[] = [
      {
        id: 'turn_0_assistant_0',
        role: 'assistant',
        turnId: 'turn_0',
        speaker: 'Draco Malfoy',
        dialogue: currentTurn.dialogue,
        narration: currentTurn.narration,
      },
    ];

    let attemptCount = 0;
    const mockFetch: typeof fetch = async () => {
      attemptCount += 1;
      return makeDeepSeekResponse(
        {
          backgroundId: 'black_lake_dusk',
          locationName: 'Black Lake',
          sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
          characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true }],
          narrative: currentTurn.narration,
          dialogue: [{ speaker: 'Draco Malfoy', text: currentTurn.dialogue, expression: 'neutral' }],
          choices: [],
        },
        `cmpl_loop_${attemptCount}`
      );
    };

    let caughtError: unknown = null;
    try {
      await executeStoryProgression({
        requestId: 'req_rep_block',
        playerActionId: 'act_rep_block',
        isRequestActive: () => true,
        actionText: CONTINUE_SCENE_CANONICAL_TEXT,
        canonicalAction: createContinueSceneAction(),
        currentTurn,
        history,
        backgrounds: BACKGROUNDS,
        characters: CHARACTERS,
        activeStory: story,
        activeBook: book,
        stagedCharacters: currentTurn.characters,
        effectiveBackgroundId: 'black_lake_dusk',
        aiConfig: makeDeepSeekConfig(),
        repository: repo,
        fetchImpl: mockFetch,
        streamOverride: false,
      });
    } catch (err) {
      caughtError = err;
    }

    assert.equal(attemptCount, 3, 'Initial attempt + 2 anti-repetition retries');
    assert.ok(caughtError instanceof StoryGenerationError, 'Should throw StoryGenerationError when loop persists');
    assert.equal(caughtError.diagnostics?.repetitionGuard?.blocked, true);
    assert.equal(repo.savedStories.length, 0, 'Must NOT persist duplicate loop into storage');
    assert.equal(repo.savedBooks.length, 0, 'Must NOT mutate book storage on blocked repeat');

    console.log('✅ Test A3 Passed: Unrecoverable repetition loop blocked cleanly without saving duplicate beats.');
  }

  // =========================================================================
  // TEST B: Exact Option Matching (displayed text === submitted input === backlog)
  //         even when legacy choice object contains a divergent `promptHint`
  // =========================================================================
  {
    const legacyChoiceWithDivergentHint = {
      id: 'choice_legacy_1',
      text: '"Then explain it to me, Draco — right here."',
      promptHint: 'Ask him to explain honestly without anger',
    };

    const canonicalChoice = createChoicePlayerAction(legacyChoiceWithDivergentHint);
    assert.equal(canonicalChoice.kind, 'choice');
    assert.equal(canonicalChoice.text, legacyChoiceWithDivergentHint.text);
    assert.notEqual(canonicalChoice.text, legacyChoiceWithDivergentHint.promptHint);

    const repo = makeMockRepo();
    const story = makeBaseStory();
    const book = makeBaseBook();
    const currentTurn = makeInitialTurn();
    const history: HistoryBeat[] = [
      {
        id: 'turn_0_assistant_0',
        role: 'assistant',
        turnId: 'turn_0',
        speaker: 'Draco Malfoy',
        dialogue: currentTurn.dialogue,
        narration: currentTurn.narration,
      },
    ];

    let capturedUserPrompt = '';
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedUserPrompt = body.messages?.[body.messages.length - 1]?.content || '';
      return makeDeepSeekResponse(
        {
          backgroundId: 'black_lake_dusk',
          locationName: 'Black Lake',
          sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
          characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'uncertain', position: 'right', isSpeaking: true }],
          narrative: 'Draco stops mid-step, exhaling a plume of silver breath into the dusk air.',
          dialogue: [
            {
              speaker: 'Draco Malfoy',
              text: 'Fine. Keep your voice down and listen carefully.',
              expression: 'uncertain',
            },
          ],
          choices: [
            { text: 'Step closer and listen', promptHint: 'Move nearer quietly' },
          ],
        },
        'cmpl_choice_exact'
      );
    };

    const res = await executeStoryProgression({
      requestId: 'req_choice_exact',
      playerActionId: 'act_choice_exact',
      isRequestActive: () => true,
      actionText: canonicalChoice.text,
      canonicalAction: canonicalChoice,
      currentTurn,
      history,
      backgrounds: BACKGROUNDS,
      characters: CHARACTERS,
      activeStory: story,
      activeBook: book,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'black_lake_dusk',
      aiConfig: makeDeepSeekConfig(),
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });

    assert.equal(res.status, 'committed');
    assert.ok(
      capturedUserPrompt.includes(`=== 6. PLAYER ACTION ===\n"${legacyChoiceWithDivergentHint.text}"`),
      'AI request must receive the EXACT displayed choice text'
    );
    assert.ok(
      !capturedUserPrompt.includes(legacyChoiceWithDivergentHint.promptHint),
      'Divergent promptHint must NEVER be sent to the AI'
    );
    assert.ok(
      !capturedUserPrompt.includes('INTERNAL CONTINUATION DIRECTIVE'),
      'Choice actions must NOT attach Continue Scene internal directive'
    );

    if (res.status === 'committed') {
      const recordedUserBeat = res.nextHistory.find((h) => h.role === 'user');
      assert.equal(recordedUserBeat?.dialogue, legacyChoiceWithDivergentHint.text);
      const savedPlayerMsg = res.updatedStory!.parsedMessages.find(
        (m) => m.playerActionId === 'act_choice_exact' && m.role === 'user'
      );
      assert.equal(savedPlayerMsg?.content, legacyChoiceWithDivergentHint.text);
      // Newly sanitized choices from the response also carry ONLY canonical `text` (no divergent promptHint)
      assert.equal(res.nextTurn.choices?.[0]?.text, 'Step closer and listen');
      assert.equal(res.nextTurn.choices?.[0]?.promptHint, undefined);
    }

    console.log('✅ Test B Passed: Displayed option text === submitted AI input === conversation history === backlog (promptHint ignored).');
  }

  // =========================================================================
  // TEST C: Continue Scene exact matching & Auto Playback constant parity
  // =========================================================================
  {
    assert.equal(CONTINUE_SCENE_CANONICAL_TEXT, 'Continue Scene');
    assert.equal(AUTO_STORY_CONTINUE_PROMPT, 'Continue Scene');
    const directive = buildContinuationDirective({
      action: createContinueSceneAction(),
      previousTurn: makeInitialTurn(),
    });
    assert.ok(directive && directive.includes('INTERNAL CONTINUATION DIRECTIVE'));
    assert.ok(directive && directive.includes('heavier cloak'));
    assert.equal(
      buildContinuationDirective({
        action: createManualPlayerAction('I sit down on the dock.'),
        previousTurn: makeInitialTurn(),
      }),
      undefined
    );
    console.log('✅ Test C Passed: Continue Scene canonical text and separated internal directive verified.');
  }

  // =========================================================================
  // TEST D: Manual Player Input exact matching
  // =========================================================================
  {
    const manualInput = 'I pull my cloak tighter and say, "Tell me what Snape actually asked you."';
    const manualAction = createManualPlayerAction(manualInput);
    assert.equal(manualAction.kind, 'manual_input');
    assert.equal(manualAction.text, manualInput);

    const repo = makeMockRepo();
    const story = makeBaseStory();
    const book = makeBaseBook();
    const currentTurn = makeInitialTurn();
    const history: HistoryBeat[] = [
      {
        id: 'turn_0_assistant_0',
        role: 'assistant',
        turnId: 'turn_0',
        speaker: 'Draco Malfoy',
        dialogue: currentTurn.dialogue,
        narration: currentTurn.narration,
      },
    ];

    let capturedUserPrompt = '';
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedUserPrompt = body.messages?.[body.messages.length - 1]?.content || '';
      return makeDeepSeekResponse(
        {
          backgroundId: 'black_lake_dusk',
          locationName: 'Black Lake',
          sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
          characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'uncertain', position: 'right', isSpeaking: true }],
          narrative: 'Draco glances over his shoulder before answering in a hushed voice.',
          dialogue: [
            {
              speaker: 'Draco Malfoy',
              text: 'He asked whether anyone else had entered the empty classroom on the third floor.',
              expression: 'uncertain',
            },
          ],
          choices: [],
        },
        'cmpl_manual_exact'
      );
    };

    const res = await executeStoryProgression({
      requestId: 'req_manual_exact',
      playerActionId: 'act_manual_exact',
      isRequestActive: () => true,
      actionText: manualAction.text,
      canonicalAction: manualAction,
      currentTurn,
      history,
      backgrounds: BACKGROUNDS,
      characters: CHARACTERS,
      activeStory: story,
      activeBook: book,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'black_lake_dusk',
      aiConfig: makeDeepSeekConfig(),
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });

    assert.equal(res.status, 'committed');
    assert.ok(capturedUserPrompt.includes(`=== 6. PLAYER ACTION ===\n"${manualInput}"`));
    if (res.status === 'committed') {
      const userHist = res.nextHistory.find((h) => h.role === 'user');
      assert.equal(userHist?.dialogue, manualInput);
      const savedUser = res.updatedStory!.parsedMessages.find(
        (m) => m.playerActionId === 'act_manual_exact' && m.role === 'user'
      );
      assert.equal(savedUser?.content, manualInput);
    }

    console.log('✅ Test D Passed: Manual input text matches submitted AI input, history, and backlog verbatim.');
  }

  // =========================================================================
  // TEST E: Provider Consistency (Gemini receives exact same canonical action,
  //         separated continuation directive, and anti-repetition guard!)
  // =========================================================================
  {
    const repo = makeMockRepo();
    const story = makeBaseStory();
    const book = makeBaseBook();
    const currentTurn = makeInitialTurn();
    const history: HistoryBeat[] = [
      {
        id: 'turn_0_assistant_0',
        role: 'assistant',
        turnId: 'turn_0',
        speaker: 'Draco Malfoy',
        dialogue: currentTurn.dialogue,
        narration: currentTurn.narration,
      },
    ];

    const geminiBodies: any[] = [];
    let geminiCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      assert.equal(String(input), '/api/story/generate', 'Must call Gemini endpoint only');
      const body = JSON.parse(String(init?.body || '{}'));
      geminiBodies.push(body);
      geminiCalls += 1;

      if (geminiCalls === 1) {
        // Simulate Gemini repeating the previous beat first
        return makeGeminiResponse({
          backgroundId: 'black_lake_dusk',
          locationName: 'Black Lake',
          sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
          characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true }],
          narrative: currentTurn.narration,
          dialogue: [{ speaker: 'Draco Malfoy', text: currentTurn.dialogue, expression: 'neutral' }],
          choices: [],
        });
      }

      return makeGeminiResponse({
        backgroundId: 'black_lake_dusk',
        locationName: 'Black Lake',
        sceneUpdate: { transition: false, location: 'Black Lake', reason: 'scene_continuity' },
        characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'uncertain', position: 'right', isSpeaking: true }],
        narrative: 'The bell from the clock tower chimes across the water, echoing through the pine trees.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            text: 'That is the nine o-clock chime. Come on—we should get inside before prefect patrol reaches the bridge.',
            expression: 'uncertain',
          },
        ],
        choices: [],
      });
    };

    const res = await executeStoryProgression({
      requestId: 'req_gemini_parity',
      playerActionId: 'act_gemini_parity',
      isRequestActive: () => true,
      actionText: CONTINUE_SCENE_CANONICAL_TEXT,
      canonicalAction: createContinueSceneAction(),
      currentTurn,
      history,
      backgrounds: BACKGROUNDS,
      characters: CHARACTERS,
      activeStory: story,
      activeBook: book,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'black_lake_dusk',
      aiConfig: makeGeminiConfig(),
      repository: repo,
      fetchImpl: mockFetch,
      streamOverride: false,
    });

    assert.equal(res.status, 'committed');
    assert.equal(geminiCalls, 2);
    assert.equal(geminiBodies[0].playerAction, 'Continue Scene');
    assert.equal(geminiBodies[0].playerActionKind, 'continue_scene');
    assert.ok(
      String(geminiBodies[0].continuationDirective || '').includes('INTERNAL CONTINUATION DIRECTIVE'),
      'Gemini must receive the same separated continuationDirective'
    );
    assert.ok(
      String(geminiBodies[1].repetitionCorrectionFeedback || '').includes('ANTI-REPETITION CORRECTION'),
      'Gemini anti-repetition retry must receive repetitionCorrectionFeedback'
    );

    if (res.status === 'committed') {
      const savedPlayer = res.updatedStory!.parsedMessages.find(
        (m) => m.playerActionId === 'act_gemini_parity' && m.role === 'user'
      );
      assert.equal(savedPlayer?.content, 'Continue Scene');
      assert.equal(res.nextTurn.diagnostics?.repetitionGuard?.detected, true);
      assert.equal(res.nextTurn.diagnostics?.repetitionGuard?.regenerated, true);
    }

    // Verify genuine non-repeating continuation is NOT falsely flagged as repetition
    const nonRepeatCheck = detectRepeatedTurnContent({
      candidateTurn: {
        ...makeInitialTurn(),
        narration:
          'A silver mist curls off the water as Draco turns toward the stone path and adjusts his green-trimmed scarf.',
        dialogue: 'Let us head back to the dungeon entrance before Snape notices we missed curfew.',
      },
      previousTurn: makeInitialTurn(),
    });
    assert.equal(nonRepeatCheck.isRepeated, false, 'Genuine continuation in the same location must NOT false-positive');

    console.log('✅ Test E Passed: Gemini and DeepSeek share identical canonical action, continuation directive, and anti-repetition guard.');
  }

  console.log('\n🎉 ALL CONTINUE SCENE & CANONICAL PLAYER ACTION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
