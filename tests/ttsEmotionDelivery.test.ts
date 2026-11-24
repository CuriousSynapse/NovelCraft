import {
  CHARACTER_VOICES,
  FISH_AUDIO_MODELS,
  StorageLike,
  clearFishAudioSettings,
  isValidFishAudioModel,
  loadFishAudioSettings,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import {
  AudioPlayerLike,
  FISH_AUDIO_PROXY_ENDPOINT,
  FishAudioService,
} from '../src/services/fishAudioService';
import {
  analyzeDialogueEmotionalTone,
  formatFishAudioInstructionTag,
  prepareFishAudioDialogue,
  stripInjectedTtsTags,
} from '../src/services/ttsEmotionService';
import { CharacterAsset } from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => (store.has(key) ? store.get(key)! : null),
    setItem: (key, val) => {
      store.set(key, val);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

class MockAudioPlayer implements AudioPlayerLike {
  src: string;
  currentTime = 0;
  paused = true;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(src: string) {
    this.src = src;
  }
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
}

const makeExpr = (expression: string) => ({
  expression,
  blobId: `blob_${expression}`,
  label: expression,
  mimeType: 'image/png',
  updatedAt: 1,
});

const dracoAsset: CharacterAsset = {
  id: 'char_draco',
  name: 'Draco Malfoy',
  role: 'Rival Slytherin Aristocrat',
  description: 'Sharp-tongued, sarcastic Slytherin heir who hides tension behind dry mockery.',
  tags: ['sarcastic', 'aloof', 'rival'],
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'right',
  updatedAt: 1,
  expressions: { neutral: makeExpr('neutral'), smirk: makeExpr('smirk'), angry: makeExpr('angry') },
};

const hermioneAsset: CharacterAsset = {
  id: 'char_hermione',
  name: 'Hermione Granger',
  role: 'Composed, analytical Gryffindor prefect',
  description: 'Articulate, precise, supportive friend when sincere.',
  tags: ['composed', 'analytical', 'warm', 'loyal'],
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'right',
  updatedAt: 1,
  expressions: { neutral: makeExpr('neutral'), happy: makeExpr('happy'), angry: makeExpr('angry') },
};

const lunaAsset: CharacterAsset = {
  id: 'char_luna',
  name: 'Luna Lovegood',
  role: 'Dreamy Ravenclaw',
  description: 'Gentle, serene, soft-spoken and unusually matter-of-fact.',
  tags: ['dreamy', 'gentle', 'serene'],
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'right',
  updatedAt: 1,
  expressions: { neutral: makeExpr('neutral') },
};

async function runTests() {
  console.log('--- Running Automatic Fish Audio Emotional Delivery Tests ---\n');

  // Test Case 1: Sarcastic Compliment
  const sarcasticPrep = prepareFishAudioDialogue({
    dialogueText: '"Oh, you did a good job."',
    speaker: 'Draco Malfoy',
    narrationText: 'Draco leans against the stone pillar with a slow, mocking smirk after the cauldron boiled over.',
    character: dracoAsset,
    allCharacters: [dracoAsset, hermioneAsset],
    recentHistory: [
      {
        speaker: 'Narrator',
        narration: 'The potion exploded across the workbench, leaving blackened soot everywhere.',
        dialogue: '',
      },
    ],
  });
  assert(
    sarcasticPrep.resolution.toneKey === 'sarcastic',
    `Test 1 failed: expected sarcastic, got "${sarcasticPrep.resolution.toneKey}" (${sarcasticPrep.resolution.reason})`
  );
  assert(
    sarcasticPrep.ttsText.startsWith('[sarcastic') &&
      sarcasticPrep.ttsText.endsWith('Oh, you did a good job.'),
    `Test 1 failed: unexpected ttsText "${sarcasticPrep.ttsText}"`
  );
  assert(
    sarcasticPrep.originalDialogue === '"Oh, you did a good job."',
    'Test 1 failed: originalDialogue must remain untouched'
  );
  console.log('✓ Test 1: Sarcastic compliment detected and tagged strictly for TTS');

  // Test Case 2: Sincere Compliment
  const sincerePrep = prepareFishAudioDialogue({
    dialogueText: 'You did a good job.',
    speaker: 'Hermione Granger',
    narrationText: 'Hermione smiles warmly and nods approvingly at your spellwork.',
    character: hermioneAsset,
    allCharacters: [dracoAsset, hermioneAsset],
    aiEmotion: 'warm',
  });
  assert(
    sincerePrep.resolution.toneKey === 'sincere' || sincerePrep.resolution.toneKey === 'affectionate',
    `Test 2 failed: expected sincere/affectionate, got "${sincerePrep.resolution.toneKey}"`
  );
  assert(
    sincerePrep.ttsText.startsWith('[warm') && sincerePrep.ttsText.endsWith('You did a good job.'),
    `Test 2 failed: expected warm/sincere tag, got "${sincerePrep.ttsText}"`
  );
  console.log('✓ Test 2: Sincere compliment cleanly separated from sarcastic compliment');

  // Test Case 3: Angry Dialogue
  const angryPrep = prepareFishAudioDialogue({
    dialogueText: 'Stay away from me! *glares furiously*',
    speaker: 'Draco Malfoy',
    narrationText: 'Draco slams his palm against the desk, furious.',
    character: dracoAsset,
  });
  assert(
    angryPrep.resolution.toneKey === 'angry',
    `Test 3 failed: expected angry, got "${angryPrep.resolution.toneKey}"`
  );
  assert(
    angryPrep.ttsText === '[angry, sharp] Stay away from me!',
    `Test 3 failed: expected "[angry, sharp] Stay away from me!", got "${angryPrep.ttsText}"`
  );
  console.log('✓ Test 3: Angry dialogue tagged and stage cue stripped');

  // Test Case 4: Whispered Dialogue
  const whisperPrep = prepareFishAudioDialogue({
    dialogueText: 'Keep quiet, Filch is right outside.',
    speaker: 'Hermione Granger',
    narrationText: 'Hermione leans close and whispers under her breath behind the tapestry.',
    character: hermioneAsset,
  });
  assert(
    whisperPrep.resolution.toneKey === 'whispering',
    `Test 4 failed: expected whispering, got "${whisperPrep.resolution.toneKey}"`
  );
  assert(
    whisperPrep.ttsText === '[whispering] Keep quiet, Filch is right outside.',
    `Test 4 failed: got "${whisperPrep.ttsText}"`
  );
  console.log('✓ Test 4: Whispered dialogue produces [whispering] instruction');

  // Test Case 5: Neutral Dialogue & Calm Question Restraint
  const neutralPrep = prepareFishAudioDialogue({
    dialogueText: 'The library closes at eight tonight.',
    speaker: 'Hermione Granger',
    narrationText: 'Hermione glances up from her parchment before turning a page.',
    character: hermioneAsset,
  });
  assert(
    neutralPrep.resolution.toneKey === 'neutral' &&
      neutralPrep.resolution.instructionTag === null &&
      neutralPrep.ttsText === 'The library closes at eight tonight.',
    `Test 5a failed: neutral dialogue must remain untagged, got "${neutralPrep.ttsText}"`
  );

  const calmQuestionPrep = prepareFishAudioDialogue({
    dialogueText: 'Are we meeting in the library after Charms?',
    speaker: 'Hermione Granger',
    narrationText: 'Hermione closes her textbook and walks beside you.',
    character: hermioneAsset,
    aiEmotion: 'confused', // Should be rejected by anti-contradiction check!
  });
  assert(
    calmQuestionPrep.resolution.toneKey === 'neutral' &&
      calmQuestionPrep.ttsText === 'Are we meeting in the library after Charms?',
    `Test 5b failed: plain question must NOT be falsely tagged confused/curious, got "${calmQuestionPrep.ttsText}"`
  );
  console.log('✓ Test 5: Neutral prose and calm questions remain natural & untagged');

  // Test Case 6: Consecutive Sentences / Multi-beat Emotional Continuity (No tag spam or emotional whiplash)
  const beat1 = prepareFishAudioDialogue({
    dialogueText: 'You ruined the entire antidote!',
    speaker: 'Draco Malfoy',
    narrationText: 'Draco steps forward angrily.',
    character: dracoAsset,
  });
  assert(beat1.resolution.toneKey === 'angry', 'Beat 1 should detect angry');

  const beat2 = prepareFishAudioDialogue({
    dialogueText: 'And I am not letting you near the cauldron again.',
    speaker: 'Draco Malfoy',
    narrationText: 'He sweeps his cloak back and stares at the spilled glass.',
    character: dracoAsset,
    previousTtsTone: {
      speaker: 'Draco Malfoy',
      toneKey: beat1.resolution.toneKey,
      instructionTag: beat1.resolution.instructionTag,
    },
  });
  assert(
    beat2.resolution.toneKey === 'angry' &&
      beat2.resolution.source === 'preserved_consecutive' &&
      beat2.ttsText === '[angry, sharp] And I am not letting you near the cauldron again.',
    `Test 6 failed: consecutive beat should preserve angry delivery cleanly, got "${beat2.ttsText}" (${beat2.resolution.source})`
  );
  // Multi-sentence single line gets ONE leading tag, never per-sentence tag spam
  const multiSentence = prepareFishAudioDialogue({
    dialogueText: 'You ruined the antidote! Stay back from the table. We are starting over.',
    speaker: 'Draco Malfoy',
    character: dracoAsset,
  });
  const tagOccurrences = (multiSentence.ttsText.match(/\[[^\]]+\]/g) || []).length;
  assert(
    tagOccurrences === 1,
    `Test 6 failed: multi-sentence beat must have exactly 1 leading tag, found ${tagOccurrences} in "${multiSentence.ttsText}"`
  );
  console.log('✓ Test 6: Consecutive beats preserve emotional continuity without tag spam');

  // Test Case 7 & 8: Strict separation — visible dialogue & history NEVER contain TTS tags
  const rawInput = 'Oh, you did a good job.';
  const mutCheck = prepareFishAudioDialogue({
    dialogueText: rawInput,
    speaker: 'Draco Malfoy',
    narrationText: 'Draco scoffs dryly.',
    character: dracoAsset,
  });
  assert(mutCheck.originalDialogue === rawInput, 'Test 7 failed: originalDialogue altered');
  assert(mutCheck.cleanSpokenText === rawInput, 'Test 7 failed: cleanSpokenText altered');
  assert(mutCheck.ttsText.startsWith('[sarcastic'), 'Test 7 failed: ttsText missing tag');
  assert(
    stripInjectedTtsTags(mutCheck.ttsText) === rawInput,
    'Test 8 failed: stripInjectedTtsTags safeguard must restore pure visible text'
  );

  const historySnapshot = [
    { speaker: 'Draco Malfoy', dialogue: rawInput, narration: 'Draco scoffs dryly.' },
  ];
  const historySerializedBefore = JSON.stringify(historySnapshot);
  prepareFishAudioDialogue({
    dialogueText: historySnapshot[0].dialogue,
    speaker: historySnapshot[0].speaker,
    narrationText: historySnapshot[0].narration,
    recentHistory: historySnapshot,
  });
  assert(
    JSON.stringify(historySnapshot) === historySerializedBefore,
    'Test 8 failed: recentHistory / dialogue history must never be mutated'
  );
  console.log('✓ Tests 7 & 8: Visible dialogue and conversation history remain 100% free of TTS tags');

  // Test Case 9, 10 & 11: Character Voice Mapping Preservation, Models (s2-pro / s2.1-pro-free / drama-3),
  // Square-bracket Syntax, Manual Override, and Disabling Auto Mode
  assert(
    FISH_AUDIO_MODELS.includes('s2-pro') &&
      FISH_AUDIO_MODELS.includes('s2.1-pro-free') &&
      FISH_AUDIO_MODELS.includes('drama-3') &&
      isValidFishAudioModel('drama-3'),
    'Test 11 failed: s2-pro, s2.1-pro-free, and drama-3 must all be supported'
  );

  // Confirm square-bracket syntax for every supported model and NEVER legacy S1 (tag) syntax
  for (const modelName of FISH_AUDIO_MODELS) {
    const tag = formatFishAudioInstructionTag('sarcastic, dry delivery', modelName);
    assert(
      tag === '[sarcastic, dry delivery]',
      `Test 11 failed: model ${modelName} must use [tag] syntax, got "${tag}"`
    );
  }

  // Test Luna gentle dreamy nuance
  const lunaRes = analyzeDialogueEmotionalTone({
    dialogueText: 'Perhaps the Wrackspurts are simply restless tonight.',
    speaker: 'Luna Lovegood',
    character: lunaAsset,
  });
  assert(
    lunaRes.instructionTag === '[gentle, dreamy]',
    `Expected Luna dreamy gentle delivery, got "${lunaRes.instructionTag}"`
  );

  // Test FishAudioService end-to-end with storage persistence, multiple speakers, manual override, and disable
  const storage = createMemoryStorage();
  saveFishAudioSettings(
    {
      model: 'drama-3',
      defaultVoiceId: '',
      characterVoices: {
        'Hermione Granger': 'custom_hermione_voice_77',
      },
      autoEmotionEnabled: true,
    },
    storage
  );
  assert(
    loadFishAudioSettings(storage).autoEmotionEnabled === true &&
      loadFishAudioSettings(storage).model === 'drama-3',
    'Settings storage should persist drama-3 and autoEmotionEnabled'
  );

  const sentPayloads: Array<{ text: string; reference_id: string; model: string }> = [];
  const service = new FishAudioService({
    endpoint: FISH_AUDIO_PROXY_ENDPOINT,
    storage,
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      sentPayloads.push({
        text: body.text,
        reference_id: body.reference_id,
        model: body.model,
      });
      return new Response(new Blob([new Uint8Array([0x49, 0x44, 0x33])], { type: 'audio/mpeg' }), {
        status: 200,
      });
    },
    createAudio: (src) => new MockAudioPlayer(src),
    createObjectURL: () => 'blob:test',
    revokeObjectURL: () => {},
  });

  // Character 1: Draco Malfoy (mapped static voice + sarcastic context)
  await service.togglePlayDialogue({
    messageId: 'line_1',
    speaker: 'Draco Malfoy',
    text: 'Oh, you did a good job.',
    narrationText: 'Draco smirks dryly at your ruined potion.',
    character: dracoAsset,
  });
  service.stop();

  // Character 2: Hermione Granger (saved custom localStorage voice + sincere context)
  await service.togglePlayDialogue({
    messageId: 'line_2',
    speaker: 'Hermione Granger',
    text: 'You did a good job.',
    narrationText: 'Hermione smiles warmly and nods approvingly.',
    character: hermioneAsset,
  });
  service.stop();

  assert(
    sentPayloads[0].reference_id === CHARACTER_VOICES['Draco Malfoy'] &&
      sentPayloads[0].model === 'drama-3' &&
      sentPayloads[0].text === '[sarcastic, dry delivery] Oh, you did a good job.',
    `Test 9/11 failed for Draco: ${JSON.stringify(sentPayloads[0])}`
  );
  assert(
    sentPayloads[1].reference_id === 'custom_hermione_voice_77' &&
      sentPayloads[1].model === 'drama-3' &&
      sentPayloads[1].text === '[warm, sincere] You did a good job.',
    `Test 9/11 failed for Hermione: ${JSON.stringify(sentPayloads[1])}`
  );

  // Manual override on same messageId bypasses cache & applies custom instruction
  await service.togglePlayDialogue({
    messageId: 'line_2',
    speaker: 'Hermione Granger',
    text: 'You did a good job.',
    toneOverride: 'whispering',
  });
  service.stop();
  assert(
    sentPayloads[2].text === '[whispering] You did a good job.',
    `Manual tone override failed, got "${sentPayloads[2].text}"`
  );

  // Test 10: Globally disabling autoEmotionEnabled restores pure untagged TTS behavior
  saveFishAudioSettings(
    {
      model: 's2-pro',
      defaultVoiceId: '',
      characterVoices: { 'Hermione Granger': 'custom_hermione_voice_77' },
      autoEmotionEnabled: false,
    },
    storage
  );
  await service.togglePlayDialogue({
    messageId: 'line_1',
    speaker: 'Draco Malfoy',
    text: '*smirks* Oh, you did a good job.',
    narrationText: 'Draco smirks dryly.',
    character: dracoAsset,
  });
  service.stop();
  assert(
    sentPayloads[3].model === 's2-pro' && sentPayloads[3].text === 'Oh, you did a good job.',
    `Test 10 failed: disabling autoEmotionEnabled must strip tags & omit emotional tag, got ${JSON.stringify(sentPayloads[3])}`
  );

  clearFishAudioSettings(storage);
  console.log('✓ Tests 9, 10 & 11: Voice mappings, drama-3/s2-pro models, overrides, and auto-off fallback verified\n');
  console.log('✅ All Automatic Emotional Tone & Expressive Fish Audio TTS tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test runner failed:', err);
  process.exit(1);
});
