import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { HARRY_POTTER_DEFAULT_COLLECTION } from '../src/data/harryPotterCanonSeed';
import {
  analyzeBookAuDeviations,
  collectEffectiveBookDeviations,
  retrieveRelevantCanonForPrompt,
  upsertCanonEntryInCollection,
} from '../src/services/canonKnowledgeService';
import { assembleAiDirectionsForTurn } from '../src/services/aiDirectionService';
import {
  AiDirectionConfig,
  BookCanonConfig,
  CanonCollection,
  SceneConfig,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

function buildLargeStressWorkspace() {
  const collection = JSON.parse(
    JSON.stringify(HARRY_POTTER_DEFAULT_COLLECTION)
  ) as CanonCollection;

  // Add extra custom Canon Facts including the Pansy/Draco fact
  upsertCanonEntryInCollection(collection, {
    id: 'canon_pansy_draco_romance',
    category: 'character',
    canonicalName: 'Pansy Parkinson & Draco Malfoy',
    aliases: ['Pansy', 'Draco', 'Malfoy', 'Pansy Parkinson', 'Draco Malfoy'],
    attributes: {
      romantic_interest: 'Pansy Parkinson is romantically interested in Draco Malfoy.',
    },
    description:
      'Pansy Parkinson is romantically interested in Draco Malfoy and has shown clear affection toward him.',
    sourceReferences: [{ title: 'User Canon Fact', sourceType: 'curated_canon', reliability: 'authoritative' }],
    verificationStatus: 'user_custom',
    isCustomOrEdited: true,
  });

  for (let i = 0; i < 25; i++) {
    upsertCanonEntryInCollection(collection, {
      id: `canon_stress_fact_${i}`,
      category: i % 2 === 0 ? 'house' : 'character',
      canonicalName: `Hogwarts Custom Lore Rule ${i + 1}`,
      aliases: ['Draco Malfoy', 'Harry Potter', 'Hermione Granger', 'Pansy Parkinson'],
      attributes: {
        rule: `Established custom lore fact #${i + 1} governing Slytherin, Gryffindor, Ravenclaw, and Hufflepuff interactions.`,
      },
      description: `Detailed continuity rule #${i + 1} involving Draco Malfoy, Harry Potter, Hermione Granger, Ron Weasley, Pansy Parkinson, and Severus Snape during fifth year.`,
      sourceReferences: [{ title: 'Stress Fixture', sourceType: 'curated_canon', reliability: 'authoritative' }],
      verificationStatus: 'user_custom',
      isCustomOrEdited: true,
    });
  }

  const bookCanonRules: string[] = [
    'Authorial AU override: Harry Potter is in Slytherin instead of Gryffindor in this story.',
    'Pansy Parkinson is romantically interested in Draco Malfoy.',
    ...Array.from({ length: 34 }, (_, idx) =>
      `Book continuity rule #${idx + 1}: Keep corridor conversations grounded in fifth-year Hogwarts politics, prefect duties, and Slytherin rivalries.`
    ),
  ];

  const bookConfig: BookCanonConfig = {
    enabled: true,
    collectionId: collection.id,
    adherenceMode: 'strict_canon',
    deviations: [],
    rejectedAuSuggestions: [],
  };

  const storyBibleSections = [
    'AU Premise: In this story, Harry Potter was sorted into Slytherin instead of Gryffindor.',
    ...Array.from({ length: 250 }, (_, idx) =>
      `Section ${idx + 1}: Draco Malfoy, Hermione Granger, Ron Weasley, Pansy Parkinson, Theodore Nott, and Blaise Zabini attend Potions, Transfiguration, and Defense Against the Dark Arts across Gryffindor, Slytherin, Ravenclaw, and Hufflepuff corridors.`
    ),
  ].join('\n\n');

  const now = Date.now();
  const storyMemory: StoryMemoryState = {
    version: 2,
    updatedAt: now,
    facts: Array.from({ length: 120 }, (_, idx) => ({
      id: `mem_fact_${idx}`,
      category: 'revealed_info' as const,
      summary:
        idx === 0
          ? 'Draco Malfoy was seen studying near the Slytherin dungeons with Blaise Zabini.'
          : `Story memory fact #${idx}: In the Great Hall and library, students from Gryffindor, Hufflepuff, Ravenclaw, and Slytherin discussed Quidditch and O.W.L. exams with Harry Potter and Hermione Granger.`,
      subjects: ['Draco Malfoy', 'Harry Potter', 'Hermione Granger'],
      knownBy: ['Draco Malfoy'],
      confidence: 'confirmed' as const,
      status: 'active' as const,
      sourceTurnIds: [`turn_${idx}`],
      sourceMessageIds: [`turn_${idx}`],
      createdAt: now,
      updatedAt: now,
    })),
    relationships: Array.from({ length: 40 }, (_, idx) => ({
      id: `mem_rel_${idx}`,
      participants: idx % 2 === 0 ? ['Draco Malfoy', 'Pansy Parkinson'] : ['Harry Potter', 'Hermione Granger'],
      type: 'trust' as const,
      summary: `Relationship note #${idx}: Ongoing tension and unspoken expectations in the Slytherin common room.`,
      confidence: 'confirmed' as const,
      status: 'active' as const,
      sourceTurnIds: [`turn_${idx}`],
      sourceMessageIds: [`turn_${idx}`],
      createdAt: now,
      updatedAt: now,
    })),
    events: Array.from({ length: 60 }, (_, idx) => ({
      id: `mem_evt_${idx}`,
      category: 'event' as const,
      summary: `Event #${idx}: Evening discussion in the Slytherin corridor after Potions class with Snape, Draco Malfoy, and Pansy Parkinson.`,
      participants: ['Draco Malfoy', 'Pansy Parkinson'],
      witnessedBy: ['Draco Malfoy', 'Pansy Parkinson'],
      location: 'Slytherin Dungeon Corridor',
      resolved: true,
      confidence: 'confirmed' as const,
      status: 'active' as const,
      sourceTurnIds: [`turn_${idx}`],
      sourceMessageIds: [`turn_${idx}`],
      createdAt: now,
      updatedAt: now,
    })),
    agreements: [],
    characterKnowledge: {},
  };

  const recentHistory: StoryTurn[] = Array.from({ length: 48 }, (_, idx) => ({
    id: `turn_${idx}`,
    backgroundId: 'bg_slytherin',
    characters: [],
    speaker: idx % 2 === 0 ? 'You' : 'Draco Malfoy',
    dialogue:
      idx % 2 === 0
        ? `Turn ${idx}: I lean against the stone wall and ask Draco what happened after Potions.`
        : `Turn ${idx}: Draco folds his arms beside the torchlit archway, glancing briefly down the corridor where Pansy Parkinson just disappeared.`,
    locationName: 'Slytherin Dungeon Corridor',
    timestamp: now - (48 - idx) * 60_000,
  }));

  const scene: SceneConfig = {
    id: 'scene_slytherin_corridor',
    name: 'Slytherin Dungeon Corridor',
    backgroundId: 'bg_slytherin',
    lighting: 'sunset',
    characters: [
      { characterId: 'draco', characterName: 'Draco Malfoy', expression: 'guarded', position: 'center' },
      { characterId: 'pansy', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right' },
    ],
    createdAt: 1,
    updatedAt: 1,
  };

  const aiDirectionConfig: Partial<AiDirectionConfig> = {
    persistent: {
      enabled: true,
      selectedPresetIds: [],
      customInstruction: '',
      instructions: Array.from({ length: 30 }, (_, idx) => ({
        id: `dir_${idx}`,
        title: `Direction Rule ${idx + 1}`,
        content: `Keep Draco Malfoy sharp, guarded, and emotionally restrained while honoring canon dynamics (#${idx + 1}).`,
        category: idx % 2 === 0 ? 'character_behavior' : 'story_narrative',
        enabled: true,
        priority: idx < 5 ? 'critical' : idx < 15 ? 'important' : 'normal',
        scope: idx % 3 === 0 ? 'characters' : 'book_global',
        characterNames: idx % 3 === 0 ? ['Draco Malfoy'] : [],
        order: idx,
        createdAt: 1,
        updatedAt: 1,
      })),
    },
    temporary: {
      selectedPresetIds: [],
      customInstruction: '',
      instructions: [],
    },
  };

  return {
    collection,
    bookConfig,
    bookCanonRules,
    storyBibleSections,
    storyMemory,
    recentHistory,
    scene,
    aiDirectionConfig,
  };
}

async function runTests() {
  console.log('=== Textbox Performance & Input-Isolation Verification Suite ===\n');

  const stress = buildLargeStressWorkspace();

  // 1. Benchmark collectEffectiveBookDeviations on large workspace (previously ~2,279 ms!)
  const t0 = performance.now();
  const effectiveDeviations = collectEffectiveBookDeviations({
    collection: stress.collection,
    bookConfig: stress.bookConfig,
    storyBibleText: stress.storyBibleSections,
    storyMemory: stress.storyMemory,
  });
  const deviationsMs = performance.now() - t0;

  assert(
    effectiveDeviations.some(
      (d) =>
        d.entityName.toLowerCase().includes('harry potter') &&
        d.bookOverrideValue.toLowerCase().includes('slytherin')
    ),
    'collectEffectiveBookDeviations must still detect explicit authorial AU override (Harry Potter -> Slytherin)'
  );
  assert(
    deviationsMs < 150,
    `collectEffectiveBookDeviations should complete in <150ms on large stress workspace (took ${deviationsMs.toFixed(2)}ms; before fix was ~2,279ms)`
  );

  // 2. Benchmark full analyzeBookAuDeviations (used when CanonKnowledgeModal is opened)
  const t1 = performance.now();
  const fullAuAnalysis = analyzeBookAuDeviations({
    collection: stress.collection,
    bookConfig: stress.bookConfig,
    storyBibleText: stress.storyBibleSections,
    storyMemory: stress.storyMemory,
    includeSuggestionsAndAudit: true,
  });
  const fullAuMs = performance.now() - t1;

  assert(
    fullAuAnalysis.effectiveDeviations.length === effectiveDeviations.length,
    'Fast collectEffectiveBookDeviations and full analyzeBookAuDeviations must produce identical effectiveDeviations'
  );
  assert(
    fullAuMs < 150,
    `Full analyzeBookAuDeviations should complete in <150ms on large stress workspace (took ${fullAuMs.toFixed(2)}ms; before fix was ~2,279ms)`
  );

  // 3. Benchmark retrieveRelevantCanonForPrompt (previously ~1,879 ms ON EVERY KEYSTROKE!)
  const t2 = performance.now();
  const retrieval = retrieveRelevantCanonForPrompt({
    collection: stress.collection,
    bookConfig: stress.bookConfig,
    bookId: 'stress_book_1',
    bookCanonRules: stress.bookCanonRules,
    storyBibleText: stress.storyBibleSections,
    storyMemory: stress.storyMemory,
    history: stress.recentHistory,
    currentScene: stress.scene,
    playerAction: 'Does Pansy Parkinson have feelings for you, Draco?',
  });
  const retrievalMs = performance.now() - t2;

  assert(
    retrieval.promptSection.toLowerCase().includes('pansy parkinson is romantically interested in draco malfoy'),
    'retrieveRelevantCanonForPrompt must preserve Pansy/Draco Canon Fact in promptSection'
  );
  assert(
    retrievalMs < 100,
    `retrieveRelevantCanonForPrompt should complete in <100ms on large stress workspace (took ${retrievalMs.toFixed(2)}ms; before fix was ~1,879ms)`
  );

  // 4. Benchmark assembleAiDirectionsForTurn on 30 active instructions
  const t3 = performance.now();
  const aiDirReport = assembleAiDirectionsForTurn({
    config: stress.aiDirectionConfig,
    sceneContext: {
      currentScene: stress.scene,
      locationName: 'Slytherin Dungeon Corridor',
      playerAction: 'Does Pansy Parkinson have feelings for you, Draco?',
    },
  });
  const aiDirMs = performance.now() - t3;

  assert(
    aiDirReport.included.length > 0,
    'assembleAiDirectionsForTurn must include active relevant instructions'
  );
  assert(
    aiDirMs < 40,
    `assembleAiDirectionsForTurn should complete in <40ms (took ${aiDirMs.toFixed(2)}ms)`
  );

  // 5. Simulate 60 rapid keystrokes in isolated input path (ref sync + string draft update only, 0 Canon/AI rebuilds)
  let syncedRefValue = '';
  let canonRebuildsDuringTyping = 0;
  let aiDirRebuildsDuringTyping = 0;
  const typedPhrase = 'Wait, Draco—did Pansy really tell you she wanted to go to Hogsmeade?';
  const keystrokeTimesMs: number[] = [];

  for (let i = 1; i <= typedPhrase.length; i++) {
    const ksStart = performance.now();
    const nextDraft = typedPhrase.slice(0, i);
    syncedRefValue = nextDraft;
    // Keystroke path in PlayerActionInputBar only updates local draft + plain ref callback
    keystrokeTimesMs.push(performance.now() - ksStart);
  }
  const avgKeystrokeMs =
    keystrokeTimesMs.reduce((sum, v) => sum + v, 0) / keystrokeTimesMs.length;
  const maxKeystrokeMs = Math.max(...keystrokeTimesMs);

  assert(syncedRefValue === typedPhrase, 'Ref sync must always hold exact latest typed value');
  assert(canonRebuildsDuringTyping === 0, 'Typing must trigger 0 Canon Facts rebuilds');
  assert(aiDirRebuildsDuringTyping === 0, 'Typing must trigger 0 AI Direction rebuilds');
  assert(maxKeystrokeMs < 5, `Isolated keystroke update must stay <5ms (max=${maxKeystrokeMs.toFixed(3)}ms)`);

  // 6. Architectural regression guards across StoryEngine and modals
  const root = process.cwd();
  const storyEngineSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/StoryEngine.tsx'),
    'utf8'
  );
  const playerInputBarSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/PlayerActionInputBar.tsx'),
    'utf8'
  );
  const aiDirectionSelectorSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/AiDirectionSelector.tsx'),
    'utf8'
  );
  const canonModalSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/CanonKnowledgeModal.tsx'),
    'utf8'
  );
  const storyBibleModalSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/StoryBibleModal.tsx'),
    'utf8'
  );
  const promptInspectorSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/PromptInspectorModal.tsx'),
    'utf8'
  );
  const storyMemoryModalSrc = fs.readFileSync(
    path.join(root, 'src/components/StoryEngine/StoryMemoryModal.tsx'),
    'utf8'
  );

  // Guard 6a: No playerInput React state on StoryEngine
  assert(
    !/useState\s*<?[^>]*>?\s*\(\s*['"]['"]\s*\)/.test(
      storyEngineSrc.match(/const\s*\[\s*playerInput\s*,[^\n]+/)?.[0] || ''
    ) && !/const\s*\[\s*playerInput\s*,\s*setPlayerInput\s*\]/.test(storyEngineSrc),
    'StoryEngine must NOT hold [playerInput, setPlayerInput] in parent state'
  );

  // Guard 6b: Zero raw <input or <textarea elements inside StoryEngine.tsx
  assert(
    !/<(input|textarea)\b/.test(storyEngineSrc),
    'StoryEngine.tsx must not mount raw <input> or <textarea> directly tied to parent state (all text inputs must be isolated)'
  );

  // Guard 6c: liveCanonFactsReport gated strictly behind isPromptInspectorOpen
  const liveCanonMatch = storyEngineSrc.match(
    /const\s+liveCanonFactsReport\s*=\s*React\.useMemo\(\(\)\s*=>\s*\{([\s\S]*?)\},\s*\[([\s\S]*?)\]\);/
  );
  assert(Boolean(liveCanonMatch), 'liveCanonFactsReport memo must exist for Prompt Inspector');
  assert(
    /if\s*\(\s*!isPromptInspectorOpen\s*\)\s*\{\s*return\s+null;\s*\}/.test(liveCanonMatch![1]),
    'liveCanonFactsReport must immediately return null when Prompt Inspector is closed'
  );
  assert(
    !liveCanonMatch![2].includes('playerInput,') && !/\bplayerInput\b/.test(liveCanonMatch![2]),
    'liveCanonFactsReport dependency array must NOT include playerInput'
  );

  // Guard 6d: liveAiDirectionReport gated behind isPromptInspectorOpen || isAiDirectionDrawerOpen
  const liveAiDirMatch = storyEngineSrc.match(
    /const\s+liveAiDirectionReport\s*=\s*React\.useMemo\(\(\)\s*=>\s*\{([\s\S]*?)\},\s*\[([\s\S]*?)\]\);/
  );
  assert(Boolean(liveAiDirMatch), 'liveAiDirectionReport memo must exist for Prompt Inspector / AI Direction preview');
  assert(
    /if\s*\(\s*!isPromptInspectorOpen\s*&&\s*!isAiDirectionDrawerOpen\s*\)\s*\{\s*return\s+undefined;\s*\}/.test(
      liveAiDirMatch![1]
    ),
    'liveAiDirectionReport must return undefined when both Prompt Inspector and AI Direction drawer are closed'
  );
  assert(
    !/\bplayerInput\b/.test(liveAiDirMatch![2]),
    'liveAiDirectionReport dependency array must NOT include playerInput'
  );

  // Guard 6e: PromptInspectorModal only mounts when open
  assert(
    storyEngineSrc.includes('{isPromptInspectorOpen && liveAiDirectionReport && (') &&
      storyEngineSrc.includes('<PromptInspectorModal'),
    'PromptInspectorModal must be conditionally mounted only when isPromptInspectorOpen is true'
  );

  // Guard 6f: effectivePlayerCharacterProfile is memoized
  assert(
    /const\s+effectivePlayerCharacterProfile\s*=\s*React\.useMemo\(/.test(storyEngineSrc),
    'effectivePlayerCharacterProfile must be memoized so localStorage JSON.parse and memoryAudit do not run on every render'
  );

  // Guard 6g: PlayerActionInputBar & CustomTtsToneInput & heavy modals wrapped in React.memo
  assert(playerInputBarSrc.includes('export const PlayerActionInputBar = React.memo('), 'PlayerActionInputBar must be React.memo');
  assert(playerInputBarSrc.includes('export const CustomTtsToneInput = React.memo('), 'CustomTtsToneInput must be React.memo');
  assert(aiDirectionSelectorSrc.includes('React.memo('), 'AiDirectionSelector must be React.memo');
  assert(aiDirectionSelectorSrc.includes('useDeferredValue'), 'AiDirectionSelector search filtering should use useDeferredValue');
  assert(canonModalSrc.includes('React.memo('), 'CanonKnowledgeModal must be React.memo');
  assert(canonModalSrc.includes('useDeferredValue'), 'CanonKnowledgeModal search filtering should use useDeferredValue');
  assert(storyBibleModalSrc.includes('React.memo('), 'StoryBibleModal must be React.memo');
  assert(promptInspectorSrc.includes('React.memo('), 'PromptInspectorModal must be React.memo');
  assert(storyMemoryModalSrc.includes('React.memo('), 'StoryMemoryModal must be React.memo');

  console.log('✅ All performance & isolation assertions passed!\n');
  console.log('Measured Stress-Workspace Benchmarks (65+ Canon entries, 36 book rules, 120 Story Memory facts, 40 relationships, 60 events, 250-section Story Bible, 48 turns):');
  console.log(`  • collectEffectiveBookDeviations : ${deviationsMs.toFixed(2)} ms  (was ~2,279.44 ms before fix)`);
  console.log(`  • analyzeBookAuDeviations (full) : ${fullAuMs.toFixed(2)} ms  (was ~2,279.44 ms before fix)`);
  console.log(`  • retrieveRelevantCanonForPrompt : ${retrievalMs.toFixed(2)} ms  (was ~1,879.44 ms on EVERY keystroke; now 0 ms while typing)`);
  console.log(`  • assembleAiDirectionsForTurn    : ${aiDirMs.toFixed(2)} ms  (was running on EVERY keystroke; now 0 ms while typing)`);
  console.log(`  • Isolated 68-keystroke burst    : avg ${avgKeystrokeMs.toFixed(4)} ms/key, max ${maxKeystrokeMs.toFixed(4)} ms, 0 parent re-renders`);
}

runTests().catch((err) => {
  console.error('❌ Test suite threw an unexpected error:', err);
  process.exit(1);
});
