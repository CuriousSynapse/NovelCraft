import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  buildPendingHistoryWithPlayerAction,
  executeStoryProgression,
  validateGeneratedTurn,
} from '../src/services/storyProgressionController';
import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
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

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    console.error(`❌ Assertion Failed: ${message}\n   Expected: ${JSON.stringify(expected)}\n   Actual:   ${JSON.stringify(actual)}`);
    process.exit(1);
  }
}

console.log('--- Running Narrative vs. Dialogue Classification Acceptance Tests (10 Cases + Regressions) ---\n');

const testBackgrounds: BackgroundAsset[] = [
  {
    id: 'corridor',
    name: 'Hogwarts Corridor',
    blobId: 'blob_bg_corridor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    tags: ['castle', 'corridor'],
    updatedAt: Date.now(),
  },
];

const testCharacters: CharacterAsset[] = [
  {
    id: 'blaise',
    name: 'Blaise Zabini',
    aliases: ['Blaise', 'Zabini'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b_bz_n', mimeType: 'image/png', updatedAt: Date.now() },
      smirk: { expression: 'smirk', label: 'Smirk', blobId: 'b_bz_s', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'right',
    defaultScale: 1,
    updatedAt: Date.now(),
  },
  {
    id: 'mcgonagall',
    name: 'Minerva McGonagall',
    aliases: ['McGonagall', 'Professor McGonagall', 'Deputy Headmistress'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b_mm_n', mimeType: 'image/png', updatedAt: Date.now() },
      serious: { expression: 'serious', label: 'Serious', blobId: 'b_mm_s', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'left',
    defaultScale: 1,
    updatedAt: Date.now(),
  },
];

const currentScene: SceneConfig = {
  id: 'scene_corridor',
  name: 'Corridor',
  backgroundId: 'corridor',
  characters: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

const playerProfile = {
  name: 'Fiona',
  creationMethod: 'custom',
  attributes: { House: 'Slytherin' },
};

// =========================================================================
// CASE 1: One short sentence spoken between two narration segments (chronological N1 -> D1 -> N2)
// =========================================================================
console.log('Test 1: One short sentence spoken between two narration segments');
const case1Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true }],
  narrative:
    'The torchlight flickered across the cold flagstones as you hurried toward the staircase. "Deputy Headmistress. Emergency." Footsteps echoed behind you before the heavy oak door creaked open.',
  dialogue: [],
  choices: [],
};
const case1Sanitized = DeepSeekParser.sanitizeLiveResponse(case1Raw, testCharacters, playerProfile.name);
const case1Turn = AiOrchestrator.resolveAndSanitizeTurn(
  case1Sanitized,
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);

assert(Array.isArray(case1Turn.segments) && case1Turn.segments.length === 2, `Case 1 expected 2 chronological segments (N1+D1, then N2), got ${case1Turn.segments?.length}`);
assertEqual(case1Turn.segments![0].narration, 'The torchlight flickered across the cold flagstones as you hurried toward the staircase.', 'Case 1 leading narration preserved');
assertEqual(case1Turn.segments![0].text, 'Deputy Headmistress. Emergency.', 'Case 1 short spoken sentence extracted into dialogue');
assertEqual(case1Turn.segments![1].text, '', 'Case 1 trailing narration has empty dialogue');
assertEqual(case1Turn.segments![1].narration, 'Footsteps echoed behind you before the heavy oak door creaked open.', 'Case 1 trailing narration NOT dropped and placed AFTER dialogue');

// =========================================================================
// CASE 2: Character speaks several consecutive sentences
// =========================================================================
console.log('Test 2: Character speaks several consecutive sentences');
const case2Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true }],
  narrative:
    'Blaise leaned calmly against the stone pillar, watching the portrait swing shut. "Well. So much for subtlety. Half the castle will have heard a rumour by breakfast. Next time, try not to announce it to every ghost on the fourth floor."',
  dialogue: [],
  choices: [],
};
const case2Turn = AiOrchestrator.resolveAndSanitizeTurn(
  DeepSeekParser.sanitizeLiveResponse(case2Raw, testCharacters, playerProfile.name),
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);

assertEqual(case2Turn.narration, 'Blaise leaned calmly against the stone pillar, watching the portrait swing shut.', 'Case 2 narration isolated cleanly');
assertEqual(
  case2Turn.dialogue,
  'Well. So much for subtlety. Half the castle will have heard a rumour by breakfast. Next time, try not to announce it to every ghost on the fourth floor.',
  'Case 2 multi-sentence spoken utterance kept intact as one dialogue block'
);
assertEqual(case2Turn.speaker, 'Blaise Zabini', 'Case 2 speaker attributed to Blaise Zabini');

// =========================================================================
// CASE 3: Two different characters speak in the same AI response (both structured & single mixed paragraph)
// =========================================================================
console.log('Test 3: Two different characters speak in the same AI response');
const case3Raw = {
  backgroundId: 'corridor',
  characters: [
    { characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'smirk', position: 'right', isSpeaking: true },
    { characterId: 'mcgonagall', characterName: 'Minerva McGonagall', expression: 'serious', position: 'left', isSpeaking: true },
  ],
  narrative:
    'Blaise raised one dark eyebrow at the closed office door. "I hope you have a better explanation ready than last Tuesday." Behind him, McGonagall stepped out into the corridor with a tight frown. "Inside, both of you. Now."',
  dialogue: [],
  choices: [],
};
const case3Turn = AiOrchestrator.resolveAndSanitizeTurn(
  DeepSeekParser.sanitizeLiveResponse(case3Raw, testCharacters, playerProfile.name),
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);

assert(Array.isArray(case3Turn.segments) && case3Turn.segments.length === 2, `Case 3 expected 2 spoken segments, got ${case3Turn.segments?.length}`);
assertEqual(case3Turn.segments![0].speaker, 'Blaise Zabini', 'Case 3 first line attributed to Blaise');
assertEqual(case3Turn.segments![0].text, 'I hope you have a better explanation ready than last Tuesday.', 'Case 3 first spoken line clean');
assertEqual(case3Turn.segments![1].speaker, 'Minerva McGonagall', 'Case 3 second line attributed to McGonagall even with 2 characters in paragraph');
assertEqual(case3Turn.segments![1].text, 'Inside, both of you. Now.', 'Case 3 second spoken line clean');
assertEqual(case3Turn.segments![1].narration, 'Behind him, McGonagall stepped out into the corridor with a tight frown.', 'Case 3 intervening narration separated');

// =========================================================================
// CASE 4: Dialogue inside a paragraph containing both narration and speech (including trailing action tail)
// =========================================================================
console.log('Test 4: Dialogue inside mixed paragraph with speech tag + trailing action clause');
const case4Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true }],
  narrative:
    '"Keep your voice down," Blaise murmured without looking up from the parchment, folding the corner neatly between two fingers.',
  dialogue: [],
  choices: [],
};
const case4Turn = AiOrchestrator.resolveAndSanitizeTurn(
  DeepSeekParser.sanitizeLiveResponse(case4Raw, testCharacters, playerProfile.name),
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);

assert(Array.isArray(case4Turn.segments) && case4Turn.segments.length === 2, `Case 4 expected dialogue followed by trailing action narration, got ${case4Turn.segments?.length}`);
assertEqual(case4Turn.segments![0].speaker, 'Blaise Zabini', 'Case 4 speaker recovered from inline tag');
assertEqual(case4Turn.segments![0].text, 'Keep your voice down.', 'Case 4 spoken line clean with comma normalized');
assertEqual(case4Turn.segments![0].narration, undefined, 'Case 4 trailing action does NOT play before the quote');
assert(
  Boolean(case4Turn.segments![1].narration && case4Turn.segments![1].narration.includes('folding the corner neatly')),
  `Case 4 trailing action clause preserved after dialogue, got "${case4Turn.segments![1].narration}"`
);

// =========================================================================
// CASE 5: Character performs an action without speaking
// =========================================================================
console.log('Test 5: Character performs silent action without speaking');
const case5Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: false }],
  narrative: 'Blaise pockets his wand without a word and inclines his head slightly toward the spiral staircase.',
  dialogue: [],
  choices: [],
};
const case5Turn = AiOrchestrator.resolveAndSanitizeTurn(
  DeepSeekParser.sanitizeLiveResponse(case5Raw, testCharacters, playerProfile.name),
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);

assertEqual(case5Turn.dialogue, '', 'Case 5 dialogue is empty on silent action');
assertEqual(case5Turn.speaker, '', 'Case 5 speaker is empty on silent action');
assert(
  case5Turn.characters.every((c) => c.isSpeaking === false),
  'Case 5 characters have isSpeaking: false'
);
assertEqual(
  case5Turn.narration,
  'Blaise pockets his wand without a word and inclines his head slightly toward the spiral staircase.',
  'Case 5 silent action kept in narration'
);

// =========================================================================
// CASE 6: Internal thoughts, written signs, and scare-quotes stay in narration; spoken dialogue goes to dialogue
// =========================================================================
console.log('Test 6: Internal thoughts, written signs, and emphasis quotes stay in narration');
const case6Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'smirk', position: 'right', isSpeaking: true }],
  narrative:
    'A brass plaque beside the door read "Out of Bounds After Curfew." "That was foolish," you thought, glancing down the empty corridor over the "emergency" excuse. Blaise smirked as you lowered your hand. "Honestly, that was bold even for you."',
  dialogue: [],
  choices: [],
};
const case6Turn = AiOrchestrator.resolveAndSanitizeTurn(
  DeepSeekParser.sanitizeLiveResponse(case6Raw, testCharacters, playerProfile.name),
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);

assert(!case6Turn.segments || case6Turn.segments.length === 1, `Case 6 expected single spoken beat (thought & plaque stay in narration), got ${case6Turn.segments?.length}`);
assert(
  Boolean(case6Turn.narration?.includes('Out of Bounds After Curfew') && case6Turn.narration?.includes('That was foolish') && case6Turn.narration?.includes('emergency')),
  `Case 6 thought, plaque, and scare-quote kept inside narration, got "${case6Turn.narration}"`
);
assertEqual(case6Turn.speaker, 'Blaise Zabini', 'Case 6 only spoken utterance attributed to Blaise Zabini');
assertEqual(case6Turn.dialogue, 'Honestly, that was bold even for you.', 'Case 6 only spoken utterance placed in dialogue');

// =========================================================================
// CASE 7: Missing or malformed speaker labels safely handled without crashing or misclassifying speech
// =========================================================================
console.log('Test 7: Missing or malformed speaker labels safely recovered');
const case7Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: false }],
  narrative: '',
  dialogue: [
    { speaker: 'Narrator', text: 'You hurried up the steps. "Deputy Headmistress. Emergency."' },
    { speaker: '???', text: 'Blaise raised a brow. "Well. So much for subtlety."' },
    { speaker: 'assistant', text: 'Keep moving.' },
  ],
  choices: [],
};
const case7Turn = AiOrchestrator.resolveAndSanitizeTurn(
  DeepSeekParser.sanitizeLiveResponse(case7Raw, testCharacters, playerProfile.name),
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);

assert(Array.isArray(case7Turn.segments) && case7Turn.segments.length === 3, `Case 7 expected 3 spoken segments, got ${case7Turn.segments?.length}`);
assertEqual(case7Turn.segments![0].narration, 'You hurried up the steps.', 'Case 7 Narrator wrapper split narration out cleanly');
assertEqual(case7Turn.segments![0].text, 'Deputy Headmistress. Emergency.', 'Case 7 spoken line not trapped in narrative overlay');
assertEqual(case7Turn.segments![0].speaker, 'Fiona', 'Case 7 second-person subject mapped to protagonist Fiona');
assertEqual(case7Turn.segments![1].narration, 'Blaise raised a brow.', 'Case 7 ??? framing narration split out');
assertEqual(case7Turn.segments![1].speaker, 'Blaise Zabini', 'Case 7 speaker recovered from framing narration');
assertEqual(case7Turn.segments![1].text, 'Well. So much for subtlety.', 'Case 7 spoken line extracted');
assert(
  case7Turn.segments![2].speaker !== 'assistant' && case7Turn.segments![2].speaker !== '???' && case7Turn.segments![2].speaker.length > 0,
  `Case 7 invalid speaker sanitized safely, got "${case7Turn.segments![2].speaker}"`
);
assert(
  !case7Turn.characters.some((c) => ['fiona', 'speaker', 'assistant', 'unknown', 'narrator'].includes(c.characterId.toLowerCase())),
  'Case 7 did not create phantom sprites for Fiona or fallback Speaker labels'
);

// =========================================================================
// CASE 8: Narration only
// =========================================================================
console.log('Test 8: Narration only');
const case8Raw = {
  backgroundId: 'corridor',
  characters: [],
  segments: [
    { type: 'narration', text: 'Wind howled against the narrow lancet windows while distant bells tolled midnight.' },
  ],
  choices: [],
};
const case8Turn = AiOrchestrator.resolveAndSanitizeTurn(
  case8Raw,
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);
assertEqual(case8Turn.dialogue, '', 'Case 8 narration-only has empty dialogue');
assertEqual(case8Turn.speaker, '', 'Case 8 narration-only has empty speaker');
assertEqual(
  case8Turn.narration,
  'Wind howled against the narrow lancet windows while distant bells tolled midnight.',
  'Case 8 narration-only preserves full prose'
);

// =========================================================================
// CASE 9: Dialogue only
// =========================================================================
console.log('Test 9: Dialogue only');
const case9Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'mcgonagall', characterName: 'Minerva McGonagall', expression: 'serious', position: 'left', isSpeaking: true }],
  segments: [
    { type: 'dialogue', speaker: 'Professor McGonagall', text: 'Explain yourself at once, Miss Greengrass.', expression: 'serious' },
  ],
  choices: [],
};
const case9Turn = AiOrchestrator.resolveAndSanitizeTurn(
  case9Raw,
  testBackgrounds,
  testCharacters,
  currentScene,
  playerProfile
);
assertEqual(case9Turn.narration, undefined, 'Case 9 dialogue-only has no narration overlay text');
assertEqual(case9Turn.dialogue, 'Explain yourself at once, Miss Greengrass.', 'Case 9 dialogue-only preserves spoken text');
assertEqual(case9Turn.speaker, 'Minerva McGonagall', 'Case 9 dialogue-only resolves canonical character name');

// =========================================================================
// CASE 10: Screenshot regression + player action separation + preservation of existing story records
// =========================================================================
console.log('Test 10: Screenshot exact mixed response + player action/narration separation + preservation');
const case10Raw = {
  backgroundId: 'corridor',
  characters: [{ characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'smirk', position: 'right', isSpeaking: true }],
  narrative:
    'You knock briskly on the oak door and speak without hesitation. "Deputy Headmistress. Emergency." Silence answers for half a heartbeat before Blaise emerges from the alcove behind you. "Well. So much for subtlety. Half the castle will have heard a rumour by breakfast."',
  dialogue: [],
  choices: [{ text: 'Wait for McGonagall', promptHint: 'Stay calm outside her office' }],
};

const existingStory: ImportedStoryRecord = {
  id: 'story_preserve_check',
  title: 'Ongoing Slytherin Story',
  transcriptFileName: 'story.json',
  originalTranscriptJson: '{}',
  parsedMessages: [
    { id: 'old_1', role: 'assistant', speaker: 'Draco Malfoy', content: 'Wait here.', classification: 'dialogue', timestamp: 1000 },
  ],
  hasStoryBible: true,
  originalStoryBibleText: 'Canon bible',
  editedStoryBibleText: 'Canon bible',
  detectedCharacters: ['Draco Malfoy', 'Blaise Zabini'],
  potentialConflicts: [],
  editableSummary: 'Summary stays intact.',
  extractedContinuityRules: ['Keep continuity'],
  extractedCharacterProfiles: [],
  continuationPoint: {
    sceneId: 'scene_corridor',
    lastSpeaker: 'Draco Malfoy',
    lastDialogue: 'Wait here.',
    backgroundId: 'corridor',
    characters: [],
  },
  createdAt: 1000,
  updatedAt: 1000,
};
const existingBook: BookRecord = {
  id: 'book_preserve_check',
  title: 'Ongoing Book',
  description: 'Ongoing Slytherin story',
  genre: 'Fantasy',
  universe: 'Hogwarts',
  status: 'in_progress',
  activeStoryId: existingStory.id,
  characterIds: ['blaise', 'mcgonagall'],
  createdAt: 1000,
  updatedAt: 1000,
  lastPlayedAt: 1000,
};

let savedStorySnapshot: ImportedStoryRecord | null = null;
const currentTurnSnapshot: StoryTurn = {
  backgroundId: 'corridor',
  characters: [],
  speaker: 'Draco Malfoy',
  dialogue: 'Wait here.',
  choices: [],
  isDecisionPoint: false,
};

async function runCase10() {
  const playerInput = '"Deputy Headmistress. Emergency."';
  const result = await executeStoryProgression({
    requestId: 'req_test_10',
    isRequestActive: () => true,
    actionText: playerInput,
    currentTurn: currentTurnSnapshot,
    history: buildPendingHistoryWithPlayerAction(currentTurnSnapshot, [], playerInput).slice(0, 1),
    backgrounds: testBackgrounds,
    characters: testCharacters,
    authoritativeScene: currentScene,
    activeStory: existingStory,
    activeBook: existingBook,
    stagedCharacters: [],
    effectiveBackgroundId: 'corridor',
    aiConfig: { provider: 'deepseek', deepseekApiKey: 'test', deepseekModel: 'deepseek-chat' },
    playerCharacterProfile: playerProfile,
    repository: {
      saveImportedStory: async (rec) => {
        savedStorySnapshot = rec;
      },
      saveBook: async () => {},
    },
    generateTurn: async () =>
      AiOrchestrator.resolveAndSanitizeTurn(
        DeepSeekParser.sanitizeLiveResponse(case10Raw, testCharacters, playerProfile.name),
        testBackgrounds,
        testCharacters,
        currentScene,
        playerProfile
      ),
  });

  assertEqual(result.status, 'committed', 'Case 10 progression committed cleanly');
  if (result.status !== 'committed') return;

  const { nextTurn } = result;
  assert(Array.isArray(nextTurn.segments) && nextTurn.segments.length === 2, `Case 10 expected 2 separated beats, got ${nextTurn.segments?.length}`);
  assertEqual(nextTurn.segments![0].narration, 'You knock briskly on the oak door and speak without hesitation.', 'Case 10 first narration clean');
  assertEqual(nextTurn.segments![0].speaker, 'Fiona', 'Case 10 protagonist utterance attributed to Fiona');
  assertEqual(nextTurn.segments![0].text, 'Deputy Headmistress. Emergency.', 'Case 10 protagonist utterance separated from narration');
  assert(!nextTurn.segments![0].narration!.includes('Deputy Headmistress. Emergency.'), 'Case 10 spoken line NOT in narrative overlay');

  assertEqual(nextTurn.segments![1].narration, 'Silence answers for half a heartbeat before Blaise emerges from the alcove behind you.', 'Case 10 Blaise lead narration clean');
  assertEqual(nextTurn.segments![1].speaker, 'Blaise Zabini', 'Case 10 Blaise line attributed to Blaise Zabini');
  assertEqual(
    nextTurn.segments![1].text,
    'Well. So much for subtlety. Half the castle will have heard a rumour by breakfast.',
    'Case 10 Blaise spoken utterance separated from narration'
  );
  assert(!nextTurn.segments![1].narration!.includes('Well. So much for subtlety.'), 'Case 10 Blaise spoken line NOT in narrative overlay');

  // Verify existing history + player message preserved
  assert(savedStorySnapshot !== null, 'Case 10 saved story snapshot captured');
  assertEqual(savedStorySnapshot!.parsedMessages[0].id, 'old_1', 'Case 10 preserved pre-existing history message untouched');
  assertEqual(savedStorySnapshot!.parsedMessages[1].role, 'user', 'Case 10 recorded user player action');
  assertEqual(savedStorySnapshot!.parsedMessages[2].classification, 'dialogue', 'Case 10 assistant beat 1 classified as dialogue');
  assertEqual(savedStorySnapshot!.parsedMessages[2].speaker, 'Fiona', 'Case 10 assistant beat 1 speaker persisted as Fiona');

  // Verify validateGeneratedTurn rejects completely empty turns safely
  let threwOnEmpty = false;
  try {
    validateGeneratedTurn({ backgroundId: 'corridor', characters: [], speaker: '', dialogue: '', choices: [], isDecisionPoint: false });
  } catch {
    threwOnEmpty = true;
  }
  assert(threwOnEmpty, 'validateGeneratedTurn safely rejects empty turn');

  console.log('\n✅ ALL 10 NARRATIVE VS DIALOGUE CLASSIFICATION TESTS PASSED!');
}

runCase10().catch((err) => {
  console.error('❌ Test run failed with exception:', err);
  process.exit(1);
});
