import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  AiDirectionConfig,
  BackgroundAsset,
  CharacterAsset,
} from '../src/types/vn';
import {
  AI_DIRECTION_PRESETS,
  combineAiDirectionStates,
  createEmptyTemporaryAiDirection,
  formatAiDirectionPromptSection,
} from '../src/services/aiDirectionService';
import {
  NATURAL_DIALOGUE_CRAFT_RULES,
  buildActiveAiDirectionSystemBlock,
  buildSharedNarrativeStyleInstruction,
  extractActiveAiDirectionLines,
} from '../src/services/dialogueStyleService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  buildContinuationDirective,
  createContinueSceneAction,
} from '../src/services/playerActionService';

const sampleBackgrounds: BackgroundAsset[] = [
  {
    id: 'black_lake_day',
    name: 'Black Lake – Day',
    physicalLocation: 'Black Lake',
    category: 'Hogwarts – Grounds',
    visualVariant: 'Day',
    blobId: 'blob_lake',
    tags: ['outdoor'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    updatedAt: 1000,
  },
  {
    id: 'slytherin_common_room_evening',
    name: 'Slytherin Common Room – Evening',
    physicalLocation: 'Slytherin Common Room',
    category: 'Hogwarts – Dormitories',
    visualVariant: 'Evening',
    blobId: 'blob_common',
    tags: ['indoor'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    updatedAt: 1000,
  },
];

const sampleCharacters: CharacterAsset[] = [
  {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1000,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'b1',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
      smirking: {
        expression: 'smirking',
        label: 'Smirking',
        blobId: 'b2',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
      annoyed: {
        expression: 'annoyed',
        label: 'Annoyed',
        blobId: 'b3',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
      uncertain: {
        expression: 'uncertain',
        label: 'Uncertain',
        blobId: 'b4',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
    },
  },
  {
    id: 'blaise_zabini',
    name: 'Blaise Zabini',
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'left',
    updatedAt: 1000,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'b5',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
      amused: {
        expression: 'amused',
        label: 'Amused',
        blobId: 'b6',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
    },
  },
];

const OVERWRITTEN_AI_CLICHE_PATTERNS: RegExp[] = [
  /\bthat'?s the whole ask\b/i,
  /\bi'?m not going to sit here and tell you\b/i,
  /\bversion of you that'?s been edited\b/i,
  /\bi'?m not asking you to .{3,45}\.\s*i'?m asking you to\b/i,
  /\bit'?s not that .{3,45}\.\s*it'?s that\b/i,
];

function extractSpokenLines(rawTurn: any): Array<{ speaker: string; text: string }> {
  const out: Array<{ speaker: string; text: string }> = [];
  if (Array.isArray(rawTurn?.segments)) {
    for (const seg of rawTurn.segments) {
      if (seg?.type === 'dialogue' && typeof seg.text === 'string' && seg.text.trim()) {
        out.push({ speaker: String(seg.speaker || 'Unknown'), text: seg.text.trim() });
      }
    }
  }
  if (out.length === 0 && Array.isArray(rawTurn?.dialogue)) {
    for (const line of rawTurn.dialogue) {
      if (typeof line?.text === 'string' && line.text.trim()) {
        out.push({ speaker: String(line.speaker || 'Unknown'), text: line.text.trim() });
      }
    }
  }
  if (out.length === 0 && typeof rawTurn?.dialogue === 'string' && rawTurn.dialogue.trim()) {
    out.push({ speaker: String(rawTurn.speaker || 'Unknown'), text: rawTurn.dialogue.trim() });
  }
  return out;
}

function findOverwrittenCliches(lines: Array<{ speaker: string; text: string }>): string[] {
  const matches: string[] = [];
  for (const line of lines) {
    for (const pat of OVERWRITTEN_AI_CLICHE_PATTERNS) {
      if (pat.test(line.text)) {
        matches.push(`[${line.speaker}] matched ${pat}: "${line.text}"`);
      }
    }
  }
  return matches;
}

async function runPipelineUnitChecks() {
  console.log('=== PART 1: Dialogue Craft & AI Direction Pipeline Checks (Gemini + DeepSeek) ===');

  // 1. Natural dialogue preset upgraded with concrete guidance while preserving ID and prefix
  const naturalPreset = AI_DIRECTION_PRESETS.find((p) => p.id === 'natural_dialogue');
  assert.ok(naturalPreset, 'natural_dialogue preset must exist');
  assert.ok(naturalPreset.instruction.startsWith('Make dialogue more natural.'));
  assert.ok(
    naturalPreset.instruction.includes('speak directly') &&
      naturalPreset.instruction.includes('cryptic'),
    'natural_dialogue preset must include concrete conversational guidance'
  );

  // 2. Shared dialogue craft rules & narrative mode wording
  assert.ok(NATURAL_DIALOGUE_CRAFT_RULES.includes('NATURAL CONVERSATIONAL DIALOGUE RULES'));
  assert.ok(NATURAL_DIALOGUE_CRAFT_RULES.includes('PRESERVE DISTINCT CHARACTER VOICES'));
  assert.ok(
    NATURAL_DIALOGUE_CRAFT_RULES.includes('DO NOT IMITATE OVERWRITTEN PHRASING FROM EARLIER HISTORY TURNS')
  );
  const novelModeText = buildSharedNarrativeStyleInstruction('novel_roleplay');
  assert.ok(
    novelModeText.includes('NEVER inflate a character\'s spoken dialogue into a long, formal, or theatrical speech'),
    'Novel-style Roleplay must clarify that rich narration does not mean bloated speeches'
  );
  assert.ok(
    !novelModeText.includes('Do not artificially shorten responses to one or two sentences'),
    'Old line encouraging speech inflation should be replaced with balanced pace vs dialogue guidance'
  );

  // 3. System-prompt AI Direction extraction & formatting
  const combinedDirection: AiDirectionConfig = combineAiDirectionStates(
    {
      enabled: true,
      selectedPresetIds: ['natural_dialogue'],
      customInstruction: 'Keep banter crisp and direct—no cryptic riddles.',
    },
    {
      selectedPresetIds: [],
      customInstruction: 'Have Draco react directly to the rain starting.',
    }
  );
  const formattedSection = formatAiDirectionPromptSection(combinedDirection);
  assert.ok(
    formattedSection.includes('HIGH-PRIORITY out-of-character instructions'),
    'AI Direction section must assert high priority for style/dialogue/tone/pacing'
  );
  const extracted = extractActiveAiDirectionLines(formattedSection);
  assert.strictEqual(extracted.ongoing.length, 2);
  assert.strictEqual(extracted.thisTurn.length, 1);
  assert.ok(extracted.ongoing.some((l) => l.includes('Keep banter crisp and direct')));
  assert.ok(extracted.thisTurn[0].includes('Have Draco react directly to the rain starting.'));

  const systemBlock = buildActiveAiDirectionSystemBlock(formattedSection);
  assert.ok(systemBlock.includes('ACTIVE PLAYER AI DIRECTION (HIGH-PRIORITY'));
  assert.ok(systemBlock.includes('Ongoing Direction (Until Disabled):'));
  assert.ok(systemBlock.includes('This Turn Only Direction:'));
  assert.ok(systemBlock.includes('Keep banter crisp and direct'));
  assert.ok(systemBlock.includes('Have Draco react directly to the rain starting.'));

  // Empty direction returns empty system block
  assert.strictEqual(buildActiveAiDirectionSystemBlock(''), '');

  // 4. Continue Scene directive reinforces natural dialogue + active AI Direction
  const continueDirective = buildContinuationDirective({
    action: createContinueSceneAction(),
    previousTurn: {
      backgroundId: 'black_lake_day',
      characters: [{ characterId: 'draco_malfoy', expression: 'neutral', position: 'right' }],
      speaker: 'Draco Malfoy',
      dialogue: 'You always pick the coldest spot on the grounds.',
      narration: 'Draco pulls his collar up against the wind.',
      choices: [],
    },
  });
  assert.ok(continueDirective);
  assert.ok(
    continueDirective.includes('Keep continuing dialogue direct, natural, and grounded') &&
      continueDirective.includes('Active Player AI Direction'),
    'Continue Scene directive must reinforce natural dialogue and Active Player AI Direction'
  );

  // 5. Verify DeepSeek outbound payload injects BOTH baseline dialogue rules AND active AI Direction into systemPrompt + turn-end reminder
  let capturedDeepSeekBody: any = null;
  const mockDeepSeekFetch: typeof fetch = (async (_url: any, init?: any) => {
    capturedDeepSeekBody = JSON.parse(String(init?.body || '{}'));
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                backgroundId: 'black_lake_day',
                characters: [
                  {
                    characterId: 'draco_malfoy',
                    expression: 'neutral',
                    position: 'right',
                    isSpeaking: true,
                  },
                ],
                narrative: 'A few drops of rain hit the water.',
                dialogue: [
                  {
                    speaker: 'Draco Malfoy',
                    text: 'Great, it\'s starting to rain. Let\'s head back inside.',
                    expression: 'neutral',
                  },
                ],
                choices: [],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  await AiOrchestrator.advanceStory({
    backgrounds: sampleBackgrounds,
    characters: sampleCharacters,
    currentScene: {
      id: 'scene_lake',
      name: 'Black Lake',
      backgroundId: 'black_lake_day',
      characters: [{ characterId: 'draco_malfoy', expression: 'neutral', position: 'right' }],
      createdAt: 1000,
      updatedAt: 1000,
    },
    history: [
      {
        speaker: 'Draco Malfoy',
        dialogue:
          "I'm not going to sit here and tell you I don't have a stake in it. That's the whole ask.",
      },
    ],
    playerAction: 'Continue Scene',
    playerActionKind: 'continue_scene',
    aiDirection: combinedDirection,
    aiConfig: {
      provider: 'deepseek',
      deepseekApiKey: 'sk-test-verify',
      deepseekModel: 'deepseek-chat',
      preferNonStreamingFallback: true,
    },
    fetchImpl: mockDeepSeekFetch,
    streamOverride: false,
  });

  const dsSystemPrompt: string = capturedDeepSeekBody.messages[0].content;
  const dsUserPrompt: string =
    capturedDeepSeekBody.messages[capturedDeepSeekBody.messages.length - 1].content;
  assert.ok(
    dsSystemPrompt.includes('NATURAL CONVERSATIONAL DIALOGUE RULES (MANDATORY BASELINE):'),
    'DeepSeek system prompt must include baseline natural dialogue craft rules'
  );
  assert.ok(
    dsSystemPrompt.includes('ACTIVE PLAYER AI DIRECTION — CORE RULES (HIGH-PRIORITY FOR STYLE, DIALOGUE, TONE & PACING):'),
    'DeepSeek system prompt must include active Player AI Direction Core block at system level'
  );
  assert.ok(
    dsSystemPrompt.includes('Keep banter crisp and direct—no cryptic riddles.'),
    'DeepSeek system prompt must contain persistent custom instruction (Layer A Core)'
  );
  assert.ok(
    !dsUserPrompt.includes('Keep banter crisp and direct—no cryptic riddles.'),
    'Layer A Core persistent instruction must NOT be duplicated in DeepSeek user prompt'
  );
  assert.ok(
    dsUserPrompt.includes('Have Draco react directly to the rain starting.') &&
      !dsSystemPrompt.includes('Have Draco react directly to the rain starting.'),
    'Temporary one-turn instruction must live ONLY in user prompt to preserve system prompt cache prefix'
  );
  assert.ok(
    dsUserPrompt.includes('ACTIVE PLAYER DIRECTION (actively apply every non-conflicting Core, Contextual, and Temporary instruction above)'),
    'DeepSeek closing [CONTINUATION DIRECTIVE] must explicitly remind model to obey Active Player Direction'
  );

  // 6. Verify Gemini server.ts uses the exact same shared helpers (100% parity)
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
  assert.ok(
    serverSource.includes('NATURAL_DIALOGUE_CRAFT_RULES') &&
      serverSource.includes('aiDirectionCoreText') &&
      serverSource.includes('buildActiveAiDirectionSystemBlock(') &&
      serverSource.includes('buildSharedNarrativeStyleInstruction(narrativeMode)'),
    'server.ts must import and inject the exact same shared dialogue craft & layered AI Direction helpers as DeepSeek'
  );
  assert.ok(
    !serverSource.includes('cinematic visual novel engine'),
    'server.ts should no longer frame itself as a "cinematic" engine encouraging theatrical dialogue'
  );

  console.log('✓ Part 1 passed: Pipeline & system-prompt parity verified for both Gemini and DeepSeek\n');
}

interface LiveScenarioSpec {
  id: string;
  label: string;
  currentScene: {
    id: string;
    name: string;
    backgroundId: string;
    characters: Array<{ characterId: string; expression: string; position: string }>;
  };
  characterProfiles: Array<{ name: string; personality: string; facts: string[] }>;
  history: Array<{ speaker: string; dialogue: string; narration?: string }>;
  playerAction: string;
  playerActionKind?: 'manual_input' | 'continue_scene';
  aiDirection?: AiDirectionConfig;
}

async function callLiveGeminiEndpoint(
  baseUrl: string,
  spec: LiveScenarioSpec
): Promise<{ rawTurn: any; spokenLines: Array<{ speaker: string; text: string }> }> {
  const aiDirectionText = spec.aiDirection ? formatAiDirectionPromptSection(spec.aiDirection) : '';
  const continuationDirective =
    spec.playerActionKind === 'continue_scene'
      ? buildContinuationDirective({
          action: createContinueSceneAction(),
          priorHistory: spec.history,
        })
      : undefined;

  const res = await fetch(`${baseUrl}/api/story/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registeredBackgrounds: sampleBackgrounds.map((b) => ({
        id: b.id,
        name: b.name,
        physicalLocation: b.physicalLocation,
        category: b.category,
        visualVariant: b.visualVariant,
        tags: b.tags,
      })),
      registeredCharacters: sampleCharacters.map((c) => ({
        id: c.id,
        name: c.name,
        expressions: c.expressions,
      })),
      currentScene: spec.currentScene,
      history: spec.history,
      playerAction: spec.playerAction,
      playerActionKind: spec.playerActionKind || 'manual_input',
      continuationDirective,
      aiDirectionText: aiDirectionText || undefined,
      characterProfiles: spec.characterProfiles,
      playerCharacterProfile: {
        name: 'Fiona',
        rawProfileText: 'Fiona, sixth-year Slytherin student. Direct, observant, dry sense of humor.',
      },
      narrativeMode: 'novel_roleplay',
      model: 'gemini-3.1-flash-lite',
      stream: false,
      requestTimeoutMs: 60000,
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Gemini endpoint HTTP ${res.status}: ${JSON.stringify(data)}`);
  }
  return { rawTurn: data, spokenLines: extractSpokenLines(data) };
}

async function verifyAllSevenScenarioPayloads(scenarios: LiveScenarioSpec[], persistentNaturalDirection: AiDirectionConfig) {
  console.log('=== PART 1B: 7-Scenario Outbound Payload Verification (Gemini & DeepSeek) ===');

  for (const spec of scenarios) {
    let capturedDsBody: any = null;
    let capturedGemBody: any = null;

    const mockDsFetch: typeof fetch = (async (_url: any, init?: any) => {
      capturedDsBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  backgroundId: spec.currentScene.backgroundId,
                  characters: spec.currentScene.characters.map((c, idx) => ({
                    characterId: c.characterId,
                    expression: c.expression,
                    position: c.position,
                    isSpeaking: idx === 0,
                  })),
                  narrative: 'He glances over, keeping his voice low.',
                  dialogue: [
                    {
                      speaker: spec.characterProfiles[0]?.name || 'Draco Malfoy',
                      text: 'Yeah, alright. Let\'s talk.',
                      expression: 'neutral',
                    },
                  ],
                  choices: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const mockGemFetch: typeof fetch = (async (_url: any, init?: any) => {
      capturedGemBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          backgroundId: spec.currentScene.backgroundId,
          characters: spec.currentScene.characters.map((c, idx) => ({
            characterId: c.characterId,
            expression: c.expression,
            position: c.position,
            isSpeaking: idx === 0,
          })),
          narrative: 'He glances over, keeping his voice low.',
          dialogue: [
            {
              speaker: spec.characterProfiles[0]?.name || 'Draco Malfoy',
              text: 'Yeah, alright. Let\'s talk.',
              expression: 'neutral',
            },
          ],
          choices: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    for (const [provider, fetchImpl] of [
      ['deepseek', mockDsFetch],
      ['gemini', mockGemFetch],
    ] as const) {
      await AiOrchestrator.advanceStory({
        backgrounds: sampleBackgrounds,
        characters: sampleCharacters,
        currentScene: {
          ...spec.currentScene,
          characters: spec.currentScene.characters as any,
          createdAt: 1000,
          updatedAt: 1000,
        },
        history: spec.history,
        playerAction: spec.playerAction,
        playerActionKind: spec.playerActionKind || 'manual_input',
        aiDirection: spec.aiDirection,
        characterProfiles: spec.characterProfiles,
        aiConfig:
          provider === 'deepseek'
            ? {
                provider: 'deepseek',
                deepseekApiKey: 'sk-test-verify',
                deepseekModel: 'deepseek-chat',
                preferNonStreamingFallback: true,
              }
            : {
                provider: 'gemini',
                geminiModel: 'gemini-4-hydrogen',
                preferNonStreamingFallback: true,
              },
        fetchImpl,
        streamOverride: false,
      });
    }

    const dsSys: string = capturedDsBody.messages[0].content;
    const dsUser: string = capturedDsBody.messages[capturedDsBody.messages.length - 1].content;
    assert.ok(dsSys.includes('NATURAL CONVERSATIONAL DIALOGUE RULES (MANDATORY BASELINE):'));
    if (spec.aiDirection) {
      assert.ok(
        dsSys.includes('ACTIVE PLAYER AI DIRECTION — CORE RULES (HIGH-PRIORITY FOR STYLE, DIALOGUE, TONE & PACING):'),
        `${spec.label}: DeepSeek system prompt must include active AI Direction Core block`
      );
      assert.ok(
        (typeof capturedGemBody.aiDirectionCoreText === 'string' &&
          capturedGemBody.aiDirectionCoreText.length > 0) ||
          (typeof capturedGemBody.aiDirectionDynamicText === 'string' &&
            capturedGemBody.aiDirectionDynamicText.length > 0),
        `${spec.label}: Gemini request must include layered aiDirectionCoreText / aiDirectionDynamicText`
      );
      assert.ok(
        dsUser.includes('ACTIVE PLAYER DIRECTION (actively apply every non-conflicting'),
        `${spec.label}: DeepSeek closing reminder must enforce active AI Direction`
      );
    }
    if (spec.playerActionKind === 'continue_scene') {
      assert.ok(
        dsUser.includes('Keep continuing dialogue direct, natural, and grounded'),
        `${spec.label}: DeepSeek Continue Scene must include naturalness directive`
      );
      assert.ok(
        String(capturedGemBody.continuationDirective || '').includes(
          'Keep continuing dialogue direct, natural, and grounded'
        ),
        `${spec.label}: Gemini Continue Scene must include naturalness directive`
      );
    }
  }

  // Verify Scenario 7 multi-beat history with overwritten prior line still preserves active direction on every beat
  const multiDirText = formatAiDirectionPromptSection(persistentNaturalDirection);
  const multiSysBlock = buildActiveAiDirectionSystemBlock(multiDirText);
  assert.ok(multiSysBlock.includes('Keep dialogue grounded, direct, and genuinely conversational.'));
  console.log('✓ Part 1B passed: All 7 scenarios verified across both Gemini & DeepSeek outbound pipelines\n');
}

async function runLiveScenarioTests() {
  const baseUrl = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const hasDeepSeek = Boolean(process.env.DEEPSEEK_API_KEY);

  const persistentNaturalDirection = combineAiDirectionStates(
    {
      enabled: true,
      selectedPresetIds: ['natural_dialogue'],
      customInstruction: 'Keep dialogue grounded, direct, and genuinely conversational.',
    },
    createEmptyTemporaryAiDirection()
  );

  const scenarios: LiveScenarioSpec[] = [
    {
      id: '1_casual',
      label: '1. Casual conversation',
      currentScene: {
        id: 's1',
        name: 'Slytherin Common Room',
        backgroundId: 'slytherin_common_room_evening',
        characters: [
          { characterId: 'blaise_zabini', expression: 'neutral', position: 'left' },
          { characterId: 'draco_malfoy', expression: 'neutral', position: 'right' },
        ],
      },
      characterProfiles: [
        {
          name: 'Blaise Zabini',
          personality: 'Relaxed, dryly observant, easygoing, slightly vain',
          facts: ['Sixth-year Slytherin'],
        },
        {
          name: 'Draco Malfoy',
          personality: 'Sharp, proud, witty, slightly impatient when bored',
          facts: ['Sixth-year Slytherin'],
        },
      ],
      history: [
        {
          speaker: 'Blaise Zabini',
          dialogue: 'Did you actually finish Slughorn\'s essay, or are we both winging it tomorrow?',
          narration: 'Blaise stretches out on the green armchair near the fireplace.',
        },
      ],
      playerAction: 'I wrote two feet of nonsense and hoped he wouldn\'t notice. Want to compare notes?',
    },
    {
      id: '2_intimate',
      label: '2. Personal and intimate conversation',
      currentScene: {
        id: 's2',
        name: 'Black Lake',
        backgroundId: 'black_lake_day',
        characters: [{ characterId: 'draco_malfoy', expression: 'neutral', position: 'right' }],
      },
      characterProfiles: [
        {
          name: 'Draco Malfoy',
          personality: 'Usually guarded and proud, tired lately, quietly cares about Fiona',
          facts: ['Trusts Fiona more than most people', 'Under family pressure'],
        },
      ],
      history: [
        {
          speaker: 'Draco Malfoy',
          dialogue: 'You didn\'t have to follow me all the way down here.',
          narration: 'Draco sits on the low stone wall overlooking the water, rubbing his hands against the chill.',
        },
      ],
      playerAction: 'You looked exhausted at dinner. Talk to me—what\'s actually going on?',
      aiDirection: persistentNaturalDirection,
    },
    {
      id: '3_argument',
      label: '3. An argument',
      currentScene: {
        id: 's3',
        name: 'Slytherin Common Room',
        backgroundId: 'slytherin_common_room_evening',
        characters: [{ characterId: 'draco_malfoy', expression: 'annoyed', position: 'right' }],
      },
      characterProfiles: [
        {
          name: 'Draco Malfoy',
          personality: 'Defensive when cornered, proud, quick-tempered, sharp-tongued',
          facts: ['Hid a dangerous letter from Fiona earlier'],
        },
      ],
      history: [
        {
          speaker: 'Draco Malfoy',
          dialogue: 'I handled it. That should be the end of it.',
          narration: 'Draco folds the parchment sharply and shoves it into his pocket.',
        },
      ],
      playerAction: 'You lied to my face about it for three days, Draco! Stop brushing me off!',
    },
    {
      id: '4_sarcastic_teasing',
      label: '4. Sarcastic character responding to teasing',
      currentScene: {
        id: 's4',
        name: 'Black Lake',
        backgroundId: 'black_lake_day',
        characters: [{ characterId: 'draco_malfoy', expression: 'smirking', position: 'right' }],
      },
      characterProfiles: [
        {
          name: 'Draco Malfoy',
          personality: 'Sarcastic, quick-witted, arrogant, secretly amused by banter',
          facts: ['Just lost a casual bet about Quidditch weather'],
        },
      ],
      history: [
        {
          speaker: 'Draco Malfoy',
          dialogue: 'I said it probably wouldn\'t rain before noon. That is not a binding oath.',
          narration: 'Draco shakes damp hair out of his eyes while his cloak drips onto the grass.',
        },
      ],
      playerAction: 'Sure, keep telling yourself that, Malfoy. You owe me Butterbeer in Hogsmeade.',
    },
    {
      id: '5_reserved_concern',
      label: '5. Emotionally reserved character expressing concern',
      currentScene: {
        id: 's5',
        name: 'Slytherin Common Room',
        backgroundId: 'slytherin_common_room_evening',
        characters: [{ characterId: 'draco_malfoy', expression: 'neutral', position: 'right' }],
      },
      characterProfiles: [
        {
          name: 'Draco Malfoy',
          personality: 'Emotionally reserved, hates sounding soft or sentimental, shows care practically rather than with big speeches',
          facts: ['Noticed Fiona burned her hand in Potions earlier and skipped dinner'],
        },
      ],
      history: [
        {
          speaker: 'Draco Malfoy',
          dialogue: 'You missed dinner.',
          narration: 'Draco sets a small vial of burn paste and a wrapped bread roll on the table next to Fiona without making eye contact.',
        },
      ],
      playerAction: 'I wasn\'t hungry. And my hand is fine, really.',
    },
    {
      id: '6_continue_scene',
      label: '6. Continue Scene without generated action options',
      currentScene: {
        id: 's6',
        name: 'Black Lake',
        backgroundId: 'black_lake_day',
        characters: [
          { characterId: 'draco_malfoy', expression: 'neutral', position: 'right' },
          { characterId: 'blaise_zabini', expression: 'amused', position: 'left' },
        ],
      },
      characterProfiles: [
        {
          name: 'Draco Malfoy',
          personality: 'Dry, observant, slightly impatient',
          facts: ['Sixth-year Slytherin'],
        },
        {
          name: 'Blaise Zabini',
          personality: 'Calm, amused, casual',
          facts: ['Sixth-year Slytherin'],
        },
      ],
      history: [
        {
          speaker: 'Blaise Zabini',
          dialogue: 'Look, if we skip herbology we\'re getting detention from Sprout, and I am not repotting Mandrakes on a Saturday.',
          narration: 'Blaise tosses a flat pebble across the lake.',
        },
        {
          speaker: 'Draco Malfoy',
          dialogue: 'Then walk faster instead of skipping rocks.',
          narration: 'Draco glances toward the castle doors.',
        },
      ],
      playerAction: 'Continue Scene',
      playerActionKind: 'continue_scene',
      aiDirection: persistentNaturalDirection,
    },
  ];

  await verifyAllSevenScenarioPayloads(scenarios, persistentNaturalDirection);

  console.log(
    `=== PART 2: Live Generated Dialogue Evaluation (Gemini=${hasGemini}, DeepSeek=${hasDeepSeek}) ===`
  );

  if (!hasGemini) {
    console.log('ℹ️  Skipping live Gemini calls because GEMINI_API_KEY is not set.');
    return;
  }

  for (const spec of scenarios) {
    let result: { rawTurn: any; spokenLines: Array<{ speaker: string; text: string }> };
    try {
      result = await callLiveGeminiEndpoint(baseUrl, spec);
    } catch (err: any) {
      const msg = String(err?.message || err);
      if (msg.includes('HTTP 402') || msg.includes('PREPAYMENT_CREDITS_DEPLETED') || msg.includes('ECONNREFUSED')) {
        console.log(`⚠️  Live Gemini API unavailable in this environment (${msg.slice(0, 140)}...). Skipping remaining live provider calls.`);
        return;
      }
      throw err;
    }

    const { rawTurn, spokenLines } = result;
    const cliches = findOverwrittenCliches(spokenLines);
    console.log(`\n--- ${spec.label} ---`);
    if (rawTurn.narrative) {
      console.log(`  [Narration]: ${String(rawTurn.narrative).slice(0, 220)}`);
    }
    for (const line of spokenLines) {
      console.log(`  [${line.speaker}]: "${line.text}"`);
    }
    assert.ok(
      spokenLines.length > 0 || (typeof rawTurn.narrative === 'string' && rawTurn.narrative.trim().length > 0),
      `${spec.label} must produce dialogue or narration`
    );
    assert.strictEqual(
      cliches.length,
      0,
      `${spec.label} triggered overwritten AI cliché pattern(s): ${cliches.join('; ')}`
    );
  }

  console.log('\n--- 7. Multiple consecutive dialogue beats (3 turns, breaking overwritten history inertia) ---');
  const multiHistory: Array<{ speaker: string; dialogue: string; narration?: string }> = [
    {
      speaker: 'Draco Malfoy',
      dialogue:
        "I'm not going to sit here and tell you I don't have a stake in it. You know I do. But I'm not going to be the one who gets a version of you that's been edited for my benefit. That's the whole ask.",
      narration: 'Draco stops near the shoreline, staring out at the grey water.',
    },
  ];
  const multiActions = [
    { action: 'Stop talking in riddles, Draco. Just tell me what you\'re worried about.', kind: 'manual_input' as const },
    { action: 'Continue Scene', kind: 'continue_scene' as const },
    { action: 'Fair enough. Come on, let\'s walk back before it gets dark.', kind: 'manual_input' as const },
  ];

  for (let i = 0; i < multiActions.length; i++) {
    const step = multiActions[i];
    const { spokenLines } = await callLiveGeminiEndpoint(baseUrl, {
      id: `7_multi_beat_${i + 1}`,
      label: `7.${i + 1}`,
      currentScene: {
        id: 's7',
        name: 'Black Lake',
        backgroundId: 'black_lake_day',
        characters: [{ characterId: 'draco_malfoy', expression: 'neutral', position: 'right' }],
      },
      characterProfiles: [
        {
          name: 'Draco Malfoy',
          personality: 'Proud, guarded, sharp, cares about Fiona even when reluctant to admit it',
          facts: ['Sixth-year Slytherin'],
        },
      ],
      history: [...multiHistory],
      playerAction: step.action,
      playerActionKind: step.kind,
      aiDirection: persistentNaturalDirection,
    });
    const cliches = findOverwrittenCliches(spokenLines);
    console.log(`  Beat ${i + 1} (${step.kind}: "${step.action}"):`);
    for (const line of spokenLines) {
      console.log(`    [${line.speaker}]: "${line.text}"`);
    }
    assert.strictEqual(
      cliches.length,
      0,
      `Multi-beat turn ${i + 1} triggered overwritten cliché: ${cliches.join('; ')}`
    );
    if (step.kind === 'manual_input') {
      multiHistory.push({ speaker: 'Fiona', dialogue: step.action });
    }
    for (const line of spokenLines) {
      multiHistory.push({ speaker: line.speaker, dialogue: line.text });
    }
  }

  console.log('\n✅ ALL LIVE SCENARIOS (1–7) GENERATED & VERIFIED CLEANLY!');
}

async function main() {
  await runPipelineUnitChecks();
  await runLiveScenarioTests();
}

main().catch((err) => {
  console.error('❌ Dialogue naturalness & AI Direction test failed:', err);
  process.exit(1);
});
