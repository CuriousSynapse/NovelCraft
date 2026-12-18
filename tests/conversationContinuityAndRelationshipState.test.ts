import assert from 'node:assert/strict';
import {
  classifyRelationshipStateKind,
  extractActiveConversationContext,
  synthesizeRelationshipStates,
} from '../src/services/conversationContinuityService';
import { retrieveRelevantMemoryForPrompt } from '../src/services/storyMemoryService';
import { validateTurnContinuityAndPerspective } from '../src/services/storyContinuityEngine';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';

const now = Date.now();

function buildDracoScenarioMemory(): StoryMemoryState {
  return {
    version: 1,
    currentLocation: 'Slytherin Common Room',
    agreements: [],
    facts: [
      {
        id: 'fact_draco_pansy_feeling',
        category: 'revealed_info',
        summary: 'Draco admitted that he has liked Pansy since third year.',
        subjects: ['Draco Malfoy', 'Pansy Parkinson'],
        knownBy: ['Draco Malfoy', 'Fiona'],
        doNotRequestion: true,
        inBookDate: 'October 10',
        sourceTurnIds: ['turn_10'],
        sourceMessageIds: ['msg_10'],
        chronologicalOrder: 10,
        createdAt: now - 500_000,
        updatedAt: now - 500_000,
      },
      {
        id: 'fact_fiona_with_blaise',
        category: 'decision',
        summary: "Fiona accepted Blaise's romantic interest and is now with Blaise.",
        subjects: ['Fiona', 'Blaise Zabini'],
        knownBy: ['Fiona', 'Blaise Zabini', 'Draco Malfoy'],
        doNotRequestion: true,
        inBookDate: 'October 13',
        sourceTurnIds: ['turn_30'],
        sourceMessageIds: ['msg_30'],
        chronologicalOrder: 30,
        createdAt: now - 100_000,
        updatedAt: now - 100_000,
      },
    ],
    events: [
      {
        id: 'evt_draco_father_conflict',
        category: 'conflict',
        summary:
          'Draco agonized over confronting his father Lucius about family expectations without falling apart.',
        participants: ['Draco Malfoy', 'Fiona'],
        witnessedBy: ['Draco Malfoy', 'Fiona'],
        resolved: false,
        temporalStatus: 'ongoing',
        inBookDate: 'October 2',
        sourceTurnIds: ['turn_2'],
        sourceMessageIds: ['msg_2'],
        chronologicalOrder: 2,
        confidence: 'confirmed',
        createdAt: now - 900_000,
        updatedAt: now - 900_000,
      },
      {
        id: 'evt_fiona_confronted_draco',
        category: 'conflict',
        summary:
          'Fiona confronted Draco that a relationship cannot work if he is romantically pursuing two people simultaneously and he must choose between her and Pansy.',
        participants: ['Fiona', 'Draco Malfoy', 'Pansy Parkinson'],
        witnessedBy: ['Fiona', 'Draco Malfoy'],
        resolved: true,
        inBookDate: 'October 11',
        sourceTurnIds: ['turn_20'],
        sourceMessageIds: ['msg_20'],
        chronologicalOrder: 20,
        confidence: 'confirmed',
        createdAt: now - 300_000,
        updatedAt: now - 300_000,
      },
      {
        id: 'evt_fiona_stepped_back',
        category: 'event',
        summary:
          'Fiona explained she stepped back and left Draco to Pansy because she accepted Blaise and moved on.',
        participants: ['Fiona', 'Draco Malfoy', 'Pansy Parkinson', 'Blaise Zabini'],
        witnessedBy: ['Fiona', 'Draco Malfoy'],
        resolved: true,
        inBookDate: 'October 14',
        sourceTurnIds: ['turn_35'],
        sourceMessageIds: ['msg_35'],
        chronologicalOrder: 35,
        confidence: 'confirmed',
        createdAt: now - 10_000,
        updatedAt: now - 10_000,
      },
    ],
    relationships: [
      {
        id: 'rel_draco_pansy_feeling',
        participants: ['Draco Malfoy', 'Pansy Parkinson'],
        type: 'romantic',
        summary: 'Draco admitted that he has liked Pansy since third year.',
        inBookDate: 'October 10',
        sourceTurnIds: ['turn_10'],
        sourceMessageIds: ['msg_10'],
        chronologicalOrder: 10,
        createdAt: now - 500_000,
        updatedAt: now - 500_000,
      },
      {
        id: 'rel_draco_pursued_fiona',
        participants: ['Draco Malfoy', 'Fiona'],
        type: 'romantic',
        summary: 'Despite his feelings for Pansy, Draco was romantically pursuing Fiona.',
        inBookDate: 'October 10',
        sourceTurnIds: ['turn_12'],
        sourceMessageIds: ['msg_12'],
        chronologicalOrder: 12,
        createdAt: now - 450_000,
        updatedAt: now - 450_000,
      },
      {
        id: 'rel_fiona_ultimatum',
        participants: ['Fiona', 'Draco Malfoy'],
        type: 'conflict',
        summary:
          'Fiona confronted Draco that he cannot pursue two people simultaneously and must choose between Fiona and Pansy.',
        inBookDate: 'October 11',
        sourceTurnIds: ['turn_20'],
        sourceMessageIds: ['msg_20'],
        chronologicalOrder: 20,
        createdAt: now - 300_000,
        updatedAt: now - 300_000,
      },
      {
        id: 'rel_fiona_blaise_established',
        participants: ['Fiona', 'Blaise Zabini'],
        type: 'romantic',
        summary: "Fiona accepted Blaise's romantic interest and is now with Blaise.",
        inBookDate: 'October 13',
        sourceTurnIds: ['turn_30'],
        sourceMessageIds: ['msg_30'],
        chronologicalOrder: 30,
        createdAt: now - 100_000,
        updatedAt: now - 100_000,
      },
      {
        id: 'rel_fiona_stepped_back',
        participants: ['Fiona', 'Draco Malfoy'],
        type: 'romantic',
        summary:
          'Fiona stepped back and left Draco to Pansy so he no longer needs to choose between them.',
        inBookDate: 'October 14',
        sourceTurnIds: ['turn_35'],
        sourceMessageIds: ['msg_35'],
        chronologicalOrder: 35,
        createdAt: now - 10_000,
        updatedAt: now - 10_000,
      },
    ],
    characterKnowledge: {
      draco_malfoy: {
        characterKey: 'draco_malfoy',
        characterName: 'Draco Malfoy',
        knownFacts: [
          {
            id: 'kf_father',
            summary:
              'Event: Draco agonized over confronting his father Lucius about family expectations without falling apart.',
            acquisition: 'witnessed',
            inBookDate: 'October 2',
            turnId: 'turn_2',
            recordedAt: now - 900_000,
            timestamp: now - 900_000,
          },
          {
            id: 'kf_fiona_blaise',
            summary: "Fiona accepted Blaise's romantic interest and is now with Blaise.",
            acquisition: 'witnessed',
            inBookDate: 'October 13',
            turnId: 'turn_30',
            recordedAt: now - 100_000,
            timestamp: now - 100_000,
          },
        ],
        beliefs: [],
        unawareOf: [],
        obligations: [],
        updatedAt: now - 10_000,
      },
    },
    locationHistory: [],
    updatedAt: now,
  };
}

const TEST_BACKGROUNDS: BackgroundAsset[] = [
  {
    id: 'slytherin_common_room',
    name: 'Slytherin Common Room',
    physicalLocation: 'Slytherin Common Room',
    category: 'Hogwarts',
    blobId: 'bg_1',
    tags: ['slytherin'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 100,
    updatedAt: now,
  },
];

const TEST_CHARACTERS: CharacterAsset[] = [
  {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'e1', mimeType: 'image/png', updatedAt: now },
      serious: { expression: 'serious', label: 'Serious', blobId: 'e2', mimeType: 'image/png', updatedAt: now },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'center',
    updatedAt: now,
  },
  {
    id: 'pansy_parkinson',
    name: 'Pansy Parkinson',
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'e3', mimeType: 'image/png', updatedAt: now },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: now,
  },
  {
    id: 'blaise_zabini',
    name: 'Blaise Zabini',
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'e4', mimeType: 'image/png', updatedAt: now },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'left',
    updatedAt: now,
  },
];

const TEST_SCENE: SceneConfig = {
  id: 'scene_slytherin',
  name: 'Slytherin Common Room',
  backgroundId: 'slytherin_common_room',
  characters: [
    { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'serious', position: 'center', isSpeaking: true },
  ],
  createdAt: now,
  updatedAt: now,
};

const DRACO_RECENT_HISTORY = [
  {
    id: 'h1',
    role: 'assistant' as const,
    turnId: 'turn_34',
    speaker: 'Draco Malfoy',
    narration: 'Draco stopped near the hearth, staring at Fiona with tight shoulders.',
    dialogue: "You didn't even wait to hear what I was going to say about Pansy.",
  },
  {
    id: 'h2',
    role: 'user' as const,
    turnId: 'turn_35',
    speaker: 'Player',
    dialogue:
      "I stepped back and left you to Pansy so you wouldn't have to choose between us. I made my own decision and I'm with Blaise now.",
  },
];

async function runTests() {
  let passed = 0;

  // TEST 1: Relationship state classification & chronological synthesis (Draco / Pansy / Fiona / Blaise)
  {
    const mem = buildDracoScenarioMemory();
    const snapshotBefore = JSON.stringify(mem);

    assert.equal(
      classifyRelationshipStateKind('Draco admitted that he has liked Pansy since third year.'),
      'romantic_feeling'
    );
    assert.equal(
      classifyRelationshipStateKind("Fiona accepted Blaise's romantic interest and is now with Blaise."),
      'established_relationship'
    );
    assert.equal(
      classifyRelationshipStateKind(
        'Fiona stepped back and left Draco to Pansy so he no longer needs to choose between them.'
      ),
      'relationship_decision'
    );

    const ledger = synthesizeRelationshipStates({
      relationships: mem.relationships,
      facts: mem.facts,
      events: mem.events,
      knownCharacterNames: ['Fiona', 'Draco Malfoy', 'Pansy Parkinson', 'Blaise Zabini'],
    });

    assert.ok(
      ledger.establishedAndDecisions.some((e) => e.summary.includes('now with Blaise')),
      'Established relationship (Fiona & Blaise) must be present in establishedAndDecisions'
    );
    assert.ok(
      ledger.establishedAndDecisions.some((e) => e.summary.includes('stepped back')),
      'Relationship decision (Fiona stepped back) must be present in establishedAndDecisions'
    );
    assert.ok(
      ledger.preservedFeelingsAndTensions.some((e) => e.summary.includes('liked Pansy since third year')),
      'Underlying romantic feelings (Draco likes Pansy) must be preserved and NOT falsely erased'
    );
    assert.ok(
      ledger.supersededSituations.some((e) => e.summary.includes('must choose between Fiona and Pansy')),
      'Earlier ultimatum ("must choose between Fiona and Pansy") must be chronologically marked as SUPERSEDED'
    );
    assert.ok(
      ledger.supersededSituations.some((e) => e.summary.includes('romantically pursuing Fiona')),
      'Earlier romantic pursuit of Fiona must be chronologically marked as SUPERSEDED'
    );
    // Data preservation check
    assert.equal(JSON.stringify(mem), snapshotBefore, 'synthesizeRelationshipStates must never mutate StoryMemoryState');
    passed++;
    console.log('✓ Test 1 passed: Relationship dimensions & chronological supersession preserve feelings accurately');
  }

  // TEST 2: Memory retrieval prevents off-topic father conflict from entering CURRENT/ONGOING SCENE EVENTS
  {
    const mem = buildDracoScenarioMemory();
    const snapshotBefore = JSON.stringify(mem);
    const retrieval = retrieveRelevantMemoryForPrompt({
      storyMemory: mem,
      ctx: {
        characters: TEST_CHARACTERS,
        playerCharacterProfile: { name: 'Fiona' } as any,
      },
      currentScene: TEST_SCENE,
      history: DRACO_RECENT_HISTORY,
      playerAction:
        "I stepped back and left you to Pansy so you wouldn't have to choose between us. I'm with Blaise now.",
    });

    assert.ok(
      retrieval.promptSection.includes('[CURRENT RELATIONSHIP STATE SUMMARY (CHRONOLOGICALLY RESOLVED'),
      'Memory prompt must include chronologically resolved relationship state summary'
    );
    assert.ok(
      retrieval.promptSection.includes('[SUPERSEDED'),
      'Superseded choice dilemma must be explicitly marked as SUPERSEDED in prompt'
    );

    // Verify unrelated father conflict is NOT placed inside [CURRENT / ONGOING SCENE EVENTS]
    const currentOngoingMatch = retrieval.promptSection.match(
      /\[CURRENT \/ ONGOING SCENE EVENTS[^\]]*\]:[\s\S]*?(?=\n\n\[|$)/
    );
    if (currentOngoingMatch) {
      assert.ok(
        !currentOngoingMatch[0].toLowerCase().includes('father'),
        `Off-topic father conflict must NEVER appear in [CURRENT / ONGOING SCENE EVENTS], got:\n${currentOngoingMatch[0]}`
      );
    }

    // Verify father conflict is NOT injected into Draco's active KNOWS list over relevant Fiona/Pansy/Blaise memories
    const dracoKnowsMatch = retrieval.promptSection.match(
      /\[CHARACTER-SPECIFIC KNOWLEDGE[^\]]*\]:[\s\S]*?(?=\n\n\[|$)/
    );
    if (dracoKnowsMatch) {
      assert.ok(
        !dracoKnowsMatch[0].toLowerCase().includes('father'),
        `Off-topic father conflict should not crowd Draco's active KNOWS list when topic-relevant memories exist`
      );
    }

    // If father conflict appears at all, it MUST be quarantined inside PASSIVE BACKGROUND MEMORY
    if (retrieval.promptSection.toLowerCase().includes('father')) {
      assert.ok(
        retrieval.promptSection.includes(
          '[PASSIVE BACKGROUND MEMORY (OFF-TOPIC SUBPLOTS — DO NOT SWITCH SUBJECT OR HIJACK CURRENT CONVERSATION WITH THESE)]'
        ),
        'Any off-topic subplot retained in prompt must be isolated under PASSIVE BACKGROUND MEMORY'
      );
    }

    assert.equal(JSON.stringify(mem), snapshotBefore, 'retrieveRelevantMemoryForPrompt must never mutate StoryMemoryState');
    passed++;
    console.log('✓ Test 2 passed: Off-topic father conflict blocked from CURRENT/ONGOING events & Draco active knowledge');
  }

  // TEST 3: Post-generation validation catches BOTH off-topic memory hijack AND superseded relationship regression
  {
    const mem = buildDracoScenarioMemory();
    const playerAction =
      "I stepped back and left you to Pansy so you wouldn't have to choose between us. I'm with Blaise now.";

    // 3A. Exact bug reproduction: Draco ignores Fiona and abruptly asks about confronting his father
    const hijackedTurn: StoryTurn = {
      backgroundId: 'slytherin_common_room',
      speaker: 'Draco Malfoy',
      narration: 'Draco stared into the green fire, his jaw tight.',
      dialogue:
        "Do you really think I can confront my father Lucius about the family expectations without falling apart?",
      characters: [
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'serious', position: 'center', isSpeaking: true },
      ],
      choices: [],
    };
    const hijackValidation = validateTurnContinuityAndPerspective({
      turn: hijackedTurn,
      storyMemory: mem,
      characters: TEST_CHARACTERS,
      playerCharacterProfile: { name: 'Fiona' } as any,
      playerAction,
      recentHistory: DRACO_RECENT_HISTORY,
    });
    assert.equal(hijackValidation.passed, false, 'Hijacked Draco response about his father MUST fail continuity validation');
    assert.ok(
      hijackValidation.issues.some((i) => i.code === 'off_topic_memory_hijack'),
      `Expected off_topic_memory_hijack issue, got: ${JSON.stringify(hijackValidation.issues)}`
    );
    assert.ok(
      hijackValidation.correctionFeedback.includes('OFF-TOPIC MEMORY HIJACK'),
      'Correction feedback must explicitly instruct regeneration to answer the player and drop the off-topic memory'
    );

    // 3B. Superseded relationship regression: Draco insists he still has to choose between Fiona and Pansy
    const regressedTurn: StoryTurn = {
      backgroundId: 'slytherin_common_room',
      speaker: 'Draco Malfoy',
      narration: 'Draco paced across the hearth rug.',
      dialogue: "I still have to choose between you and Pansy, and I don't know which of you to choose.",
      characters: [
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'serious', position: 'center', isSpeaking: true },
      ],
      choices: [],
    };
    const regressValidation = validateTurnContinuityAndPerspective({
      turn: regressedTurn,
      storyMemory: mem,
      characters: TEST_CHARACTERS,
      playerCharacterProfile: { name: 'Fiona' } as any,
      playerAction,
      recentHistory: DRACO_RECENT_HISTORY,
    });
    assert.equal(regressValidation.passed, false, 'Superseded relationship regression MUST fail validation');
    assert.ok(
      regressValidation.issues.some((i) => i.code === 'superseded_relationship_regression'),
      `Expected superseded_relationship_regression issue, got: ${JSON.stringify(regressValidation.issues)}`
    );

    // 3C. Grounded, in-character response directly answering Fiona's statement MUST PASS
    const groundedTurn: StoryTurn = {
      backgroundId: 'slytherin_common_room',
      speaker: 'Draco Malfoy',
      narration: 'Draco went very still, his gaze dropping for a beat before meeting hers again.',
      dialogue:
        "So that's it, then — you stepped back and went straight to Blaise so I wouldn't have to choose. You make it sound neat, Fiona, as if Pansy and everything else just falls into place because you decided it for me.",
      characters: [
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'serious', position: 'center', isSpeaking: true },
      ],
      choices: [],
    };
    const groundedValidation = validateTurnContinuityAndPerspective({
      turn: groundedTurn,
      storyMemory: mem,
      characters: TEST_CHARACTERS,
      playerCharacterProfile: { name: 'Fiona' } as any,
      playerAction,
      recentHistory: DRACO_RECENT_HISTORY,
    });
    assert.equal(
      groundedValidation.passed,
      true,
      `Grounded Draco response must pass validation, got issues: ${JSON.stringify(groundedValidation.issues)}`
    );
    passed++;
    console.log('✓ Test 3 passed: Post-generation validator blocks father hijack & superseded-choice regression, passes grounded reply');
  }

  // TEST 4: Provider Parity — BOTH DeepSeek AND Gemini receive verbatim immediate exchange + active conversation anchor
  {
    const mem = buildDracoScenarioMemory();
    const playerAction =
      "I stepped back and left you to Pansy so you wouldn't have to choose between us. I'm with Blaise now.";
    const mockTurnJson = JSON.stringify({
      narrative: 'Draco exhaled slowly.',
      dialogue: [
        {
          speaker: 'Draco Malfoy',
          text: "You didn't leave me a choice, Fiona — you settled it with Blaise yourself.",
          emotion: 'serious',
          vocalDelivery: 'controlled',
          expression: 'serious',
        },
      ],
      backgroundId: 'slytherin_common_room',
      sceneUpdate: { transition: false, location: 'Slytherin Common Room', locationId: 'slytherin_common_room', reason: 'scene_continuity' },
      characters: [
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'serious', position: 'center', isSpeaking: true },
      ],
      choices: [],
    });

    // 4A. DeepSeek outgoing request check
    let capturedDeepSeekPayload: any = null;
    const fakeDeepSeekFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: mockTurnJson } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    await AiOrchestrator.advanceStory({
      backgrounds: TEST_BACKGROUNDS,
      characters: TEST_CHARACTERS,
      currentScene: TEST_SCENE,
      history: DRACO_RECENT_HISTORY,
      playerAction,
      storyMemory: mem,
      playerCharacterProfile: { name: 'Fiona' } as any,
      aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key', deepseekModel: 'deepseek-chat' } as any,
      streamOverride: false,
      fetchImpl: fakeDeepSeekFetch,
      onDebugRequestPayload: (p) => {
        capturedDeepSeekPayload = p;
      },
    });

    assert.ok(capturedDeepSeekPayload, 'DeepSeek debug payload must be captured');
    const dsMessages: Array<{ role: string; content: string }> = capturedDeepSeekPayload.messages;
    const dsSystem = dsMessages[0]?.content || '';
    const dsFinalUser = dsMessages[dsMessages.length - 1]?.content || '';

    assert.ok(
      dsSystem.includes('ACTIVE CONVERSATION CONTINUITY (AUTHORITATIVE FOR THIS RESPONSE)'),
      'DeepSeek system prompt must enforce Active Conversation Continuity authority'
    );
    assert.ok(
      dsFinalUser.includes('=== ACTIVE CONVERSATION CONTINUITY (HIGHEST PRIORITY — RESPOND DIRECTLY TO THIS) ==='),
      'DeepSeek final user prompt must include verbatim active conversation anchor (not just a placeholder!)'
    );
    assert.ok(
      dsFinalUser.includes("You didn't even wait to hear what I was going to say about Pansy."),
      'DeepSeek final user prompt must include verbatim immediately preceding dialogue right near PLAYER ACTION'
    );
    const dsMemIdx = dsFinalUser.indexOf('STORY MEMORY & CONTINUITY LEDGER');
    const dsActiveIdx = dsFinalUser.indexOf('=== ACTIVE CONVERSATION CONTINUITY');
    const dsActionIdx = dsFinalUser.indexOf('=== 6. PLAYER ACTION ===');
    assert.ok(
      dsMemIdx >= 0 && dsActiveIdx > dsMemIdx && dsActionIdx > dsActiveIdx,
      `DeepSeek prompt order must place STORY MEMORY (${dsMemIdx}) -> ACTIVE CONVERSATION (${dsActiveIdx}) -> PLAYER ACTION (${dsActionIdx})`
    );

    // 4B. Gemini outgoing request check (full parity with DeepSeek)
    let capturedGeminiPayload: any = null;
    const fakeGeminiFetch: typeof fetch = async () =>
      new Response(mockTurnJson, { status: 200, headers: { 'Content-Type': 'application/json' } });

    await AiOrchestrator.advanceStory({
      backgrounds: TEST_BACKGROUNDS,
      characters: TEST_CHARACTERS,
      currentScene: TEST_SCENE,
      history: DRACO_RECENT_HISTORY,
      playerAction,
      storyMemory: mem,
      playerCharacterProfile: { name: 'Fiona' } as any,
      aiConfig: { provider: 'gemini', geminiModel: 'auto' } as any,
      streamOverride: false,
      fetchImpl: fakeGeminiFetch,
      onDebugRequestPayload: (p) => {
        capturedGeminiPayload = p;
      },
    });

    assert.ok(capturedGeminiPayload?.requestPayload, 'Gemini debug payload must be captured');
    assert.ok(
      String(capturedGeminiPayload.requestPayload.activeConversationPrompt || '').includes(
        '=== ACTIVE CONVERSATION CONTINUITY (HIGHEST PRIORITY — RESPOND DIRECTLY TO THIS) ==='
      ),
      'Gemini request payload must carry the exact same authoritative activeConversationPrompt block'
    );
    assert.ok(
      String(capturedGeminiPayload.requestPayload.storyMemoryPrompt || '').includes(
        '[CURRENT RELATIONSHIP STATE SUMMARY'
      ),
      'Gemini request payload must carry the same chronologically synthesized relationship ledger'
    );

    passed++;
    console.log('✓ Test 4 passed: DeepSeek & Gemini prompt parity verified (verbatim immediate exchange placed right before PLAYER ACTION)');
  }

  // TEST 5: General non-HP / different-universe scenario (proves ZERO hardcoding!)
  {
    const sciFiMemory: StoryMemoryState = {
      version: 1,
      currentLocation: 'Orbital Airlock Deck',
      agreements: [],
      facts: [],
      events: [
        {
          id: 'evt_marcus_brother_debt',
          category: 'unresolved_task',
          summary:
            'Marcus owes smuggling syndicate debts because his estranged brother stole cargo credits on Mars.',
          participants: ['Marcus Vance', 'Elena'],
          witnessedBy: ['Marcus Vance', 'Elena'],
          resolved: false,
          temporalStatus: 'ongoing',
          inBookDate: 'Cycle 390',
          sourceTurnIds: ['t_1'],
          sourceMessageIds: ['m_1'],
          chronologicalOrder: 1,
          confidence: 'confirmed',
          createdAt: now - 800_000,
          updatedAt: now - 800_000,
        },
        {
          id: 'evt_elena_chose_kael',
          category: 'event',
          summary: 'Elena accepted Kael as her partner and stepped back from Marcus.',
          participants: ['Elena', 'Kael', 'Marcus Vance'],
          witnessedBy: ['Elena', 'Marcus Vance'],
          resolved: true,
          inBookDate: 'Cycle 412',
          sourceTurnIds: ['t_15'],
          sourceMessageIds: ['m_15'],
          chronologicalOrder: 15,
          confidence: 'confirmed',
          createdAt: now - 5_000,
          updatedAt: now - 5_000,
        },
      ],
      relationships: [
        {
          id: 'rel_marcus_pursued_elena',
          participants: ['Marcus Vance', 'Elena'],
          type: 'romantic',
          summary: 'Marcus was pursuing Elena while still harboring feelings for Vera.',
          inBookDate: 'Cycle 405',
          sourceTurnIds: ['t_5'],
          sourceMessageIds: ['m_5'],
          chronologicalOrder: 5,
          createdAt: now - 400_000,
          updatedAt: now - 400_000,
        },
        {
          id: 'rel_marcus_vera_feeling',
          participants: ['Marcus Vance', 'Vera'],
          type: 'romantic',
          summary: 'Marcus admitted he still has feelings for Vera.',
          inBookDate: 'Cycle 405',
          sourceTurnIds: ['t_5'],
          sourceMessageIds: ['m_5'],
          chronologicalOrder: 6,
          createdAt: now - 390_000,
          updatedAt: now - 390_000,
        },
        {
          id: 'rel_elena_kael',
          participants: ['Elena', 'Kael'],
          type: 'romantic',
          summary: 'Elena is now with Kael after accepting his feelings.',
          inBookDate: 'Cycle 411',
          sourceTurnIds: ['t_14'],
          sourceMessageIds: ['m_14'],
          chronologicalOrder: 14,
          createdAt: now - 20_000,
          updatedAt: now - 20_000,
        },
      ],
      characterKnowledge: {},
      locationHistory: [],
      updatedAt: now,
    };

    const sciFiAction =
      "Please stop pretending the airlock launch code isn't missing — did you hand the override key to Vera?";
    const sciFiHistory = [
      {
        id: 'sh1',
        role: 'assistant' as const,
        speaker: 'Marcus Vance',
        dialogue: "The override key wasn't on the console when I checked.",
      },
    ];

    const sciFiHijackedTurn: StoryTurn = {
      backgroundId: 'orbital_airlock',
      speaker: 'Marcus Vance',
      narration: 'Marcus rubbed his temples.',
      dialogue:
        'Do you think the smuggling syndicate will ever forgive the cargo debts my estranged brother left on Mars?',
      characters: [
        { characterId: 'marcus_vance', characterName: 'Marcus Vance', expression: 'neutral', position: 'center', isSpeaking: true },
      ],
      choices: [],
    };

    const sciFiCheck = validateTurnContinuityAndPerspective({
      turn: sciFiHijackedTurn,
      storyMemory: sciFiMemory,
      playerCharacterProfile: { name: 'Elena' } as any,
      playerAction: sciFiAction,
      recentHistory: sciFiHistory,
    });
    assert.equal(sciFiCheck.passed, false, 'Generic sci-fi off-topic memory hijack MUST fail validation');
    assert.ok(
      sciFiCheck.issues.some((i) => i.code === 'off_topic_memory_hijack'),
      'Expected off_topic_memory_hijack on generic non-HP story'
    );

    const sciFiLedger = synthesizeRelationshipStates({
      relationships: sciFiMemory.relationships,
      knownCharacterNames: ['Elena', 'Marcus Vance', 'Kael', 'Vera'],
    });
    assert.ok(
      sciFiLedger.supersededSituations.some((e) => e.summary.includes('pursuing Elena')),
      'Earlier pursuit in generic sci-fi story must be superseded by later established relationship'
    );
    assert.ok(
      sciFiLedger.preservedFeelingsAndTensions.some((e) => e.summary.includes('feelings for Vera')),
      'Underlying feelings for Vera must be preserved'
    );
    passed++;
    console.log('✓ Test 5 passed: Generic non-HP sci-fi story continuity & relationship synthesis work with zero hardcoding');
  }

  // TEST 6: Chronological contradiction resolution (established relationship later ended by breakup)
  {
    const ledger = synthesizeRelationshipStates({
      relationships: [
        {
          id: 'r1',
          participants: ['Aria', 'Julian'],
          type: 'romantic',
          summary: 'Aria and Julian are now together as a couple.',
          chronologicalOrder: 5,
          sourceTurnIds: ['t5'],
          sourceMessageIds: ['m5'],
          createdAt: now - 200_000,
          updatedAt: now - 200_000,
        },
        {
          id: 'r2',
          participants: ['Aria', 'Julian'],
          type: 'conflict',
          summary: 'Aria and Julian broke up and ended their relationship.',
          chronologicalOrder: 22,
          sourceTurnIds: ['t22'],
          sourceMessageIds: ['m22'],
          createdAt: now - 50_000,
          updatedAt: now - 50_000,
        },
      ],
      knownCharacterNames: ['Aria', 'Julian'],
    });

    assert.ok(
      ledger.supersededSituations.some((e) => e.id === 'r1'),
      'Earlier established relationship must be chronologically superseded by later breakup decision'
    );
    assert.ok(
      ledger.establishedAndDecisions.some((e) => e.id === 'r2'),
      'Later breakup decision must remain active authoritative relationship state'
    );
    passed++;
    console.log('✓ Test 6 passed: Chronological contradiction resolution supersedes earlier relationship with later breakup');
  }

  // TEST 7: Active context extraction handles "Continue Scene" by retaining immediately preceding dialogue topic
  {
    const ctx = extractActiveConversationContext({
      playerAction: 'Continue Scene',
      history: DRACO_RECENT_HISTORY,
      presentCharacterNames: ['Draco Malfoy', 'Fiona'],
      allKnownCharacterNames: ['Draco Malfoy', 'Fiona', 'Pansy Parkinson', 'Blaise Zabini'],
      protagonistName: 'Fiona',
    });
    assert.equal(ctx.isContinueScene, true);
    assert.ok(ctx.latestPlayerStatement.includes('stepped back'), 'Continue Scene must retain the latest substantive player statement');
    assert.ok(ctx.activeEntityNames.includes('Pansy Parkinson'), 'Active entities must retain Pansy from immediate exchange');
    assert.ok(ctx.activeEntityNames.includes('Blaise Zabini'), 'Active entities must retain Blaise from immediate exchange');
    passed++;
    console.log('✓ Test 7 passed: Continue Scene retains immediately preceding dialogue topic & entities');
  }

  console.log(`\nALL ${passed} CONVERSATION CONTINUITY & RELATIONSHIP-STATE TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
