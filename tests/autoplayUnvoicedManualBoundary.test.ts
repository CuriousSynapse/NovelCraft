import assert from 'node:assert/strict';

import {
  DEFAULT_FISH_AUDIO_MODEL,
  DEFAULT_FISH_AUDIO_VOICE_ID,
  FishAudioStoredSettings,
  StorageLike,
  isPlaceholderVoiceId,
  lookupRegisteredCharacterVoice,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import {
  AudioPlayerLike,
  FishAudioService,
} from '../src/services/fishAudioService';
import {
  AutoPlaybackSnapshot,
  AutoPlaybackTurnContext,
  AutoStoryPlaybackController,
} from '../src/services/autoStoryPlaybackService';
import { ResolvedPlayerIdentity } from '../src/services/playerCharacterProfileService';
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
    this.onerror?.(err || new Error('Audio element decode failure'));
  }
}

interface CapturedRequest {
  url: string;
  referenceId: string;
  text: string;
  model: string;
}

function flushMicrotasks(ticks = 8): Promise<void> {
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
  makeChar('char_unvoiced_a', 'Horace Slughorn', ['Slughorn']),
  makeChar('char_unvoiced_b', 'Pansy Parkinson', ['Pansy']),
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

function createTestRuntime(params: {
  turn: StoryTurn;
  settingsOverrides?: Partial<FishAudioStoredSettings>;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  fetchHandler?: (req: CapturedRequest) => Promise<Response>;
  autoAdvanceOnTtsError?: boolean;
}) {
  const storage = createMemoryStorage();
  const settings: FishAudioStoredSettings = {
    model: DEFAULT_FISH_AUDIO_MODEL,
    standardModel: DEFAULT_FISH_AUDIO_MODEL,
    defaultVoiceId: 'voice_narrator_registered',
    narratorVoiceId: 'voice_narrator_registered',
    narrativeTtsEnabled: true,
    dialogueTtsEnabled: true,
    autoPlayNarrative: true,
    autoEmotionEnabled: false,
    inlineVocalCuesEnabled: false,
    characterVoices: {
      'Draco Malfoy': 'voice_draco_real',
      'Hermione Granger': 'voice_hermione_real',
      'Silent Prefect': 'voice_prefect_real',
    },
    ...params.settingsOverrides,
  };
  saveFishAudioSettings(settings, storage);

  const requests: CapturedRequest[] = [];
  const audioPlayers: ControlledAudioPlayer[] = [];
  let urlIdx = 0;

  const fetchFn: typeof fetch = async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const captured: CapturedRequest = {
      url: String(input),
      referenceId: String(body.reference_id || ''),
      text: String(body.text || ''),
      model: String(body.model || ''),
    };
    requests.push(captured);

    if (params.fetchHandler) {
      return params.fetchHandler(captured);
    }
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg' },
    });
  };

  const ttsService = new FishAudioService({
    fetchFn,
    storage,
    createAudio: (src) => {
      const p = new ControlledAudioPlayer(src);
      audioPlayers.push(p);
      return p;
    },
    createObjectURL: () => `blob:test-autoplay-${++urlIdx}`,
    revokeObjectURL: () => {},
  });

  let currentTurn = params.turn;
  let currentSegmentIndex = 0;
  let isNarrativeDismissed = !(
    (params.turn.segments?.[0]?.narration || params.turn.narration || '').trim().length > 0
  );
  let continueGenCount = 0;
  let dismissNarrativeCount = 0;
  let advanceSegmentCount = 0;
  let snapshotHistory: AutoPlaybackSnapshot[] = [];
  let latestSnapshot: AutoPlaybackSnapshot | null = null;
  const audioErrors: Error[] = [];

  const buildCtx = (): AutoPlaybackTurnContext => ({
    turn: currentTurn,
    turnAudioKey: 'turn_1',
    currentSegmentIndex,
    isNarrativeDismissed,
    isGenerating: false,
    playerIdentity: PLAYER_IDENTITY,
    characters: CHARACTERS,
    bookId: 'book_1',
    bookVoiceRouting: params.bookVoiceRouting ?? null,
    apiKey: 'test_fish_key',
    fishSettings: settings,
  });

  const controller = new AutoStoryPlaybackController(
    ttsService,
    {
      onDismissNarrative: () => {
        dismissNarrativeCount++;
        isNarrativeDismissed = true;
        controller.syncTurnState(buildCtx());
      },
      onAdvanceDialogueSegment: () => {
        advanceSegmentCount++;
        currentSegmentIndex++;
        const nextNar = (currentTurn.segments?.[currentSegmentIndex]?.narration || '').trim();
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
        snapshotHistory.push(snap);
      },
    },
    {
      autoAdvanceOnTtsError: params.autoAdvanceOnTtsError,
      errorFallbackAdvanceMs: 30,
    }
  );

  // Simulates the player manually clicking Continue / Spacebar to advance one beat
  const manualContinue = () => {
    if (!isNarrativeDismissed) {
      isNarrativeDismissed = true;
    } else if (
      currentTurn.segments &&
      currentSegmentIndex < currentTurn.segments.length - 1
    ) {
      currentSegmentIndex++;
      const nextNar = (currentTurn.segments[currentSegmentIndex]?.narration || '').trim();
      isNarrativeDismissed = nextNar.length === 0;
    } else {
      continueGenCount++;
      return;
    }
    controller.syncTurnState(buildCtx());
  };

  return {
    controller,
    ttsService,
    requests,
    audioPlayers,
    audioErrors,
    buildCtx,
    manualContinue,
    getState: () => ({
      currentSegmentIndex,
      isNarrativeDismissed,
      continueGenCount,
      dismissNarrativeCount,
      advanceSegmentCount,
      snapshot: latestSnapshot!,
      snapshotHistory,
    }),
  };
}

async function runTests() {
  console.log('🧪 Running Autoplay Missing-Voice / Disabled-Voice / TTS-Failure Regression Suite...\n');

  // Helper sanity checks
  assert.equal(isPlaceholderVoiceId(''), true);
  assert.equal(isPlaceholderVoiceId(DEFAULT_FISH_AUDIO_VOICE_ID), true);
  assert.equal(isPlaceholderVoiceId('placeholder_any'), true);
  assert.equal(isPlaceholderVoiceId('voice_draco_real'), false);

  const unregLookup = lookupRegisteredCharacterVoice({
    speakerName: 'Horace Slughorn',
    customVoiceMap: { 'Draco Malfoy': 'voice_draco_real' },
  });
  assert.equal(unregLookup.hasRegisteredVoice, false);
  assert.equal(unregLookup.voiceId, null);

  const regLookup = lookupRegisteredCharacterVoice({
    speakerName: 'Draco',
    character: CHARACTERS[1],
    customVoiceMap: { 'Draco Malfoy': 'voice_draco_real' },
  });
  assert.equal(regLookup.hasRegisteredVoice, true);
  assert.equal(regLookup.voiceId, 'voice_draco_real');

  // =========================================================================
  // TEST 1: Voiced NPC dialogue advances automatically after audio finishes
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_1',
      narration: '',
      speaker: 'Draco Malfoy',
      dialogue: 'First voiced line.',
      characters: [],
      segments: [
        { id: 's0', speaker: 'Draco Malfoy', text: 'First voiced line.' },
        { id: 's1', speaker: 'Hermione Granger', text: 'Second voiced line.' },
      ],
      choices: [{ id: 'c1', text: 'Reply' }],
    };

    const rt = createTestRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    assert.equal(rt.getState().snapshot.status, 'playing');
    assert.equal(rt.getState().snapshot.activeLabel, 'Draco Malfoy');
    assert.equal(rt.getState().currentSegmentIndex, 0);
    assert.equal(rt.audioPlayers.length, 1);

    // Finish Draco's audio -> advances automatically to Hermione and plays!
    rt.audioPlayers[0].finish();
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 1);
    assert.equal(rt.getState().snapshot.status, 'playing');
    assert.equal(rt.getState().snapshot.activeLabel, 'Hermione Granger');

    // Finish Hermione's audio -> pauses cleanly at player choices
    rt.audioPlayers[1].finish();
    await flushMicrotasks();
    assert.equal(rt.getState().snapshot.status, 'waiting_for_player_input');
    assert.equal(rt.getState().snapshot.boundaryReason, 'player_choices');
    rt.controller.stop();
    console.log('✅ Test 1 passed: Voiced NPC dialogue advances automatically after audio finishes');
  }

  // =========================================================================
  // TEST 2: NPC without a registered voice pauses autoplay (NEVER skips!)
  //         Also verifies choices remain visible & zero Fish Audio requests
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_1',
      narration: 'Slughorn adjusts his velvet jacket.',
      speaker: 'Horace Slughorn',
      dialogue: 'Splendid evening for a gathering, my dear!',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'Slughorn adjusts his velvet jacket.',
          speaker: 'Horace Slughorn',
          text: 'Splendid evening for a gathering, my dear!',
        },
        {
          id: 's1',
          speaker: 'Draco Malfoy',
          text: 'I will wait outside until you are finished.',
        },
      ],
      choices: [{ id: 'c1', text: 'Accept the invitation' }],
    };

    const rt = createTestRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    // Narration plays first (Narrator HAS a registered voice)
    assert.equal(rt.getState().snapshot.status, 'playing');
    assert.equal(rt.getState().snapshot.activeMode, 'narrative');
    assert.equal(rt.requests.length, 1, 'Must NOT preload unvoiced Slughorn or beats past manual boundary');

    // Finish narration -> reveals Slughorn's unvoiced dialogue -> MUST PAUSE immediately!
    rt.audioPlayers[0].finish();
    await flushMicrotasks();

    assert.equal(rt.getState().isNarrativeDismissed, true);
    assert.equal(rt.getState().currentSegmentIndex, 0, 'Must stay on Slughorn dialogue segment 0');
    assert.equal(rt.getState().advanceSegmentCount, 0, 'Must NOT auto-advance past unvoiced NPC');
    assert.equal(rt.getState().snapshot.isActive, true);
    assert.equal(rt.getState().snapshot.status, 'waiting_for_manual_progression');
    assert.equal(rt.getState().snapshot.boundaryReason, 'missing_voice');
    assert.equal(rt.getState().snapshot.activeLabel, 'Horace Slughorn');
    assert.equal(rt.requests.length, 1, 'Must make ZERO Fish Audio requests for unvoiced NPC');

    // Wait 120ms + trigger repeated syncTurnState re-renders -> must NEVER auto-skip or retry!
    rt.controller.syncTurnState(rt.buildCtx());
    rt.controller.syncTurnState(rt.buildCtx());
    await new Promise((r) => setTimeout(r, 120));
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 0, 'Must remain on Slughorn after waiting');
    assert.equal(rt.getState().snapshot.status, 'waiting_for_manual_progression');
    assert.equal(rt.requests.length, 1, 'Must NOT loop/retry Fish Audio requests for unvoiced NPC');
    rt.controller.stop();
    console.log('✅ Test 2 passed: NPC without registered voice pauses autoplay in waiting_for_manual_progression with zero TTS requests');
  }

  // =========================================================================
  // TEST 2b: Character with explicitly disabled voice (No Voice tier) pauses
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_1',
      narration: '',
      speaker: 'Silent Prefect',
      dialogue: 'Curfew begins in five minutes.',
      characters: [],
      segments: [
        { id: 's0', speaker: 'Silent Prefect', text: 'Curfew begins in five minutes.' },
        { id: 's1', speaker: 'Draco Malfoy', text: 'Let us go before he notices.' },
      ],
    };

    const rt = createTestRuntime({
      turn,
      bookVoiceRouting: {
        characterModelTiers: { char_disabled: 'none' },
      },
    });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 0);
    assert.equal(rt.getState().snapshot.status, 'waiting_for_manual_progression');
    assert.equal(rt.getState().snapshot.boundaryReason, 'voice_disabled');
    assert.equal(rt.requests.length, 0, 'Disabled voice must make zero Fish Audio requests');

    await new Promise((r) => setTimeout(r, 100));
    await flushMicrotasks();
    assert.equal(rt.getState().currentSegmentIndex, 0, 'Must not auto-advance past voice-disabled NPC');
    rt.controller.stop();
    console.log('✅ Test 2b passed: Explicitly disabled character voice (No Voice) pauses autoplay for manual progression');
  }

  // =========================================================================
  // TEST 3 & 4: Multiple consecutive unvoiced NPC dialogue segments each wait
  //             for manual progression, then subsequent voiced NPC resumes autoplay!
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_1',
      narration: '',
      speaker: 'Horace Slughorn',
      dialogue: 'Unvoiced line one.',
      characters: [],
      segments: [
        { id: 's0', speaker: 'Horace Slughorn', text: 'Unvoiced line one.' },
        { id: 's1', speaker: 'Pansy Parkinson', text: 'Unvoiced line two.' },
        { id: 's2', speaker: 'Draco Malfoy', text: 'Finally, a voiced character speaks!' },
        { id: 's3', speaker: 'Hermione Granger', text: 'And autoplay continues automatically!' },
      ],
      choices: [{ id: 'c1', text: 'Respond' }],
    };

    const rt = createTestRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    // Segment 0 (Horace Slughorn - unvoiced) -> waits
    assert.equal(rt.getState().currentSegmentIndex, 0);
    assert.equal(rt.getState().snapshot.status, 'waiting_for_manual_progression');
    assert.equal(rt.getState().snapshot.boundaryReason, 'missing_voice');
    assert.equal(rt.getState().snapshot.activeLabel, 'Horace Slughorn');
    assert.equal(rt.requests.length, 0);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(rt.getState().currentSegmentIndex, 0);

    // Player manually clicks Continue -> advances to Segment 1 (Pansy Parkinson - ALSO unvoiced) -> waits again!
    rt.manualContinue();
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 1);
    assert.equal(rt.getState().snapshot.status, 'waiting_for_manual_progression');
    assert.equal(rt.getState().snapshot.boundaryReason, 'missing_voice');
    assert.equal(rt.getState().snapshot.activeLabel, 'Pansy Parkinson');
    assert.equal(rt.requests.length, 0);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(rt.getState().currentSegmentIndex, 1, 'Second consecutive unvoiced NPC must also wait');

    // Player manually clicks Continue again -> advances to Segment 2 (Draco - VOICED!) -> RESUMES AUTOPLAY!
    rt.manualContinue();
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 2);
    assert.equal(rt.getState().snapshot.status, 'playing');
    assert.equal(rt.getState().snapshot.activeLabel, 'Draco Malfoy');
    assert.ok(rt.requests.some((r) => r.referenceId === 'voice_draco_real'));
    assert.equal(rt.audioPlayers.length, 1);

    // Draco finishes -> automatically advances to Hermione (voiced) and plays!
    rt.audioPlayers[0].finish();
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 3);
    assert.equal(rt.getState().snapshot.status, 'playing');
    assert.equal(rt.getState().snapshot.activeLabel, 'Hermione Granger');

    rt.controller.stop();
    console.log('✅ Tests 3 & 4 passed: Multiple consecutive unvoiced NPCs each wait manually, then subsequent voiced NPC resumes autoplay seamlessly');
  }

  // =========================================================================
  // TEST 5: Player dialogue remains a manual interaction boundary
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_1',
      narration: '',
      speaker: 'Draco Malfoy',
      dialogue: 'What do you think, Elena?',
      characters: [],
      segments: [
        { id: 's0', speaker: 'Draco Malfoy', text: 'What do you think, Elena?' },
        { id: 's1', speaker: 'Elena Vance', text: 'I think we should investigate tonight.' },
        { id: 's2', speaker: 'Hermione Granger', text: 'Then let us go carefully.' },
      ],
    };

    const rt = createTestRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();

    assert.equal(rt.getState().snapshot.status, 'playing');
    rt.audioPlayers[0].finish();
    await flushMicrotasks();

    assert.equal(rt.getState().currentSegmentIndex, 1);
    assert.equal(rt.getState().snapshot.status, 'waiting_for_player_input');
    assert.equal(rt.getState().snapshot.boundaryReason, 'player_dialogue');
    assert.equal(
      rt.requests.some((r) => r.text.includes('investigate tonight')),
      false,
      'Player dialogue must NEVER trigger TTS'
    );

    // Manual continue past player dialogue resumes Hermione's voiced beat
    rt.manualContinue();
    await flushMicrotasks();
    assert.equal(rt.getState().currentSegmentIndex, 2);
    assert.equal(rt.getState().snapshot.status, 'playing');
    assert.equal(rt.getState().snapshot.activeLabel, 'Hermione Granger');
    rt.controller.stop();
    console.log('✅ Test 5 passed: Player dialogue remains a strict manual interaction boundary with zero TTS');
  }

  // =========================================================================
  // TEST 6: TTS failure (HTTP 500 or audio playback error) does NOT skip dialogue
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_1',
      narration: '',
      speaker: 'Draco Malfoy',
      dialogue: 'Important plot revelation that must not be skipped!',
      characters: [],
      segments: [
        {
          id: 's0',
          speaker: 'Draco Malfoy',
          text: 'Important plot revelation that must not be skipped!',
        },
        {
          id: 's1',
          speaker: 'Hermione Granger',
          text: 'Wait — did you hear what he just said?',
        },
      ],
    };

    // 6a. HTTP 500 synthesis failure -> shows error, waits for manual progression, NEVER skips!
    const rt500 = createTestRuntime({
      turn,
      fetchHandler: async (req) => {
        if (req.referenceId === 'voice_draco_real') {
          return new Response(JSON.stringify({ error: 'Upstream Fish Audio 500 error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        });
      },
    });

    rt500.controller.start(rt500.buildCtx());
    await flushMicrotasks();

    assert.equal(rt500.getState().snapshot.status, 'error');
    assert.equal(rt500.getState().snapshot.boundaryReason, 'tts_error');
    assert.ok(rt500.getState().snapshot.errorMessage?.length);
    assert.equal(rt500.getState().currentSegmentIndex, 0, 'Must stay on failed segment 0');
    const reqsAfterErr = rt500.requests.length;

    // Wait + re-sync -> MUST NOT skip dialogue or infinitely retry!
    rt500.controller.syncTurnState(rt500.buildCtx());
    await new Promise((r) => setTimeout(r, 100));
    await flushMicrotasks();

    assert.equal(rt500.getState().currentSegmentIndex, 0, 'TTS failure must NEVER auto-skip dialogue');
    assert.equal(rt500.getState().snapshot.status, 'error');
    assert.equal(rt500.requests.length, reqsAfterErr, 'TTS failure must NOT spin in infinite retry loop');

    // Player manually clicks Continue -> moves to Hermione (segment 1) -> resumes autoplay cleanly!
    rt500.manualContinue();
    await flushMicrotasks();
    assert.equal(rt500.getState().currentSegmentIndex, 1);
    assert.equal(rt500.getState().snapshot.status, 'playing');
    assert.equal(rt500.getState().snapshot.activeLabel, 'Hermione Granger');
    rt500.controller.stop();

    // 6b. Audio element playback error -> also waits for manual progression and does NOT skip!
    const rtPlayErr = createTestRuntime({ turn });
    rtPlayErr.controller.start(rtPlayErr.buildCtx());
    await flushMicrotasks();
    assert.equal(rtPlayErr.getState().snapshot.status, 'playing');
    rtPlayErr.audioPlayers[0].fail(new Error('Decode error'));
    await flushMicrotasks();

    assert.equal(rtPlayErr.getState().snapshot.status, 'error');
    assert.equal(rtPlayErr.getState().snapshot.boundaryReason, 'tts_error');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(rtPlayErr.getState().currentSegmentIndex, 0, 'Audio playback error must not skip dialogue');
    rtPlayErr.controller.stop();
    console.log('✅ Test 6 passed: TTS synthesis failure & playback failure show error and wait manually without skipping or retrying infinitely');
  }

  // =========================================================================
  // TEST 7: Stopping autoplay stops audio and prevents automatic advancement
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_1',
      narration: '',
      speaker: 'Draco Malfoy',
      dialogue: 'Do not advance after stop.',
      characters: [],
      segments: [
        { id: 's0', speaker: 'Draco Malfoy', text: 'Do not advance after stop.' },
        { id: 's1', speaker: 'Hermione Granger', text: 'Should not auto-play after stop.' },
      ],
    };

    const rt = createTestRuntime({ turn });
    rt.controller.start(rt.buildCtx());
    await flushMicrotasks();
    assert.equal(rt.getState().snapshot.status, 'playing');
    const activePlayer = rt.audioPlayers[0];

    rt.controller.stop();
    await flushMicrotasks();

    assert.equal(rt.getState().snapshot.isActive, false);
    assert.equal(rt.getState().snapshot.status, 'stopped');
    assert.equal(activePlayer.paused, true, 'Stop must pause/stop active audio player');

    // Even if audio fires ended late or user manually continues later, autoplay stays stopped
    activePlayer.finish();
    await flushMicrotasks();
    assert.equal(rt.getState().currentSegmentIndex, 0, 'Stopped autoplay must never advance automatically');
    assert.equal(rt.getState().continueGenCount, 0);

    rt.manualContinue();
    await flushMicrotasks();
    assert.equal(rt.getState().snapshot.isActive, false);
    assert.equal(rt.getState().snapshot.status, 'stopped');
    assert.equal(rt.audioPlayers.length, 1, 'Manual continue after Stop must NOT restart autoplay');
    console.log('✅ Test 7 passed: Stopping autoplay stops audio immediately and prevents automatic advancement');
  }

  console.log('\n🎉 All Autoplay Unvoiced / Disabled-Voice / TTS-Failure regression tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
