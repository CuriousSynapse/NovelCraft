import { DeepSeekParser } from '../src/services/deepseekParser';
import { StoryImporterService } from '../src/services/storyImporter';
import { ImportedStoryRecord } from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running DeepSeek Parser & Narrative Rendering Regression Tests ---\n');

// -----------------------------------------------------------------------------
// Test 1: Assistant message with metadata fields and a THINK content block
// -----------------------------------------------------------------------------
console.log('Test 1: Assistant message with metadata fields and a THINK content block');
const test1Message = {
  message_id: 3274,
  parent_id: 3273,
  model: 'deepseek-reasoner',
  role: 'ASSISTANT',
  thinking_enabled: true,
  ban_edit: false,
  content: [
    {
      id: 1,
      type: 'THINK',
      content: 'Hmm, the user just chose option C. I should have Draco react with shock and whisper.',
    },
    {
      id: 2,
      type: 'TEXT',
      content: 'Draco stared at you in cold disbelief. "What did you just say?"',
    },
  ],
};

const extracted1 = DeepSeekParser.extractUserFacingContent(test1Message);
assert(
  extracted1 === 'Draco stared at you in cold disbelief. "What did you just say?"',
  `Expected only user-facing narrative text, got: "${extracted1}"`
);
assert(!extracted1.includes('message_id'), 'Extracted content must not contain "message_id" metadata');
assert(!extracted1.includes('3274'), 'Extracted content must not contain message IDs');
assert(!extracted1.includes('THINK'), 'Extracted content must not contain THINK block markers');
assert(!extracted1.includes('Hmm, the user just chose option C'), 'Extracted content must not contain internal reasoning');

const speaker1 = DeepSeekParser.determineSpeaker(undefined, test1Message.role, extracted1, ['Draco']);
assert(speaker1.speaker === 'Draco', `Expected speaker "Draco", got: "${speaker1.speaker}"`);
assert(speaker1.speaker !== 'ASSISTANT', 'Speaker must never be metadata field ASSISTANT');

const narrativeOnly = 'The heavy raindrops beat against the stained glass windows of the astronomy tower.';
const speakerNarrative = DeepSeekParser.determineSpeaker(undefined, 'ASSISTANT', narrativeOnly);
assert(speakerNarrative.speaker === 'Narrator', `Expected speaker "Narrator", got: "${speakerNarrative.speaker}"`);
assert(speakerNarrative.speaker !== 'ASSISTANT', 'Speaker must never be ASSISTANT');
console.log('✅ Test 1 Passed: Extracted clean narrative text and excluded THINK blocks & metadata.\n');

// -----------------------------------------------------------------------------
// Test 2: User-facing answer containing narrative prose and dialogue
// -----------------------------------------------------------------------------
console.log('Test 2: User-facing answer containing narrative prose and dialogue');
const test2Message = {
  role: 'assistant',
  content:
    '*The heavy oak door swings shut with a muted thud.* Draco leans against the stone pillar, sighing softly. "We shouldn\'t be here."',
};

const extracted2 = DeepSeekParser.extractUserFacingContent(test2Message);
assert(
  extracted2 ===
    '*The heavy oak door swings shut with a muted thud.* Draco leans against the stone pillar, sighing softly. "We shouldn\'t be here."',
  `Expected clean narrative prose and dialogue, got: "${extracted2}"`
);
assert(!extracted2.includes('{') && !extracted2.includes('}'), 'Content must not contain raw JSON braces');
assert(!extracted2.includes('"role":'), 'Content must not contain raw role fields');
console.log('✅ Test 2 Passed: Narrative prose and dialogue rendered cleanly without JSON artifacts.\n');

// -----------------------------------------------------------------------------
// Test 3: Escaped newline characters
// -----------------------------------------------------------------------------
console.log('Test 3: Escaped newline characters handling');
const test3Message = {
  role: 'assistant',
  content:
    'The shadows lengthened across the stone floor.\\n\\nDraco glanced toward the staircase.\\n\\\"Stay behind me,\\\" he warned.\\n\\nWhat do you do?',
};

const extracted3 = DeepSeekParser.extractUserFacingContent(test3Message);
assert(!extracted3.includes('\\n'), 'Literal \\\\n must be converted to actual newlines');
assert(!extracted3.includes('\\"'), 'Escaped quotes \\\\" must be unescaped to "');
assert(extracted3.includes('\n\n'), 'Expected actual paragraph break with newlines');
console.log('✅ Test 3 Passed: Escaped newlines and quotes unescaped cleanly.\n');

// -----------------------------------------------------------------------------
// Test 4: Response with choices parses into distinct selectable options
// -----------------------------------------------------------------------------
console.log('Test 4: Response with choices parses into distinct selectable options');
const test4Narrative = `Draco lowers his wand, his gray eyes searching yours with uncertainty. "Fine. But if Filch catches us, this was your idea."

What do you do?
1. Follow him into the corridor
2. Refuse and tell him to leave
3. Demand he reveal what he is hiding first`;

const { cleanDialogue, choices } = DeepSeekParser.extractChoices(test4Narrative);
assert(
  cleanDialogue ===
    'Draco lowers his wand, his gray eyes searching yours with uncertainty. "Fine. But if Filch catches us, this was your idea."',
  `Expected clean dialogue without choice block, got: "${cleanDialogue}"`
);
assert(choices.length === 3, `Expected 3 choices, got: ${choices.length}`);
assert(
  choices[0].text === 'Follow him into the corridor',
  `Expected choice 1 text, got: "${choices[0]?.text}"`
);
assert(
  choices[1].text === 'Refuse and tell him to leave',
  `Expected choice 2 text, got: "${choices[1]?.text}"`
);
assert(
  choices[2].text === 'Demand he reveal what he is hiding first',
  `Expected choice 3 text, got: "${choices[2]?.text}"`
);
console.log('✅ Test 4 Passed: Choices parsed into selectable options and stripped from dialogue.\n');

// -----------------------------------------------------------------------------
// Test 5: Normal live DeepSeek API chat-completions response
// -----------------------------------------------------------------------------
console.log('Test 5: Live DeepSeek API chat-completions response');
const liveApiResponse = {
  id: 'chatcmpl-87263',
  object: 'chat.completion',
  created: 1700000000,
  model: 'deepseek-chat',
  choices: [
    {
      index: 0,
      message: {
        role: 'assistant',
        content: JSON.stringify({
          backgroundId: 'bedroom_night',
          speaker: 'Draco',
          dialogue: 'Quiet down. The gargoyles outside have ears tonight.',
          narration: 'A cold draft sweeps under the heavy velvet curtains.',
          choices: [
            { text: 'Whisper your agreement', promptHint: 'Agree with Draco' },
            { text: 'Light your wand with Lumos', promptHint: 'Cast Lumos' },
          ],
        }),
        reasoning_content: 'Internal reasoning: Draco is worried about curfew prefects...',
      },
      finish_reason: 'stop',
    },
  ],
};

const parsedLive = DeepSeekParser.sanitizeLiveResponse(liveApiResponse);
assert(
  parsedLive.dialogue === 'Quiet down. The gargoyles outside have ears tonight.',
  `Expected clean live dialogue, got: "${parsedLive.dialogue}"`
);
assert(parsedLive.speaker === 'Draco', `Expected speaker Draco, got: "${parsedLive.speaker}"`);
assert(parsedLive.backgroundId === 'bedroom_night', 'Expected backgroundId bedroom_night');
assert(parsedLive.choices?.length === 2, `Expected 2 choices, got: ${parsedLive.choices?.length}`);
assert(
  !JSON.stringify(parsedLive).includes('Internal reasoning'),
  'Live response parser must never expose reasoning_content'
);
console.log('✅ Test 5 Passed: Live DeepSeek response parsed and sanitized with zero leakage.\n');

// -----------------------------------------------------------------------------
// Test 6: Malformed message produces a safe parsing error rather than dumping raw JSON
// -----------------------------------------------------------------------------
console.log('Test 6: Malformed message produces safe parsing error');
const malformedThinkingOnly = {
  message_id: 9999,
  parent_id: 9998,
  model: 'deepseek-reasoner',
  role: 'ASSISTANT',
  thinking_enabled: true,
  content: [
    {
      id: 1,
      type: 'THINK',
      content: 'Only internal thinking here. No final user-facing text block was produced.',
    },
  ],
};

const malformedExtracted = DeepSeekParser.extractUserFacingContent(malformedThinkingOnly);
assert(
  malformedExtracted === '',
  `Expected empty string for message without user-facing content, got: "${malformedExtracted}"`
);
assert(!malformedExtracted.includes('9999'), 'Must not dump raw JSON containing 9999');
assert(!malformedExtracted.includes('message_id'), 'Must not dump raw JSON metadata');

let threwSafeError = false;
try {
  StoryImporterService.parseConversationTranscript(
    JSON.stringify([malformedThinkingOnly]),
    'corrupted_transcript.json'
  );
} catch (err: any) {
  threwSafeError = true;
  assert(
    err.message.includes('internal reasoning') || err.message.includes('user-facing'),
    `Expected descriptive parsing error, got: "${err.message}"`
  );
}
assert(threwSafeError, 'Expected parseConversationTranscript to throw a safe descriptive error');
console.log('✅ Test 6 Passed: Malformed message safely caught and rejected without dumping raw JSON.\n');

// -----------------------------------------------------------------------------
// Test 7: Branching conversation history traversal
// -----------------------------------------------------------------------------
console.log('Test 7: Branching conversation history traversal');
const branchingTranscript = [
  { message_id: 1, parent_id: null, role: 'user', content: 'Step forward' },
  { message_id: 2, parent_id: 1, role: 'assistant', content: 'Old abandoned branch response' },
  { message_id: 3, parent_id: 1, role: 'assistant', content: 'Active branch response' },
  { message_id: 4, parent_id: 3, role: 'user', content: 'Take his hand' },
  { message_id: 5, parent_id: 4, role: 'assistant', content: 'You walk down the corridor together.' },
];

const resolvedBranch = DeepSeekParser.resolveConversationBranch(branchingTranscript);
const resolvedIds = resolvedBranch.map((m) => m.message_id);
assert(
  JSON.stringify(resolvedIds) === JSON.stringify([1, 3, 4, 5]),
  `Expected branch [1, 3, 4, 5], got: ${JSON.stringify(resolvedIds)}`
);
assert(!resolvedIds.includes(2), 'Abandoned branch message 2 must be excluded');
console.log('✅ Test 7 Passed: Followed selected conversation branch cleanly.\n');

// -----------------------------------------------------------------------------
// Test 8: Exact DeepSeek typed content block (type: RESPONSE) with metadata fields
// -----------------------------------------------------------------------------
console.log('Test 8: Exact DeepSeek RESPONSE block with metadata and escaped newlines');
const test8ResponseBlock = {
  id: 3,
  type: 'RESPONSE',
  content:
    'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.',
  elapsed_secs: 12,
  references: [],
  stage_id: 'stage_hosp_01',
  has_pending_fragment: false,
  auto_continue: false,
};

const extracted8 = DeepSeekParser.extractUserFacingContent(test8ResponseBlock);
const expected8Start = 'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you';

assert(
  extracted8.startsWith(expected8Start),
  `Expected extracted narrative to start with:\n"${expected8Start}"\nGot:\n"${extracted8}"`
);
assert(!extracted8.includes('elapsed_secs'), 'Must not contain elapsed_secs');
assert(!extracted8.includes('stage_id'), 'Must not contain stage_id');
assert(!extracted8.includes('has_pending_fragment'), 'Must not contain has_pending_fragment');
assert(!extracted8.includes('auto_continue'), 'Must not contain auto_continue');
assert(!extracted8.includes('RESPONSE'), 'Must not contain block type RESPONSE');
assert(!extracted8.includes('{') && !extracted8.includes('}'), 'Must not contain JSON wrapper braces');
assert(!extracted8.includes('\\n'), 'Literal \\n must be replaced by real paragraph breaks');
assert(extracted8.includes('\n\n'), 'Must contain real newline paragraph breaks');

const speaker8 = DeepSeekParser.determineSpeaker(undefined, 'assistant', extracted8, ['Draco']);
assert(speaker8.speaker === 'Narrator', `Expected speaker "Narrator" for second-person prose, got: "${speaker8.speaker}"`);
assert(speaker8.speaker !== 'ASSISTANT', 'Speaker must never be ASSISTANT');
console.log('✅ Test 8 Passed: Exact DeepSeek RESPONSE block extracted cleanly without JSON or metadata.\n');

// -----------------------------------------------------------------------------
// Test 9: Serialized JSON string containing the DeepSeek RESPONSE fragment
// -----------------------------------------------------------------------------
console.log('Test 9: Serialized JSON string containing DeepSeek RESPONSE block and trailing choices');
const serializedDeepSeekString = JSON.stringify({
  id: 3,
  type: 'RESPONSE',
  content:
    'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you.\n\nWhat do you do?\n1. Reach out and touch his hand\n2. Ask about the dark mark\n3. Leave the room silently',
  elapsed_secs: 14,
  references: [],
  stage_id: 'stage_hosp_42',
  has_pending_fragment: false,
  auto_continue: false,
});

assert(DeepSeekParser.isSerializedDeepSeekJson(serializedDeepSeekString), 'Must be identified as serialized DeepSeek JSON');

const extracted9 = DeepSeekParser.extractUserFacingContent(serializedDeepSeekString);
const { cleanDialogue: clean9, choices: choices9 } = DeepSeekParser.extractChoices(extracted9);

assert(
  clean9 === 'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you.',
  `Expected clean dialogue without choices or JSON, got: "${clean9}"`
);
assert(choices9.length === 3, `Expected 3 interactive choices, got ${choices9.length}`);
assert(choices9[0].text === 'Reach out and touch his hand', `Expected choice 1, got "${choices9[0].text}"`);
assert(choices9[1].text === 'Ask about the dark mark', `Expected choice 2, got "${choices9[1].text}"`);
assert(choices9[2].text === 'Leave the room silently', `Expected choice 3, got "${choices9[2].text}"`);
assert(!clean9.includes('elapsed_secs'), 'Clean dialogue must not contain metadata elapsed_secs');
assert(!clean9.includes('stage_hosp_42'), 'Clean dialogue must not contain stage_id');
console.log('✅ Test 9 Passed: Serialized DeepSeek string unwrapped and choices separated cleanly.\n');

// -----------------------------------------------------------------------------
// Test 10: Automatic Story Record Repair (sanitizeStoryRecord)
// -----------------------------------------------------------------------------
console.log('Test 10: Automatic Story Record Repair on polluted IndexedDB history');
const pollutedStoryRecord: ImportedStoryRecord = {
  id: 'story_polluted_test',
  title: 'Corrupted Hospital Wing Story',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  transcriptFileName: 'deepseek_export.json',
  originalTranscriptJson: '{}',
  parsedMessages: [
    {
      id: 'm1',
      role: 'user',
      speaker: 'Player',
      content: 'I pull up a chair next to his bed.',
      timestamp: Date.now() - 10000,
    },
    {
      id: 'm2',
      role: 'assistant',
      speaker: 'ASSISTANT', // Corrupted metadata speaker
      content: JSON.stringify({ // Corrupted raw JSON content
        id: 3,
        type: 'RESPONSE',
        content: 'You say nothing.\\n\\nYou just sit with him.\\n\\nThe quiet of the Hospital Wing wraps around the two of you...',
        elapsed_secs: 12,
        references: [],
        stage_id: 'stage_hosp_01',
        has_pending_fragment: false,
        auto_continue: false,
      }),
      timestamp: Date.now(),
    },
  ],
  hasStoryBible: true,
  storyBibleFileName: 'Story_Bible.txt',
  originalStoryBibleText: '# Story Bible\nDraco is in the Hospital Wing.',
  editedStoryBibleText: '# Story Bible\nDraco is in the Hospital Wing.',
  editableSummary: JSON.stringify({ summary: 'A quiet night in the hospital wing' }),
  extractedContinuityRules: ['Hospital Wing is quiet'],
  extractedCharacterProfiles: [{ name: 'Draco Malfoy', facts: ['Recovering in bed'] }],
  detectedCharacters: ['Draco Malfoy'],
  potentialConflicts: [],
  continuationPoint: {
    lastSpeaker: 'ASSISTANT', // Corrupted speaker
    lastDialogue: JSON.stringify({ // Corrupted dialogue
      id: 3,
      type: 'RESPONSE',
      content:
        'You say nothing.\\n\\nYou just sit with him.\\n\\nThe quiet of the Hospital Wing wraps around the two of you...\\n\\nWhat do you do?\\n1. Touch his hand\\n2. Ask why he is hurt',
      elapsed_secs: 15,
      stage_id: 'stage_99',
    }),
    narration: 'Silver moonlight through the arched windows.',
    backgroundId: 'hospital_wing',
    characters: [],
  },
};

const { repairedStory, wasRepaired, repairCount } = DeepSeekParser.sanitizeStoryRecord(pollutedStoryRecord);

assert(wasRepaired === true, 'Story must be marked as repaired');
assert(repairCount >= 2, `Expected at least 2 repaired elements, got ${repairCount}`);

// Verify continuationPoint was repaired
assert(
  repairedStory.continuationPoint.lastSpeaker === 'Narrator',
  `Expected repaired speaker "Narrator", got "${repairedStory.continuationPoint.lastSpeaker}"`
);
assert(
  repairedStory.continuationPoint.lastDialogue.startsWith('You say nothing.\n\nYou just sit with him.'),
  `Expected clean dialogue, got: "${repairedStory.continuationPoint.lastDialogue}"`
);
assert(!repairedStory.continuationPoint.lastDialogue.includes('{'), 'Must not contain JSON bracket');
assert(!repairedStory.continuationPoint.lastDialogue.includes('elapsed_secs'), 'Must not contain elapsed_secs');
assert(!repairedStory.continuationPoint.lastDialogue.includes('\\n'), 'Must not contain literal \\n');
assert(
  Boolean(repairedStory.continuationPoint.choices && repairedStory.continuationPoint.choices.length === 2),
  `Expected 2 extracted choices, got ${repairedStory.continuationPoint.choices?.length}`
);

// Verify parsedMessages[1] was repaired
const repairedMsg2 = repairedStory.parsedMessages[1];
assert(repairedMsg2.speaker === 'Narrator', `Expected message speaker "Narrator", got "${repairedMsg2.speaker}"`);
assert(!repairedMsg2.content.includes('{'), 'Repaired message content must not contain JSON bracket');
assert(!repairedMsg2.content.includes('elapsed_secs'), 'Repaired message content must not contain elapsed_secs');
assert(repairedMsg2.content.includes('\n\n'), 'Repaired message content must have real line breaks');

// Verify Story Bible is 100% preserved
assert(
  repairedStory.originalStoryBibleText === pollutedStoryRecord.originalStoryBibleText,
  'Original Story Bible must be preserved'
);
assert(
  repairedStory.extractedCharacterProfiles?.length === 1,
  'Character profiles must be preserved'
);

console.log('✅ Test 10 Passed: Story history repaired in-place, preserving Story Bible and restoring clean prose.\n');

// -----------------------------------------------------------------------------
// Test 11: cleanProse with unclosed streaming fragment and metadata
// -----------------------------------------------------------------------------
console.log('Test 11: cleanProse on unclosed DeepSeek fragment with metadata');
const rawUnclosedFragment = `{"id":3,"type":"RESPONSE","content":"You say nothing.\\n\\nYou just sit with him...\\n\\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.","elapsed_secs":12,"references":[],"stage_id":"stage_hosp_01","has_pending_fragment":false,"auto_continue":false}`;
const clean11 = DeepSeekParser.cleanProse(rawUnclosedFragment);

assert(clean11.startsWith('You say nothing.\n\nYou just sit with him.'), `Expected clean prose, got: "${clean11}"`);
assert(!clean11.includes('elapsed_secs'), 'Must not leak elapsed_secs');
assert(!clean11.includes('stage_hosp_01'), 'Must not leak stage_id');
assert(!clean11.includes('{') && !clean11.includes('}'), 'Must not contain JSON braces');
assert(!clean11.includes('\\n'), 'Must not contain literal \\n');
assert(clean11.includes('\n\n'), 'Must contain true paragraph newlines');
console.log('✅ Test 11 Passed: cleanProse stripped JSON wrappers and metadata from fragmented response.\n');

// -----------------------------------------------------------------------------
// Test 12: DeepSeek export JSON format with chat_session, THINK blocks, and metadata
// -----------------------------------------------------------------------------
console.log('Test 12: DeepSeek export JSON with chat_session, THINK blocks, model names, and metadata');
const deepseekExportPayload = {
  chat_session: {
    id: "session_hp_roleplay_001",
    title: "Harry Potter & Draco Roleplay",
    messages: [
      {
        message_id: 101,
        parent_id: null,
        model: "deepseek-chat",
        role: "user",
        content: "I step into the Slytherin common room quietly, closing the portrait door behind me."
      },
      {
        message_id: 102,
        parent_id: 101,
        model: "deepseek-reasoner",
        role: "assistant",
        thinking_enabled: true,
        ban_edit: false,
        content: [
          {
            id: 1,
            type: "THINK",
            content: "The user entered the Slytherin common room quietly. Draco should be sitting by the green hearth, brooding."
          },
          {
            id: 2,
            type: "RESPONSE",
            content: "*The green flames of the hearth cast long emerald shadows across the leather armchairs.* Draco doesn't turn his head immediately. \"You took your time getting here.\""
          }
        ],
        elapsed_secs: 14.8,
        references: [],
        stage_id: "slyth_common_01",
        has_pending_fragment: false,
        auto_continue: false
      },
      {
        message_id: 103,
        parent_id: 102,
        model: "deepseek-chat",
        role: "user",
        content: "I walk over to the hearth and sit in the armchair opposite him. \"Filch was prowling near the dungeons.\""
      },
      {
        message_id: 104,
        parent_id: 103,
        model: "deepseek-reasoner",
        role: "assistant",
        thinking_enabled: true,
        ban_edit: false,
        content: [
          {
            id: 1,
            type: "THINK",
            content: "Draco scoffs at the mention of Filch, then looks up with a mixture of relief and veiled irritation."
          },
          {
            id: 2,
            type: "RESPONSE",
            content: "Draco scoffs softly, his gray eyes catching the firelight. \"Filch is an idiot, but the prefects aren't.\"\n\nHe leans forward, resting his elbows on his knees.\n\n\"Did anyone see you?\""
          }
        ],
        elapsed_secs: 18.2,
        references: [],
        stage_id: "slyth_common_02",
        has_pending_fragment: false,
        auto_continue: false
      }
    ]
  }
};

const result12 = StoryImporterService.parseConversationTranscript(
  JSON.stringify(deepseekExportPayload),
  "HP (1).json"
);

assert(result12.messages.length === 4, `Expected 4 recovered messages, got ${result12.messages.length}`);
assert(result12.userMessageCount === 2, `Expected 2 user messages, got ${result12.userMessageCount}`);
assert(result12.assistantMessageCount === 2, `Expected 2 assistant messages, got ${result12.assistantMessageCount}`);
assert(result12.skippedReasoningCount === 0, `Expected 0 skipped standalone reasoning turns, got ${result12.skippedReasoningCount}`);
assert(result12.messages[0].role === 'user', 'First message must be user role');
assert(result12.messages[0].speaker === 'Player', 'First message speaker must be Player');
assert(result12.messages[1].role === 'assistant', 'Second message must be assistant role');
assert(result12.messages[1].speaker === 'Narrator', `Second message has third-person narrative so must be Narrator, got ${result12.messages[1].speaker}`);
assert(result12.messages[3].role === 'assistant', 'Fourth message must be assistant role');
assert(result12.messages[3].speaker === 'Draco', `Fourth message is explicit Draco speech so must be Draco, got ${result12.messages[3].speaker}`);
assert(!result12.messages[1].content.includes('THINK'), 'Message 1 must not contain THINK block');
assert(!result12.messages[1].content.includes('The user entered the Slytherin'), 'Message 1 must not contain internal reasoning');
assert(!result12.messages[1].content.includes('elapsed_secs'), 'Message 1 must not contain elapsed_secs');
assert(!result12.messages[1].content.includes('{'), 'Message 1 must not contain JSON braces');
assert(result12.messages[3].content.includes('\n\n'), 'Message 3 must have true paragraph newlines');
console.log('✅ Test 12 Passed: DeepSeek export with chat_session, THINK blocks, and metadata parsed cleanly.\n');

// -----------------------------------------------------------------------------
// Test 13: Assistant message containing ONLY internal reasoning is skipped cleanly
// -----------------------------------------------------------------------------
console.log('Test 13: Assistant message with ONLY internal reasoning is skipped without error');
const exportWithReasoningOnlyTurn = [
  {
    message_id: 1,
    role: "user",
    content: "Are you ready?"
  },
  {
    message_id: 2,
    role: "assistant",
    model: "deepseek-reasoner",
    type: "THINK",
    content: "The user asks if I am ready. I need to consider my strategy first... No response text yet."
  },
  {
    message_id: 3,
    role: "assistant",
    content: [
      {
        id: 1,
        type: "RESPONSE",
        content: "Draco nods slowly. \"As ready as I'll ever be.\""
      }
    ]
  }
];

const result13 = StoryImporterService.parseConversationTranscript(
  JSON.stringify(exportWithReasoningOnlyTurn),
  "HP_interspersed_reasoning.json"
);

assert(result13.messages.length === 2, `Expected 2 user-facing messages, got ${result13.messages.length}`);
assert(result13.userMessageCount === 1, `Expected 1 user message, got ${result13.userMessageCount}`);
assert(result13.assistantMessageCount === 1, `Expected 1 assistant message, got ${result13.assistantMessageCount}`);
assert(result13.skippedReasoningCount === 1, `Expected 1 skipped reasoning turn, got ${result13.skippedReasoningCount}`);
assert(result13.messages[1].content === 'Draco nods slowly. "As ready as I\'ll ever be."', `Expected dialogue, got ${result13.messages[1].content}`);
console.log('✅ Test 13 Passed: Pure reasoning turn skipped cleanly without rejecting file or counting as an error.\n');

// -----------------------------------------------------------------------------
// Test 14: Nested serialized JSON inside message content with escaped newlines
// -----------------------------------------------------------------------------
console.log('Test 14: Nested serialized JSON string with escaped newlines');
const exportWithSerializedContentString = [
  {
    role: "user",
    content: "What do you think of Granger?"
  },
  {
    role: "assistant",
    content: '[{"id":1,"type":"THINK","content":"User is asking about Hermione Granger."},{"id":2,"type":"RESPONSE","content":"Draco snorts with disdain.\\n\\n\\"Granger is always sticking her nose where it doesn\'t belong.\\""}]'
  }
];

const result14 = StoryImporterService.parseConversationTranscript(
  JSON.stringify(exportWithSerializedContentString),
  "HP_serialized.json"
);

assert(result14.messages.length === 2, `Expected 2 messages, got ${result14.messages.length}`);
assert(result14.messages[1].speaker === 'Draco', `Expected speaker Draco, got ${result14.messages[1].speaker}`);
assert(!result14.messages[1].content.includes('THINK'), 'Must not contain THINK');
assert(!result14.messages[1].content.includes('{'), 'Must not contain JSON bracket');
assert(!result14.messages[1].content.includes('\\n'), 'Must not contain literal \\n');
assert(result14.messages[1].content.includes('\n\n'), 'Must contain real paragraph breaks');
assert(result14.messages[1].content.includes('Granger is always sticking her nose'), 'Must contain character dialogue');
console.log('✅ Test 14 Passed: Nested serialized JSON string extracted and unescaped.\n');

// -----------------------------------------------------------------------------
// Test 15: Branching conversation with mixed string/number IDs
// -----------------------------------------------------------------------------
console.log('Test 15: Branching conversation with mixed string/number IDs');
const mixedBranchTranscript = {
  data: {
    biz_data: {
      chat_messages: [
        { id: "1", parent_id: null, role: "user", content: "Hello" },
        { id: 2, parent_id: "1", role: "assistant", content: "Dead branch response" },
        { id: 3, parent_id: "1", role: "assistant", content: "Active branch response" },
        { id: "4", parent_id: 3, role: "user", content: "Let us go" },
        { id: "5", parent_id: "4", role: "assistant", content: "Together they departed." }
      ]
    }
  }
};

const result15 = StoryImporterService.parseConversationTranscript(
  JSON.stringify(mixedBranchTranscript),
  "HP_biz_data.json"
);

assert(result15.messages.length === 4, `Expected 4 messages in active branch, got ${result15.messages.length}`);
assert(result15.messages[0].content === 'Hello', 'Message 1 must be Hello');
assert(result15.messages[1].content === 'Active branch response', 'Message 2 must be Active branch response');
assert(result15.messages[2].content === 'Let us go', 'Message 3 must be Let us go');
assert(result15.messages[3].content === 'Together they departed.', 'Message 4 must be Together they departed.');
console.log('✅ Test 15 Passed: Deeply nested biz_data and mixed string/number branching resolved accurately.\n');

// -----------------------------------------------------------------------------
// Test 16: Chapter heading and third-person prose are NOT automatically labeled Draco
// -----------------------------------------------------------------------------
console.log('Test 16: Chapter heading and third-person prose are attributed to Narrator, not Draco');
const chapterHeadingPayload = [
  {
    role: "assistant",
    content: "# Chapter One: The Grey Line\n\nThe snow fell silently over the turrets of Hogwarts. Draco sat in the Slytherin common room, his fingers tracing the spine of a dark leather journal."
  }
];

const result16 = StoryImporterService.parseConversationTranscript(
  JSON.stringify(chapterHeadingPayload),
  "HP_chapter.json"
);

assert(result16.messages.length === 1, 'Expected 1 message');
assert(result16.messages[0].role === 'assistant', 'Role must remain assistant');
assert(result16.messages[0].speaker === 'Narrator', `Chapter heading must be attributed to Narrator, got "${result16.messages[0].speaker}"`);
assert(result16.messages[0].classification === 'narration', 'Classification must be narration');
assert(result16.messages[0].content.startsWith('# Chapter One: The Grey Line'), 'Original story text must be 100% preserved');
console.log('✅ Test 16 Passed: Chapter heading correctly attributed to Narrator without modifying text.\n');

// -----------------------------------------------------------------------------
// Test 17: User messages containing Story Bible or System instructions are not labeled Player
// -----------------------------------------------------------------------------
console.log('Test 17: User messages containing Story Bible or System instructions are classified properly');
const instructionsPayload = [
  {
    role: "user",
    content: "[Story Bible - Character Facts: Draco is an undercover spy. Rules: Magic cannot be used in muggle areas.]"
  },
  {
    role: "user",
    content: "System: Please roleplay as Draco Malfoy in a slow-burn romance setting."
  },
  {
    role: "user",
    content: "I close the door behind me and whisper, \"Are you sure we're alone?\""
  }
];

const result17 = StoryImporterService.parseConversationTranscript(
  JSON.stringify(instructionsPayload),
  "HP_instructions.json"
);

assert(result17.messages.length === 3, 'Expected 3 messages');
// Message 0: Story Bible
assert(result17.messages[0].role === 'user', 'Role must remain user');
assert(result17.messages[0].speaker === 'Unspecified', `Story Bible must have speaker Unspecified, got "${result17.messages[0].speaker}"`);
assert(result17.messages[0].classification === 'story_bible', 'Classification must be story_bible');

// Message 1: System instruction
assert(result17.messages[1].role === 'user', 'Role must remain user');
assert(result17.messages[1].speaker === 'Unspecified', `System instruction must have speaker Unspecified, got "${result17.messages[1].speaker}"`);
assert(result17.messages[1].classification === 'system_instruction', 'Classification must be system_instruction');

// Message 2: In-game player action
assert(result17.messages[2].role === 'user', 'Role must remain user');
assert(result17.messages[2].speaker === 'Player', `Player action must have speaker Player, got "${result17.messages[2].speaker}"`);
assert(result17.messages[2].classification === 'dialogue', 'Classification must be dialogue');
console.log('✅ Test 17 Passed: Story Bible and System Instructions distinguished from in-game Player actions.\n');

// -----------------------------------------------------------------------------
// Test 18: Explicit character dialogue is attributed to that character
// -----------------------------------------------------------------------------
console.log('Test 18: Explicit character dialogue prefix is attributed to the character');
const explicitDialoguePayload = [
  {
    role: "assistant",
    content: "**Draco:** \"Stay behind me. The shadows in this corridor have teeth.\""
  },
  {
    role: "assistant",
    content: "**Hermione:** \"Don't be ridiculous, Draco. It's just an old enchantment.\""
  }
];

const result18 = StoryImporterService.parseConversationTranscript(
  JSON.stringify(explicitDialoguePayload),
  "HP_dialogue.json"
);

assert(result18.messages[0].speaker === 'Draco', `Expected Draco, got "${result18.messages[0].speaker}"`);
assert(result18.messages[0].role === 'assistant', 'Role must be assistant');
assert(result18.messages[1].speaker === 'Hermione', `Expected Hermione, got "${result18.messages[1].speaker}"`);
assert(result18.messages[1].role === 'assistant', 'Role must be assistant');
console.log('✅ Test 18 Passed: Explicit character dialogue accurately attributed to Draco and Hermione.\n');

console.log('-----------------------------------------------------------------------------');
console.log('🎉 ALL 18 REGRESSION TESTS PASSED WITH 100% SUCCESS! 🎉');
console.log('-----------------------------------------------------------------------------');

