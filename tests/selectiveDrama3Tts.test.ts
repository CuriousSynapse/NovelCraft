import {
  DRAMA_3_FISH_AUDIO_MODEL,
  StorageLike,
  remapBookVoiceRouting,
  resolveCharacterTtsRouting,
  saveBookVoiceRoutingSettings,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import {
  AudioPlayerLike,
  FISH_AUDIO_PROXY_ENDPOINT,
  FISH_AUDIO_TTS_ENDPOINT,
  FishAudioService,
  FishAudioTtsError,
  buildAudioClipFingerprint,
} from '../src/services/fishAudioService';
import {
  TtsUsageTracker,
  estimateFishAudioCostUsd,
  measureUnicodeCharacters,
  measureUtf8Bytes,
} from '../src/services/ttsUsageService';
import { buildAutoPlaybackPlanForTurn } from '../src/services/autoStoryPlaybackService';
import type { BookVoiceRoutingConfig, CharacterAsset, StoryTurn } from '../src/types/vn';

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
}

function createCapturingFetch(options?: {
  failModels?: Set<string>;
  failStatus?: number;
  failErrorText?: string;
  failBilledBytes?: number;
}) {
  const calls: CapturedRequest[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    const headersMap = (init?.headers || {}) as Record<string, string>;

    const model =
      url === FISH_AUDIO_PROXY_ENDPOINT
        ? String(parsed.model || '')
        : String(headersMap.model || headersMap.Model || '');
    const referenceId = String(parsed.reference_id || '');
    const text = String(parsed.text || '');
    const format = String(parsed.format || 'mp3');

    calls.push({ url, model, referenceId, text, format });

    if (options?.failModels?.has(model)) {
      const status = options.failStatus ?? 500;
      const errText =
        options.failErrorText || `Upstream Drama 3 model unavailable (HTTP ${status})`;
      const respHeaders = new Headers({
        'Content-Type': 'application/json',
        'X-Fish-Audio-Model': model,
        'X-Fish-Audio-Input-Bytes': String(measureUtf8Bytes(text)),
      });
      if (typeof options.failBilledBytes === 'number') {
        respHeaders.set('X-Fish-Audio-Billed-Bytes', String(options.failBilledBytes));
      }
      return new Response(
        JSON.stringify({
          error: errText,
          model,
          ...(typeof options.failBilledBytes === 'number'
            ? { reportedBilledBytes: options.failBilledBytes }
            : {}),
        }),
        { status, headers: respHeaders }
      );
    }

    const audioBytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, calls.length & 0xff]);
    const respHeaders = new Headers({
      'Content-Type': 'audio/mpeg',
      'X-Fish-Audio-Model': model,
      'X-Fish-Audio-Input-Bytes': String(measureUtf8Bytes(text)),
    });
    return new Response(audioBytes, { status: 200, headers: respHeaders });
  };

  return { calls, fetchFn };
}

function makeCharacter(id: string, name: string): CharacterAsset {
  return {
    id,
    name,
    bookId: 'book_alpha',
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'center',
    expressions: {},
    updatedAt: Date.now(),
  };
}

async function runTests() {
  console.log('--- Running Selective Premium TTS Routing (Drama 3) Tests ---\n');

  // ---------------------------------------------------------------------------
  // 1. UTF-8 Byte vs Unicode Character Measurement & Pricing Rates
  // ---------------------------------------------------------------------------
  {
    const ascii = 'Hello world.';
    assert(measureUtf8Bytes(ascii) === 12, 'ASCII byte length should equal 12');
    assert(measureUnicodeCharacters(ascii) === 12, 'ASCII character count should equal 12');

    const multibyte = 'Café — 你好 ✨';
    const utf8Bytes = measureUtf8Bytes(multibyte);
    const unicodeChars = measureUnicodeCharacters(multibyte);
    assert(
      utf8Bytes > unicodeChars,
      `Multi-byte UTF-8 bytes (${utf8Bytes}) must exceed Unicode character count (${unicodeChars})`
    );
    // Exact UTF-8 bytes: C(1)+a(1)+f(1)+é(2)+' '(1)+—(3)+' '(1)+你(3)+好(3)+' '(1)+✨(3) = 20 bytes
    assert(utf8Bytes === 20, `Expected exactly 20 UTF-8 bytes, got ${utf8Bytes}`);
    assert(unicodeChars === 11, `Expected 11 Unicode characters, got ${unicodeChars}`);

    assertNear(
      estimateFishAudioCostUsd('s2-pro', 1_000_000),
      15.0,
      1e-9,
      's2-pro rate must be $15 / 1M UTF-8 bytes'
    );
    assertNear(
      estimateFishAudioCostUsd('s3-pro', 1_000_000),
      15.0,
      1e-9,
      's3-pro rate must be $15 / 1M UTF-8 bytes'
    );
    assertNear(
      estimateFishAudioCostUsd('s2.1-pro-free', 1_000_000),
      0.0,
      1e-9,
      's2.1-pro-free rate must be $0 / 1M UTF-8 bytes'
    );
    assertNear(
      estimateFishAudioCostUsd('drama-3', 1_000_000),
      50.0,
      1e-9,
      'drama-3 rate must be $50 / 1M UTF-8 bytes'
    );
    console.log('✓ Test 1: Exact UTF-8 byte vs Unicode character measurement & Fish Audio rates verified');
  }

  // ---------------------------------------------------------------------------
  // 2. Per-character routing: Drama 3, Standard, No Voice, Default Player
  //    (voice ID independence + never auto-assigning Drama 3)
  // ---------------------------------------------------------------------------
  {
    const storage = createMemoryStorage();
    const usageStorage = createMemoryStorage();
    const usageTracker = new TtsUsageTracker(usageStorage);
    const { calls, fetchFn } = createCapturingFetch();

    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        model: 's2-pro',
        autoEmotionEnabled: false,
        inlineVocalCuesEnabled: false,
        characterVoices: {
          'Elena Vance': 'voice_elena_ref_111',
          'Marcus Cole': 'voice_marcus_ref_222',
          'Silent Guard': 'voice_guard_ref_333',
          'Player Hero': 'voice_player_ref_444',
          Narrator: 'voice_narrator_ref_999',
        },
        narratorVoiceId: 'voice_narrator_ref_999',
      },
      storage
    );

    const bookRouting: BookVoiceRoutingConfig = {
      characterModelTiers: {
        char_elena: 'drama_3',
        char_marcus: 'standard',
        char_guard: 'none',
      },
      playerVoiceTier: 'none',
      allowDrama3FallbackToStandard: false,
      updatedAt: Date.now(),
    };

    const service = new FishAudioService({
      fetchFn,
      endpoint: FISH_AUDIO_PROXY_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => `blob:mock-${Math.random().toString(36).slice(2)}`,
      revokeObjectURL: () => {},
      storage,
      usageTracker,
    });

    // 2a. Drama 3 character uses drama-3 AND keeps its independent voice reference_id
    const elenaRes = await service.togglePlayDialogue({
      messageId: 'msg_elena_1',
      bookId: 'book_alpha',
      bookVoiceRouting: bookRouting,
      characterId: 'char_elena',
      speaker: 'Elena Vance',
      text: 'We move at midnight. Do not tell anyone.',
    });
    assert(elenaRes.action === 'playing', `Expected Elena to play, got ${elenaRes.action}`);
    assert(elenaRes.actualModel === 'drama-3', `Expected drama-3 for Elena, got ${elenaRes.actualModel}`);
    assert(calls.length === 1, 'Expected 1 API call after Elena line');
    assert(calls[0].model === 'drama-3', `Proxy body model must be drama-3, got ${calls[0].model}`);
    assert(
      calls[0].referenceId === 'voice_elena_ref_111',
      `Voice ID must remain independent of Drama 3 tier, got ${calls[0].referenceId}`
    );

    // 2b. Standard TTS character uses s2-pro
    const marcusRes = await service.togglePlayDialogue({
      messageId: 'msg_marcus_1',
      bookId: 'book_alpha',
      bookVoiceRouting: bookRouting,
      characterId: 'char_marcus',
      speaker: 'Marcus Cole',
      text: 'The eastern gate is locked until dawn.',
    });
    assert(marcusRes.action === 'playing', 'Expected Marcus to play');
    assert(marcusRes.actualModel === 's2-pro', `Expected s2-pro for Marcus, got ${marcusRes.actualModel}`);
    assert(calls.length === 2, 'Expected 2 API calls after Marcus line');
    assert(calls[1].model === 's2-pro', `Expected s2-pro in API call, got ${calls[1].model}`);
    assert(calls[1].referenceId === 'voice_marcus_ref_222', 'Marcus voice ID preserved');

    // 2c. Unconfigured minor NPC NEVER auto-assigns Drama 3 -> uses economical Standard TTS
    const npcRes = await service.togglePlayDialogue({
      messageId: 'msg_npc_1',
      bookId: 'book_alpha',
      bookVoiceRouting: bookRouting,
      characterId: 'char_innkeeper',
      speaker: 'Tavern Keeper',
      text: 'Warm stew is on the counter.',
    });
    assert(npcRes.action === 'playing', 'Expected unconfigured NPC to play');
    assert(npcRes.actualModel === 's2-pro', `Unconfigured NPC must default to s2-pro, got ${npcRes.actualModel}`);
    assert(calls.length === 3 && calls[2].model === 's2-pro', 'Unconfigured NPC must send s2-pro');

    // 2d. Explicitly disabled "No Voice" character -> 0 API requests
    const guardRes = await service.togglePlayDialogue({
      messageId: 'msg_guard_1',
      bookId: 'book_alpha',
      bookVoiceRouting: bookRouting,
      characterId: 'char_guard',
      speaker: 'Silent Guard',
      text: 'Halt.',
    });
    assert(guardRes.action === 'disabled', `No Voice character must return disabled, got ${guardRes.action}`);
    assert(calls.length === 3, 'No Voice character MUST trigger 0 API calls');

    // 2e. Player character defaults strictly to No Voice -> 0 API requests even with voice ID configured
    const playerRes = await service.togglePlayDialogue({
      messageId: 'msg_player_1',
      bookId: 'book_alpha',
      bookVoiceRouting: bookRouting,
      characterId: 'char_player',
      speaker: 'Player Hero',
      isProtagonist: true,
      text: 'I am ready to enter the vault.',
    });
    assert(playerRes.action === 'disabled', `Default Player must return disabled, got ${playerRes.action}`);
    assert(calls.length === 3, 'Default Player character MUST trigger 0 API calls');

    // 2f. Explicitly opting Player into Standard TTS works
    const playerEnabledRouting: BookVoiceRoutingConfig = {
      ...bookRouting,
      playerVoiceTier: 'standard',
    };
    const playerOptInRes = await service.togglePlayDialogue({
      messageId: 'msg_player_2',
      bookId: 'book_alpha',
      bookVoiceRouting: playerEnabledRouting,
      characterId: 'char_player',
      speaker: 'Player Hero',
      isProtagonist: true,
      text: 'Lead the way.',
    });
    assert(playerOptInRes.action === 'playing', 'Player should play when explicitly opted into standard');
    assert(playerOptInRes.actualModel === 's2-pro', 'Player opted into standard should use s2-pro');
    assert(calls.length === 4 && calls[3].model === 's2-pro', 'Player API call should use s2-pro');

    console.log('✓ Test 2: Drama 3, Standard, unconfigured NPC, No Voice, and Player default routing verified');
  }

  // ---------------------------------------------------------------------------
  // 3. Direct Fish Audio Endpoint: verify exact HTTP `model` header
  // ---------------------------------------------------------------------------
  {
    const storage = createMemoryStorage();
    const { calls, fetchFn } = createCapturingFetch();
    saveFishAudioSettings(
      {
        standardModel: 's3-pro',
        autoEmotionEnabled: false,
        inlineVocalCuesEnabled: false,
      },
      storage
    );
    const directRouting: BookVoiceRoutingConfig = {
      characterModelTiers: { char_elena: 'drama_3', char_marcus: 'standard' },
      playerVoiceTier: 'none',
      allowDrama3FallbackToStandard: false,
    };

    const directService = new FishAudioService({
      fetchFn,
      endpoint: FISH_AUDIO_TTS_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => `blob:direct-${Math.random().toString(36).slice(2)}`,
      revokeObjectURL: () => {},
      storage,
      usageTracker: new TtsUsageTracker(createMemoryStorage()),
    });

    await directService.togglePlayDialogue({
      messageId: 'direct_1',
      apiKey: 'direct_key_xyz',
      bookId: 'book_direct',
      bookVoiceRouting: directRouting,
      characterId: 'char_elena',
      speaker: 'Elena',
      text: 'Direct header test for Drama 3.',
    });
    await directService.togglePlayDialogue({
      messageId: 'direct_2',
      apiKey: 'direct_key_xyz',
      bookId: 'book_direct',
      bookVoiceRouting: directRouting,
      characterId: 'char_marcus',
      speaker: 'Marcus',
      text: 'Direct header test for economical s3-pro.',
    });
    assert(calls.length === 2, 'Expected 2 direct API calls');
    assert(calls[0].model === 'drama-3', `Direct HTTP header must be drama-3, got ${calls[0].model}`);
    assert(calls[1].model === 's3-pro', `Direct HTTP header must be s3-pro, got ${calls[1].model}`);
    console.log('✓ Test 3: Direct Fish Audio HTTP model header verified for drama-3 and s3-pro');
  }

  // ---------------------------------------------------------------------------
  // 4. Mixed Scene + Auto Playback Plan:
  //    Narrator mentions Drama 3 character, Standard character mentions Drama 3
  //    character, Drama 3 character speaks, No Voice character speaks.
  //    Mentions & narration MUST NEVER trigger Drama 3!
  // ---------------------------------------------------------------------------
  {
    const storage = createMemoryStorage();
    const usageTracker = new TtsUsageTracker(createMemoryStorage());
    const { calls, fetchFn } = createCapturingFetch();

    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        autoEmotionEnabled: false,
        inlineVocalCuesEnabled: false,
        narratorVoiceId: 'narrator_voice_001',
        characterVoices: {
          'Elena Vance': 'elena_voice_001',
          'Marcus Cole': 'marcus_voice_001',
          'Silent Guard': 'guard_voice_001',
        },
      },
      storage
    );

    const bookRouting: BookVoiceRoutingConfig = {
      characterModelTiers: {
        char_elena: 'drama_3',
        char_marcus: 'standard',
        char_guard: 'none',
      },
      playerVoiceTier: 'none',
      allowDrama3FallbackToStandard: false,
    };

    const allCharacters = [
      makeCharacter('char_elena', 'Elena Vance'),
      makeCharacter('char_marcus', 'Marcus Cole'),
      makeCharacter('char_guard', 'Silent Guard'),
    ];

    const mixedTurn: StoryTurn = {
      backgroundId: 'bg_observatory',
      characters: [],
      speaker: '',
      dialogue: '',
      narration: '',
      segments: [
        {
          id: 'seg_narr_1',
          speaker: '',
          text: '',
          narration:
            'Elena Vance stood beside the rain-streaked window, watching Marcus Cole cross the hall.',
        },
        {
          id: 'seg_marcus_1',
          speaker: 'Marcus Cole',
          text: 'Elena Vance never agreed to wait for the courier!',
        },
        {
          id: 'seg_elena_1',
          speaker: 'Elena Vance',
          text: 'That decision was mine to make, Marcus.',
        },
        {
          id: 'seg_guard_1',
          speaker: 'Silent Guard',
          text: 'The corridor is sealed.',
        },
      ],
    };

    const steps = buildAutoPlaybackPlanForTurn({
      turn: mixedTurn,
      turnAudioKey: 'turn_mixed_1',
      currentSegmentIndex: 0,
      isNarrativeDismissed: false,
      playerIdentity: {
        internalRole: 'protagonist',
        character: null,
        characterId: null,
        displayName: 'Player Hero',
        aliases: ['Player'],
        source: 'player_profile',
      },
      characters: allCharacters,
      bookId: 'book_alpha',
      bookVoiceRouting: bookRouting,
      apiKey: 'mixed_key',
      fishSettings: {
        model: 's2-pro',
        standardModel: 's2-pro',
        defaultVoiceId: 'narrator_voice_001',
        autoEmotionEnabled: false,
        inlineVocalCuesEnabled: false,
        narratorVoiceId: 'narrator_voice_001',
        characterVoices: {
          'Elena Vance': 'elena_voice_001',
          'Marcus Cole': 'marcus_voice_001',
          'Silent Guard': 'guard_voice_001',
        },
      },
    });

    const audioSteps = steps.filter(
      (s): s is Extract<typeof s, { kind: 'audio' }> => s.kind === 'audio'
    );
    assert(audioSteps.length === 4, `Expected 4 audio steps in plan, got ${audioSteps.length}`);

    const service = new FishAudioService({
      fetchFn,
      endpoint: FISH_AUDIO_PROXY_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => `blob:mixed-${Math.random().toString(36).slice(2)}`,
      revokeObjectURL: () => {},
      storage,
      usageTracker,
    });

    // Prepare every step via FishAudioService.prepareClip (exact path used by AutoStoryPlaybackController)
    for (const step of audioSteps) {
      await service.prepareClip(step.item);
    }

    // Should be exactly 3 API calls: Narrator (s2-pro), Marcus (s2-pro), Elena (drama-3). Guard (none) = 0 calls!
    assert(
      calls.length === 3,
      `Expected 3 API calls in mixed scene (Narrator + Marcus + Elena; Guard skipped), got ${calls.length}`
    );
    assert(
      calls[0].model === 's2-pro' && calls[0].referenceId === 'narrator_voice_001',
      `Narrator mentioning Elena MUST use s2-pro + narrator voice, got model=${calls[0].model} ref=${calls[0].referenceId}`
    );
    assert(
      calls[1].model === 's2-pro' && calls[1].referenceId === 'marcus_voice_001',
      `Marcus mentioning Elena MUST use s2-pro, got model=${calls[1].model}`
    );
    assert(
      calls[2].model === 'drama-3' && calls[2].referenceId === 'elena_voice_001',
      `Only Elena speaking MUST use drama-3, got model=${calls[2].model}`
    );

    const summary = usageTracker.getSummary('book_alpha');
    assert(summary.standard.generatedRequests === 2, 'Expected 2 Standard requests (Narrator + Marcus)');
    assert(summary.drama3.generatedRequests === 1, 'Expected 1 Drama 3 request (Elena only)');
    assert(summary.drama3.billedUtf8Bytes === measureUtf8Bytes('That decision was mine to make, Marcus.'), 'Drama 3 billed bytes must equal Elena line only');
    console.log('✓ Test 4: Mixed scene (Narrator + Standard mentions + Drama 3 speaker + No Voice) verified');
  }

  // ---------------------------------------------------------------------------
  // 5. Audio Caching & Strict Model-Switch Cache Isolation
  // ---------------------------------------------------------------------------
  {
    const storage = createMemoryStorage();
    const usageTracker = new TtsUsageTracker(createMemoryStorage());
    const { calls, fetchFn } = createCapturingFetch();

    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        autoEmotionEnabled: false,
        inlineVocalCuesEnabled: false,
      },
      storage
    );

    const service = new FishAudioService({
      fetchFn,
      endpoint: FISH_AUDIO_PROXY_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => `blob:cache-${Math.random().toString(36).slice(2)}`,
      revokeObjectURL: () => {},
      storage,
      usageTracker,
    });

    const dramaRouting: BookVoiceRoutingConfig = {
      characterModelTiers: { char_elena: 'drama_3' },
      playerVoiceTier: 'none',
      allowDrama3FallbackToStandard: false,
    };
    const standardRouting: BookVoiceRoutingConfig = {
      characterModelTiers: { char_elena: 'standard' },
      playerVoiceTier: 'none',
      allowDrama3FallbackToStandard: false,
    };

    const line = 'Never break an oath spoken under the lanterns.';

    // First Drama 3 synthesis -> API call #1
    const first = await service.togglePlayDialogue({
      messageId: 'cache_msg_1',
      bookId: 'book_cache',
      bookVoiceRouting: dramaRouting,
      characterId: 'char_elena',
      speaker: 'Elena',
      text: line,
    });
    assert(first.fromCache === false && first.actualModel === 'drama-3', 'First Drama 3 play must call API');
    assert(calls.length === 1, 'Expected 1 API call');

    service.stop();

    // Replay identical Drama 3 dialogue -> MUST hit cache (0 new API calls!)
    const replay = await service.togglePlayDialogue({
      messageId: 'cache_msg_1',
      bookId: 'book_cache',
      bookVoiceRouting: dramaRouting,
      characterId: 'char_elena',
      speaker: 'Elena',
      text: line,
    });
    assert(replay.fromCache === true && replay.actualModel === 'drama-3', 'Identical Drama 3 line must hit cache');
    assert(calls.length === 1, 'Cache hit must NOT call Fish Audio API');

    service.stop();

    // Switch Elena from Drama 3 -> Standard TTS -> MUST NOT reuse Drama 3 cached clip!
    const switchedToStd = await service.togglePlayDialogue({
      messageId: 'cache_msg_1',
      bookId: 'book_cache',
      bookVoiceRouting: standardRouting,
      characterId: 'char_elena',
      speaker: 'Elena',
      text: line,
    });
    assert(
      switchedToStd.fromCache === false && switchedToStd.actualModel === 's2-pro',
      `Switching Drama 3 -> Standard must NOT reuse Drama 3 cache (got fromCache=${switchedToStd.fromCache}, model=${switchedToStd.actualModel})`
    );
    assert(calls.length === 2 && calls[1].model === 's2-pro', 'Expected fresh s2-pro API call');

    service.stop();

    // Switch Elena BACK to Drama 3 -> Drama 3 clip is still independently cached!
    const switchedBackToDrama = await service.togglePlayDialogue({
      messageId: 'cache_msg_1',
      bookId: 'book_cache',
      bookVoiceRouting: dramaRouting,
      characterId: 'char_elena',
      speaker: 'Elena',
      text: line,
    });
    assert(
      switchedBackToDrama.fromCache === true && switchedBackToDrama.actualModel === 'drama-3',
      'Switching back to Drama 3 should hit its own independent drama-3 cache entry'
    );
    assert(calls.length === 2, 'No extra API call needed when switching back to cached Drama 3 clip');

    // Fingerprint distinctness across model, format, and tone
    const fpDrama = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: 'drama-3',
      voiceId: 'v1',
      ttsDirectedText: line,
      format: 'mp3',
      toneKey: 'calm',
    });
    const fpStd = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: 's2-pro',
      voiceId: 'v1',
      ttsDirectedText: line,
      format: 'mp3',
      toneKey: 'calm',
    });
    const fpTone = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: 'drama-3',
      voiceId: 'v1',
      ttsDirectedText: line,
      format: 'mp3',
      toneKey: 'tense',
    });
    const fpFmt = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: 'drama-3',
      voiceId: 'v1',
      ttsDirectedText: line,
      format: 'wav',
      toneKey: 'calm',
    });
    assert(fpDrama !== fpStd, 'Drama 3 and Standard fingerprints must differ');
    assert(fpDrama !== fpTone, 'Different tone keys must produce distinct fingerprints');
    assert(fpDrama !== fpFmt, 'Different audio formats must produce distinct fingerprints');

    const usageSummary = usageTracker.getSummary('book_cache');
    assert(usageSummary.drama3.generatedRequests === 1, 'Drama 3 should record 1 generated request');
    assert(usageSummary.drama3.cachedHits === 2, `Drama 3 should record 2 cache hits, got ${usageSummary.drama3.cachedHits}`);
    assert(usageSummary.drama3.cachedSavedUtf8Bytes === measureUtf8Bytes(line) * 2, 'Drama 3 saved UTF-8 bytes must reflect 2 cache hits');
    assert(usageSummary.standard.generatedRequests === 1, 'Standard should record 1 generated request');
    console.log('✓ Test 5: Audio caching, saved-cost tracking, and Drama 3 vs Standard cache isolation verified');
  }

  // ---------------------------------------------------------------------------
  // 6. Failed Drama 3 Requests:
  //    (a) Default: NO silent downgrade to Standard, NO auto-retry, clear error
  //    (b) Background preload skips previously failed Drama 3 clip (0 extra calls)
  //    (c) Reported billed bytes recorded if returned by API
  //    (d) Explicit opt-in fallback uses Standard ONCE & caches ONLY under Standard
  // ---------------------------------------------------------------------------
  {
    const storage = createMemoryStorage();
    const usageTracker = new TtsUsageTracker(createMemoryStorage());
    const { calls, fetchFn } = createCapturingFetch({
      failModels: new Set([DRAMA_3_FISH_AUDIO_MODEL]),
      failStatus: 503,
      failErrorText: 'Drama 3 backend temporarily overloaded',
    });

    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        allowDrama3FallbackToStandard: false,
        autoEmotionEnabled: false,
        inlineVocalCuesEnabled: false,
      },
      storage
    );

    const noFallbackRouting: BookVoiceRoutingConfig = {
      characterModelTiers: { char_elena: 'drama_3' },
      playerVoiceTier: 'none',
      allowDrama3FallbackToStandard: false,
    };

    const service = new FishAudioService({
      fetchFn,
      endpoint: FISH_AUDIO_PROXY_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => `blob:fail-${Math.random().toString(36).slice(2)}`,
      revokeObjectURL: () => {},
      storage,
      usageTracker,
    });

    let caughtError: unknown = null;
    try {
      await service.togglePlayDialogue({
        messageId: 'fail_msg_1',
        bookId: 'book_fail',
        bookVoiceRouting: noFallbackRouting,
        characterId: 'char_elena',
        speaker: 'Elena Vance',
        text: 'This Drama 3 line will fail.',
      });
    } catch (err) {
      caughtError = err;
    }

    assert(caughtError instanceof FishAudioTtsError, 'Expected FishAudioTtsError on Drama 3 failure');
    const dramaErr = caughtError as FishAudioTtsError;
    assert(dramaErr.isPremiumModelFailure === true, 'Error must flag isPremiumModelFailure=true');
    assert(dramaErr.model === 'drama-3', `Error must report model=drama-3, got ${dramaErr.model}`);
    assert(dramaErr.fallbackAttempted === false, 'Fallback must NOT be attempted when disabled');
    assert(dramaErr.status === 503, `Expected HTTP 503 status, got ${dramaErr.status}`);
    assert(
      dramaErr.message.includes('Drama 3') && dramaErr.message.includes('Elena Vance'),
      `Error message must clearly identify Drama 3 and speaker, got: ${dramaErr.message}`
    );
    assert(
      calls.length === 1 && calls[0].model === 'drama-3',
      `MUST NOT silently downgrade to Standard or auto-retry (expected 1 drama-3 call, got ${calls.length})`
    );

    // 6b. Background preload MUST NOT retry a previously failed Drama 3 clip
    let preloadErr: unknown = null;
    try {
      await service.prepareClip(
        {
          mode: 'dialogue',
          messageId: 'fail_msg_1',
          bookId: 'book_fail',
          bookVoiceRouting: noFallbackRouting,
          characterId: 'char_elena',
          speaker: 'Elena Vance',
          text: 'This Drama 3 line will fail.',
        },
        { isBackgroundPreload: true }
      );
    } catch (err) {
      preloadErr = err;
    }
    assert(
      preloadErr instanceof FishAudioTtsError &&
        preloadErr.isPremiumModelFailure === true &&
        preloadErr.message.includes('skipping automatic background retry'),
      `Background preload of previously failed Drama 3 clip must refuse auto-retry cleanly, got ${String(preloadErr)}`
    );
    assert(
      calls.length === 1,
      `Background preload MUST NOT issue automatic retry calls for failed Drama 3 clip (calls=${calls.length})`
    );

    const failSummary = usageTracker.getSummary('book_fail');
    assert(failSummary.drama3.failedRequests === 1, 'Expected 1 recorded Drama 3 failure');
    assert(failSummary.drama3.billedUtf8Bytes === 0, 'Unbilled failure must record 0 billed bytes');
    assert(failSummary.drama3.estimatedCostUsd === 0, 'Unbilled failure must record $0 cost');
    assert(failSummary.standard.generatedRequests === 0, 'Zero Standard requests when fallback is disabled');

    // 6c. Failure with API-reported billed bytes records actual reported usage
    const billedTracker = new TtsUsageTracker(createMemoryStorage());
    const { fetchFn: billedFailFetch } = createCapturingFetch({
      failModels: new Set([DRAMA_3_FISH_AUDIO_MODEL]),
      failStatus: 500,
      failBilledBytes: 42,
    });
    const billedService = new FishAudioService({
      fetchFn: billedFailFetch,
      endpoint: FISH_AUDIO_PROXY_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => 'blob:billed-fail',
      revokeObjectURL: () => {},
      storage,
      usageTracker: billedTracker,
    });
    let billedFailed = false;
    try {
      await billedService.togglePlayDialogue({
        messageId: 'fail_billed_1',
        bookId: 'book_billed_fail',
        bookVoiceRouting: noFallbackRouting,
        characterId: 'char_elena',
        speaker: 'Elena',
        text: 'Billed failure line.',
      });
    } catch {
      billedFailed = true;
    }
    assert(billedFailed, 'Expected billed failure to throw');
    const billedSummary = billedTracker.getSummary('book_billed_fail');
    assert(
      billedSummary.drama3.billedUtf8Bytes === 42,
      `Expected 42 reported billed bytes on failure, got ${billedSummary.drama3.billedUtf8Bytes}`
    );
    assertNear(
      billedSummary.drama3.estimatedCostUsd,
      (42 / 1_000_000) * 50.0,
      1e-9,
      'Reported billed bytes on Drama 3 failure must calculate exact cost'
    );

    // 6d. Explicit user opt-in fallback -> falls back ONCE to s2-pro & caches ONLY under s2-pro
    const fallbackTracker = new TtsUsageTracker(createMemoryStorage());
    const { calls: fbCalls, fetchFn: fbFetch } = createCapturingFetch({
      failModels: new Set([DRAMA_3_FISH_AUDIO_MODEL]),
      failStatus: 502,
    });
    const allowFallbackRouting: BookVoiceRoutingConfig = {
      characterModelTiers: { char_elena: 'drama_3' },
      playerVoiceTier: 'none',
      allowDrama3FallbackToStandard: true,
    };
    const fbService = new FishAudioService({
      fetchFn: fbFetch,
      endpoint: FISH_AUDIO_PROXY_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => `blob:fb-${Math.random().toString(36).slice(2)}`,
      revokeObjectURL: () => {},
      storage,
      usageTracker: fallbackTracker,
    });

    const fbRes = await fbService.togglePlayDialogue({
      messageId: 'fb_msg_1',
      bookId: 'book_fb',
      bookVoiceRouting: allowFallbackRouting,
      characterId: 'char_elena',
      speaker: 'Elena Vance',
      text: 'Fallback allowed explicitly by user.',
    });
    assert(fbRes.action === 'playing', 'Explicit fallback should succeed playing via Standard TTS');
    assert(fbRes.actualModel === 's2-pro', `Actual model played must be s2-pro, got ${fbRes.actualModel}`);
    assert(fbRes.fallbackUsed === true, 'Explicit fallback must report fallbackUsed=true');
    assert(fbCalls.length === 2, `Expected 2 calls (1 drama-3 failure + 1 s2-pro fallback), got ${fbCalls.length}`);
    assert(fbCalls[0].model === 'drama-3' && fbCalls[1].model === 's2-pro', 'Order must be drama-3 then s2-pro');

    // Verify fallback clip was NOT cached under the drama-3 fingerprint!
    const isCachedAsDrama3 = fbService.isClipPrepared({
      mode: 'dialogue',
      messageId: 'fb_msg_1',
      bookId: 'book_fb',
      bookVoiceRouting: noFallbackRouting,
      characterId: 'char_elena',
      speaker: 'Elena Vance',
      text: 'Fallback allowed explicitly by user.',
    });
    assert(
      isCachedAsDrama3 === false,
      'Fallback Standard audio MUST NEVER be cached under the Drama 3 fingerprint'
    );
    const isCachedAsStandard = fbService.isClipPrepared({
      mode: 'dialogue',
      messageId: 'fb_msg_1',
      bookId: 'book_fb',
      bookVoiceRouting: {
        characterModelTiers: { char_elena: 'standard' },
        playerVoiceTier: 'none',
      },
      characterId: 'char_elena',
      speaker: 'Elena Vance',
      text: 'Fallback allowed explicitly by user.',
    });
    assert(
      isCachedAsStandard === true,
      'Fallback Standard audio should be cached strictly under the Standard model fingerprint'
    );

    const fbSummary = fallbackTracker.getSummary('book_fb');
    assert(fbSummary.drama3.failedRequests === 1, 'Expected 1 failed Drama 3 event');
    assert(fbSummary.standard.generatedRequests === 1, 'Expected 1 Standard fallback generated event');
    console.log('✓ Test 6: Failed Drama 3 handling (no silent downgrade, no preload retry, billed failure tracking, explicit opt-in fallback) verified');
  }

  // ---------------------------------------------------------------------------
  // 7. Switching Books with Different Premium Character Selections + Remapping
  // ---------------------------------------------------------------------------
  {
    const storage = createMemoryStorage();
    const usageTracker = new TtsUsageTracker(createMemoryStorage());
    const { calls, fetchFn } = createCapturingFetch();

    saveFishAudioSettings(
      {
        standardModel: 's2-pro',
        autoEmotionEnabled: false,
        inlineVocalCuesEnabled: false,
      },
      storage
    );

    // Persist separate routing configs per book
    saveBookVoiceRoutingSettings(
      'book_one',
      {
        characterModelTiers: {
          char_shared: 'drama_3',
          char_second: 'standard',
        },
        playerVoiceTier: 'none',
        allowDrama3FallbackToStandard: false,
      },
      storage
    );
    saveBookVoiceRoutingSettings(
      'book_two',
      {
        characterModelTiers: {
          char_shared: 'standard',
          char_second: 'drama_3',
        },
        playerVoiceTier: 'none',
        allowDrama3FallbackToStandard: false,
      },
      storage
    );

    const service = new FishAudioService({
      fetchFn,
      endpoint: FISH_AUDIO_PROXY_ENDPOINT,
      createAudio: (src) => new MockAudioPlayer(src),
      createObjectURL: () => `blob:book-${Math.random().toString(36).slice(2)}`,
      revokeObjectURL: () => {},
      storage,
      usageTracker,
    });

    // In Book One: char_shared is Drama 3, char_second is Standard
    const b1Shared = await service.togglePlayDialogue({
      messageId: 'b1_m1',
      bookId: 'book_one',
      characterId: 'char_shared',
      speaker: 'Shared Actor',
      text: 'Book One opening.',
    });
    const b1Second = await service.togglePlayDialogue({
      messageId: 'b1_m2',
      bookId: 'book_one',
      characterId: 'char_second',
      speaker: 'Second Actor',
      text: 'Book One response.',
    });

    // Switch to Book Two: char_shared is Standard, char_second is Drama 3
    const b2Shared = await service.togglePlayDialogue({
      messageId: 'b2_m1',
      bookId: 'book_two',
      characterId: 'char_shared',
      speaker: 'Shared Actor',
      text: 'Book Two opening.',
    });
    const b2Second = await service.togglePlayDialogue({
      messageId: 'b2_m2',
      bookId: 'book_two',
      characterId: 'char_second',
      speaker: 'Second Actor',
      text: 'Book Two response.',
    });

    assert(b1Shared.actualModel === 'drama-3', 'Book One char_shared must use drama-3');
    assert(b1Second.actualModel === 's2-pro', 'Book One char_second must use s2-pro');
    assert(b2Shared.actualModel === 's2-pro', 'Book Two char_shared must use s2-pro');
    assert(b2Second.actualModel === 'drama-3', 'Book Two char_second must use drama-3');
    assert(calls.length === 4, 'Expected 4 total calls across two books');

    // Per-book usage isolation vs All Books aggregation
    const b1Usage = usageTracker.getSummary('book_one');
    const b2Usage = usageTracker.getSummary('book_two');
    const allUsage = usageTracker.getSummary(null);
    assert(b1Usage.drama3.generatedRequests === 1 && b1Usage.standard.generatedRequests === 1, 'Book One usage isolated');
    assert(b2Usage.drama3.generatedRequests === 1 && b2Usage.standard.generatedRequests === 1, 'Book Two usage isolated');
    assert(allUsage.drama3.generatedRequests === 2 && allUsage.standard.generatedRequests === 2, 'All Books usage aggregates cleanly');

    // Export/import & backup merge character ID remapping
    const remapped = remapBookVoiceRouting(
      {
        characterModelTiers: {
          old_char_1: 'drama_3',
          old_char_2: 'none',
          'speaker:mysterious herald': 'drama_3',
        },
        playerVoiceTier: 'none',
        allowDrama3FallbackToStandard: true,
        updatedAt: 12345,
      },
      new Map([
        ['old_char_1', 'new_char_1_imported'],
        ['old_char_2', 'new_char_2_imported'],
      ])
    );
    assert(remapped !== undefined, 'remapped voiceRouting should exist');
    assert(
      remapped!.characterModelTiers['new_char_1_imported'] === 'drama_3',
      'Character ID key must be remapped to imported character ID'
    );
    assert(
      remapped!.characterModelTiers['new_char_2_imported'] === 'none',
      'Disabled character ID key must be remapped cleanly'
    );
    assert(
      remapped!.characterModelTiers['speaker:mysterious herald'] === 'drama_3',
      'Speaker-name fallback key must stay untouched'
    );
    assert(
      remapped!.allowDrama3FallbackToStandard === true,
      'Fallback opt-in preference must be preserved across import'
    );

    // Unconfigured book defaults strictly to Standard TTS (never leaks Book One's Drama 3!)
    const unconfiguredRouting = resolveCharacterTtsRouting({
      characterId: 'char_shared',
      speakerName: 'Shared Actor',
      bookId: 'book_brand_new',
      settings: {
        standardModel: 's2.1-pro-free',
        model: 'drama-3',
        defaultVoiceId: '',
        characterVoices: {},
      },
    });
    assert(
      unconfiguredRouting.model === 's2.1-pro-free' && unconfiguredRouting.tier === 'standard',
      `Book context with no per-book config must default to economical standardModel (got ${unconfiguredRouting.model})`
    );

    console.log('✓ Test 7: Per-book isolation, cross-book switching, usage filtering & import ID remapping verified');
  }

  console.log('\n✅ All Selective Premium TTS Routing (Drama 3) tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Selective Drama 3 test suite crashed:', err);
  process.exit(1);
});
