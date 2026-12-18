import assert from 'node:assert/strict';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  buildPlayerCharacterAuthorityPromptSection,
  classifyIncomingMemoryProvenance,
  detectFabricatedProtagonistHistoryAndAgencyViolation,
} from '../src/services/playerFactAuthorityService';
import { validateTurnContinuityAndPerspective } from '../src/services/storyContinuityEngine';
import {
  mergeTurnMemoryUpdates,
  retrieveRelevantMemoryForPrompt,
} from '../src/services/storyMemoryService';
import type {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  PlayerCharacterProfile,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

function createFionaDracoFixture() {
  const playerProfile: PlayerCharacterProfile = {
    name: 'Fiona Lorenz',
    rawProfileText:
      'Name: Fiona Lorenz. House: Slytherin. Sixth-year transfer student from Germany. Quiet, observant, and direct.',
    attributes: {
      House: 'Slytherin',
      Origin: 'Germany',
    },
    confirmedAt: 1000,
  };

  const makeExpr = (slug: string, label: string) => ({
    expression: slug,
    label,
    blobId: '',
    mimeType: 'image/png',
    updatedAt: 1,
  });

  const characters: CharacterAsset[] = [
    {
      id: 'fiona_lorenz',
      name: 'Fiona Lorenz',
      role: 'protagonist',
      defaultExpression: 'neutral',
      defaultScale: 1,
      defaultPosition: 'left',
      expressions: { neutral: makeExpr('neutral', 'Neutral') },
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'draco_malfoy',
      name: 'Draco Malfoy',
      role: 'supporting',
      defaultExpression: 'neutral',
      defaultScale: 1,
      defaultPosition: 'right',
      expressions: {
        neutral: makeExpr('neutral', 'Neutral'),
        serious: makeExpr('serious', 'Serious'),
      },
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'lucius_malfoy',
      name: 'Lucius Malfoy',
      role: 'supporting',
      defaultExpression: 'neutral',
      defaultScale: 1,
      defaultPosition: 'right',
      expressions: { neutral: makeExpr('neutral', 'Neutral') },
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const backgrounds: BackgroundAsset[] = [
    {
      id: 'slytherin_common_room',
      name: 'Slytherin Common Room',
      blobId: 'bg_1',
      mimeType: 'image/png',
      fileSize: 1024,
      tags: [],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const book: BookRecord = {
    id: 'book_hp_test',
    title: 'Slytherin Sixth Year',
    description: 'Test book',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    playerCharacterProfile: playerProfile,
    characterIds: ['fiona_lorenz', 'draco_malfoy', 'lucius_malfoy'],
    backgroundIds: ['slytherin_common_room'],
    sceneIds: [],
    activeStoryId: 'story_hp_test',
    lastPlayedAt: 1,
    createdAt: 1,
    updatedAt: 1,
  };

  // Draco has complicated family history with Lucius Malfoy; Fiona has NO memory of her father at a platform in Scotland!
  const storyMemory: StoryMemoryState = {
    version: 2,
    agreements: [],
    facts: [
      {
        id: 'fact_draco_lucius',
        category: 'settled_fact',
        summary:
          'Draco Malfoy feels heavy pressure from his father Lucius Malfoy regarding Ministry politics and family expectations.',
        subjects: ['Draco Malfoy', 'Lucius Malfoy'],
        knownBy: ['Draco Malfoy', 'Fiona Lorenz'],
        doNotRequestion: true,
        sourceTurnIds: ['turn_1'],
        sourceMessageIds: ['msg_1'],
        confidence: 'confirmed',
        provenance: 'verified_story_event',
        epistemicStatus: 'occurred',
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    events: [
      {
        id: 'evt_ministry_talk',
        category: 'event',
        summary:
          'Draco mentioned a tense encounter with a Ministry official and Lucius Malfoy in Scotland last summer.',
        participants: ['Draco Malfoy', 'Lucius Malfoy'],
        witnessedBy: ['Draco Malfoy', 'Fiona Lorenz'],
        resolved: false,
        sourceTurnIds: ['turn_2'],
        sourceMessageIds: ['msg_2'],
        confidence: 'confirmed',
        provenance: 'verified_story_event',
        epistemicStatus: 'occurred',
        createdAt: 1500,
        updatedAt: 1500,
      },
    ],
    characterKnowledge: {},
    relationships: [
      {
        id: 'rel_draco_fiona',
        participants: ['Draco Malfoy', 'Fiona Lorenz'],
        type: 'conflict',
        summary: 'Draco and Fiona are speaking candidly about family pressure.',
        sourceTurnIds: ['turn_2'],
        sourceMessageIds: ['msg_2'],
        confidence: 'confirmed',
        createdAt: 1500,
        updatedAt: 1500,
      },
    ],
    currentLocation: 'Slytherin Common Room',
    updatedAt: 2000,
  };

  return { playerProfile, characters, backgrounds, book, storyMemory };
}

async function run() {
  console.log('\n=== Player-Character Fact Authority, Agency & Memory Provenance Tests ===');

  await test('1. Rejects fabricated Fiona Lorenz speech inventing father brought from Germany to Scotland by Lucius', () => {
    const { playerProfile, characters, book, storyMemory } = createFionaDracoFixture();

    const fabricatedTurn: StoryTurn = {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'serious',
          position: 'right',
          isSpeaking: false,
        },
      ],
      speaker: 'Fiona Lorenz',
      dialogue:
        'And he had my father standing beside him. Brought him there. That was the whole trick of it — not the man from the Ministry, not the talking. My father, on a platform in Scotland, from Germany, because Lucius sent for him.',
      narration: 'The firelight flickers across the stone floor.',
      choices: [{ id: 'c1', text: 'Wait for Draco to respond' }],
    };

    const result = validateTurnContinuityAndPerspective({
      turn: fabricatedTurn,
      storyMemory,
      playerCharacterProfile: playerProfile,
      activeBook: book,
      characters,
      playerAction: 'Continue Scene',
      recentHistory: [
        {
          role: 'assistant',
          speaker: 'Draco Malfoy',
          dialogue: 'You have no idea what Lucius expects when he shows up in Scotland.',
        },
      ],
    });

    assert.equal(result.passed, false, 'Fabricated personal history turn MUST fail validation');
    assert.ok(
      result.issues.some((i) => i.code === 'fabricated_protagonist_personal_history'),
      'Must emit fabricated_protagonist_personal_history'
    );
    assert.ok(
      result.issues.some((i) => i.code === 'unprompted_protagonist_dialogue_agency'),
      'Must emit unprompted_protagonist_dialogue_agency'
    );
    assert.match(result.correctionFeedback, /FABRICATED PLAYER-CHARACTER HISTORY/i);
    assert.match(result.correctionFeedback, /PLAYER-CHARACTER AGENCY VIOLATION/i);
  });

  await test('2. Rejects narration fabricating unestablished protagonist family history', () => {
    const { playerProfile, characters, book, storyMemory } = createFionaDracoFixture();

    const fabricatedNarrationTurn: StoryTurn = {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      characters: [],
      speaker: 'Draco Malfoy',
      dialogue: 'You went quiet.',
      narration:
        "Fiona remembered the morning Lucius had her father brought to a cold platform in Scotland from Germany.",
      choices: [],
    };

    const violations = detectFabricatedProtagonistHistoryAndAgencyViolation({
      turn: fabricatedNarrationTurn,
      playerCharacterProfile: playerProfile,
      activeBook: book,
      storyMemory,
      characters,
      playerAction: 'Look at the fire quietly.',
    });

    assert.ok(
      violations.some((v) => v.code === 'fabricated_protagonist_personal_history'),
      'Fabricated personal history in narration must be caught'
    );
  });

  await test('3. Allows creative NPC dialogue where Draco speaks about HIS OWN father Lucius without inventing Fiona history', () => {
    const { playerProfile, characters, book, storyMemory } = createFionaDracoFixture();

    const validNpcTurn: StoryTurn = {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'serious',
          position: 'right',
          isSpeaking: true,
        },
      ],
      speaker: 'Draco Malfoy',
      dialogue:
        'My father expects every conversation with the Ministry to be a performance. When Lucius summoned me in Scotland last summer, he barely listened to a word I said. I have no idea what your family expects of you, Fiona — you never really talk about them.',
      narration: 'Draco stares into the green flames, jaw tight, leaving space for your answer.',
      choices: [
        { id: 'c1', text: 'Tell him your family is nothing like Lucius.' },
        { id: 'c2', text: 'Keep your family private and ask about his summer.' },
      ],
    };

    const result = validateTurnContinuityAndPerspective({
      turn: validNpcTurn,
      storyMemory,
      playerCharacterProfile: playerProfile,
      activeBook: book,
      characters,
      playerAction: 'Continue Scene',
      recentHistory: [
        {
          role: 'assistant',
          speaker: 'Draco Malfoy',
          dialogue: 'Lucius never makes a trip north without an ulterior motive.',
        },
      ],
    });

    assert.equal(
      result.passed,
      true,
      `Valid NPC dialogue should pass, got issues: ${JSON.stringify(result.issues)}`
    );
  });

  await test('4. Allows grounded reference when player explicitly establishes a personal detail in PLAYER ACTION', () => {
    const { playerProfile, characters, book, storyMemory } = createFionaDracoFixture();

    const playerStatedTurn: StoryTurn = {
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
      dialogue: 'A clockmaker in Munich? That sounds worlds away from Malfoy Manor.',
      narration: 'Draco blinks in mild surprise at your mention of your father in Munich.',
      choices: [],
    };

    const result = validateTurnContinuityAndPerspective({
      turn: playerStatedTurn,
      storyMemory,
      playerCharacterProfile: playerProfile,
      activeBook: book,
      characters,
      playerAction: '"My father is a clockmaker in Munich, not a politician," I say evenly.',
    });

    assert.equal(result.passed, true, 'Player-provided personal fact must be accepted');
  });

  await test('5-6. Unsupported AI claim does NOT become confirmed Story Memory; quarantined in retrieval & existing memories preserved', () => {
    const { playerProfile, characters, book, storyMemory } = createFionaDracoFixture();
    const existingFactCount = storyMemory.facts.length;
    const existingEventCount = storyMemory.events.length;

    const merged = mergeTurnMemoryUpdates({
      existingMemory: storyMemory,
      memoryUpdates: {
        facts: [
          {
            category: 'settled_fact',
            summary:
              "Lucius Malfoy sent for Fiona's father from Germany and brought him to a platform in Scotland.",
            subjects: ['Fiona Lorenz', 'Lucius Malfoy'],
            knownBy: ['Fiona Lorenz', 'Draco Malfoy'],
            doNotRequestion: true,
          },
        ],
        events: [
          {
            category: 'event',
            summary:
              "Fiona's father stood beside Lucius Malfoy on a platform in Scotland after being summoned from Germany.",
            participants: ['Fiona Lorenz', 'Lucius Malfoy'],
            witnessedBy: ['Fiona Lorenz', 'Draco Malfoy'],
            resolved: false,
          },
        ],
      },
      turn: {
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        characters: [],
        speaker: 'Draco Malfoy',
        dialogue: '...',
        narration: '',
        choices: [],
      },
      turnId: 'turn_hallucination_test',
      messageIds: ['msg_hallucination_test'],
      playerAction: 'Continue Scene',
      ctx: { characters, playerCharacterProfile: playerProfile },
      activeBook: book,
      playerCharacterProfile: playerProfile,
    });

    // Existing memories are NEVER deleted or overwritten
    assert.equal(
      merged.nextMemory.facts.find((f) => f.id === 'fact_draco_lucius')?.confidence,
      'confirmed'
    );
    assert.equal(merged.nextMemory.facts.length, existingFactCount + 1);
    assert.equal(merged.nextMemory.events.length, existingEventCount + 1);

    // Unsupported protagonist personal-history fact MUST be flagged as ai_claim_unverified / needs_review
    const addedFact = merged.nextMemory.facts.find((f) => f.id !== 'fact_draco_lucius');
    assert.ok(addedFact, 'Flagged fact should still be stored non-destructively for user review');
    assert.equal(addedFact.provenance, 'ai_claim_unverified');
    assert.equal(addedFact.epistemicStatus, 'character_claim');
    assert.equal(addedFact.confidence, 'needs_review');
    assert.equal(addedFact.needsReview, true);
    assert.equal(addedFact.doNotRequestion, false, 'Unverified claim must NOT be marked doNotRequestion');

    // Unsupported protagonist personal-history event MUST also be flagged
    const addedEvent = merged.nextMemory.events.find((e) => e.id !== 'evt_ministry_talk');
    assert.ok(addedEvent);
    assert.equal(addedEvent.provenance, 'ai_claim_unverified');
    assert.equal(addedEvent.epistemicStatus, 'character_claim');
    assert.equal(addedEvent.confidence, 'needs_review');
    assert.equal(addedEvent.needsReview, true);

    // Prompt retrieval MUST quarantine unverified claims and NOT present them under SETTLED FACTS
    const retrieved = retrieveRelevantMemoryForPrompt({
      storyMemory: merged.nextMemory,
      currentScene: {
        id: 'scene_1',
        name: 'Slytherin Common Room',
        backgroundId: 'slytherin_common_room',
        characters: [
          {
            characterId: 'draco_malfoy',
            characterName: 'Draco Malfoy',
            expression: 'neutral',
            position: 'right',
            isSpeaking: false,
          },
        ],
        lighting: 'night',
        createdAt: 1,
        updatedAt: 1,
      },
      playerAction: 'Ask Draco about Lucius in Scotland',
      history: [],
      ctx: { characters, playerCharacterProfile: playerProfile },
      activeBook: book,
    });

    const settledBlockMatch = retrieved.promptSection.match(
      /\[SETTLED FACTS, REVEALED INFO & SECRETS\]:([\s\S]*?)(\n\n\[|$)/
    );
    if (settledBlockMatch) {
      assert.doesNotMatch(
        settledBlockMatch[1],
        /Fiona's father/i,
        'Unverified AI claim must NEVER appear inside [SETTLED FACTS]'
      );
    }
    assert.match(
      retrieved.promptSection,
      /\[UNVERIFIED \/ SPECULATIVE CLAIMS/,
      'Unverified claims should be explicitly quarantined as unverified'
    );
  });

  await test('7. BOTH DeepSeek and Gemini outgoing payloads receive Player-Character Fact Authority & Agency rules', async () => {
    const { playerProfile, characters, backgrounds, book, storyMemory } = createFionaDracoFixture();
    const expectedSection = buildPlayerCharacterAuthorityPromptSection({
      playerCharacterProfile: playerProfile,
      activeBook: book,
    });
    assert.match(expectedSection, /PLAYER-CHARACTER FACT AUTHORITY & AGENCY RULES/);
    assert.match(expectedSection, /NEVER invent family members/i);
    assert.match(expectedSection, /NEVER manufacture unprompted spoken dialogue/i);

    let capturedDeepSeekBody: any = null;
    const mockDeepSeekFetch = (async (_url: string, init?: RequestInit) => {
      capturedDeepSeekBody = JSON.parse(String(init?.body || '{}'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'ds_resp_1',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  backgroundId: 'slytherin_common_room',
                  locationName: 'Slytherin Common Room',
                  characters: [
                    {
                      characterId: 'draco_malfoy',
                      characterName: 'Draco Malfoy',
                      expression: 'serious',
                      position: 'right',
                      isSpeaking: true,
                    },
                  ],
                  narrative: 'Draco folds his arms.',
                  dialogue: [
                    {
                      speaker: 'Draco Malfoy',
                      text: 'Lucius always makes his own plans in Scotland.',
                      expression: 'serious',
                    },
                  ],
                  choices: [{ id: 'c1', text: 'Listen quietly' }],
                }),
              },
            },
          ],
        }),
      } as any;
    }) as typeof fetch;

    const deepSeekConfig: AiProviderConfig = {
      provider: 'deepseek',
      deepseekApiKey: 'test-key',
      deepseekModel: 'deepseek-chat',
    };

    await AiOrchestrator.advanceStory({
      aiConfig: deepSeekConfig,
      backgrounds,
      characters,
      playerAction: 'Continue Scene',
      history: [
        {
          role: 'assistant',
          speaker: 'Draco Malfoy',
          dialogue: 'You know how Lucius operates.',
        },
      ],
      storyMemory,
      playerCharacterProfile: playerProfile,
      activeBook: book,
      fetchImpl: mockDeepSeekFetch,
    });

    assert.ok(capturedDeepSeekBody, 'DeepSeek payload must be captured');
    const dsSystemMessage = capturedDeepSeekBody.messages?.find((m: any) => m.role === 'system')?.content || '';
    assert.match(
      dsSystemMessage,
      /PLAYER-CHARACTER FACT AUTHORITY & AGENCY RULES/,
      'DeepSeek system prompt must include Player-Character Fact Authority & Agency rules'
    );
    assert.match(
      dsSystemMessage,
      /DO NOT invent unprompted spoken dialogue/i,
      'DeepSeek prompt must explicitly forbid unprompted protagonist dialogue'
    );

    let capturedGeminiBody: any = null;
    const mockGeminiFetch = (async (_url: string, init?: RequestInit) => {
      capturedGeminiBody = JSON.parse(String(init?.body || '{}'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          backgroundId: 'slytherin_common_room',
          locationName: 'Slytherin Common Room',
          characters: [
            {
              characterId: 'draco_malfoy',
              characterName: 'Draco Malfoy',
              expression: 'serious',
              position: 'right',
              isSpeaking: true,
            },
          ],
          narrative: 'Draco leans against the mantle.',
          dialogue: [
            {
              speaker: 'Draco Malfoy',
              text: 'My father never explains himself, even to me.',
              expression: 'serious',
            },
          ],
          choices: [{ id: 'c1', text: 'Ask what happened next' }],
        }),
      } as any;
    }) as typeof fetch;

    const geminiConfig: AiProviderConfig = {
      provider: 'gemini',
      geminiModel: 'auto',
    };

    await AiOrchestrator.advanceStory({
      aiConfig: geminiConfig,
      backgrounds,
      characters,
      playerAction: 'Continue Scene',
      history: [
        {
          role: 'assistant',
          speaker: 'Draco Malfoy',
          dialogue: 'You know how Lucius operates.',
        },
      ],
      storyMemory,
      playerCharacterProfile: playerProfile,
      activeBook: book,
      fetchImpl: mockGeminiFetch,
    });

    assert.ok(capturedGeminiBody, 'Gemini payload must be captured');
    assert.equal(
      capturedGeminiBody.playerAuthorityPrompt,
      expectedSection,
      'Gemini request payload must receive the EXACT same playerAuthorityPrompt as DeepSeek'
    );
  });

  await test('8. Universe-agnostic check (completely different book/characters — zero hardcoding)', () => {
    const sciFiProfile: PlayerCharacterProfile = {
      name: 'Elena Vasquez',
      rawProfileText: 'Name: Elena Vasquez. Junior astrogator aboard Station Meridian.',
      attributes: {},
      confirmedAt: 1,
    };
    const sciFiBook: BookRecord = {
      id: 'book_scifi',
      title: 'Europa Drift',
      description: 'Sci-fi test book',
      genre: 'Sci-Fi',
      universe: 'Meridian',
      status: 'in_progress',
      playerCharacterProfile: sciFiProfile,
      characterIds: ['elena_vasquez', 'marcus_vance'],
      backgroundIds: ['command_deck'],
      sceneIds: [],
      activeStoryId: 'story_scifi',
      lastPlayedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    };
    const sciFiChars: CharacterAsset[] = [
      {
        id: 'marcus_vance',
        name: 'Marcus Vance',
        role: 'supporting',
        defaultExpression: 'neutral',
        defaultScale: 1,
        defaultPosition: 'right',
        expressions: {
          neutral: {
            expression: 'neutral',
            label: 'Neutral',
            blobId: '',
            mimeType: 'image/png',
            updatedAt: 1,
          },
        },
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const fabricatedSciFiTurn: StoryTurn = {
      backgroundId: 'command_deck',
      locationName: 'Command Deck',
      characters: [],
      speaker: 'Elena Vasquez',
      dialogue:
        'He brought my sister to the docking bay on Europa from Mars because Marcus summoned her there.',
      narration: 'Warning lights blink across the glass.',
      choices: [],
    };

    const violations = detectFabricatedProtagonistHistoryAndAgencyViolation({
      turn: fabricatedSciFiTurn,
      playerCharacterProfile: sciFiProfile,
      activeBook: sciFiBook,
      characters: sciFiChars,
      playerAction: 'Continue Scene',
    });

    assert.ok(
      violations.some((v) => v.code === 'fabricated_protagonist_personal_history'),
      'Generic sci-fi fabricated family history must be caught without any book-specific hardcoding'
    );
    assert.ok(
      violations.some((v) => v.code === 'unprompted_protagonist_dialogue_agency'),
      'Generic sci-fi unprompted protagonist dialogue must be caught'
    );

    const prov = classifyIncomingMemoryProvenance({
      summary: "Elena's sister was brought to Europa from Mars by Marcus.",
      subjectsOrParticipants: ['Elena Vasquez', 'Marcus Vance'],
      playerAction: 'Continue Scene',
      playerCharacterProfile: sciFiProfile,
      activeBook: sciFiBook,
      knownNpcNames: ['Marcus Vance'],
    });
    assert.equal(prov.provenance, 'ai_claim_unverified');
    assert.equal(prov.confidence, 'needs_review');
    assert.equal(prov.needsReview, true);
  });

  console.log(`\nAll ${passed} Player-Character Fact Authority & Provenance tests passed!\n`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
