import {
  CHARACTER_VOICES,
  DEFAULT_FISH_AUDIO_VOICE_ID,
  StorageLike,
  clearFishAudioSettings,
  loadFishAudioSettings,
  resolveCharacterVoiceId,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import {
  FishAudioService,
  FishAudioTtsError,
  FISH_AUDIO_CREDIT_OR_KEY_ERROR,
  FISH_AUDIO_TTS_ENDPOINT,
  buildFishAudioHeaders,
  buildFishAudioRequestBody,
  stripStageDirectionsForTts,
  AudioPlayerLike,
} from '../src/services/fishAudioService';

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

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class MockAudioPlayer implements AudioPlayerLike {
  src: string;
  currentTime = 0;
  paused = true;
  playedCount = 0;
  pausedCount = 0;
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
    this.pausedCount++;
  }
}

async function runTests() {
  console.log('--- Running Fish Audio TTS Integration Tests ---\n');

  // 1. Voice configuration mapping & fallback
  assert(
    CHARACTER_VOICES['Draco Malfoy'] !== undefined &&
      CHARACTER_VOICES['Draco Malfoy'].length > 0,
    'CHARACTER_VOICES should define Draco Malfoy entry'
  );
  assert(
    resolveCharacterVoiceId('Draco Malfoy') === CHARACTER_VOICES['Draco Malfoy'],
    'Exact character name should resolve to mapped voice ID'
  );
  assert(
    resolveCharacterVoiceId('draco') === CHARACTER_VOICES['Draco Malfoy'],
    'Case-insensitive first name should resolve to Draco Malfoy voice ID'
  );
  assert(
    resolveCharacterVoiceId('Unlisted Mysterious Stranger') === DEFAULT_FISH_AUDIO_VOICE_ID,
    'Unlisted speaker should fall back to DEFAULT_FISH_AUDIO_VOICE_ID'
  );
  assert(
    resolveCharacterVoiceId('Custom OC', { 'Custom OC': 'custom_oc_ref_999' }) === 'custom_oc_ref_999',
    'Custom voice override map should take precedence when provided'
  );
  console.log('✓ Character voice mapping & fallback resolution verified');

  // 2. Stage-direction & markdown stripping before TTS
  const stripped1 = stripStageDirectionsForTts(
    '*smiles wryly* [whispers] **Listen** carefully, (pause) you know I mean it.'
  );
  assert(
    stripped1 === 'Listen carefully, you know I mean it.',
    `Expected clean spoken text, got: "${stripped1}"`
  );
  const strippedQuotes = stripStageDirectionsForTts(
    '"Well, *glances away* are you coming or not?"'
  );
  assert(
    strippedQuotes === 'Well, are you coming or not?',
    `Expected unwrapped dialogue without stage directions, got: "${strippedQuotes}"`
  );
  const stageOnly = stripStageDirectionsForTts('*nods silently* [pause]');
  assert(stageOnly === '', `Expected empty string for silent stage action, got: "${stageOnly}"`);
  console.log('✓ Stage direction & markdown stripping verified');

  // 3. Direct Fish Audio request headers & payload helpers match Fish Audio spec
  const headers = buildFishAudioHeaders('test_key_123');
  assert(headers.Authorization === 'Bearer test_key_123', 'Authorization Bearer header should match');
  assert(headers['Content-Type'] === 'application/json', 'Content-Type header should be application/json');
  assert(headers.model === 's2-pro', 'model header must be s2-pro');

  const reqBody = buildFishAudioRequestBody({
    text: 'Hello there.',
    referenceId: 'voice_123',
  });
  assert(
    reqBody.text === 'Hello there.' && reqBody.reference_id === 'voice_123' && reqBody.format === 'mp3',
    'Request body must contain text, reference_id, and mp3 format'
  );
  console.log('✓ Fish Audio API headers (model: s2-pro) & body payload verified');

  // 4. Caching & Replay + Single Active Playback
  let fetchCalls = 0;
  let lastPayload: any = null;
  let lastHeaders: Record<string, string> = {};
  const createdPlayers: MockAudioPlayer[] = [];
  const revokedUrls: string[] = [];
  let urlSeq = 0;

  const service = new FishAudioService({
    endpoint: FISH_AUDIO_TTS_ENDPOINT,
    fetchFn: async (_url, init) => {
      fetchCalls++;
      lastHeaders = (init?.headers as Record<string, string>) || {};
      lastPayload = JSON.parse(String(init?.body || '{}'));
      const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
      return new Response(new Blob([mp3Bytes], { type: 'audio/mpeg' }), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    },
    createAudio: (src) => {
      const p = new MockAudioPlayer(src);
      createdPlayers.push(p);
      return p;
    },
    createObjectURL: () => `blob:mock_${++urlSeq}`,
    revokeObjectURL: (url) => {
      revokedUrls.push(url);
    },
  });

  // First click plays line 1 with automatic tone detection enabled by default (*smirks* -> [amused, light smile])
  const play1 = await service.togglePlayDialogue({
    messageId: 'msg_1',
    speaker: 'Draco Malfoy',
    text: '*smirks* Well, are you coming?',
    apiKey: 'fish_live_key',
  });
  assert(play1.action === 'playing', 'First click should start playing');
  assert(fetchCalls === 1, 'First click should invoke fetch once');
  assert(lastHeaders.model === 's2-pro', 'Direct endpoint fetch must send model: s2-pro');
  assert(lastHeaders.Authorization === 'Bearer fish_live_key', 'Direct fetch must include Bearer token');
  assert(
    lastPayload.text === '[amused, light smile] Well, are you coming?' &&
      lastPayload.reference_id === CHARACTER_VOICES['Draco Malfoy'] &&
      lastPayload.format === 'mp3',
    `Payload should send bracketed tone instruction + stripped dialogue text, Draco voice ID, and mp3 format (got "${lastPayload.text}")`
  );
  assert(service.hasCachedAudio('msg_1'), 'Audio Blob must be cached under msg_1');
  assert(service.getState().playingMessageId === 'msg_1', 'playingMessageId should equal msg_1');

  // Click same line again while playing -> stops cleanly
  const stop1 = await service.togglePlayDialogue({
    messageId: 'msg_1',
    speaker: 'Draco Malfoy',
    text: '*smirks* Well, are you coming?',
    apiKey: 'fish_live_key',
  });
  assert(stop1.action === 'stopped', 'Clicking active playing button should stop playback');
  assert(createdPlayers[0].paused === true, 'Player should be paused when stopped');
  assert(service.getState().playingMessageId === null, 'playingMessageId should reset to null on stop');

  // Replay msg_1 -> MUST hit memory cache without calling fetch again!
  const replay1 = await service.togglePlayDialogue({
    messageId: 'msg_1',
    speaker: 'Draco Malfoy',
    text: '*smirks* Well, are you coming?',
    apiKey: 'fish_live_key',
  });
  assert(replay1.action === 'playing', 'Replay should start playing');
  assert(fetchCalls === 1, 'Replay of cached line must NOT re-call TTS API');

  // Play msg_2 while msg_1 is playing -> stops msg_1 immediately & fetches msg_2
  const play2 = await service.togglePlayDialogue({
    messageId: 'msg_2',
    speaker: 'Hermione Granger',
    text: '[sighs] We should hurry.',
    apiKey: 'fish_live_key',
  });
  assert(play2.action === 'playing', 'Line 2 should play immediately');
  assert(fetchCalls === 2, 'Uncached Line 2 should fetch once');
  assert(createdPlayers[1].paused === true, 'Previous active player must pause when switching to new line');
  assert(revokedUrls.length >= 2, 'Old object URLs should be revoked cleanly');
  assert(service.getState().playingMessageId === 'msg_2', 'playingMessageId should switch to msg_2');
  service.stop();

  // Replaying msg_1 with autoToneEnabled: false bypasses emotional cache and sends pure stripped text
  const play1Plain = await service.togglePlayDialogue({
    messageId: 'msg_1',
    speaker: 'Draco Malfoy',
    text: '*smirks* Well, are you coming?',
    apiKey: 'fish_live_key',
    autoToneEnabled: false,
  });
  assert(play1Plain.action === 'playing', 'Plain replay with autoToneEnabled:false should play');
  assert(fetchCalls === 3, 'Disabling automatic tone should invalidate stale emotional cache and fetch plain text');
  assert(
    lastPayload.text === 'Well, are you coming?',
    `Disabling automatic tone must restore plain stripped text, got "${lastPayload.text}"`
  );
  service.stop();
  console.log('✓ In-memory MP3 Blob caching, single active playback & auto/off tone behavior verified');

  // 5. Insufficient Balance (402), Invalid Key (401), Rate Limit (429), and Network/CORS error handling
  for (const errorStatus of [401, 402, 429]) {
    const errService = new FishAudioService({
      fetchFn: async () =>
        new Response(JSON.stringify({ message: 'Quota or auth error' }), {
          status: errorStatus,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    let caught: any = null;
    try {
      await errService.togglePlayDialogue({
        messageId: `err_${errorStatus}`,
        speaker: 'Draco Malfoy',
        text: 'Testing error handling',
        apiKey: 'bad_key',
      });
    } catch (e) {
      caught = e;
    }

    assert(caught instanceof FishAudioTtsError, `HTTP ${errorStatus} should reject with FishAudioTtsError`);
    assert(caught.isAuthOrCreditError === true, `HTTP ${errorStatus} should flag isAuthOrCreditError`);
    assert(
      caught.message === FISH_AUDIO_CREDIT_OR_KEY_ERROR,
      `HTTP ${errorStatus} message must match exact user-friendly alert text`
    );
    assert(
      errService.getState().loadingMessageId === null && errService.getState().playingMessageId === null,
      `HTTP ${errorStatus} failure must reset loading/playing state cleanly`
    );
  }

  // Network / CORS failure simulation
  const networkErrService = new FishAudioService({
    fetchFn: async () => {
      throw new TypeError('Failed to fetch (CORS / network error)');
    },
  });
  let netCaught: any = null;
  try {
    await networkErrService.togglePlayDialogue({
      messageId: 'err_network',
      speaker: 'Harry Potter',
      text: 'Expecto Patronum!',
      apiKey: 'key_123',
    });
  } catch (e) {
    netCaught = e;
  }
  assert(netCaught instanceof FishAudioTtsError, 'Network error should reject with FishAudioTtsError');
  assert(netCaught.isNetworkError === true, 'Network failure should set isNetworkError=true');
  assert(
    networkErrService.getState().loadingMessageId === null &&
      networkErrService.getState().playingMessageId === null,
    'Network failure must reset loading/playing state cleanly'
  );
  console.log('✓ 401/402/429 credit/auth error alerts & network/CORS resilience verified');

  // 6. localStorage Character Voice Editor Persistence, Default Fallback Override & Model Switching
  const mockStorage = createMemoryStorage();
  saveFishAudioSettings(
    {
      model: 's2.1-pro-free',
      defaultVoiceId: 'custom_fallback_ref_000',
      characterVoices: {
        'Draco Malfoy': 'live_draco_ref_777',
        'Custom Shopkeeper': 'live_shopkeeper_ref_888',
      },
    },
    mockStorage
  );

  const reloaded = loadFishAudioSettings(mockStorage);
  assert(reloaded.model === 's2.1-pro-free', 'Saved Fish Audio model should reload from storage');
  assert(
    reloaded.defaultVoiceId === 'custom_fallback_ref_000',
    'Saved default fallback reference_id should reload from storage'
  );
  assert(
    reloaded.characterVoices['Draco Malfoy'] === 'live_draco_ref_777' &&
      reloaded.characterVoices['Custom Shopkeeper'] === 'live_shopkeeper_ref_888',
    'Saved character voices should reload cleanly from storage'
  );
  assert(
    resolveCharacterVoiceId('draco', reloaded.characterVoices, reloaded.defaultVoiceId) ===
      'live_draco_ref_777',
    'Saved localStorage override must take precedence over static placeholders even on partial/first-name match'
  );
  assert(
    resolveCharacterVoiceId('Unknown Speaker', reloaded.characterVoices, reloaded.defaultVoiceId) ===
      'custom_fallback_ref_000',
    'Unlisted speaker must use saved default fallback reference_id when configured'
  );

  const dynamicRequests: { model?: string; reference_id?: string }[] = [];
  const dynamicService = new FishAudioService({
    storage: mockStorage,
    fetchFn: async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      dynamicRequests.push({
        model: parsedBody.model,
        reference_id: parsedBody.reference_id,
      });
      return new Response(new Blob([new Uint8Array([0x49, 0x44, 0x33, 0x03])], { type: 'audio/mpeg' }), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    },
    createAudio: (src) => new MockAudioPlayer(src),
    createObjectURL: () => 'blob:dynamic_1',
    revokeObjectURL: () => {},
  });

  await dynamicService.togglePlayDialogue({
    messageId: 'live_msg_1',
    speaker: 'Draco Malfoy',
    text: 'Potter.',
    apiKey: 'fish_key',
  });
  dynamicService.stop();

  assert(dynamicRequests.length === 1, 'First play should trigger proxy request');
  assert(
    dynamicRequests[0].model === 's2.1-pro-free' &&
      dynamicRequests[0].reference_id === 'live_draco_ref_777',
    'Play should immediately use saved model (s2.1-pro-free) and saved reference_id'
  );

  // Update reference_id and switch model to s2-pro, then click Play on SAME messageId
  saveFishAudioSettings(
    {
      model: 's2-pro',
      defaultVoiceId: 'custom_fallback_ref_000',
      characterVoices: {
        'Draco Malfoy': 'updated_draco_ref_999',
      },
    },
    mockStorage
  );

  await dynamicService.togglePlayDialogue({
    messageId: 'live_msg_1',
    speaker: 'Draco Malfoy',
    text: 'Potter.',
    apiKey: 'fish_key',
  });
  dynamicService.stop();

  assert(
    dynamicRequests.length === 2,
    'Updating reference_id or model must bypass stale cache and fetch updated audio immediately'
  );
  assert(
    dynamicRequests[1].model === 's2-pro' &&
      dynamicRequests[1].reference_id === 'updated_draco_ref_999',
    'Updated reference_id and model must be sent immediately on next Play click'
  );

  clearFishAudioSettings(mockStorage);
  const resetSettings = loadFishAudioSettings(mockStorage);
  assert(
    resetSettings.model === 's2-pro' &&
      resetSettings.defaultVoiceId === '' &&
      Object.keys(resetSettings.characterVoices).length === 0,
    'Clearing settings should revert cleanly to static characterVoices.ts defaults'
  );
  console.log('✓ localStorage voice editor persistence, default fallback override & model switching verified\n');

  console.log('✅ All Fish Audio TTS integration tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test runner failed:', err);
  process.exit(1);
});
