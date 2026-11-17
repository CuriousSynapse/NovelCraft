import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { resolveStagePlacementsForPlay } from '../src/services/characterStagingService';
import {
  BackgroundAsset,
  CharacterAsset,
  ImportedStoryRecord,
  SceneConfig,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running Narrative vs Spoken Dialogue Separation Acceptance Tests ---\n');

const testBackgrounds: BackgroundAsset[] = [
  {
    id: 'hogwarts_express',
    name: 'Hogwarts Express Compartment',
    blobId: 'blob_bg_train',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    tags: ['train', 'compartment'],
    updatedAt: Date.now(),
  },
  {
    id: 'great_hall',
    name: 'The Great Hall',
    blobId: 'blob_bg_hall',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    tags: ['hall'],
    updatedAt: Date.now(),
  },
];

const testCharacters: CharacterAsset[] = [
  {
    id: 'draco',
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b_d_n', mimeType: 'image/png', updatedAt: Date.now() },
      uncertain: { expression: 'uncertain', label: 'Uncertain', blobId: 'b_d_u', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'right',
    defaultScale: 1,
    updatedAt: Date.now(),
  },
  {
    id: 'harry',
    name: 'Harry Potter',
    aliases: ['Harry'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b_h_n', mimeType: 'image/png', updatedAt: Date.now() },
      angry: { expression: 'angry', label: 'Angry', blobId: 'b_h_a', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'left',
    defaultScale: 1,
    updatedAt: Date.now(),
  },
];

const currentScene: SceneConfig = {
  id: 'scene_train',
  name: 'Compartment',
  backgroundId: 'hogwarts_express',
  characters: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

// =========================================================================
// SCENARIO 1: Narrative followed by Draco speaking
// =========================================================================
console.log('Scenario 1: Narrative followed by Draco speaking');
const scenario1Raw = {
  choices: [
    {
      message: {
        role: 'assistant',
        content: JSON.stringify({
          backgroundId: 'hogwarts_express',
          characters: [
            { characterId: 'draco', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right', isSpeaking: true },
          ],
          narrative: 'Draco steps into the compartment, his expression unreadable. He glances at the empty seats before looking directly at you.',
          dialogue: [
            {
              speaker: 'Draco Malfoy',
              text: '"Well, are you going to make room, or do I have to ask twice?"',
            },
          ],
          choices: [],
        }),
      },
    },
  ],
};

const turn1Parsed = DeepSeekParser.sanitizeLiveResponse(scenario1Raw, testCharacters);
const turn1 = AiOrchestrator.resolveAndSanitizeTurn(turn1Parsed, testBackgrounds, testCharacters, currentScene);

assert(
  turn1.narration === 'Draco steps into the compartment, his expression unreadable. He glances at the empty seats before looking directly at you.',
  `Expected clean top narrative, got "${turn1.narration}"`
);
assert(turn1.speaker === 'Draco Malfoy', `Expected speaker Draco Malfoy, got "${turn1.speaker}"`);
assert(
  turn1.dialogue === 'Well, are you going to make room, or do I have to ask twice?',
  `Expected spoken dialogue only, got "${turn1.dialogue}"`
);
assert(!turn1.dialogue.includes('compartment'), 'Bottom dialogue must NOT duplicate narrative');
assert(!turn1.narration?.includes('make room'), 'Top narrative must NOT include spoken dialogue');
assert(turn1.characters[0]?.isSpeaking === true, 'Draco should be marked speaking');
console.log('✓ Scenario 1 Passed\n');

// =========================================================================
// SCENARIO 2: Draco speaks without any narration
// =========================================================================
console.log('Scenario 2: Draco speaks without any narration');
const scenario2Turn = AiOrchestrator.resolveAndSanitizeTurn(
  {
    backgroundId: 'hogwarts_express',
    characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true }],
    narrative: '',
    dialogue: [{ speaker: 'Draco Malfoy', text: "Did you really think I wouldn't notice?" }],
    choices: [],
  },
  testBackgrounds,
  testCharacters,
  currentScene
);

assert(!scenario2Turn.narration, `Expected empty/undefined narration when none provided, got "${scenario2Turn.narration}"`);
assert(scenario2Turn.speaker === 'Draco Malfoy', 'Expected speaker Draco Malfoy');
assert(scenario2Turn.dialogue === "Did you really think I wouldn't notice?", 'Expected spoken dialogue only');
console.log('✓ Scenario 2 Passed\n');

// =========================================================================
// SCENARIO 3: Narration without any dialogue
// =========================================================================
console.log('Scenario 3: Narration without any dialogue');
const scenario3Turn = AiOrchestrator.resolveAndSanitizeTurn(
  {
    backgroundId: 'great_hall',
    characters: [],
    narrative: 'Thunder rattles the high arched windows of the Great Hall as the floating candles dip in unison.',
    dialogue: [],
    choices: [
      { text: 'Look up toward the enchanted ceiling', promptHint: 'Examine ceiling' },
      { text: 'Check the doors', promptHint: 'Look at entrance' },
    ],
  },
  testBackgrounds,
  testCharacters,
  currentScene
);

assert(
  scenario3Turn.narration === 'Thunder rattles the high arched windows of the Great Hall as the floating candles dip in unison.',
  'Top narrative preserved'
);
assert(scenario3Turn.dialogue === '', `Narration-only turn must have empty dialogue, got "${scenario3Turn.dialogue}"`);
assert(scenario3Turn.speaker === '', `Narration-only turn must NOT invent fake speaker, got "${scenario3Turn.speaker}"`);
assert(scenario3Turn.choices?.length === 2, 'Choices preserved on narration-only decision point');
console.log('✓ Scenario 3 Passed\n');

// =========================================================================
// SCENARIO 4: Draco and Harry speak in the same response
// =========================================================================
console.log('Scenario 4: Multiple characters speak in the same response');
const scenario4Turn = AiOrchestrator.resolveAndSanitizeTurn(
  {
    backgroundId: 'hogwarts_express',
    characters: [
      { characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true },
      { characterId: 'harry', expression: 'angry', position: 'left', isSpeaking: false },
    ],
    narrative: 'Rain streaks down the compartment glass.',
    dialogue: [
      { speaker: 'Draco Malfoy', text: 'Stay out of my way, Potter.' },
      { speaker: 'Harry Potter', text: 'Then stop blocking the corridor, Malfoy.' },
    ],
  },
  testBackgrounds,
  testCharacters,
  currentScene
);

assert(scenario4Turn.segments?.length === 2, `Expected 2 dialogue segments, got ${scenario4Turn.segments?.length}`);
assert(scenario4Turn.segments![0].speaker === 'Draco Malfoy', 'Beat 0 speaker must be Draco Malfoy');
assert(scenario4Turn.segments![0].text === 'Stay out of my way, Potter.', 'Beat 0 text matches Draco');
assert(scenario4Turn.segments![0].narration === 'Rain streaks down the compartment glass.', 'Beat 0 carries opening narrative');
assert(scenario4Turn.segments![1].speaker === 'Harry Potter', 'Beat 1 speaker must be Harry Potter');
assert(scenario4Turn.segments![1].text === 'Then stop blocking the corridor, Malfoy.', 'Beat 1 text matches Harry');
assert(scenario4Turn.segments![1].narration === undefined, 'Beat 1 must NOT duplicate Beat 0 narrative');
console.log('✓ Scenario 4 Passed\n');

// =========================================================================
// SCENARIO 5: Narration appears between two characters' dialogue
// =========================================================================
console.log('Scenario 5: Interleaved narration between two speakers (dialogue array + blocks format)');
const scenario5DialogueTurn = AiOrchestrator.resolveAndSanitizeTurn(
  {
    backgroundId: 'hogwarts_express',
    characters: [
      { characterId: 'draco', expression: 'neutral', position: 'right' },
      { characterId: 'harry', expression: 'neutral', position: 'left' },
    ],
    narrative: 'Draco leans against the doorframe, arms folded tightly.',
    dialogue: [
      { speaker: 'Draco Malfoy', text: "You're late." },
      {
        speaker: 'Harry Potter',
        narrative: 'Harry pushes past him into the compartment, dropping his satchel onto the bench.',
        text: 'McGonagall kept me behind after Transfiguration.',
      },
    ],
  },
  testBackgrounds,
  testCharacters,
  currentScene
);

assert(scenario5DialogueTurn.segments?.length === 2, 'Expected 2 interleaved segments');
assert(scenario5DialogueTurn.segments![0].narration === 'Draco leans against the doorframe, arms folded tightly.', 'Beat 0 narration');
assert(scenario5DialogueTurn.segments![0].speaker === 'Draco Malfoy' && scenario5DialogueTurn.segments![0].text === "You're late.", 'Beat 0 speech');
assert(
  scenario5DialogueTurn.segments![1].narration === 'Harry pushes past him into the compartment, dropping his satchel onto the bench.',
  'Beat 1 updates top narrative to intervening narration'
);
assert(
  scenario5DialogueTurn.segments![1].speaker === 'Harry Potter' &&
    scenario5DialogueTurn.segments![1].text === 'McGonagall kept me behind after Transfiguration.',
  'Beat 1 updates spoken dialogue to Harry'
);

// Also test blocks format with trailing narrative after speech
const blocksTurn = AiOrchestrator.resolveAndSanitizeTurn(
  {
    backgroundId: 'hogwarts_express',
    blocks: [
      { type: 'narrative', text: 'Draco glances over his shoulder.' },
      { type: 'dialogue', speaker: 'Draco Malfoy', text: 'Watch yourself.' },
      { type: 'narrative', text: 'The compartment door clicks shut behind him.' },
    ],
  },
  testBackgrounds,
  testCharacters,
  currentScene
);
assert(blocksTurn.segments?.length === 2, 'Blocks format produces 2 chronological segments (spoken + trailing narration)');
assert(blocksTurn.segments![0].narration === 'Draco glances over his shoulder.', 'Block beat 0 narrative');
assert(blocksTurn.segments![0].speaker === 'Draco Malfoy' && blocksTurn.segments![0].text === 'Watch yourself.', 'Block beat 0 dialogue');
assert(blocksTurn.segments![1].speaker === '' && blocksTurn.segments![1].text === '', 'Trailing narrative beat has no fake speaker/dialogue');
assert(blocksTurn.segments![1].narration === 'The compartment door clicks shut behind him.', 'Trailing narrative beat preserved');
console.log('✓ Scenario 5 Passed\n');

// =========================================================================
// SCENARIO 6: Character performs an action without speaking
// =========================================================================
console.log('Scenario 6: Silent character action (character visible, NOT misattributed as speech)');
const scenario6Turn = AiOrchestrator.resolveAndSanitizeTurn(
  {
    backgroundId: 'hogwarts_express',
    characters: [
      { characterId: 'draco', characterName: 'Draco Malfoy', expression: 'uncertain', position: 'right', isSpeaking: false },
    ],
    narrative: 'Draco stares out at the rain-blurred countryside, his jaw clenched in silence.',
    dialogue: [],
  },
  testBackgrounds,
  testCharacters,
  currentScene
);

assert(scenario6Turn.characters.length === 1, 'Silent character remains staged on screen');
assert(scenario6Turn.characters[0].characterId === 'draco', 'Staged character is Draco');
assert(scenario6Turn.characters[0].isSpeaking === false, 'Silent character isSpeaking must be false');
assert(scenario6Turn.speaker === '', 'Turn speaker must be empty on silent action turn');
assert(scenario6Turn.dialogue === '', 'Turn dialogue must be empty on silent action turn');
assert(
  scenario6Turn.narration === 'Draco stares out at the rain-blurred countryside, his jaw clenched in silence.',
  'Silent action placed in top narrative'
);

const stagedSilent = resolveStagePlacementsForPlay({
  turnCharacters: scenario6Turn.characters,
  authoritativeScene: null,
  allCharacters: testCharacters,
  activeSpeaker: '__none__',
});
assert(stagedSilent[0].isSpeaking === false, 'Stage renderer placement preserves isSpeaking: false when no one speaks');
console.log('✓ Scenario 6 Passed\n');

// =========================================================================
// SCENARIO 7: Deduplication + prefix stripping + choices from full context
// =========================================================================
console.log('Scenario 7: Deduplication, prefix stripping, and decision choices');
const dupTest = DeepSeekParser.sanitizeLiveResponse({
  narrative: 'The corridor falls silent.',
  dialogue: [
    { speaker: 'Draco Malfoy', text: 'The corridor falls silent.' }, // Accidental duplicate
  ],
});
assert(dupTest.narration === 'The corridor falls silent.', 'Keeps narrative in top panel');
assert(dupTest.dialogue === '', 'Removes duplicate prose from bottom dialogue box');
assert(dupTest.speaker === '', 'Clears speaker when dialogue was pure duplicate narration');

const prefixStripTest = DeepSeekParser.sanitizeLiveResponse({
  narrative: 'Sparks fly from his wand.',
  dialogue: [
    { speaker: 'Harry Potter', text: '**Harry Potter:** "Expelliarmus!"' },
  ],
  choices: [
    { text: 'Shield yourself with Protego', promptHint: 'Cast Protego' },
    { text: 'Duck behind the trunk', promptHint: 'Take cover' },
  ],
});
assert(prefixStripTest.dialogue === 'Expelliarmus!', `Expected stripped spoken line, got "${prefixStripTest.dialogue}"`);
assert(prefixStripTest.choices?.length === 2, 'Choices preserved alongside separated narrative and dialogue');
console.log('✓ Scenario 7 Passed\n');

// =========================================================================
// SCENARIO 8: Persistence, reload integrity & legacy safety
// =========================================================================
console.log('Scenario 8: Persistence/reload preservation & legacy unstructured safety');
const persistedStory: ImportedStoryRecord = {
  id: 'story_sep_persist',
  title: 'Separated Narrative Persistence',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  transcriptFileName: 'session.json',
  originalTranscriptJson: '{}',
  parsedMessages: [
    {
      id: 'm1',
      role: 'user',
      speaker: 'Player',
      content: 'I step inside and shut the compartment door.',
      classification: 'action',
      timestamp: Date.now() - 2000,
    },
    {
      id: 'm2',
      role: 'assistant',
      speaker: 'Draco Malfoy',
      narrative: 'Draco looks up slowly from his book.',
      content: "You're late.",
      classification: 'dialogue',
      timestamp: Date.now() - 1000,
    },
    {
      id: 'm3',
      role: 'assistant',
      speaker: 'Narrator',
      content: 'Legacy mixed entry: *He sighed softly.* "Stay quiet."',
      timestamp: Date.now() - 500,
    },
  ],
  hasStoryBible: false,
  originalStoryBibleText: '',
  editedStoryBibleText: '',
  editableSummary: '',
  extractedContinuityRules: [],
  extractedCharacterProfiles: [],
  detectedCharacters: ['Draco Malfoy', 'Harry Potter'],
  potentialConflicts: [],
  continuationPoint: {
    lastSpeaker: scenario5DialogueTurn.speaker,
    lastDialogue: scenario5DialogueTurn.dialogue,
    narration: scenario5DialogueTurn.narration,
    segments: scenario5DialogueTurn.segments,
    backgroundId: scenario5DialogueTurn.backgroundId,
    characters: scenario5DialogueTurn.characters,
    choices: scenario5DialogueTurn.choices,
  },
};

const { repairedStory } = DeepSeekParser.sanitizeStoryRecord(persistedStory);
assert(repairedStory.continuationPoint.segments?.length === 2, 'Multi-speaker segments preserved across story sanitization/reload');
assert(
  repairedStory.continuationPoint.segments![1].narration ===
    'Harry pushes past him into the compartment, dropping his satchel onto the bench.',
  'Intervening narrative in segment 1 preserved across reload'
);
assert(repairedStory.parsedMessages[1].narrative === 'Draco looks up slowly from his book.', 'Message narrative preserved separately');
assert(repairedStory.parsedMessages[1].content === "You're late.", 'Message spoken dialogue preserved separately');
assert(
  repairedStory.parsedMessages[2].content === 'Legacy mixed entry: *He sighed softly.* "Stay quiet."',
  'Legacy unstructured message stays safe and intact without inventing splits'
);

// Narration-only continuation point stays narration-only after sanitizeStoryRecord
const narrationOnlyRecord: ImportedStoryRecord = {
  ...persistedStory,
  continuationPoint: {
    lastSpeaker: '',
    lastDialogue: '',
    narration: 'Silence fills the empty platform as the train vanishes into the mist.',
    backgroundId: 'hogwarts_express',
    characters: [],
  },
};
const { repairedStory: repairedNarOnly } = DeepSeekParser.sanitizeStoryRecord(narrationOnlyRecord);
assert(repairedNarOnly.continuationPoint.lastSpeaker === '', 'Narration-only continuationPoint keeps empty speaker');
assert(repairedNarOnly.continuationPoint.lastDialogue === '', 'Narration-only continuationPoint keeps empty dialogue');
assert(
  repairedNarOnly.continuationPoint.narration === 'Silence fills the empty platform as the train vanishes into the mist.',
  'Narration-only continuationPoint preserves narration'
);
console.log('✓ Scenario 8 Passed\n');

console.log('===================================================================');
console.log('🎉 ALL 8 NARRATIVE VS DIALOGUE SEPARATION ACCEPTANCE TESTS PASSED!');
console.log('===================================================================\n');
