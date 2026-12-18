import {
  prepareFishAudioDialogue,
  PreviousTtsToneContext,
} from '../src/services/ttsEmotionService';
import {
  analyzeCharacterBeatEmotion,
  extractSpeakerOwnDialogueClauses,
} from '../src/services/expressionSelectionService';
import {
  AudioPlayerLike,
  FISH_AUDIO_PROXY_ENDPOINT,
  FishAudioService,
  buildAudioClipFingerprint,
} from '../src/services/fishAudioService';
import {
  StorageLike,
  loadFishAudioSettings,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  AutoPlaybackAudioStep,
  buildAutoPlaybackPlanForTurn,
} from '../src/services/autoStoryPlaybackService';
import type { CharacterAsset, StoryTurn } from '../src/types/vn';

function assert(condition: boolean, message: string): void {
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
    setTimeout(() => {
      this.paused = true;
      this.onended?.();
    }, 0);
  }

  pause() {
    this.paused = true;
  }
}

interface CapturedFishRequest {
  url: string;
  model: string;
  referenceId: string;
  text: string;
}

function createTestFishService() {
  const storage = createMemoryStorage();
  saveFishAudioSettings(
    {
      model: 's2-pro',
      defaultVoiceId: 'voice-default',
      narratorVoiceId: 'voice-narrator',
      characterVoices: {
        'Blaise Zabini': 'voice-blaise',
        'Hermione Granger': 'voice-hermione',
        'Draco Malfoy': 'voice-draco',
      },
      autoEmotionEnabled: true,
      inlineVocalCuesEnabled: true,
      dialogueTtsEnabled: true,
      narrativeTtsEnabled: true,
    },
    storage
  );

  const calls: CapturedFishRequest[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    calls.push({
      url,
      model: String(parsed.model || ''),
      referenceId: String(parsed.reference_id || ''),
      text: String(parsed.text || ''),
    });
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'X-Fish-Audio-Model': String(parsed.model || 's2-pro'),
      },
    });
  };

  const service = new FishAudioService({
    fetchFn,
    createAudio: (url) => new MockAudioPlayer(url),
    createObjectURL: () => `blob:mock-${calls.length}`,
    revokeObjectURL: () => {},
    storage,
    loadSettings: () => loadFishAudioSettings(storage),
    pauseDurationScale: 0,
  });

  return { service, calls, storage };
}

function makeCharacter(
  id: string,
  name: string,
  description: string,
  expressionNames: string[]
): CharacterAsset {
  const expressions: CharacterAsset['expressions'] = {};
  for (const expr of expressionNames) {
    expressions[expr] = {
      expression: expr,
      blobId: `blob_${id}_${expr}`,
      label: expr,
      mimeType: 'image/png',
      updatedAt: Date.now(),
    };
  }
  return {
    id,
    name,
    description,
    expressions,
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'center',
    updatedAt: Date.now(),
  };
}

const BLAISE_DIALOGUE =
  "[pause] I'll tell you one thing, since we're being plain. [pause] If you go to him and tell him what she's been saying, he'll be angry — but not at her. [pause] At himself. [pause] For not having shut it down already.";

const BLAISE_CHAR = makeCharacter(
  'char-blaise',
  'Blaise Zabini',
  'Composed, observant, understated, diplomatic, dry wit',
  ['neutral', 'serious', 'angry', 'concerned']
);

const HERMIONE_CHAR = makeCharacter(
  'char-hermione',
  'Hermione Granger',
  'Articulate, earnest, principled, composed under pressure',
  ['neutral', 'angry', 'happy']
);

const DRACO_CHAR = makeCharacter(
  'char-draco',
  'Draco Malfoy',
  'Sharp, guarded, aristocratic, sarcastic',
  ['neutral', 'smug', 'angry']
);

async function runTests() {
  console.log('🧪 Running Voice Emotion, Vocal Delivery & Vocal Events Regression Suite...\n');

  // =========================================================================
  // 1. EXACT BLAISE ZABINI DIALOGUE REGRESSION (ALL PERMUTATIONS + FISH PAYLOAD)
  // =========================================================================
  {
    const ownClauses = extractSpeakerOwnDialogueClauses(BLAISE_DIALOGUE);
    assert(
      ownClauses.hasThirdPartyOrDiscussedEmotion && !/\bangry\b/i.test(ownClauses.speakerOwnText),
      `Expected third-party "he'll be angry" to be stripped from speaker-own clauses, got: "${ownClauses.speakerOwnText}"`
    );

    // 1a. No AI metadata (pure textual + delivery analysis)
    const blaiseNoMeta = prepareFishAudioDialogue({
      dialogueText: BLAISE_DIALOGUE,
      speaker: 'Blaise Zabini',
      narrationText: 'Blaise lowers his voice slightly, his expression steady and deliberate.',
      character: BLAISE_CHAR,
      allCharacters: [BLAISE_CHAR],
      model: 's2-pro',
    });

    assert(
      blaiseNoMeta.resolution.emotion !== 'angry' && blaiseNoMeta.resolution.toneKey !== 'angry',
      `Blaise (no meta) must NEVER be classified as angry; got emotion=${blaiseNoMeta.resolution.emotion}, toneKey=${blaiseNoMeta.resolution.toneKey}`
    );
    assert(
      blaiseNoMeta.resolution.emotion === 'serious' || blaiseNoMeta.resolution.emotion === 'concerned',
      `Blaise (no meta) should be serious or concerned; got ${blaiseNoMeta.resolution.emotion}`
    );
    assert(
      ['calm', 'controlled', 'measured', 'soft', 'quiet', 'conversational'].includes(
        blaiseNoMeta.resolution.delivery || ''
      ),
      `Blaise (no meta) should have calm/controlled delivery; got ${blaiseNoMeta.resolution.delivery}`
    );
    assert(
      (blaiseNoMeta.resolution.vocalEvents || []).includes('pause'),
      `Blaise vocalEvents must record pause; got ${JSON.stringify(blaiseNoMeta.resolution.vocalEvents)}`
    );
    assert(
      !/angry|shouting|sharp/i.test(blaiseNoMeta.resolution.instructionTag || ''),
      `Blaise Fish Audio tag must never contain angry/shouting/sharp; got "${blaiseNoMeta.resolution.instructionTag}"`
    );

    const speechSteps = blaiseNoMeta.deliveryPlan.steps.filter((s) => s.kind === 'speech');
    const pauseSteps = blaiseNoMeta.deliveryPlan.steps.filter((s) => s.kind === 'pause');
    assert(
      speechSteps.length === 4,
      `Expected 4 spoken clauses across Blaise's line, got ${speechSteps.length}`
    );
    assert(
      pauseSteps.length >= 3,
      `Expected at least 3 pause steps from [pause] markers, got ${pauseSteps.length}`
    );
    for (const step of speechSteps) {
      assert(
        !/\[angry/i.test(step.ttsText) && !/\[pause\]/i.test(step.ttsText),
        `No speech step may have [angry] or raw [pause]; got "${step.ttsText}"`
      );
    }

    // 1b. With explicit AI metadata (serious + controlled)
    const blaiseExplicit = prepareFishAudioDialogue({
      dialogueText: BLAISE_DIALOGUE,
      speaker: 'Blaise Zabini',
      narrationText: 'Blaise meets your gaze calmly.',
      character: BLAISE_CHAR,
      aiEmotion: 'serious',
      aiVocalDelivery: 'controlled',
      model: 's2-pro',
    });
    assert(
      blaiseExplicit.resolution.emotion === 'serious' &&
        blaiseExplicit.resolution.delivery === 'controlled',
      `Explicit serious + controlled must be preserved; got ${blaiseExplicit.resolution.emotion} / ${blaiseExplicit.resolution.delivery}`
    );

    // 1c. Even if upstream AI mistakenly outputs aiEmotion: "angry" for Blaise's third-party line!
    const blaiseBadAiLabel = prepareFishAudioDialogue({
      dialogueText: BLAISE_DIALOGUE,
      speaker: 'Blaise Zabini',
      narrationText: 'Blaise folds his hands on the table, watching you steadily.',
      character: BLAISE_CHAR,
      aiEmotion: 'angry',
      aiExpression: 'neutral',
      model: 's2-pro',
    });
    assert(
      blaiseBadAiLabel.resolution.emotion !== 'angry' &&
        blaiseBadAiLabel.resolution.toneKey !== 'angry',
      `Mislabeled aiEmotion="angry" on Blaise's third-party anger line must be rejected; got emotion=${blaiseBadAiLabel.resolution.emotion}, toneKey=${blaiseBadAiLabel.resolution.toneKey}`
    );

    // 1d. Expression selection engine must ALSO not classify Blaise as angry
    const blaiseExpr = analyzeCharacterBeatEmotion({
      dialogueText: BLAISE_DIALOGUE,
      characterActionText: 'Blaise speaks plainly, keeping his voice level.',
    });
    assert(
      blaiseExpr.detectedEmotion !== 'angry',
      `Expression selection must not mark Blaise angry; got ${blaiseExpr.detectedEmotion}`
    );

    // 1e. End-to-end FishAudioService request inspection for Blaise's exact dialogue
    const { service, calls } = createTestFishService();
    const playRes = await service.togglePlayDialogue({
      messageId: 'msg-blaise-1',
      speaker: 'Blaise Zabini',
      text: BLAISE_DIALOGUE,
      narrationText: 'Blaise speaks in a low, measured tone.',
      character: BLAISE_CHAR,
      allCharacters: [BLAISE_CHAR],
      aiEmotion: 'angry',
    });

    assert(playRes.action === 'playing', 'Expected FishAudioService playback to start');
    assert(
      playRes.appliedTone?.emotion !== 'angry' && playRes.appliedTone?.toneKey !== 'angry',
      `Applied tone returned by FishAudioService must not be angry; got ${JSON.stringify(playRes.appliedTone)}`
    );
    assert(calls.length === 4, `Expected 4 Fish Audio requests (one per speech clause), got ${calls.length}`);
    for (const req of calls) {
      assert(req.url === FISH_AUDIO_PROXY_ENDPOINT, `Expected proxy URL, got ${req.url}`);
      assert(req.referenceId === 'voice-blaise', `Expected voice-blaise, got ${req.referenceId}`);
      assert(
        !/\[angry/i.test(req.text) && !/\[shouting/i.test(req.text) && !/\[pause\]/i.test(req.text),
        `Fish Audio request must not contain [angry], [shouting], or raw [pause]; got "${req.text}"`
      );
      assert(
        /^\[serious,\s*(?:calm|controlled|measured|soft|quiet)/i.test(req.text) ||
          /^\[concerned,\s*(?:calm|controlled|measured|soft|quiet)/i.test(req.text),
        `Expected serious/concerned + calm/controlled Fish Audio tag; got "${req.text}"`
      );
    }

    console.log('✅ Test 1 passed: Exact Blaise Zabini dialogue classified cleanly and sent to Fish Audio:');
    console.log(`   Emotion: ${playRes.appliedTone?.emotion}`);
    console.log(`   Vocal Delivery: ${playRes.appliedTone?.delivery}`);
    console.log(`   Vocal Events: ${JSON.stringify(playRes.appliedTone?.vocalEvents)}`);
    console.log(`   UI Badge: Auto: ${playRes.appliedTone?.voiceDirectionSummary}`);
    console.log(`   Fish Audio Payloads (${calls.length} clauses + pauses):`);
    calls.forEach((c, idx) => console.log(`     [${idx + 1}] ${c.text}`));
  }

  // =========================================================================
  // 2. CHARACTER CALMLY DISCUSSING SOMEONE ELSE'S ANGER
  // =========================================================================
  {
    const res = prepareFishAudioDialogue({
      dialogueText:
        "He was furious when he heard about the decree, and she was angry for days afterward. Honestly, I wasn't surprised.",
      speaker: 'Hermione Granger',
      narrationText: 'Hermione turns a page calmly, explaining what happened earlier.',
      character: HERMIONE_CHAR,
      model: 's2-pro',
    });
    assert(
      res.resolution.emotion !== 'angry' && res.resolution.toneKey !== 'angry',
      `Discussing someone else's anger must not be angry; got ${res.resolution.emotion}/${res.resolution.toneKey}`
    );
    assert(
      !/angry|shouting/i.test(res.resolution.instructionTag || '') &&
        !/\[(?:angry|shouting)/i.test(res.ttsText),
      `Fish Audio instruction tag must not include angry/shouting; got tag="${res.resolution.instructionTag}", ttsText="${res.ttsText}"`
    );
    console.log("✅ Test 2 passed: Character calmly discussing someone else's anger -> NOT angry");
  }

  // =========================================================================
  // 3. GENUINELY ANGRY CHARACTER SPEAKING QUIETLY (NO FORCED SHOUTING!)
  // =========================================================================
  {
    const { service, calls } = createTestFishService();
    const playRes = await service.togglePlayDialogue({
      messageId: 'msg-quiet-anger',
      speaker: 'Hermione Granger',
      text: "You had no right to lie to me about that. Don't ever do that again.",
      narrationText: 'Her voice drops terrifyingly quiet and steady, her eyes cold with anger.',
      character: HERMIONE_CHAR,
      aiEmotion: 'angry',
      aiVocalDelivery: 'quiet',
    });

    assert(
      playRes.appliedTone?.emotion === 'angry',
      `Genuinely angry speaker must preserve emotion=angry; got ${playRes.appliedTone?.emotion}`
    );
    assert(
      playRes.appliedTone?.delivery === 'quiet' || playRes.appliedTone?.delivery === 'calm',
      `Quiet anger must preserve quiet/calm delivery; got ${playRes.appliedTone?.delivery}`
    );
    assert(calls.length >= 1, 'Expected Fish Audio request for quiet anger');
    assert(
      /angry/i.test(calls[0].text) &&
        /(quiet|calm|restrained|controlled)/i.test(calls[0].text) &&
        !/shouting|sharp/i.test(calls[0].text),
      `Quiet anger Fish Audio tag must combine angry + quiet/restrained without shouting/sharp; got "${calls[0].text}"`
    );
    console.log(`✅ Test 3 passed: Genuinely angry speaking quietly -> ${calls[0].text}`);
  }

  // =========================================================================
  // 4. CHARACTER SHOUTING BECAUSE OF EXCITEMENT (SHOUTING != ANGRY)
  // =========================================================================
  {
    const { service, calls } = createTestFishService();
    const playRes = await service.togglePlayDialogue({
      messageId: 'msg-excited-shout',
      speaker: 'Hermione Granger',
      text: 'WE ACTUALLY DID IT! We won the entire tournament!',
      narrationText: 'She leaps to her feet and shouts with pure excitement and joy.',
      character: HERMIONE_CHAR,
      aiEmotion: 'excited',
      aiVocalDelivery: 'shouting',
    });

    assert(
      playRes.appliedTone?.emotion === 'excited',
      `Shouting in excitement must be excited, NOT angry; got ${playRes.appliedTone?.emotion}`
    );
    assert(
      playRes.appliedTone?.delivery === 'shouting',
      `Shouting in excitement must have delivery=shouting; got ${playRes.appliedTone?.delivery}`
    );
    assert(
      /\[excited,\s*shouting\]/i.test(calls[0].text) && !/angry/i.test(calls[0].text),
      `Expected [excited, shouting] tag; got "${calls[0].text}"`
    );

    const exprRes = analyzeCharacterBeatEmotion({
      dialogueText: 'We won! We actually won!',
      characterActionText: 'She shouts excitedly, beaming from ear to ear.',
    });
    assert(
      exprRes.detectedEmotion !== 'angry',
      `Expression selection must not turn excited shouting into angry; got ${exprRes.detectedEmotion}`
    );
    console.log(`✅ Test 4 passed: Shouting in excitement -> ${calls[0].text}`);
  }

  // =========================================================================
  // 5. CHARACTER EXPRESSING FRUSTRATION WITHOUT SHOUTING
  // =========================================================================
  {
    const { service, calls } = createTestFishService();
    const playRes = await service.togglePlayDialogue({
      messageId: 'msg-polite-frustration',
      speaker: 'Hermione Granger',
      text: "I've explained this three times already, and nobody listened.",
      narrationText: 'She exhales slowly, keeping her tone polite and controlled.',
      character: HERMIONE_CHAR,
      aiEmotion: 'frustrated',
      aiVocalDelivery: 'polite',
    });

    assert(
      playRes.appliedTone?.emotion === 'frustrated',
      `Expected frustrated emotion; got ${playRes.appliedTone?.emotion}`
    );
    assert(
      playRes.appliedTone?.delivery === 'polite',
      `Expected polite delivery; got ${playRes.appliedTone?.delivery}`
    );
    assert(
      /frustrated/i.test(calls[0].text) &&
        /polite/i.test(calls[0].text) &&
        !/shouting|angry/i.test(calls[0].text),
      `Expected frustrated + polite without shouting/angry; got "${calls[0].text}"`
    );
    console.log(`✅ Test 5 passed: Frustration without shouting -> ${calls[0].text}`);
  }

  // =========================================================================
  // 6. NEUTRAL CHARACTER DISCUSSING A VIOLENT OR UPSETTING EVENT
  // =========================================================================
  {
    const res = prepareFishAudioDialogue({
      dialogueText:
        'There was a violent fight in the courtyard last night. People were screaming, blaming each other, and shouting about a conflict everyone hates.',
      speaker: 'Blaise Zabini',
      narrationText: 'Blaise recounts the incident matter-of-factly over tea.',
      character: BLAISE_CHAR,
      model: 's2-pro',
    });

    assert(
      res.resolution.emotion !== 'angry' && res.resolution.toneKey !== 'angry',
      `Neutral character discussing a violent event must not be angry; got ${res.resolution.emotion}/${res.resolution.toneKey}`
    );
    assert(
      res.resolution.delivery !== 'shouting',
      `Mentioning "people were screaming / shouting" must not set speaker delivery=shouting; got ${res.resolution.delivery}`
    );
    console.log(
      `✅ Test 6 passed: Neutral character discussing violent event -> emotion=${res.resolution.emotion}, delivery=${res.resolution.delivery}`
    );
  }

  // =========================================================================
  // 7. CHARACTER USING SARCASM WITHOUT BEING ANGRY
  // =========================================================================
  {
    const res = prepareFishAudioDialogue({
      dialogueText: "Oh, brilliant plan. I'm sure nothing could possibly go wrong with that.",
      speaker: 'Draco Malfoy',
      narrationText: 'Draco arches a single eyebrow in dry amusement.',
      character: DRACO_CHAR,
      aiEmotion: 'sarcastic',
      aiVocalDelivery: 'dry',
      model: 's2-pro',
    });

    assert(
      res.resolution.emotion === 'sarcastic',
      `Sarcasm must stay sarcastic, not angry; got ${res.resolution.emotion}`
    );
    assert(
      res.resolution.delivery === 'dry',
      `Sarcastic delivery must stay dry; got ${res.resolution.delivery}`
    );
    assert(
      !/angry|shouting/i.test(res.ttsText),
      `Sarcastic Fish Audio text must not include angry/shouting; got "${res.ttsText}"`
    );
    console.log(`✅ Test 7 passed: Sarcasm without anger -> ${res.ttsText}`);
  }

  // =========================================================================
  // 8. INDEPENDENT EMOTION + VOCAL DELIVERY COMBINATIONS MATRIX
  // =========================================================================
  {
    const matrix: Array<{
      emotion: string;
      delivery: string;
      dialogue: string;
      mustContain: RegExp[];
      mustNotContain: RegExp[];
    }> = [
      {
        emotion: 'angry',
        delivery: 'calm',
        dialogue: 'You crossed a line tonight, and you know it.',
        mustContain: [/angry/i, /calm/i],
        mustNotContain: [/shouting/i],
      },
      {
        emotion: 'sad',
        delivery: 'cheerful',
        dialogue: "I'm fine, really — go enjoy the banquet without me.",
        mustContain: [/sad/i, /cheerful/i],
        mustNotContain: [/crying|sobbing/i],
      },
      {
        emotion: 'afraid',
        delivery: 'composed',
        dialogue: "Keep walking steadily and don't look behind us.",
        mustContain: [/afraid/i, /composed/i],
        mustNotContain: [/panicked|shouting/i],
      },
      {
        emotion: 'happy',
        delivery: 'quiet',
        dialogue: "I'm really glad you came back tonight.",
        mustContain: [/happy/i, /quiet/i],
        mustNotContain: [/excited|shouting/i],
      },
      {
        emotion: 'serious',
        delivery: 'conversational',
        dialogue: 'We should talk about what happens next week before everyone else arrives.',
        mustContain: [/serious/i, /conversational/i],
        mustNotContain: [/angry|stern|shouting/i],
      },
      {
        emotion: 'frustrated',
        delivery: 'polite',
        dialogue: "With respect, that isn't what we agreed to yesterday.",
        mustContain: [/frustrated/i, /polite/i],
        mustNotContain: [/shouting|angry/i],
      },
    ];

    for (const item of matrix) {
      const prepared = prepareFishAudioDialogue({
        dialogueText: item.dialogue,
        speaker: 'Hermione Granger',
        character: HERMIONE_CHAR,
        aiEmotion: item.emotion,
        aiVocalDelivery: item.delivery,
        model: 's2-pro',
      });
      const tag = prepared.resolution.instructionTag || '';
      assert(
        prepared.resolution.emotion === item.emotion,
        `Matrix (${item.emotion} + ${item.delivery}): expected emotion=${item.emotion}, got ${prepared.resolution.emotion}`
      );
      assert(
        prepared.resolution.delivery === item.delivery,
        `Matrix (${item.emotion} + ${item.delivery}): expected delivery=${item.delivery}, got ${prepared.resolution.delivery}`
      );
      for (const re of item.mustContain) {
        assert(
          re.test(tag),
          `Matrix (${item.emotion} + ${item.delivery}): tag "${tag}" must match ${re}`
        );
      }
      for (const re of item.mustNotContain) {
        assert(
          !re.test(tag),
          `Matrix (${item.emotion} + ${item.delivery}): tag "${tag}" must NOT match ${re}`
        );
      }
    }
    console.log('✅ Test 8 passed: All 6 independent Emotion + Vocal Delivery combinations verified');
  }

  // =========================================================================
  // 9. UI PARITY, MANUAL OVERRIDE, CACHE SEPARATION & NO STALE BLEED
  // =========================================================================
  {
    const staleAngryPrev: PreviousTtsToneContext = {
      speaker: 'Blaise Zabini',
      toneKey: 'angry',
      emotion: 'angry',
      delivery: 'sharp',
      instructionTag: '[angry, sharp]',
    };

    const preview = prepareFishAudioDialogue({
      dialogueText: BLAISE_DIALOGUE,
      speaker: 'Blaise Zabini',
      narrationText: 'Blaise speaks calmly across the quiet table.',
      character: BLAISE_CHAR,
      previousTtsTone: staleAngryPrev,
      model: 's2-pro',
    });

    assert(
      preview.resolution.emotion !== 'angry' && preview.resolution.toneKey !== 'angry',
      `Stale previousTtsTone=angry must NEVER bleed onto Blaise's serious/calm line; got ${preview.resolution.emotion}/${preview.resolution.toneKey}`
    );

    const { service, calls } = createTestFishService();
    const resAuto = await service.togglePlayDialogue({
      messageId: 'msg-parity-auto',
      speaker: 'Blaise Zabini',
      text: BLAISE_DIALOGUE,
      narrationText: 'Blaise speaks calmly across the quiet table.',
      character: BLAISE_CHAR,
      previousTtsTone: staleAngryPrev,
    });
    assert(
      resAuto.appliedTone?.emotion === preview.resolution.emotion &&
        resAuto.appliedTone?.delivery === preview.resolution.delivery &&
        resAuto.appliedTone?.instructionTag === preview.resolution.instructionTag,
      'UI preview must have 100% parity with FishAudioService appliedTone'
    );

    const fpSeriousCalm = buildAudioClipFingerprint({
      mode: 'dialogue',
      voiceId: 'voice-blaise',
      ttsDirectedText: '[serious, calm] Hello',
      model: 's2-pro',
      format: 'mp3',
      toneKey: 'serious',
      emotion: 'serious',
      delivery: 'calm',
    });
    const fpSeriousWhisper = buildAudioClipFingerprint({
      mode: 'dialogue',
      voiceId: 'voice-blaise',
      ttsDirectedText: '[serious, whispering] Hello',
      model: 's2-pro',
      format: 'mp3',
      toneKey: 'serious',
      emotion: 'serious',
      delivery: 'whispering',
    });
    assert(
      fpSeriousCalm !== fpSeriousWhisper,
      'Distinct emotion/delivery combinations must produce distinct audio cache fingerprints'
    );

    const callsBeforeOverride = calls.length;
    const resOverride = await service.togglePlayDialogue({
      messageId: 'msg-parity-override',
      speaker: 'Blaise Zabini',
      text: 'We need to be careful tonight.',
      character: BLAISE_CHAR,
      aiEmotion: 'serious',
      aiVocalDelivery: 'calm',
      toneOverride: 'whispering',
    });
    assert(
      resOverride.appliedTone?.source === 'manual_override' &&
        resOverride.appliedTone?.delivery === 'whispering',
      `Manual override whispering must take precedence; got ${JSON.stringify(resOverride.appliedTone)}`
    );
    assert(
      calls.length === callsBeforeOverride + 1 &&
        /whisper/i.test(calls[calls.length - 1].text),
      `Manual override must send whispering tag to Fish Audio; got "${calls[calls.length - 1]?.text}"`
    );
    console.log('✅ Test 9 passed: UI parity, manual override precedence, cache separation & no stale bleed');
  }

  // =========================================================================
  // 10. BOTH DEEPSEEK AND GEMINI END-TO-END PATHS
  // =========================================================================
  {
    const deepSeekRaw = {
      choices: [
        {
          message: {
            content: JSON.stringify({
              locationName: 'Library Corner',
              segments: [
                {
                  narration: 'Blaise leans back slightly, his voice calm and confidential.',
                  speaker: 'Blaise Zabini',
                  text: BLAISE_DIALOGUE,
                  emotion: 'serious',
                  vocalDelivery: 'controlled',
                  expression: 'serious',
                },
              ],
              choices: ['Ask what he thinks you should do', 'Stay silent'],
            }),
          },
        },
      ],
    };

    const parsedDeepSeek = DeepSeekParser.sanitizeLiveResponse(deepSeekRaw, [BLAISE_CHAR], 'Elena');
    assert(
      (parsedDeepSeek.vocalDelivery || parsedDeepSeek.segments?.[0]?.vocalDelivery) === 'controlled',
      `DeepSeekParser must preserve vocalDelivery="controlled"; got ${
        parsedDeepSeek.vocalDelivery || parsedDeepSeek.segments?.[0]?.vocalDelivery
      }`
    );

    const deepSeekTurn = AiOrchestrator.resolveAndSanitizeTurn(
      parsedDeepSeek,
      [],
      [BLAISE_CHAR],
      null,
      { name: 'Elena' },
      null
    );
    assert(
      (deepSeekTurn.vocalDelivery || deepSeekTurn.segments?.[0]?.vocalDelivery) === 'controlled',
      `AiOrchestrator (DeepSeek path) must preserve vocalDelivery="controlled"; got ${
        deepSeekTurn.vocalDelivery || deepSeekTurn.segments?.[0]?.vocalDelivery
      }`
    );

    const dsPlan = buildAutoPlaybackPlanForTurn({
      turn: deepSeekTurn,
      turnAudioKey: 'turn_1',
      currentSegmentIndex: 0,
      isNarrativeDismissed: true,
      playerIdentity: {
        internalRole: 'protagonist',
        displayName: 'Elena',
        aliases: ['Elena'],
        characterId: null,
        character: null,
        source: 'player_profile',
      },
      characters: [BLAISE_CHAR],
      fishSettings: {
        model: 's2-pro',
        standardModel: 's2-pro',
        defaultVoiceId: 'voice-default',
        narratorVoiceId: 'voice-narrator',
        characterVoices: { 'Blaise Zabini': 'voice-blaise' },
        autoEmotionEnabled: true,
        inlineVocalCuesEnabled: true,
        dialogueTtsEnabled: true,
        narrativeTtsEnabled: false,
        autoPlayNarrative: false,
        allowDrama3FallbackToStandard: false,
      },
    });
    const dsDialogueStep = dsPlan.find(
      (s): s is AutoPlaybackAudioStep => s.kind === 'audio' && s.item.mode === 'dialogue'
    );
    assert(
      Boolean(dsDialogueStep) &&
        dsDialogueStep?.item.mode === 'dialogue' &&
        dsDialogueStep.item.aiVocalDelivery === 'controlled',
      'AutoPlayback (DeepSeek path) must pass aiVocalDelivery="controlled" to FishAudioSequenceItem'
    );

    // 10b. Gemini multi-segment JSON response -> AiOrchestrator -> FishAudioService
    const geminiRaw = {
      locationName: 'Library Corner',
      segments: [
        {
          narration: 'Blaise speaks plainly, keeping his voice low and composed.',
          speaker: 'Blaise Zabini',
          text: BLAISE_DIALOGUE,
          emotion: 'concerned',
          vocalDelivery: 'calm',
          expression: 'serious',
        },
        {
          narration: 'He pauses, letting the implication settle.',
          speaker: 'Blaise Zabini',
          text: 'Think carefully before you speak to him tonight.',
          emotion: 'serious',
          vocalDelivery: 'soft',
          expression: 'serious',
        },
      ],
      choices: ['Listen closely'],
    };

    const geminiTurn: StoryTurn = AiOrchestrator.resolveAndSanitizeTurn(
      geminiRaw,
      [],
      [BLAISE_CHAR],
      null,
      { name: 'Elena' },
      null
    );
    assert(
      geminiTurn.segments?.[0]?.vocalDelivery === 'calm' &&
        geminiTurn.segments?.[0]?.emotion === 'concerned' &&
        geminiTurn.segments?.[1]?.vocalDelivery === 'soft',
      'AiOrchestrator (Gemini path) must preserve emotion and vocalDelivery across segments'
    );

    const { service: geminiFish, calls: geminiCalls } = createTestFishService();
    const geminiPlay = await geminiFish.togglePlayDialogue({
      messageId: 'msg-gemini-blaise',
      speaker: geminiTurn.segments![0].speaker!,
      text: geminiTurn.segments![0].text,
      narrationText: geminiTurn.segments![0].narration,
      character: BLAISE_CHAR,
      aiEmotion: geminiTurn.segments![0].emotion,
      aiExpression: geminiTurn.segments![0].expression,
      aiVocalDelivery: geminiTurn.segments![0].vocalDelivery,
    });
    assert(
      geminiPlay.appliedTone?.emotion === 'concerned' &&
        geminiPlay.appliedTone?.delivery === 'calm',
      `Gemini end-to-end Fish Audio playback must resolve concerned + calm; got ${geminiPlay.appliedTone?.emotion} / ${geminiPlay.appliedTone?.delivery}`
    );
    assert(
      geminiCalls.every((c) => /^\[concerned,\s*calm/i.test(c.text) && !/\[angry/i.test(c.text)),
      `Gemini end-to-end Fish Audio payloads must carry [concerned, calm...]; got ${JSON.stringify(geminiCalls.map((c) => c.text))}`
    );

    console.log('✅ Test 10 passed: Both DeepSeek and Gemini end-to-end paths verified');
  }

  console.log('\n🎉 All 10 Voice Emotion, Delivery & Vocal Events regression tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test suite threw error:', err);
  process.exit(1);
});
