import assert from 'node:assert/strict';

import {
  DRAMA_3_FISH_AUDIO_MODEL,
  FishAudioStoredSettings,
  StorageLike,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import {
  normalizeForDialoguePreservationCheck,
  planDrama3Performance,
  verifyDialogueTextPreservation,
} from '../src/services/drama3PerformancePlanner';
import {
  AudioPlayerLike,
  FISH_AUDIO_PROXY_ENDPOINT,
  FISH_AUDIO_TTS_ENDPOINT,
  FishAudioService,
} from '../src/services/fishAudioService';
import {
  AutoPlaybackSnapshot,
  AutoPlaybackTurnContext,
  AutoStoryPlaybackController,
} from '../src/services/autoStoryPlaybackService';
import { ResolvedPlayerIdentity } from '../src/services/playerCharacterProfileService';
import { stripStageDirectionsForTts } from '../src/services/ttsEmotionService';
import {
  TtsUsageTracker,
  estimateFishAudioCostUsd,
  measureUtf8Bytes,
} from '../src/services/ttsUsageService';
import { BookVoiceRoutingConfig, CharacterAsset, StoryTurn } from '../src/types/vn';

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

class ControlledAudioPlayer implements AudioPlayerLike {
  src: string;
  currentTime = 0;
  paused = true;
  ended = false;
  playCount = 0;
  pauseCount = 0;
  onended: (() => void) | null = null;
  onerror: ((err?: any) => void) | null = null;

  constructor(src: string) {
    this.src = src;
  }

  async play(): Promise<void> {
    this.paused = false;
    this.ended = false;
    this.playCount++;
  }

  pause(): void {
    this.paused = true;
    this.pauseCount++;
  }

  finish(): void {
    this.paused = true;
    this.ended = true;
    this.onended?.();
  }

  fail(err?: any): void {
    this.paused = true;
    this.onerror?.(err || new Error('Audio decode failure'));
  }
}

interface CapturedRequest {
  url: string;
  model: string;
  referenceId: string;
  text: string;
  format: string;
  bodyKeys: string[];
  headerModel?: string;
}

function flushMicrotasks(ticks = 10): Promise<void> {
  return new Promise((resolve) => {
    let left = ticks;
    const step = () => {
      if (left <= 0) resolve();
      else {
        left--;
        setImmediate(step);
      }
    };
    setImmediate(step);
  });
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 2000,
  label = 'condition'
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for ${label}`);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

function makeChar(id: string, name: string, aliases?: string[]): CharacterAsset {
  return {
    id,
    name,
    aliases,
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'center',
    updatedAt: 1,
  };
}

const CHARACTERS: CharacterAsset[] = [
  makeChar('char_player', 'Elena Vance', ['Elena']),
  makeChar('char_draco', 'Draco Malfoy', ['Draco']),
  makeChar('char_hermione', 'Hermione Granger', ['Hermione']),
  makeChar('char_blaise', 'Blaise Zabini', ['Blaise']),
  makeChar('char_unvoiced', 'Horace Slughorn', ['Slughorn']),
  makeChar('char_disabled', 'Silent Prefect'),
];

const PLAYER_IDENTITY: ResolvedPlayerIdentity = {
  internalRole: 'protagonist',
  character: CHARACTERS[0],
  characterId: 'char_player',
  displayName: 'Elena Vance',
  aliases: ['Elena', 'Elena Vance', 'Player', 'Protagonist'],
  source: 'character_asset',
};

const BASE_BOOK_ROUTING: BookVoiceRoutingConfig = {
  characterModelTiers: {
    char_draco: 'drama_3',
    char_hermione: 'drama_3',
    char_blaise: 'standard',
    char_disabled: 'none',
  },
  playerVoiceTier: 'none',
  allowDrama3FallbackToStandard: false,
  updatedAt: 1,
};

function createHarness(params?: {
  endpoint?: string;
  settingsOverrides?: Partial<FishAudioStoredSettings>;
  fetchHandler?: (req: CapturedRequest, index: number) => Promise<Response>;
}) {
  const storage = createMemoryStorage();
  const usageStorage = createMemoryStorage();
  const usageTracker = new TtsUsageTracker(usageStorage);

  const settings: FishAudioStoredSettings = {
    model: 's2-pro',
    standardModel: 's2-pro',
    defaultVoiceId: 'voice_narrator_real',
    narratorVoiceId: 'voice_narrator_real',
    narrativeTtsEnabled: true,
    dialogueTtsEnabled: true,
    autoPlayNarrative: true,
    autoEmotionEnabled: true,
    inlineVocalCuesEnabled: true,
    characterVoices: {
      'Draco Malfoy': 'voice_draco_drama3_id',
      'Hermione Granger': 'voice_hermione_drama3_id',
      'Blaise Zabini': 'voice_blaise_std_id',
      'Silent Prefect': 'voice_prefect_disabled_id',
      'Elena Vance': 'voice_player_id',
      Narrator: 'voice_narrator_real',
    },
    ...params?.settingsOverrides,
  };
  saveFishAudioSettings(settings, storage);

  const requests: CapturedRequest[] = [];
  const audioPlayers: ControlledAudioPlayer[] = [];
  let urlIdx = 0;

  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const body = JSON.parse(rawBody) as Record<string, unknown>;
    const headersMap = (init?.headers || {}) as Record<string, string>;
    const headerModel = headersMap.model || headersMap.Model;

    const captured: CapturedRequest = {
      url,
      model:
        url === FISH_AUDIO_PROXY_ENDPOINT
          ? String(body.model || '')
          : String(headerModel || ''),
      referenceId: String(body.reference_id || ''),
      text: String(body.text || ''),
      format: String(body.format || 'mp3'),
      bodyKeys: Object.keys(body).sort(),
      headerModel,
    };
    const callIndex = requests.length;
    requests.push(captured);

    if (params?.fetchHandler) {
      return params.fetchHandler(captured, callIndex);
    }

    return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03, callIndex & 0xff]), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'X-Fish-Audio-Model': captured.model,
        'X-Fish-Audio-Input-Bytes': String(measureUtf8Bytes(captured.text)),
      },
    });
  };

  const service = new FishAudioService({
    fetchFn,
    endpoint: params?.endpoint ?? FISH_AUDIO_PROXY_ENDPOINT,
    storage,
    usageTracker,
    createAudio: (src) => {
      const player = new ControlledAudioPlayer(src);
      audioPlayers.push(player);
      return player;
    },
    createObjectURL: () => `blob:drama3-test-${++urlIdx}`,
    revokeObjectURL: () => {},
  });

  return {
    storage,
    usageTracker,
    settings,
    requests,
    audioPlayers,
    service,
  };
}

function createAutoplayRuntime(params: {
  turn: StoryTurn;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  settingsOverrides?: Partial<FishAudioStoredSettings>;
  fetchHandler?: (req: CapturedRequest, index: number) => Promise<Response>;
}) {
  const harness = createHarness({
    settingsOverrides: params.settingsOverrides,
    fetchHandler: params.fetchHandler,
  });

  let currentSegmentIndex = 0;
  let isNarrativeDismissed = !(
    (params.turn.segments?.[0]?.narration || params.turn.narration || '').trim().length > 0
  );
  let continueGenCount = 0;
  let dismissNarrativeCount = 0;
  let advanceSegmentCount = 0;
  let latestSnapshot: AutoPlaybackSnapshot | null = null;
  const snapshots: AutoPlaybackSnapshot[] = [];
  const audioErrors: Error[] = [];

  const buildCtx = (): AutoPlaybackTurnContext => ({
    turn: params.turn,
    turnAudioKey: 'turn_drama3_1',
    currentSegmentIndex,
    isNarrativeDismissed,
    isGenerating: false,
    playerIdentity: PLAYER_IDENTITY,
    characters: CHARACTERS,
    bookId: 'book_drama3',
    bookVoiceRouting: params.bookVoiceRouting ?? BASE_BOOK_ROUTING,
    apiKey: 'test_key',
    fishSettings: harness.settings,
  });

  const controller = new AutoStoryPlaybackController(harness.service, {
    onDismissNarrative: () => {
      dismissNarrativeCount++;
      isNarrativeDismissed = true;
      controller.syncTurnState(buildCtx());
    },
    onAdvanceDialogueSegment: () => {
      advanceSegmentCount++;
      currentSegmentIndex++;
      const nextNar = (params.turn.segments?.[currentSegmentIndex]?.narration || '').trim();
      isNarrativeDismissed = nextNar.length === 0;
      controller.syncTurnState(buildCtx());
    },
    onRequestContinueGeneration: () => {
      continueGenCount++;
    },
    onAudioError: (err) => {
      audioErrors.push(err);
    },
    onStateChange: (snap) => {
      latestSnapshot = snap;
      snapshots.push(snap);
    },
  });

  const manualContinue = () => {
    if (!isNarrativeDismissed) {
      isNarrativeDismissed = true;
    } else if (
      params.turn.segments &&
      currentSegmentIndex < params.turn.segments.length - 1
    ) {
      currentSegmentIndex++;
      const nextNar = (params.turn.segments[currentSegmentIndex]?.narration || '').trim();
      isNarrativeDismissed = nextNar.length === 0;
    } else {
      continueGenCount++;
      return;
    }
    controller.syncTurnState(buildCtx());
  };

  return {
    ...harness,
    controller,
    buildCtx,
    manualContinue,
    audioErrors,
    getState: () => ({
      currentSegmentIndex,
      isNarrativeDismissed,
      continueGenCount,
      dismissNarrativeCount,
      advanceSegmentCount,
      snapshot: latestSnapshot!,
      snapshots,
    }),
  };
}

// 3-segment performance dialogue used across tests 2, 4, 8, 9, 10, 11:
// Segment 0: warning/afraid -> Segment 1: reflecting/sad -> Segment 2: reassuring/warm
const THREE_SEGMENT_DIALOGUE =
  "Wait — don't go into the vault tonight, they'll catch you! I thought we had more time, I really did... Don't worry, we'll figure this out together.";

async function runTests() {
  console.log('🎭 Running Drama 3 Sequential Performance Synthesis Regression Suite (12 Scenarios)...\n');

  // =========================================================================
  // SCENARIO 1: Drama 3 character with short single-delivery sentence
  // =========================================================================
  {
    const h = createHarness({ endpoint: FISH_AUDIO_TTS_ENDPOINT });
    const shortLine = "I'll meet you by the east courtyard after dusk.";

    const planned = planDrama3Performance({
      dialogueText: shortLine,
      speaker: 'Draco Malfoy',
      character: CHARACTERS[1],
      aiEmotion: 'serious',
      aiVocalDelivery: 'calm',
      model: DRAMA_3_FISH_AUDIO_MODEL,
    });

    assert.equal(planned.plan.plannerActivated, true);
    assert.equal(planned.plan.wasSegmented, false);
    assert.equal(planned.plan.segments.length, 1, 'Short single-delivery sentence must stay 1 segment');
    assert.equal(planned.plan.textPreservationVerified, true);
    assert.equal(planned.plan.reusedAnalysis.extraLlmCalls, 0);

    const res = await h.service.togglePlayDialogue({
      messageId: 'sc1_short',
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      characterId: 'char_draco',
      speaker: 'Draco Malfoy',
      character: CHARACTERS[1],
      apiKey: 'direct_key',
      aiEmotion: 'serious',
      aiVocalDelivery: 'calm',
      text: shortLine,
    });

    assert.equal(res.action, 'playing');
    assert.equal(res.actualModel, 'drama-3');
    assert.equal(h.requests.length, 1, 'Short single-delivery Drama 3 line must make exactly 1 API call');
    assert.equal(h.requests[0].model, 'drama-3');
    assert.equal(h.requests[0].headerModel, 'drama-3');
    assert.equal(h.requests[0].referenceId, 'voice_draco_drama3_id');
    assert.deepEqual(
      h.requests[0].bodyKeys,
      ['format', 'reference_id', 'text'],
      'Direct Fish Audio API must receive ONLY supported parameters { text, reference_id, format }'
    );

    const diag = h.service.getPerformanceDiagnostic('sc1_short');
    assert.ok(diag, 'Drama 3 character must record performance diagnostic');
    assert.equal(diag!.plannerActivated, true);
    assert.equal(diag!.wasSegmented, false);
    assert.equal(diag!.segments.length, 1);
    assert.equal(diag!.apiRequests, 1);
    assert.equal(diag!.cacheMisses, 1);
    assert.equal(diag!.cacheHits, 0);
    assert.equal(diag!.extraLlmCalls, 0);
    assert.deepEqual(diag!.playbackOrder, [0]);

    h.audioPlayers[0].finish();
    await flushMicrotasks();
    console.log('✅ Scenario 1 passed: Drama 3 short single-delivery sentence stays 1 cohesive segment (1 API call, supported Fish Audio params only)');
  }

  // =========================================================================
  // SCENARIO 2: Drama 3 character with 3 distinct performance segments
  //             + bounded lookahead buffering + intentional pauses + diagnostics
  // =========================================================================
  {
    const h = createHarness();
    const planned = planDrama3Performance({
      dialogueText: THREE_SEGMENT_DIALOGUE,
      speaker: 'Draco Malfoy',
      character: CHARACTERS[1],
      narrationText: 'Draco glances nervously down the corridor, then exhales slowly.',
      model: DRAMA_3_FISH_AUDIO_MODEL,
    });

    assert.equal(planned.plan.plannerActivated, true);
    assert.equal(planned.plan.wasSegmented, true);
    assert.equal(
      planned.plan.segments.length,
      3,
      `Expected 3 performance segments, got ${planned.plan.segments.length}: ${planned.plan.segments.map((s) => `${s.emotion}/${s.intention}/${s.delivery}`).join(' | ')}`
    );
    assert.equal(planned.plan.textPreservationVerified, true);
    assert.equal(planned.plan.reusedAnalysis.extraLlmCalls, 0);
    assert.ok(planned.plan.segments[0].pauseAfterMs > 0, 'Pause expected after segment 0');
    assert.ok(planned.plan.segments[1].pauseAfterMs > 0, 'Pause expected after segment 1');
    assert.equal(planned.plan.segments[2].pauseAfterMs, 0, 'Final segment must have 0 trailing pause');

    const res = await h.service.togglePlayDialogue({
      messageId: 'sc2_three_segs',
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      characterId: 'char_draco',
      speaker: 'Draco Malfoy',
      character: CHARACTERS[1],
      narrationText: 'Draco glances nervously down the corridor, then exhales slowly.',
      text: THREE_SEGMENT_DIALOGUE,
    });

    assert.equal(res.action, 'playing');
    assert.equal(res.actualModel, 'drama-3');
    assert.equal(h.service.getState().activePerformanceSegmentIndex, 0);
    assert.equal(h.service.getState().activePerformanceSegmentCount, 3);

    // Bounded lookahead (2 segments ahead): segments 0 and 1 fetched initially; segment 2 prefetches once segment 0 advances!
    assert.equal(
      h.requests.length,
      2,
      `Bounded sliding lookahead must fetch at most 2 segments initially, got ${h.requests.length}`
    );
    assert.equal(h.audioPlayers.length, 1, 'Only segment 0 should be playing initially');

    // Finish segment 0 -> intentional pause -> segment 1 plays & segment 2 lookahead prefetches
    h.audioPlayers[0].finish();
    await waitForCondition(() => h.audioPlayers.length === 2, 1500, 'segment 1 playback');
    assert.equal(h.service.getState().activePerformanceSegmentIndex, 1);
    assert.equal(h.requests.length, 3, 'Segment 2 should now be prefetched via sliding lookahead');

    // Finish segment 1 -> intentional pause -> segment 2 plays
    h.audioPlayers[1].finish();
    await waitForCondition(() => h.audioPlayers.length === 3, 1500, 'segment 2 playback');
    assert.equal(h.service.getState().activePerformanceSegmentIndex, 2);

    // Finish segment 2 -> complete performance finishes cleanly
    h.audioPlayers[2].finish();
    await flushMicrotasks();

    assert.equal(h.service.getState().playingMessageId, null);
    assert.equal(h.service.getState().activePerformanceSegmentIndex, null);
    assert.equal(h.service.getState().activePerformanceSegmentCount, 0);

    // Verify all 3 API requests preserved exact voice ID and drama-3 model
    assert.equal(h.requests.length, 3);
    for (const req of h.requests) {
      assert.equal(req.model, 'drama-3');
      assert.equal(req.referenceId, 'voice_draco_drama3_id');
    }

    const diag = h.service.getPerformanceDiagnostic('sc2_three_segs')!;
    assert.ok(diag);
    assert.equal(diag.wasSegmented, true);
    assert.equal(diag.segments.length, 3);
    assert.deepEqual(diag.playbackOrder, [0, 1, 2]);
    assert.equal(diag.apiRequests, 3);
    assert.equal(diag.cacheMisses, 3);
    assert.equal(diag.cacheHits, 0);
    assert.equal(diag.synthesisFailures.length, 0);
    assert.equal(diag.textPreservationVerified, true);
    assert.equal(diag.reusedAnalysis.hasNarrationContext, true);
    assert.equal(diag.reusedAnalysis.hasCharacterProfile, true);
    assert.equal(diag.extraLlmCalls, 0);

    console.log('✅ Scenario 2 passed: Drama 3 3-segment performance with bounded lookahead (2 ahead), intentional pauses, strict [0,1,2] order, and full diagnostics');
  }

  // =========================================================================
  // SCENARIO 3: Drama 3 changing emotional states + independent emotion & delivery
  // =========================================================================
  {
    // 3a. Angry emotion + quiet, restrained delivery MUST stay quiet/restrained (NEVER shouting!)
    const angryQuiet = planDrama3Performance({
      dialogueText: 'You knew what he was doing, and you said nothing.',
      speaker: 'Draco Malfoy',
      aiEmotion: 'angry',
      aiVocalDelivery: 'quiet, restrained',
      model: DRAMA_3_FISH_AUDIO_MODEL,
    });
    assert.equal(angryQuiet.plan.segments.length, 1);
    assert.equal(angryQuiet.plan.segments[0].emotion, 'angry');
    assert.ok(
      angryQuiet.plan.segments[0].delivery === 'quiet' ||
        angryQuiet.plan.segments[0].delivery === 'restrained',
      `Expected quiet/restrained delivery, got ${angryQuiet.plan.segments[0].delivery}`
    );
    assert.ok(angryQuiet.plan.segments[0].deliveryModifiers.includes('quiet'));
    assert.ok(angryQuiet.plan.segments[0].deliveryModifiers.includes('restrained'));
    assert.equal(angryQuiet.plan.segments[0].intensity, 'medium', 'Quiet anger must stay controlled, not high/shouting');
    assert.ok(
      angryQuiet.plan.segments[0].fishAudioInstructionTag?.includes('angry') &&
        /(quiet|low|restrained)/i.test(angryQuiet.plan.segments[0].fishAudioInstructionTag || '') &&
        !angryQuiet.plan.segments[0].fishAudioInstructionTag?.includes('shouting'),
      `Expected independent angry+quiet/restrained tag without shouting, got: ${angryQuiet.plan.segments[0].fishAudioInstructionTag}`
    );

    // 3b. Sad emotion + composed, polite delivery
    const sadComposed = planDrama3Performance({
      dialogueText: 'It does not matter anymore. Please enjoy the evening.',
      speaker: 'Hermione Granger',
      aiEmotion: 'sad',
      aiVocalDelivery: 'composed, polite',
      model: DRAMA_3_FISH_AUDIO_MODEL,
    });
    assert.equal(sadComposed.plan.segments[0].emotion, 'sad');
    assert.ok(
      sadComposed.plan.segments[0].delivery === 'composed' ||
        sadComposed.plan.segments[0].delivery === 'polite',
      `Expected composed/polite delivery, got ${sadComposed.plan.segments[0].delivery}`
    );
    assert.ok(sadComposed.plan.segments[0].deliveryModifiers.includes('composed'));
    assert.ok(
      sadComposed.plan.segments[0].fishAudioInstructionTag?.includes('sad') &&
        /(composed|polite)/i.test(sadComposed.plan.segments[0].fishAudioInstructionTag || ''),
      `Expected sad+composed/polite tag, got: ${sadComposed.plan.segments[0].fishAudioInstructionTag}`
    );

    // 3c. Multi-segment emotional arc within a single Drama 3 line
    const shiftingArc = planDrama3Performance({
      dialogueText:
        "How dare you lie to me! [pause] I'm sorry... I shouldn't have shouted at you. [whispers] Stay quiet, someone is coming up the stairs.",
      speaker: 'Hermione Granger',
      model: DRAMA_3_FISH_AUDIO_MODEL,
    });
    assert.equal(shiftingArc.plan.segments.length, 3);
    assert.equal(shiftingArc.plan.segments[0].intention, 'confronting');
    assert.equal(shiftingArc.plan.segments[1].intention, 'apologizing');
    assert.equal(shiftingArc.plan.segments[2].delivery, 'whispering');
    assert.equal(shiftingArc.plan.textPreservationVerified, true);
    assert.notEqual(
      shiftingArc.plan.segments[0].fishAudioInstructionTag,
      shiftingArc.plan.segments[2].fishAudioInstructionTag,
      'Changing emotional/delivery states must produce distinct Drama 3 segment directions'
    );

    console.log('✅ Scenario 3 passed: Emotion and vocal delivery remain strictly independent (angry+quiet, sad+composed) and multi-emotion arcs direct each segment distinctly');
  }

  // =========================================================================
  // SCENARIO 4: Standard TTS character with identical multi-segment dialogue
  //             MUST NOT enter Performance Planner!
  // =========================================================================
  {
    const h = createHarness();
    // Blaise Zabini is assigned Standard TTS (`s2-pro`), NOT Drama 3.
    const stdRes = await h.service.togglePlayDialogue({
      messageId: 'sc4_standard_same_line',
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      characterId: 'char_blaise',
      speaker: 'Blaise Zabini',
      character: CHARACTERS[3],
      text: THREE_SEGMENT_DIALOGUE,
    });

    assert.equal(stdRes.action, 'playing');
    assert.equal(stdRes.actualModel, 's2-pro');
    assert.equal(
      stdRes.deliveryPlan?.performancePlan,
      undefined,
      'Standard TTS character MUST NEVER enter the Drama 3 Performance Planner'
    );
    assert.equal(
      h.service.getPerformanceDiagnostic('sc4_standard_same_line'),
      null,
      'Standard TTS character must NOT create a Drama 3 performance diagnostic record'
    );
    assert.equal(
      h.service.getState().activePerformanceSegmentIndex,
      null,
      'Standard TTS character must NOT activate Drama 3 segment progress state'
    );

    // Every request made for Standard character MUST use s2-pro and Blaise's voice ID
    assert.ok(h.requests.length >= 1);
    for (const req of h.requests) {
      assert.equal(req.model, 's2-pro', 'Standard character must strictly use s2-pro');
      assert.equal(req.referenceId, 'voice_blaise_std_id');
    }

    // Also verify a conversational-intention + pacing shift line that Drama 3 splits into 2 segments stays 1 single request for Standard TTS
    h.service.stop();
    const intentionShiftLine =
      'Leave now before the patrol turns the corner. I suppose I always wondered what they locked inside...';
    const dramaPlanCheck = planDrama3Performance({
      dialogueText: intentionShiftLine,
      speaker: 'Draco Malfoy',
      model: DRAMA_3_FISH_AUDIO_MODEL,
    });
    assert.equal(dramaPlanCheck.plan.segments.length, 2, 'Drama 3 splits commanding -> reflecting intention+pacing shift');

    const reqCountBefore = h.requests.length;
    const stdSingle = await h.service.togglePlayDialogue({
      messageId: 'sc4_standard_single',
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      characterId: 'char_blaise',
      speaker: 'Blaise Zabini',
      text: intentionShiftLine,
    });
    assert.equal(stdSingle.deliveryPlan?.performancePlan, undefined);
    assert.equal(
      h.requests.length - reqCountBefore,
      1,
      'Standard TTS retains single-request pipeline on dialogue that Drama 3 splits by intention/delivery'
    );
    h.service.stop();
    console.log('✅ Scenario 4 passed: Standard TTS character with identical dialogue bypasses Performance Planner and retains Standard pipeline');
  }

  // =========================================================================
  // SCENARIO 5: Character without a registered voice
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_hall',
      narration: '',
      speaker: 'Horace Slughorn',
      dialogue: THREE_SEGMENT_DIALOGUE,
      characters: [],
      segments: [
        { id: 'u0', speaker: 'Horace Slughorn', text: THREE_SEGMENT_DIALOGUE },
        { id: 'u1', speaker: 'Draco Malfoy', text: 'Next voiced line.' },
      ],
    };

    const rt = createAutoplayRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 0);
    assert.equal(rt.getState().snapshot.status, 'waiting_for_manual_progression');
    assert.equal(rt.getState().snapshot.boundaryReason, 'missing_voice');
    assert.equal(rt.requests.length, 0, 'Unvoiced character must make 0 API requests');
    assert.equal(rt.service.getRecentPerformanceDiagnostics().length, 0);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(rt.getState().currentSegmentIndex, 0, 'Unvoiced character must never be skipped');
    rt.controller.stop();
    console.log('✅ Scenario 5 passed: Unvoiced character pauses autoplay in waiting_for_manual_progression with 0 API calls');
  }

  // =========================================================================
  // SCENARIO 6: Player character dialogue (even if player voice ID exists or routing is checked)
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_hall',
      narration: '',
      speaker: 'Elena Vance',
      dialogue: THREE_SEGMENT_DIALOGUE,
      characters: [],
      segments: [
        { id: 'p0', speaker: 'Elena Vance', text: THREE_SEGMENT_DIALOGUE },
        { id: 'p1', speaker: 'Draco Malfoy', text: 'After player line.' },
      ],
    };

    const rt = createAutoplayRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 0);
    assert.equal(rt.getState().snapshot.status, 'waiting_for_player_input');
    assert.equal(rt.getState().snapshot.boundaryReason, 'player_dialogue');
    assert.equal(rt.requests.length, 0, 'Player dialogue must never trigger auto TTS');
    assert.equal(rt.service.getRecentPerformanceDiagnostics().length, 0);

    // Even direct togglePlayDialogue with isProtagonist=true and explicit drama_3 override never runs Drama 3 planner
    const directPlayerRes = await rt.service.togglePlayDialogue({
      messageId: 'sc6_player_direct',
      bookId: 'book_drama3',
      bookVoiceRouting: {
        ...BASE_BOOK_ROUTING,
        playerVoiceTier: 'standard',
      },
      characterId: 'char_player',
      speaker: 'Elena Vance',
      isProtagonist: true,
      text: THREE_SEGMENT_DIALOGUE,
    });
    assert.equal(directPlayerRes.deliveryPlan?.performancePlan, undefined);
    assert.equal(rt.service.getPerformanceDiagnostic('sc6_player_direct'), null);
    rt.controller.stop();
    console.log('✅ Scenario 6 passed: Player dialogue preserves manual boundary and never enters Drama 3 Performance Planner');
  }

  // =========================================================================
  // SCENARIO 7: Narrator dialogue (even when mentioning Drama 3 character)
  // =========================================================================
  {
    const h = createHarness();
    const narrRes = await h.service.togglePlayNarration({
      messageId: 'sc7_narrator',
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      narrationText: 'Draco Malfoy paced across the flagstone floor. Hermione Granger watched in silence.',
    });

    assert.equal(narrRes.action, 'playing');
    assert.equal(narrRes.actualModel, 's2-pro', 'Narrator must use Standard model, never Drama 3');
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].model, 's2-pro');
    assert.equal(h.requests[0].referenceId, 'voice_narrator_real');
    assert.equal(h.service.getPerformanceDiagnostic('sc7_narrator'), null);
    h.service.stop();
    console.log('✅ Scenario 7 passed: Narrator uses Narrator voice + Standard model and never enters Drama 3 planner');
  }

  // =========================================================================
  // SCENARIO 8: Multiple characters using different TTS models in one scene
  //             (Narrator + Standard + Drama 3 [3 segs] + No Voice) + Cost Isolation
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_library',
      narration: 'Lantern light flickered across the tall oak shelves.',
      speaker: 'Blaise Zabini',
      dialogue: 'Keep your voice down, someone is patrolling the corridor.',
      characters: [],
      segments: [
        {
          id: 'm0',
          narration: 'Lantern light flickered across the tall oak shelves.',
          speaker: 'Blaise Zabini',
          text: 'Keep your voice down, someone is patrolling the corridor.',
        },
        {
          id: 'm1',
          speaker: 'Draco Malfoy',
          text: THREE_SEGMENT_DIALOGUE,
        },
        {
          id: 'm2',
          speaker: 'Silent Prefect',
          text: 'Out of bounds after curfew.',
        },
      ],
      choices: [{ id: 'c1', text: 'Hide behind the shelves' }],
    };

    const rt = createAutoplayRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    // Beat 1: Narration (Narrator -> s2-pro)
    assert.equal(rt.getState().snapshot.activeMode, 'narrative');
    rt.audioPlayers[0].finish();
    await waitForCondition(() => rt.audioPlayers.length >= 2, 1500, 'Blaise Standard dialogue');

    // Beat 2: Blaise Zabini (Standard -> s2-pro)
    assert.equal(rt.getState().snapshot.activeLabel, 'Blaise Zabini');
    rt.audioPlayers[1].finish();
    await waitForCondition(() => rt.audioPlayers.length >= 3, 1500, 'Draco Drama 3 seg 0');

    // Beat 3: Draco Malfoy (Drama 3 -> 3 sequential performance segments!)
    assert.equal(rt.getState().snapshot.activeLabel, 'Draco Malfoy');
    assert.equal(rt.getState().snapshot.activePerformanceSegmentIndex, 0);
    assert.equal(rt.getState().snapshot.activePerformanceSegmentCount, 3);

    rt.audioPlayers[2].finish();
    await waitForCondition(() => rt.audioPlayers.length >= 4, 1500, 'Draco Drama 3 seg 1');
    assert.equal(rt.getState().snapshot.activePerformanceSegmentIndex, 1);

    rt.audioPlayers[3].finish();
    await waitForCondition(() => rt.audioPlayers.length >= 5, 1500, 'Draco Drama 3 seg 2');
    assert.equal(rt.getState().snapshot.activePerformanceSegmentIndex, 2);

    rt.audioPlayers[4].finish();
    await waitForCondition(
      () => rt.getState().snapshot.status === 'waiting_for_manual_progression',
      1500,
      'Silent Prefect No Voice boundary'
    );

    // Beat 4: Silent Prefect (No Voice -> pauses manually, 0 API requests!)
    assert.equal(rt.getState().currentSegmentIndex, 2);
    assert.equal(rt.getState().snapshot.boundaryReason, 'voice_disabled');
    assert.equal(rt.getState().snapshot.activeLabel, 'Silent Prefect');

    // Verify exact request distribution & cost tracking
    const standardReqs = rt.requests.filter((r) => r.model === 's2-pro');
    const drama3Reqs = rt.requests.filter((r) => r.model === 'drama-3');
    assert.equal(standardReqs.length, 2, 'Narrator + Blaise must issue exactly 2 Standard requests');
    assert.equal(drama3Reqs.length, 3, 'Draco must issue exactly 3 Drama 3 segment requests');
    assert.equal(
      rt.requests.some((r) => r.referenceId === 'voice_prefect_disabled_id'),
      false,
      'No Voice character must issue 0 requests'
    );

    const summary = rt.usageTracker.getSummary('book_drama3');
    assert.equal(summary.standard.generatedRequests, 2);
    assert.equal(summary.drama3.generatedRequests, 3);
    const drama3Bytes = drama3Reqs.reduce((acc, r) => acc + measureUtf8Bytes(r.text), 0);
    const stdBytes = standardReqs.reduce((acc, r) => acc + measureUtf8Bytes(r.text), 0);
    assert.equal(summary.drama3.billedUtf8Bytes, drama3Bytes);
    assert.equal(summary.standard.billedUtf8Bytes, stdBytes);
    assert.ok(
      Math.abs(summary.drama3.estimatedCostUsd - estimateFishAudioCostUsd('drama-3', drama3Bytes)) < 1e-9
    );
    assert.ok(
      Math.abs(summary.standard.estimatedCostUsd - estimateFishAudioCostUsd('s2-pro', stdBytes)) < 1e-9
    );
    const recentEvents = rt.usageTracker.getEvents('book_drama3');
    assert.ok(
      recentEvents.every((ev) => ev.costSource === 'fish_audio_tts'),
      'All TTS usage events must be tagged costSource=fish_audio_tts distinct from LLM tokens'
    );

    // Only Draco generated a Drama 3 performance diagnostic
    const diags = rt.service.getRecentPerformanceDiagnostics();
    assert.equal(diags.length, 1);
    assert.equal(diags[0].speaker, 'Draco Malfoy');
    assert.deepEqual(diags[0].playbackOrder, [0, 1, 2]);

    rt.controller.stop();
    console.log('✅ Scenario 8 passed: Mixed scene (Narrator + Standard + Drama 3 [3 segs] + No Voice) routes cleanly with isolated Drama 3 vs Standard UTF-8 byte billing');
  }

  // =========================================================================
  // SCENARIO 9: Audio caching and replay (0 new API calls on replay!)
  // =========================================================================
  {
    const h = createHarness();

    // First play -> 3 API requests
    const first = await h.service.togglePlayDialogue({
      messageId: 'sc9_replay',
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      characterId: 'char_draco',
      speaker: 'Draco Malfoy',
      text: THREE_SEGMENT_DIALOGUE,
    });
    assert.equal(first.fromCache, false);
    h.audioPlayers[0].finish();
    await waitForCondition(() => h.audioPlayers.length === 2, 1500, 'first play seg 1');
    h.audioPlayers[1].finish();
    await waitForCondition(() => h.audioPlayers.length === 3, 1500, 'first play seg 2');
    h.audioPlayers[2].finish();
    await flushMicrotasks();

    assert.equal(h.requests.length, 3, 'First play must synthesize 3 segments');

    // Replay identical 3-segment Drama 3 dialogue -> MUST make 0 new API calls!
    const replay = await h.service.togglePlayDialogue({
      messageId: 'sc9_replay',
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      characterId: 'char_draco',
      speaker: 'Draco Malfoy',
      text: THREE_SEGMENT_DIALOGUE,
    });
    assert.equal(replay.fromCache, true, 'Replay must report fromCache=true');

    h.audioPlayers[3].finish();
    await waitForCondition(() => h.audioPlayers.length === 5, 1500, 'replay seg 1');
    h.audioPlayers[4].finish();
    await waitForCondition(() => h.audioPlayers.length === 6, 1500, 'replay seg 2');
    h.audioPlayers[5].finish();
    await flushMicrotasks();

    assert.equal(h.requests.length, 3, 'Replay of cached 3-segment Drama 3 line must make ZERO new API calls');
    const replayDiag = h.service.getPerformanceDiagnostic('sc9_replay')!;
    assert.equal(replayDiag.cacheHits, 3);
    assert.equal(replayDiag.cacheMisses, 0);
    assert.equal(replayDiag.apiRequests, 0);
    assert.deepEqual(replayDiag.playbackOrder, [0, 1, 2]);

    const usage = h.usageTracker.getSummary('book_drama3');
    assert.equal(usage.drama3.generatedRequests, 3);
    assert.equal(usage.drama3.cachedHits, 3);
    console.log('✅ Scenario 9 passed: 3-segment Drama 3 replay makes 0 new API calls (3/3 per-segment cache hits)');
  }

  // =========================================================================
  // SCENARIO 10: Autoplay stop, pause, and resume mid-performance
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_tower',
      narration: '',
      speaker: 'Draco Malfoy',
      dialogue: THREE_SEGMENT_DIALOGUE,
      characters: [],
      segments: [
        { id: 'a0', speaker: 'Draco Malfoy', text: THREE_SEGMENT_DIALOGUE },
        { id: 'a1', speaker: 'Blaise Zabini', text: 'I heard footsteps below.' },
      ],
      choices: [{ id: 'c1', text: 'Listen closely' }],
    };

    // 10a. Pause mid-segment 1 (index 1 of 3), verify position preserved & NO premature turn advance, then resume!
    const rtPause = createAutoplayRuntime({ turn });
    rtPause.controller.start(rtPause.buildCtx());
    await flushMicrotasks();

    assert.equal(rtPause.getState().snapshot.status, 'playing');
    assert.equal(rtPause.getState().snapshot.activePerformanceSegmentIndex, 0);

    // Finish segment 0 -> advance into segment 1 (index 1 of 3)
    rtPause.audioPlayers[0].finish();
    await waitForCondition(() => rtPause.audioPlayers.length === 2, 1500, 'segment 1 start');
    assert.equal(rtPause.getState().snapshot.activePerformanceSegmentIndex, 1);

    // Pause mid-segment 1!
    const pausedOk = rtPause.controller.pause();
    assert.equal(pausedOk, true);
    assert.equal(rtPause.getState().snapshot.status, 'paused');
    assert.equal(rtPause.getState().snapshot.activePerformanceSegmentIndex, 1);
    assert.equal(rtPause.audioPlayers[1].paused, true);
    assert.equal(rtPause.getState().currentSegmentIndex, 0, 'Must NOT advance story segment while paused');

    // Re-syncing turn state while paused must NOT restart or advance playback
    rtPause.controller.syncTurnState(rtPause.buildCtx());
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(rtPause.getState().snapshot.status, 'paused');
    assert.equal(rtPause.getState().currentSegmentIndex, 0);
    assert.equal(rtPause.audioPlayers.length, 2);

    // Resume -> continues segment 1 -> finishes segment 1 -> plays segment 2 -> ONLY THEN advances to Blaise!
    const resumedOk = await rtPause.controller.resume();
    assert.equal(resumedOk, true);
    assert.equal(rtPause.getState().snapshot.status, 'playing');
    assert.equal(rtPause.audioPlayers[1].paused, false);
    assert.equal(rtPause.getState().snapshot.activePerformanceSegmentIndex, 1);

    rtPause.audioPlayers[1].finish();
    await waitForCondition(() => rtPause.audioPlayers.length === 3, 1500, 'segment 2 after resume');
    assert.equal(rtPause.getState().currentSegmentIndex, 0, 'Story turn must NOT advance until segment 2 finishes!');
    assert.equal(rtPause.getState().snapshot.activePerformanceSegmentIndex, 2);

    rtPause.audioPlayers[2].finish();
    await waitForCondition(() => rtPause.getState().currentSegmentIndex === 1, 1500, 'advance to Blaise after full 3-seg performance');
    assert.equal(rtPause.getState().snapshot.activeLabel, 'Blaise Zabini');
    rtPause.controller.stop();

    // 10b. Stop mid-segment 0 -> immediately stops active audio & aborts remaining segments 1 and 2
    const rtStop = createAutoplayRuntime({ turn });
    rtStop.controller.start(rtStop.buildCtx());
    await flushMicrotasks();
    assert.equal(rtStop.getState().snapshot.status, 'playing');
    const seg0Player = rtStop.audioPlayers[0];

    rtStop.controller.stop();
    await flushMicrotasks();

    assert.equal(rtStop.getState().snapshot.status, 'stopped');
    assert.equal(rtStop.getState().snapshot.isActive, false);
    assert.equal(seg0Player.paused, true);

    // Even if audio fires ended late, segments 1 and 2 MUST NEVER play and turn must NEVER advance!
    seg0Player.finish();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(rtStop.audioPlayers.length, 1, 'Remaining segments must be cancelled immediately on stop()');
    assert.equal(rtStop.getState().currentSegmentIndex, 0, 'Turn must never advance after stop()');

    console.log('✅ Scenario 10 passed: Autoplay pause/resume preserves exact segment index & completes remaining segments before advancing; stop cancels queue immediately');
  }

  // =========================================================================
  // SCENARIO 11: Failed synthesis & recovery without re-synthesizing cached segments
  // =========================================================================
  {
    let failSegment1 = true;
    const turn: StoryTurn = {
      backgroundId: 'bg_corridor',
      narration: '',
      speaker: 'Draco Malfoy',
      dialogue: THREE_SEGMENT_DIALOGUE,
      characters: [],
      segments: [
        { id: 'f0', speaker: 'Draco Malfoy', text: THREE_SEGMENT_DIALOGUE },
        { id: 'f1', speaker: 'Blaise Zabini', text: 'Next beat must NOT play while Drama 3 failed.' },
      ],
    };

    const rt = createAutoplayRuntime({
      turn,
      fetchHandler: async (req) => {
        // Fail segment 1 ("I thought we had more time...") on the first attempt only
        if (failSegment1 && req.text.includes('more time')) {
          return new Response(
            JSON.stringify({ error: 'Temporary Drama 3 synthesis error on segment 1' }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x01]), {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'X-Fish-Audio-Model': req.model,
            'X-Fish-Audio-Input-Bytes': String(measureUtf8Bytes(req.text)),
          },
        });
      },
    });

    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    // Segment 0 succeeds and plays while segment 1 lookahead fails in background
    assert.equal(rt.audioPlayers.length, 1);
    rt.audioPlayers[0].finish();

    // Wait for segment 1 failure to surface to autoplay error state
    await waitForCondition(() => rt.getState().snapshot.status === 'error', 2000, 'segment 1 failure error state');
    assert.equal(rt.getState().snapshot.boundaryReason, 'tts_error');
    assert.equal(
      rt.getState().currentSegmentIndex,
      0,
      'Failed segment must NOT advance or skip dialogue'
    );

    const failDiag = rt.service.getRecentPerformanceDiagnostics()[0];
    assert.ok(failDiag, 'Diagnostic must be recorded even on partial failure');
    assert.equal(failDiag.synthesisFailures.length, 1);
    assert.equal(failDiag.synthesisFailures[0].segmentIndex, 1);
    assert.deepEqual(failDiag.playbackOrder, [0], 'Only segment 0 actually played before failure');
    const reqsBeforeRecovery = rt.requests.length;

    // Now API recovers! Replay / recover without clearing cache:
    // Segment 0 MUST come from cache (0 redundant API calls for segment 0!), ONLY segments 1 & 2 synthesized!
    failSegment1 = false;
    rt.controller.stop();
    const recovery = await rt.service.togglePlayDialogue({
      messageId: failDiag.messageId,
      bookId: 'book_drama3',
      bookVoiceRouting: BASE_BOOK_ROUTING,
      characterId: 'char_draco',
      speaker: 'Draco Malfoy',
      text: THREE_SEGMENT_DIALOGUE,
    });
    assert.equal(recovery.action, 'playing');

    const seg0ReplayPlayer = rt.audioPlayers[rt.audioPlayers.length - 1];
    seg0ReplayPlayer.finish();
    await waitForCondition(() => rt.audioPlayers.length >= 3, 1500, 'recovered segment 1');
    rt.audioPlayers[rt.audioPlayers.length - 1].finish();
    await waitForCondition(() => rt.audioPlayers.length >= 4, 1500, 'recovered segment 2');
    rt.audioPlayers[rt.audioPlayers.length - 1].finish();
    await flushMicrotasks();

    const newRequestsOnRecovery = rt.requests.slice(reqsBeforeRecovery);
    assert.equal(
      newRequestsOnRecovery.length,
      2,
      `Recovery must reuse cached segment 0 and synthesize ONLY segments 1 & 2 (got ${newRequestsOnRecovery.length} new calls)`
    );
    assert.equal(
      newRequestsOnRecovery.some((r) => r.text.includes('vault tonight')),
      false,
      'Segment 0 must NOT be re-synthesized on recovery'
    );

    const recoveredDiag = rt.service.getPerformanceDiagnostic(failDiag.messageId)!;
    assert.equal(recoveredDiag.cacheHits, 1, 'Segment 0 served from cache during recovery');
    assert.equal(recoveredDiag.cacheMisses, 2, 'Segments 1 and 2 synthesized freshly during recovery');
    assert.deepEqual(recoveredDiag.playbackOrder, [0, 1, 2]);

    console.log('✅ Scenario 11 passed: Segment failure halts autoplay safely, preserves cached segment 0, and recovery synthesizes only uncached segments');
  }

  // =========================================================================
  // SCENARIO 12: Dialogue text preservation (exact verbatim coverage invariant)
  // =========================================================================
  {
    const complexSamples = [
      THREE_SEGMENT_DIALOGUE,
      "[pause] I'll tell you one thing, since we're being plain. [pause] If you go to Prof. McGonagall and tell her what Mr. Filch saw, he'll be **angry** — not at her. [sigh] At himself.",
      'How dare you say "it never happened"! [pause] I remember every single word... [whispers] Please, just tell me the truth.',
      "Don't touch that relic! It's a trap... Wait — no, listen to me carefully. I'm sorry I doubted you.",
    ];

    for (const sample of complexSamples) {
      const { plan } = planDrama3Performance({
        dialogueText: sample,
        speaker: 'Draco Malfoy',
        model: DRAMA_3_FISH_AUDIO_MODEL,
      });

      assert.equal(
        plan.textPreservationVerified,
        true,
        `textPreservationVerified must be true for: ${sample}`
      );
      const expectedNormalized = normalizeForDialoguePreservationCheck(
        stripStageDirectionsForTts(sample)
      );
      const joinedNormalized = normalizeForDialoguePreservationCheck(
        plan.segments.map((s) => s.text).join(' ')
      );
      assert.equal(
        joinedNormalized,
        expectedNormalized,
        `Exact spoken text must match verbatim without additions, deletions, reordering, or duplication`
      );
    }

    // Negative invariant checks: verifyDialogueTextPreservation MUST reject any drift
    assert.equal(
      verifyDialogueTextPreservation('First line. Second line.', ['First line.', 'Second line.']),
      true
    );
    assert.equal(
      verifyDialogueTextPreservation('First line. Second line.', ['First line.', 'Second line.', 'Invented word.']),
      false,
      'Must detect invented words'
    );
    assert.equal(
      verifyDialogueTextPreservation('First line. Second line.', ['First line.']),
      false,
      'Must detect omitted words'
    );
    assert.equal(
      verifyDialogueTextPreservation('First line. Second line.', ['Second line.', 'First line.']),
      false,
      'Must detect reordered sentences'
    );
    assert.equal(
      verifyDialogueTextPreservation('First line. Second line.', ['First line.', 'First line.', 'Second line.']),
      false,
      'Must detect duplicated text'
    );

    console.log('✅ Scenario 12 passed: Exact verbatim dialogue text preservation verified across complex punctuation/cues and drift-rejection invariants');
  }

  console.log('\n🎉 All 12 Drama 3 Sequential Performance Synthesis regression scenarios passed!');
}

runTests().catch((err) => {
  console.error('❌ Drama 3 Sequential Performance Synthesis test suite failed:', err);
  process.exit(1);
});
