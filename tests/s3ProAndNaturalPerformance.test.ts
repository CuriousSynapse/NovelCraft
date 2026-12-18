import {
  DEFAULT_S3_PRO_PERFORMANCE_MODE,
  DRAMA_3_FISH_AUDIO_MODEL,
  RECOMMENDED_NEW_CHARACTER_VOICE_TIER,
  S3_PRO_FISH_AUDIO_MODEL,
  StorageLike,
  getBookVoiceRoutingConfig,
  loadFishAudioSettings,
  remapBookVoiceRouting,
  resolveCharacterTtsRouting,
  resolveDefaultPerformanceModeForTier,
  saveBookVoiceRoutingSettings,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import {
  AudioPlayerLike,
  FISH_AUDIO_PROXY_ENDPOINT,
  FishAudioService,
  FishAudioTtsError,
  buildAudioClipFingerprint,
  buildFishAudioRequestBody,
} from '../src/services/fishAudioService';
import {
  analyzeDialogueEmotionalTone,
  prepareFishAudioDialogue,
} from '../src/services/ttsEmotionService';
import { planDrama3Performance } from '../src/services/drama3PerformancePlanner';
import {
  TtsUsageTracker,
  estimateFishAudioCostUsd,
  measureUtf8Bytes,
} from '../src/services/ttsUsageService';
import type { BookVoiceRoutingConfig } from '../src/types/vn';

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

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

function assertNear(actual: number, expected: number, epsilon: number, message: string): void {
  if (Math.abs(actual - expected) > epsilon) {
    console.error(
      `❌ Assertion Failed: ${message} (expected ${expected}, got ${actual})`
    );
    process.exit(1);
  }
}

class MockAudioPlayer implements AudioPlayerLike {
  src: string;
  currentTime = 0;
  paused = true;
  playedCount = 0;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(src: string) {
    this.src = src;
  }

  async play() {
    this.paused = false;
    this.playedCount++;
  }

  pause() {
    this.paused = true;
  }
}

interface CapturedRequest {
  url: string;
  model: string;
  referenceId: string;
  text: string;
  format: string;
  rawBody: Record<string, unknown>;
}

function createCapturingFetch(options?: {
  failModels?: Set<string>;
  failStatus?: number;
  failErrorText?: string;
  providerReportedBytesForModel?: Record<string, number>;
}) {
  const calls: CapturedRequest[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawBodyStr = typeof init?.body === 'string' ? init.body : '{}';
    const parsed = JSON.parse(rawBodyStr) as Record<string, unknown>;
    const headersMap = (init?.headers || {}) as Record<string, string>;

    const model =
      url === FISH_AUDIO_PROXY_ENDPOINT
        ? String(parsed.model || '')
        : String(headersMap.model || headersMap.Model || '');

    calls.push({
      url,
      model,
      referenceId: String(parsed.reference_id || ''),
      text: String(parsed.text || ''),
      format: String(parsed.format || 'mp3'),
      rawBody: parsed,
    });

    if (options?.failModels?.has(model)) {
      return new Response(
        JSON.stringify({
          error: options.failErrorText || `Simulated ${model} outage`,
        }),
        {
          status: options.failStatus || 503,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    const inputBytes = measureUtf8Bytes(String(parsed.text || ''));
    const reportedBytes = options?.providerReportedBytesForModel?.[model];
    const responseHeaders: Record<string, string> = {
      'Content-Type': 'audio/mpeg',
      'X-Fish-Audio-Model': model,
      'X-Fish-Audio-Input-Bytes': String(inputBytes),
    };
    if (typeof reportedBytes === 'number') {
      responseHeaders['X-Fish-Audio-Billed-Bytes'] = String(reportedBytes);
      responseHeaders['X-Fish-Audio-Usage-Source'] = 'provider_reported';
    } else {
      responseHeaders['X-Fish-Audio-Usage-Source'] = 'estimated_utf8_bytes';
    }

    const bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x01, 0x02]);
    return new Response(bytes, {
      status: 200,
      headers: responseHeaders,
    });
  };
  return { fetchFn, calls };
}

function createTestService(options?: {
  storage?: StorageLike;
  failModels?: Set<string>;
  failStatus?: number;
  failErrorText?: string;
  providerReportedBytesForModel?: Record<string, number>;
}) {
  const storage = options?.storage || createMemoryStorage();
  const usageTracker = new TtsUsageTracker(storage);
  const { fetchFn, calls } = createCapturingFetch(options);
  const players: MockAudioPlayer[] = [];
  let blobIdx = 0;

  const service = new FishAudioService({
    fetchFn,
    storage,
    usageTracker,
    createAudio: (url) => {
      const p = new MockAudioPlayer(url);
      players.push(p);
      return p;
    },
    createObjectURL: () => `blob:test-s3pro-${++blobIdx}`,
    revokeObjectURL: () => {},
  });

  return { service, storage, usageTracker, calls, players };
}

async function runTests() {
  console.log('Running S3 Pro Voice Model & Natural Performance Mode Test Suite...\n');

  // =========================================================================
  // 1. S3 Pro First-Class Routing & Zero Auto-Migration of Existing Characters
  // =========================================================================
  {
    const storage = createMemoryStorage();
    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        narratorVoiceId: 'voice-narrator-001',
        defaultVoiceId: 'voice-default-000',
        characterVoices: {
          Draco: 'voice-draco-001',
          Hermione: 'voice-hermione-002',
          Blaise: 'voice-blaise-003',
          Pansy: 'voice-pansy-004',
        },
      },
      storage
    );

    const existingBookRouting: BookVoiceRoutingConfig = {
      characterModelTiers: {
        char_draco: 's3_pro',
        char_hermione: 'drama_3',
        char_blaise: 'standard',
        char_pansy: 'none',
      },
      characterPerformanceModes: {
        char_draco: 'natural',
        char_hermione: 'minimal_direction',
      },
      allowDrama3FallbackToStandard: false,
      playerVoiceTier: 'none',
    };
    saveBookVoiceRoutingSettings('book-hogwarts', existingBookRouting, storage);

    const loadedSettings = loadFishAudioSettings(storage);
    const loadedRouting = getBookVoiceRoutingConfig({
      bookId: 'book-hogwarts',
      settings: loadedSettings,
    });

    // Verify recommended defaults for newly configured characters without mutating existing ones
    assert(
      RECOMMENDED_NEW_CHARACTER_VOICE_TIER === 's3_pro',
      'Recommended tier for newly configured character voices must be s3_pro'
    );
    assert(
      DEFAULT_S3_PRO_PERFORMANCE_MODE === 'natural',
      'Default performance mode for S3 Pro must be natural'
    );
    assert(
      resolveDefaultPerformanceModeForTier('s3_pro') === 'natural',
      'resolveDefaultPerformanceModeForTier(s3_pro) must return natural'
    );
    assert(
      resolveDefaultPerformanceModeForTier('drama_3') === 'minimal_direction',
      'resolveDefaultPerformanceModeForTier(drama_3) must preserve minimal_direction'
    );

    // Draco -> S3 Pro (Natural)
    const dracoRoute = resolveCharacterTtsRouting({
      characterId: 'char_draco',
      speakerName: 'Draco',
      bookId: 'book-hogwarts',
      bookVoiceRouting: loadedRouting,
      settings: loadedSettings,
    });
    assert(dracoRoute.tier === 's3_pro', 'Draco must resolve to s3_pro tier');
    assert(dracoRoute.model === S3_PRO_FISH_AUDIO_MODEL, 'Draco must use s3-pro model');
    assert(dracoRoute.performanceMode === 'natural', 'Draco must default to natural performance mode');
    assert(dracoRoute.allowFallbackToStandard === false, 'S3 Pro must never silently fall back to Standard');

    // Hermione -> Drama 3 preserved untouched!
    const hermioneRoute = resolveCharacterTtsRouting({
      characterId: 'char_hermione',
      speakerName: 'Hermione',
      bookId: 'book-hogwarts',
      bookVoiceRouting: loadedRouting,
      settings: loadedSettings,
    });
    assert(hermioneRoute.tier === 'drama_3', 'Existing Drama 3 assignment must NOT be auto-migrated');
    assert(hermioneRoute.model === DRAMA_3_FISH_AUDIO_MODEL, 'Hermione must stay on drama-3');
    assert(
      hermioneRoute.performanceMode === 'minimal_direction',
      'Hermione Drama 3 must preserve minimal_direction mode'
    );

    // Blaise -> Standard TTS preserved untouched!
    const blaiseRoute = resolveCharacterTtsRouting({
      characterId: 'char_blaise',
      speakerName: 'Blaise',
      bookId: 'book-hogwarts',
      bookVoiceRouting: loadedRouting,
      settings: loadedSettings,
    });
    assert(blaiseRoute.tier === 'standard', 'Existing Standard assignment must NOT be auto-migrated');
    assert(blaiseRoute.model === 's2-pro', 'Blaise must stay on configured Standard model s2-pro');

    // Pansy -> No Voice preserved untouched!
    const pansyRoute = resolveCharacterTtsRouting({
      characterId: 'char_pansy',
      speakerName: 'Pansy',
      bookId: 'book-hogwarts',
      bookVoiceRouting: loadedRouting,
      settings: loadedSettings,
    });
    assert(pansyRoute.tier === 'none' && pansyRoute.voiceDisabled, 'Pansy must remain disabled');

    // Backup/export remapping preserves both tiers AND performance modes
    const remapped = remapBookVoiceRouting(existingBookRouting, {
      char_draco: 'char_draco_v2',
      char_hermione: 'char_hermione_v2',
    });
    assert(
      remapped?.characterModelTiers.char_draco_v2 === 's3_pro',
      'remapBookVoiceRouting must preserve s3_pro tier under remapped character ID'
    );
    assert(
      remapped?.characterPerformanceModes?.char_draco_v2 === 'natural',
      'remapBookVoiceRouting must preserve natural performance mode under remapped character ID'
    );
    assert(
      remapped?.characterModelTiers.char_hermione_v2 === 'drama_3',
      'remapBookVoiceRouting must preserve drama_3 tier under remapped character ID'
    );

    console.log('✅ 1. S3 Pro routing, Drama 3/Standard preservation, and backup remapping passed.');
  }

  // =========================================================================
  // 2. Verified S3 Pro Request Schema & Model-Scoped Parameters
  // =========================================================================
  {
    const s3Body = buildFishAudioRequestBody({
      text: 'We should talk about this calmly after dinner.',
      referenceId: 'voice-draco-001',
      model: 's3-pro',
      s3ProOptions: { normalize: true, latency: 'normal', temperature: 0.7 },
    });
    assert(
      s3Body.text === 'We should talk about this calmly after dinner.' &&
        s3Body.reference_id === 'voice-draco-001' &&
        s3Body.format === 'mp3' &&
        !('model' in s3Body),
      'Upstream Fish Audio JSON body must include text/reference_id/format (model is passed via HTTP header)'
    );
    assert(s3Body.normalize === true, 'S3 Pro request body must attach verified normalize flag');
    assert(s3Body.latency === 'normal', 'S3 Pro request body must attach verified latency flag');
    assert(s3Body.temperature === 0.7, 'S3 Pro request body must attach verified temperature');

    const drama3Body = buildFishAudioRequestBody({
      text: 'We should talk about this calmly after dinner.',
      referenceId: 'voice-hermione-002',
      model: 'drama-3',
      s3ProOptions: { normalize: true, latency: 'normal', temperature: 0.7 },
    });
    assert(
      drama3Body.reference_id === 'voice-hermione-002' && drama3Body.format === 'mp3',
      'Drama 3 body must preserve reference_id and format'
    );
    assert(
      !('normalize' in drama3Body) && !('temperature' in drama3Body) && !('latency' in drama3Body),
      'S3 Pro-specific structured parameters must NEVER leak into Drama 3 requests'
    );

    console.log('✅ 2. Verified S3 Pro request schema and parameter isolation passed.');
  }

  // =========================================================================
  // 3. Natural Performance Mode vs Emotion/Intention/Delivery Separation
  // =========================================================================
  {
    const seriousDialogue =
      'I stepped back so you would not have to choose between us. That part is already settled.';

    // S3 Pro + Natural Mode: clean dialogue verbatim, zero automatic emotion tags
    const naturalPrepared = prepareFishAudioDialogue({
      dialogueText: seriousDialogue,
      speaker: 'Fiona',
      narrationText: 'Her expression stayed serious and steady as she met his eyes.',
      aiEmotion: 'serious',
      aiVocalDelivery: 'calm, conversational',
      model: 's3-pro',
      performanceMode: 'natural',
      autoToneEnabled: true,
      inlineVocalCuesEnabled: true,
    });

    assert(
      naturalPrepared.ttsText === seriousDialogue,
      `Natural mode must send clean dialogue without emotion tags (got: ${naturalPrepared.ttsText})`
    );
    assert(
      !naturalPrepared.ttsText.includes('[serious]'),
      'Natural mode must NEVER prepend [serious]'
    );
    assert(
      naturalPrepared.resolution.instructionTag === null,
      'Natural mode instructionTag must be null'
    );
    assert(
      naturalPrepared.resolution.performanceMode === 'natural',
      'Resolution must record performanceMode = natural'
    );
    assert(
      Boolean(naturalPrepared.resolution.intention) && Boolean(naturalPrepared.resolution.intensity),
      'Natural mode must still track independent intention and intensity metadata'
    );

    // S3 Pro + Minimal Direction Mode: "serious" must NOT become a forceful [serious] tag
    const s3MinimalSerious = analyzeDialogueEmotionalTone({
      dialogueText: seriousDialogue,
      speaker: 'Fiona',
      narrationText: 'She looked serious, speaking calmly across the table.',
      aiEmotion: 'serious',
      model: 's3-pro',
      performanceMode: 'minimal_direction',
      autoToneEnabled: true,
    });
    assert(
      s3MinimalSerious.instructionTag === null ||
        !s3MinimalSerious.instructionTag.toLowerCase().includes('serious'),
      `S3 Pro Minimal Direction must NOT force [serious] tag on calm serious dialogue (got: ${s3MinimalSerious.instructionTag})`
    );

    // Third-party / discussed emotion guard: talking about someone else's emotion must NOT tag speaker
    const mentionedEmotion = analyzeDialogueEmotionalTone({
      dialogueText: 'He looked furious and she seemed terrified, though I just watched from the doorway.',
      speaker: 'Blaise',
      model: 's3-pro',
      performanceMode: 'minimal_direction',
      autoToneEnabled: true,
    });
    assert(
      mentionedEmotion.emotion === 'neutral' && mentionedEmotion.instructionTag === null,
      `Mentioning another person's emotion must stay neutral/untagged (got emotion=${mentionedEmotion.emotion}, tag=${mentionedEmotion.instructionTag})`
    );

    // High-confidence explicit whisper cue in Minimal Direction mode still works cleanly
    const whisperedMinimal = analyzeDialogueEmotionalTone({
      dialogueText: 'Stay behind the pillar until they pass.',
      speaker: 'Draco',
      narrationText: 'Draco whispered barely above a breath.',
      aiVocalDelivery: 'whispering',
      model: 's3-pro',
      performanceMode: 'minimal_direction',
      autoToneEnabled: true,
    });
    assert(
      whisperedMinimal.delivery === 'whispering' &&
        Boolean(whisperedMinimal.instructionTag?.includes('whispering')),
      `Explicit whispering delivery in Minimal Direction should keep subtle whispering cue (got: ${whisperedMinimal.instructionTag})`
    );

    console.log('✅ 3. Natural Performance Mode, anti-[serious] rule, and third-party emotion guard passed.');
  }

  // =========================================================================
  // 4. Drama 3 Sequential Performance Planner (Minimal Direction vs Natural)
  // =========================================================================
  {
    const multiShiftLine =
      'Stay quiet... someone is outside the door. Wait—no, get back right now! Do not touch the handle!';

    const drama3Minimal = planDrama3Performance({
      dialogueText: multiShiftLine,
      speaker: 'Draco',
      narrationText: 'Draco whispers urgently before his voice rises in alarm.',
      model: 'drama-3',
      performanceMode: 'minimal_direction',
      autoToneEnabled: true,
      inlineVocalCuesEnabled: true,
    });
    assert(
      drama3Minimal.plan.textPreservationVerified,
      'Drama 3 Minimal Direction must preserve verbatim text 100%'
    );
    assert(
      drama3Minimal.plan.performanceMode === 'minimal_direction',
      'Drama 3 plan must store performanceMode'
    );

    const drama3Natural = planDrama3Performance({
      dialogueText: multiShiftLine,
      speaker: 'Draco',
      narrationText: 'Draco speaks steadily.',
      model: 'drama-3',
      performanceMode: 'natural',
      autoToneEnabled: true,
      inlineVocalCuesEnabled: true,
    });
    assert(
      drama3Natural.plan.segments.length === 1 && !drama3Natural.plan.wasSegmented,
      'Drama 3 in Natural mode must avoid speculative mid-line splitting'
    );
    assert(
      drama3Natural.plan.segments[0].fishAudioInstructionTag === null,
      'Drama 3 in Natural mode must emit zero automatic emotion tags'
    );
    assert(
      drama3Natural.plan.segments[0].ttsText === multiShiftLine,
      'Drama 3 in Natural mode must preserve verbatim untagged text'
    );

    console.log('✅ 4. Drama 3 sequential performance planner (Minimal Direction & Natural) passed.');
  }

  // =========================================================================
  // 5. Playback Lifecycle (S3 Pro + Drama 3 + Independent Narrator, Autoplay, Pause/Resume, Stop)
  // =========================================================================
  {
    const { service, storage, calls, players } = createTestService();
    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        narratorVoiceId: 'voice-narrator-indep',
        characterVoices: {
          Draco: 'voice-draco-s3',
          Hermione: 'voice-hermione-d3',
        },
        narrativeTtsEnabled: true,
        dialogueTtsEnabled: true,
      },
      storage
    );
    const bookRouting: BookVoiceRoutingConfig = {
      characterModelTiers: {
        char_draco: 's3_pro',
        char_hermione: 'drama_3',
      },
      characterPerformanceModes: {
        char_draco: 'natural',
        char_hermione: 'minimal_direction',
      },
      allowDrama3FallbackToStandard: false,
      playerVoiceTier: 'none',
    };
    saveBookVoiceRoutingSettings('book-live', bookRouting, storage);

    // 5a. Manual S3 Pro dialogue playback -> pause -> resume -> stop
    const playRes = await service.togglePlayDialogue({
      messageId: 'msg-s3-1',
      speaker: 'Draco',
      characterId: 'char_draco',
      bookId: 'book-live',
      bookVoiceRouting: bookRouting,
      text: 'I am not asking you to forgive me today.',
      aiEmotion: 'serious',
      apiKey: 'test-key',
    });
    assert(playRes.action === 'playing', 'Initial S3 Pro togglePlayDialogue must start playing');
    assert(calls.length === 1, 'Expected 1 TTS fetch call');
    assert(calls[0].model === 's3-pro', 'Draco request must use model s3-pro');
    assert(calls[0].referenceId === 'voice-draco-s3', 'Draco must keep his exact voice reference_id');
    assert(
      calls[0].text === 'I am not asking you to forgive me today.',
      `S3 Pro Natural mode must send clean dialogue verbatim (got: ${calls[0].text})`
    );
    assert(calls[0].rawBody.normalize === true, 'S3 Pro request must include normalize: true');

    // Pause
    const pauseRes = service.pause();
    assert(pauseRes.action === 'paused', 'service.pause() must pause active S3 Pro playback');
    assert(players[0].paused === true, 'Audio player must be paused');
    assert(service.getState().pausedMessageId === 'msg-s3-1', 'State must reflect pausedMessageId');

    // Resume (must NOT refetch)
    const resumeRes = await service.resume();
    assert(resumeRes.action === 'resumed', 'service.resume() must resume paused S3 Pro playback');
    assert(players[0].paused === false, 'Audio player must be unpaused after resume');
    assert(calls.length === 1, 'Resuming must reuse current clip with 0 extra network calls');

    // Second togglePlayDialogue while playing stops playback
    const stopRes = await service.togglePlayDialogue({
      messageId: 'msg-s3-1',
      speaker: 'Draco',
      characterId: 'char_draco',
      bookId: 'book-live',
      bookVoiceRouting: bookRouting,
      text: 'I am not asking you to forgive me today.',
      aiEmotion: 'serious',
      apiKey: 'test-key',
    });
    assert(stopRes.action === 'stopped', 'Clicking active message must stop playback');
    assert(service.getState().playingMessageId === null, 'Stop must clear playing state');

    // 5b. Autoplay sequence: Independent Narrator (s2-pro) -> Draco (s3-pro Natural) -> Hermione (drama-3)
    const seqPromise = service.playSequence([
      {
        mode: 'narrative',
        messageId: 'seq-narr-1',
        narrationText: 'Rain tapped steadily against the library windows.',
        bookId: 'book-live',
        apiKey: 'test-key',
      },
      {
        mode: 'dialogue',
        messageId: 'seq-draco-2',
        speaker: 'Draco',
        characterId: 'char_draco',
        bookId: 'book-live',
        bookVoiceRouting: bookRouting,
        text: 'We should leave before Filch checks this aisle.',
        apiKey: 'test-key',
      },
      {
        mode: 'dialogue',
        messageId: 'seq-hermione-3',
        speaker: 'Hermione',
        characterId: 'char_hermione',
        bookId: 'book-live',
        bookVoiceRouting: bookRouting,
        text: 'Wait—check the index page first.',
        apiKey: 'test-key',
      },
    ]);

    // Advance players as each item starts playing
    const waitTick = () => new Promise((r) => setTimeout(r, 15));
    for (let step = 0; step < 20; step++) {
      await waitTick();
      const activePlayer = players.find((p) => !p.paused);
      if (activePlayer && activePlayer.onended) {
        activePlayer.paused = true;
        activePlayer.onended();
      }
      if (calls.length >= 4 && service.getState().playingMessageId === null) {
        break;
      }
    }
    await seqPromise;

    assert(calls.length === 4, `Expected 4 total TTS calls (1 manual + 3 sequence), got ${calls.length}`);
    assert(
      calls[1].model === 's2-pro' && calls[1].referenceId === 'voice-narrator-indep',
      'Narrator must remain completely independent on standard s2-pro with narrator voice ID'
    );
    assert(
      calls[2].model === 's3-pro' && calls[2].referenceId === 'voice-draco-s3',
      'Autoplay sequence must route Draco to s3-pro'
    );
    assert(
      calls[3].model === 'drama-3' && calls[3].referenceId === 'voice-hermione-d3',
      'Autoplay sequence must route Hermione to drama-3'
    );

    console.log('✅ 5. Playback lifecycle (manual, pause/resume, stop, mixed autoplay + Narrator independence) passed.');
  }

  // =========================================================================
  // 6. Cache Separation by Model & Performance Mode + Selective Invalidation
  // =========================================================================
  {
    const fpS3Natural = buildAudioClipFingerprint({
      mode: 'dialogue',
      ttsDirectedText: 'We need to talk.',
      voiceId: 'voice-draco',
      model: 's3-pro',
      performanceMode: 'natural',
      s3ProOptions: { normalize: true },
    });
    const fpS3Minimal = buildAudioClipFingerprint({
      mode: 'dialogue',
      ttsDirectedText: 'We need to talk.',
      voiceId: 'voice-draco',
      model: 's3-pro',
      performanceMode: 'minimal_direction',
      s3ProOptions: { normalize: true },
    });
    const fpDrama3Natural = buildAudioClipFingerprint({
      mode: 'dialogue',
      ttsDirectedText: 'We need to talk.',
      voiceId: 'voice-draco',
      model: 'drama-3',
      performanceMode: 'natural',
    });
    const fpStandard = buildAudioClipFingerprint({
      mode: 'dialogue',
      ttsDirectedText: 'We need to talk.',
      voiceId: 'voice-draco',
      model: 's2-pro',
      performanceMode: 'natural',
    });

    assert(fpS3Natural !== fpS3Minimal, 'Cache key must separate Natural vs Minimal Direction on S3 Pro');
    assert(fpS3Natural !== fpDrama3Natural, 'Cache key must separate S3 Pro vs Drama 3');
    assert(fpS3Natural !== fpStandard, 'Cache key must separate S3 Pro vs Standard s2-pro');

    // Verify runtime selective cache invalidation when Draco switches Natural -> Minimal Direction
    const { service, storage, calls } = createTestService();
    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        characterVoices: {
          Draco: 'voice-draco',
          Hermione: 'voice-hermione',
        },
      },
      storage
    );
    const routingV1: BookVoiceRoutingConfig = {
      characterModelTiers: { char_draco: 's3_pro', char_hermione: 'drama_3' },
      characterPerformanceModes: { char_draco: 'natural', char_hermione: 'minimal_direction' },
    };
    saveBookVoiceRoutingSettings('book-cache', routingV1, storage);

    await service.prepareClip({
      mode: 'dialogue',
      messageId: 'cache-draco',
      speaker: 'Draco',
      characterId: 'char_draco',
      bookId: 'book-cache',
      bookVoiceRouting: routingV1,
      text: 'Stay right here.',
      apiKey: 'test-key',
    });
    await service.prepareClip({
      mode: 'dialogue',
      messageId: 'cache-hermione',
      speaker: 'Hermione',
      characterId: 'char_hermione',
      bookId: 'book-cache',
      bookVoiceRouting: routingV1,
      text: 'I will check the corridor.',
      apiKey: 'test-key',
    });
    assert(calls.length === 2, 'Prepared 2 initial clips');

    // Second call with identical config hits cache (0 new calls)
    await service.prepareClip({
      mode: 'dialogue',
      messageId: 'cache-draco',
      speaker: 'Draco',
      characterId: 'char_draco',
      bookId: 'book-cache',
      bookVoiceRouting: routingV1,
      text: 'Stay right here.',
      apiKey: 'test-key',
    });
    assert(calls.length === 2, 'Identical S3 Pro Natural clip must hit cache');

    // Switch ONLY Draco to minimal_direction -> Draco evicted, Hermione preserved!
    const routingV2: BookVoiceRoutingConfig = {
      characterModelTiers: { char_draco: 's3_pro', char_hermione: 'drama_3' },
      characterPerformanceModes: {
        char_draco: 'minimal_direction',
        char_hermione: 'minimal_direction',
      },
    };
    saveBookVoiceRoutingSettings('book-cache', routingV2, storage);
    service.invalidateCacheForCurrentSettings('book-cache', routingV2);

    // Hermione is still cached (0 new calls)
    await service.prepareClip({
      mode: 'dialogue',
      messageId: 'cache-hermione',
      speaker: 'Hermione',
      characterId: 'char_hermione',
      bookId: 'book-cache',
      bookVoiceRouting: routingV2,
      text: 'I will check the corridor.',
      apiKey: 'test-key',
    });
    assert(calls.length === 2, 'Unaffected Hermione clip must stay cached after Draco mode change');

    // Draco must regenerate with new performance mode
    await service.prepareClip({
      mode: 'dialogue',
      messageId: 'cache-draco',
      speaker: 'Draco',
      characterId: 'char_draco',
      bookId: 'book-cache',
      bookVoiceRouting: routingV2,
      text: 'Stay right here.',
      apiKey: 'test-key',
    });
    assert(calls.length === 3, 'Draco clip must regenerate after switching performance mode');

    console.log('✅ 6. Cache key separation and selective performance-mode invalidation passed.');
  }

  // =========================================================================
  // 7. No Silent Fallback When S3 Pro or Drama 3 Fails
  // =========================================================================
  {
    const { service, storage, calls } = createTestService({
      failModels: new Set(['s3-pro']),
      failStatus: 503,
      failErrorText: 'S3 Pro upstream unavailable',
    });
    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        characterVoices: { Draco: 'voice-draco' },
      },
      storage
    );
    const routing: BookVoiceRoutingConfig = {
      characterModelTiers: { char_draco: 's3_pro' },
      characterPerformanceModes: { char_draco: 'natural' },
      allowDrama3FallbackToStandard: true, // Even if Drama 3 fallback is enabled, S3 Pro NEVER silently falls back
    };
    saveBookVoiceRoutingSettings('book-fail', routing, storage);

    let caughtError: unknown = null;
    try {
      await service.togglePlayDialogue({
        messageId: 'fail-s3-1',
        speaker: 'Draco',
        characterId: 'char_draco',
        bookId: 'book-fail',
        bookVoiceRouting: routing,
        text: 'Let us test failure reporting.',
        apiKey: 'test-key',
      });
    } catch (err) {
      caughtError = err;
    }

    assert(caughtError instanceof FishAudioTtsError, 'S3 Pro failure must throw FishAudioTtsError');
    assert(
      (caughtError as FishAudioTtsError).model === 's3-pro',
      'S3 Pro failure must explicitly report model s3-pro'
    );
    assert(
      calls.length === 1 && calls[0].model === 's3-pro',
      `S3 Pro failure must NOT silently retry or fall back to another model (calls=${calls.length})`
    );

    console.log('✅ 7. S3 Pro explicit error reporting with zero silent fallback passed.');
  }

  // =========================================================================
  // 8. Voice Comparison Lab (Non-Mutating Side-by-Side + Usage Source Tracking)
  // =========================================================================
  {
    const { service, storage, usageTracker, calls } = createTestService({
      providerReportedBytesForModel: {
        's3-pro': 48, // Simulate Fish Audio returning provider-reported billed bytes
      },
    });
    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        characterVoices: { Draco: 'voice-draco-lab' },
      },
      storage
    );
    const savedBefore: BookVoiceRoutingConfig = {
      characterModelTiers: { char_draco: 'drama_3' },
      characterPerformanceModes: { char_draco: 'minimal_direction' },
      playerVoiceTier: 'none',
    };
    saveBookVoiceRoutingSettings('book-lab', savedBefore, storage);

    const sharedLine = 'I thought you deserved to hear it from me first.';

    const sampleA = await service.synthesizeComparisonSample({
      speaker: 'Draco',
      characterId: 'char_draco',
      voiceId: 'voice-draco-lab',
      text: sharedLine,
      model: 's3-pro',
      performanceMode: 'natural',
      bookId: 'book-lab',
      aiEmotion: 'serious',
      apiKey: 'test-key',
    });

    const sampleB = await service.synthesizeComparisonSample({
      speaker: 'Draco',
      characterId: 'char_draco',
      voiceId: 'voice-draco-lab',
      text: sharedLine,
      model: 'drama-3',
      performanceMode: 'minimal_direction',
      bookId: 'book-lab',
      aiEmotion: 'serious',
      apiKey: 'test-key',
    });

    assert(sampleA.model === 's3-pro', 'Sample A must use s3-pro');
    assert(sampleB.model === 'drama-3', 'Sample B must use drama-3');
    assert(
      sampleA.voiceId === 'voice-draco-lab' && sampleB.voiceId === 'voice-draco-lab',
      'Both samples must reuse the exact same character voice reference_id'
    );
    assert(
      sampleA.sentText === sharedLine,
      'S3 Pro Natural comparison sample must send clean verbatim text'
    );
    assert(
      sampleA.usageSource === 'provider_reported' && sampleA.reportedBilledBytes === 48,
      'Sample A must record provider_reported billed bytes when returned by Fish Audio'
    );
    assert(
      sampleB.usageSource === 'estimated_utf8_bytes',
      'Sample B must clearly mark estimated_utf8_bytes when no provider usage header is returned'
    );
    assertNear(
      sampleA.estimatedCostUsd,
      estimateFishAudioCostUsd('s3-pro', 48),
      1e-9,
      'S3 Pro cost must calculate at $15 / 1M UTF-8 bytes'
    );
    assertNear(
      sampleB.estimatedCostUsd,
      estimateFishAudioCostUsd('drama-3', sampleB.inputUtf8Bytes),
      1e-9,
      'Drama 3 cost must calculate at $50 / 1M UTF-8 bytes'
    );

    // Usage summary tracks S3 Pro separately from Drama 3
    const summary = usageTracker.getSummary('book-lab');
    assert(summary.s3Pro.generatedRequests === 1, 'Usage summary must track S3 Pro requests separately');
    assert(summary.s3Pro.providerReportedRequests === 1, 'S3 Pro bucket must count provider-reported requests');
    assert(summary.drama3.generatedRequests === 1, 'Usage summary must track Drama 3 requests separately');
    assert(summary.drama3.estimatedByteRequests === 1, 'Drama 3 bucket must count estimated-byte requests');

    // Critical invariant: Voice Comparison Lab NEVER mutates saved character settings!
    const savedAfter = getBookVoiceRoutingConfig({
      bookId: 'book-lab',
      settings: loadFishAudioSettings(storage),
    });
    assert(
      savedAfter?.characterModelTiers.char_draco === 'drama_3' &&
        savedAfter?.characterPerformanceModes?.char_draco === 'minimal_direction',
      'Voice Comparison Lab must NEVER mutate saved character routing without explicit Apply'
    );
    assert(calls.length === 2, 'Expected 2 comparison synthesis calls');

    console.log('✅ 8. Voice Comparison Lab (non-mutating side-by-side + usage source tracking) passed.');
  }

  console.log('\n🎉 All S3 Pro & Natural Performance Mode tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test suite threw unexpected error:', err);
  process.exit(1);
});
