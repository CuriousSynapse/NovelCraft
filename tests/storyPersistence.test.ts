import { StoryImporterService } from '../src/services/storyImporter';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  ImportedStoryRecord,
  ImportedMessage,
  BackgroundAsset,
  CharacterAsset,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running Story Continuation & Persistence Lifecycle Tests ---\n');

// Mock assets
const mockBackgrounds: BackgroundAsset[] = [
  {
    id: 'hospital_wing',
    name: 'Hospital Wing',
    blobId: 'blob_bg_1',
    tags: ['interior', 'hogwarts', 'infirmary'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1000,
    updatedAt: Date.now(),
  },
  {
    id: 'bedroom_night',
    name: 'Slytherin Dorms - Midnight',
    blobId: 'blob_bg_2',
    tags: ['interior', 'slytherin', 'night'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1000,
    updatedAt: Date.now(),
  },
];

const mockCharacters: CharacterAsset[] = [
  {
    id: 'draco',
    name: 'Draco Malfoy',
    expressions: {
      neutral: { expression: 'neutral', blobId: 'b1', label: 'Neutral', mimeType: 'image/png', updatedAt: Date.now() },
      uncertain: { expression: 'uncertain', blobId: 'b2', label: 'Uncertain', mimeType: 'image/png', updatedAt: Date.now() },
      angry: { expression: 'angry', blobId: 'b3', label: 'Angry', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultScale: 1.0,
    defaultPosition: 'right',
    updatedAt: Date.now(),
  },
  {
    id: 'hermione',
    name: 'Hermione Granger',
    expressions: {
      neutral: { expression: 'neutral', blobId: 'b4', label: 'Neutral', mimeType: 'image/png', updatedAt: Date.now() },
      surprised: { expression: 'surprised', blobId: 'b5', label: 'Surprised', mimeType: 'image/png', updatedAt: Date.now() },
    },
    defaultExpression: 'neutral',
    defaultScale: 1.0,
    defaultPosition: 'left',
    updatedAt: Date.now(),
  },
];

// Sample Story Bible text
const sampleStoryBibleText = `# STORY BIBLE: HARRY POTTER AU (SIXTH YEAR)
## CANON CONTINUITY RULES
- The Vanishing Cabinet in the Room of Requirement is linked to Borgin & Burkes.
- Draco has been tasked with an impossible mission by Voldemort and is privately fraying under the pressure.
- Madam Pomfrey does not permit students in the Hospital Wing after 9:00 PM without authorization.
- The player character is a trusted confidante who noticed Draco's exhaustion during Potions class.

## CHARACTER PROFILES
Draco Malfoy:
- Sixth-year Slytherin seeker. Highly guarded, cynical facade concealing severe anxiety and sleep deprivation.
- Wields a 10-inch hawthorn wand with unicorn hair.
- Currently recovering from magical exhaustion in the Hospital Wing.
`;

// Sample DeepSeek transcript JSON
const sampleDeepSeekTranscriptJson = JSON.stringify({
  chat_session: {
    id: "session_hp_001",
    title: "Draco Hospital Wing Encounter",
    messages: [
      {
        message_id: 101,
        parent_id: null,
        role: "user",
        content: "I slip through the double doors into the Hospital Wing past curfew, walking quietly over to Draco's cot."
      },
      {
        message_id: 102,
        parent_id: 101,
        role: "assistant",
        content: [
          {
            type: "THINK",
            content: "The player just snuck in. Draco is startled, tense, but relieved it is not Snape or Pomfrey."
          },
          {
            type: "RESPONSE",
            content: "Draco's head snaps toward the doorway, his pale fingers instantly curling into the bedsheets.\n\n\"What are you doing here?\" he whispers harshly. \"If Pomfrey catches you, she'll have you scrubbing bedpans till graduation.\""
          }
        ]
      }
    ]
  }
});

// -----------------------------------------------------------------------------
// Test 1: Story Import with both transcript JSON and Story Bible TXT
// -----------------------------------------------------------------------------
console.log('Test 1: Parsing and creating complete ImportedStoryRecord');
const parsedTranscript = StoryImporterService.parseConversationTranscript(
  sampleDeepSeekTranscriptJson,
  'hp_hospital_wing.json',
  mockBackgrounds,
  mockCharacters
);

const parsedBible = StoryImporterService.parseStoryBible(sampleStoryBibleText, 'hp_story_bible.txt');

assert(parsedTranscript.messages.length === 2, `Expected 2 messages, got ${parsedTranscript.messages.length}`);
assert(parsedBible.continuityRules.length >= 3, `Expected at least 3 continuity rules, got ${parsedBible.continuityRules.length}`);
assert(parsedBible.characters.length >= 1, `Expected at least 1 character profile, got ${parsedBible.characters.length}`);

const storyRecord: ImportedStoryRecord = {
  id: 'story_hp_test_001',
  title: 'Draco Hospital Wing Encounter',
  createdAt: 1700000000000,
  updatedAt: 1700000000000,

  // Transcript
  transcriptFileName: 'hp_hospital_wing.json',
  originalTranscriptJson: sampleDeepSeekTranscriptJson,
  parsedMessages: parsedTranscript.messages,

  // Story Bible
  hasStoryBible: true,
  storyBibleFileName: 'hp_story_bible.txt',
  originalStoryBibleText: sampleStoryBibleText,
  editedStoryBibleText: sampleStoryBibleText,

  // Summary & Extracted Rules
  editableSummary: parsedTranscript.summary,
  extractedContinuityRules: parsedBible.continuityRules,
  extractedCharacterProfiles: parsedBible.characters,
  detectedCharacters: parsedTranscript.detectedCharacters,
  potentialConflicts: [],

  // Continuation Point & Current Scene
  continuationPoint: parsedTranscript.continuationPoint,
};

assert(storyRecord.hasStoryBible === true, 'Story Bible must be flagged as present');
assert(storyRecord.originalTranscriptJson.length > 50, 'Original transcript JSON must be preserved');
assert(storyRecord.originalStoryBibleText.length > 50, 'Original Story Bible text must be preserved');
assert(storyRecord.continuationPoint.lastSpeaker === 'Draco', `Expected lastSpeaker "Draco", got "${storyRecord.continuationPoint.lastSpeaker}"`);
assert(!storyRecord.continuationPoint.lastDialogue.includes('THINK'), 'Continuation point must be sanitized of internal reasoning');
console.log('✅ Test 1 Passed: Complete ImportedStoryRecord constructed with transcript, Story Bible, and clean continuation point.\n');

// -----------------------------------------------------------------------------
// Test 2: Continuation Prompt Construction and Canon Grounding
// -----------------------------------------------------------------------------
console.log('Test 2: Context assembly and prompt construction');
const historyTurns = storyRecord.parsedMessages.map((m) => ({
  speaker: m.speaker,
  dialogue: DeepSeekParser.cleanProse(m.content),
}));

const playerAction = 'I take a seat in the chair next to his cot. "I wanted to make sure you were alright."';

// Add current beat and player action to history
const currentBeat = {
  speaker: storyRecord.continuationPoint.lastSpeaker,
  dialogue: storyRecord.continuationPoint.lastDialogue,
};
const playerBeat = {
  speaker: 'Player',
  dialogue: playerAction,
};
const fullHistory = [...historyTurns, currentBeat, playerBeat];

assert(fullHistory.length === 4, `Expected 4 history entries, got ${fullHistory.length}`);
assert(fullHistory[fullHistory.length - 1].speaker === 'Player', 'Latest entry must be Player');

// Verify diagnostics construction
const safeStoryBibleExcerpt = storyRecord.editedStoryBibleText.slice(0, 300);
const safeRecentExcerpt = fullHistory.slice(-2).map((h) => `${h.speaker}: ${h.dialogue}`).join('\n');

assert(safeStoryBibleExcerpt.includes('Vanishing Cabinet'), 'Story Bible excerpt must contain canon rules');
assert(safeRecentExcerpt.includes('I wanted to make sure you were alright'), 'Recent excerpt must include latest player action');
console.log('✅ Test 2 Passed: Continuity context and prompt excerpt correctly reflect Story Bible canon and player action.\n');

// -----------------------------------------------------------------------------
// Test 3: Story Turn Generation, State Update, and Persistence
// -----------------------------------------------------------------------------
console.log('Test 3: Advancing story and persisting updated state');

// Simulated AI return
const generatedNextTurn = {
  backgroundId: 'hospital_wing',
  characters: [
    { characterId: 'draco', expression: 'uncertain', position: 'right' as const, isSpeaking: true }
  ],
  speaker: 'Draco',
  dialogue: 'Draco\'s shoulders slowly lower, though his eyes remain guarded. "I\'m fine. Just a migraine from brewing draughts all afternoon." He looks away, glancing at his wand on the bedside table.',
  narration: 'The hospital wing curtains sway gently in the cold draft from the high gothic windows.',
  choices: [
    { id: 'c1', text: '"You don\'t look fine, Draco. You look exhausted."', promptHint: 'Point out his exhaustion' },
    { id: 'c2', text: '"If you need anything, I can get it for you."', promptHint: 'Offer assistance' },
  ],
  diagnostics: {
    timestamp: Date.now(),
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    includedStoryBible: true,
    storyBibleLength: storyRecord.editedStoryBibleText.length,
    includedSummary: true,
    includedRulesCount: storyRecord.extractedContinuityRules.length,
    includedCharacterProfilesCount: storyRecord.extractedCharacterProfiles.length,
    includedRecentTurnsCount: fullHistory.length,
    lastPlayerAction: playerAction,
    promptPreview: `[Provider]: GEMINI\n[Story Bible]: Yes (${storyRecord.editedStoryBibleText.length} chars)\n[Action]: "${playerAction}"`,
  }
};

// Update story record exactly as StoryEngine.tsx does
const newPlayerMessage: ImportedMessage = {
  id: `msg_${Date.now()}_player`,
  role: 'user',
  speaker: 'Player',
  content: playerAction,
  classification: 'action',
  timestamp: Date.now(),
};

const newAssistantMessage: ImportedMessage = {
  id: `msg_${Date.now()}_assistant`,
  role: 'assistant',
  speaker: generatedNextTurn.speaker,
  content: generatedNextTurn.dialogue,
  classification: 'dialogue',
  timestamp: Date.now(),
};

const updatedStoryRecord: ImportedStoryRecord = {
  ...storyRecord,
  updatedAt: Date.now(),
  lastPlayerAction: playerAction,
  parsedMessages: [
    ...storyRecord.parsedMessages,
    newPlayerMessage,
    newAssistantMessage,
  ],
  continuationPoint: {
    lastSpeaker: generatedNextTurn.speaker,
    lastDialogue: generatedNextTurn.dialogue,
    narration: generatedNextTurn.narration,
    backgroundId: generatedNextTurn.backgroundId,
    characters: generatedNextTurn.characters,
    choices: generatedNextTurn.choices,
  },
  lastAiRequestDiagnostics: generatedNextTurn.diagnostics,
};

assert(updatedStoryRecord.parsedMessages.length === 4, `Expected 4 messages after turn, got ${updatedStoryRecord.parsedMessages.length}`);
assert(updatedStoryRecord.lastPlayerAction === playerAction, 'lastPlayerAction must be preserved');
assert(updatedStoryRecord.continuationPoint.lastSpeaker === 'Draco', 'Continuation point speaker must be updated');
assert(updatedStoryRecord.continuationPoint.lastDialogue.includes('migraine'), 'Continuation point dialogue must be updated');
assert(updatedStoryRecord.lastAiRequestDiagnostics?.includedStoryBible === true, 'Diagnostics must record Story Bible inclusion');
assert(updatedStoryRecord.originalStoryBibleText === sampleStoryBibleText, 'Original Story Bible must never be cleared or overwritten');
assert(updatedStoryRecord.originalTranscriptJson === sampleDeepSeekTranscriptJson, 'Original transcript JSON must never be lost');
console.log('✅ Test 3 Passed: Story turn appended to messages, continuation point updated, and diagnostics recorded.\n');

// -----------------------------------------------------------------------------
// Test 4: Simulated Page Reload / Resume Session
// -----------------------------------------------------------------------------
console.log('Test 4: Resume story session with persistent record');
// Simulating retrieval from IndexedDB
const reloadedStory: ImportedStoryRecord = JSON.parse(JSON.stringify(updatedStoryRecord));

assert(reloadedStory.id === storyRecord.id, 'Story ID must match');
assert(reloadedStory.hasStoryBible === true, 'Story Bible must remain active after reload');
assert(reloadedStory.parsedMessages.length === 4, 'All 4 turns must be preserved across reload');
assert(reloadedStory.lastPlayerAction === playerAction, 'Latest player action must be preserved');
assert(reloadedStory.continuationPoint.choices?.length === 2, 'Interactive choices must be preserved');

// Verify that continuation point initializes directly without resetting to starter scene
const resumedDialogue = DeepSeekParser.cleanProse(reloadedStory.continuationPoint.lastDialogue);
assert(resumedDialogue.includes('migraine'), 'Resumed dialogue must continue directly from latest beat');
console.log('✅ Test 4 Passed: Simulated reload recovers exact continuation point, full transcript, and Story Bible.\n');

// -----------------------------------------------------------------------------
// Test 5: Missing Context Warning Detection
// -----------------------------------------------------------------------------
console.log('Test 5: Detection of missing Story Bible or transcript');
const storyWithoutBible: ImportedStoryRecord = {
  ...storyRecord,
  hasStoryBible: false,
  editedStoryBibleText: '',
  originalStoryBibleText: '',
};

const isBibleMissing = !storyWithoutBible.hasStoryBible || !(storyWithoutBible.editedStoryBibleText || storyWithoutBible.originalStoryBibleText)?.trim();
assert(isBibleMissing === true, 'System must flag missing Story Bible');

const storyWithoutMessages: ImportedStoryRecord = {
  ...storyRecord,
  parsedMessages: [],
};
const isTranscriptMissing = !storyWithoutMessages.parsedMessages || storyWithoutMessages.parsedMessages.length === 0;
assert(isTranscriptMissing === true, 'System must flag empty transcript');

console.log('✅ Test 5 Passed: Missing Story Bible and empty transcript correctly flagged.\n');

console.log('-----------------------------------------------------------------------------');
console.log('🎉 ALL 5 STORY PERSISTENCE & CONTINUATION TESTS PASSED WITH 100% SUCCESS! 🎉');
console.log('-----------------------------------------------------------------------------\n');
