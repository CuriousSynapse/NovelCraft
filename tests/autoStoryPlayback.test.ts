import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_FISH_AUDIO_MODEL,
  FishAudioStoredSettings,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import {
  AudioPlayerLike,
  FishAudioService,
  FishAudioTtsError,
  MAX_AUDIO_CACHE_ENTRIES,
} from '../src/services/fishAudioService';
import {
  AUTO_STORY_CONTINUE_PROMPT,
  AutoPlaybackSnapshot,
  AutoPlaybackTurnContext,
  AutoStoryPlaybackController,
  buildAutoPlaybackPlanForTurn,
  extractCompletedSegmentsFromPartialJson,
  isPlayerDialogueSpeaker,
} from '../src/services/autoStoryPlaybackService';
import {
  computeNarrativeDismissAction,
  preventSpacebarAudioActivation,
  shouldAdvanceDialogueOnKey,
  shouldDismissNarrativeOnKey,
} from '../src/services/storyPresentationState';
import { ResolvedPlayerIdentity } from '../src/services/playerCharacterProfileService';
import { CharacterAsset, StoryTurn } from '../src/types/vn';

// Minimal in-memory localStorage shim for Node test runner
const memoryStorage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => (memoryStorage.has(key) ? memoryStorage.get(key)! : null),
  setItem: (key: string, value: string) => {
    memoryStorage.set(key, String(value));
  },
  removeItem: (key: string) => {
    memoryStorage.delete(key);
  },
  clear: () => {
    memoryStorage.clear();
  },
};

// Track ObjectURL lifecycle for memory leak verification
let urlCounter = 0;
const createdUrls = new Set<string>();
const revokedUrls = new Set<string>();
(globalThis as any).URL = {
  ...(globalThis.URL || {}),
  createObjectURL: () => {
    const u = `blob:mock-auto-audio-${++urlCounter}`;
    createdUrls.add(u);
    return u;
  },
  revokeObjectURL: (u: string) => {
    revokedUrls.add(u);
  },
};

class ControlledFakeAudio implements AudioPlayerLike {
  src: string;
  currentTime = 0;
  paused = true;
  ended = false;
  onended: (() => void) | null = null;
  onerror: ((err: any) => void) | null = null;
  playCount = 0;
  pauseCount = 0;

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

  triggerEnded(): void {
    this.paused = true;
    this.ended = true;
    this.onended?.();
  }

  triggerError(err?: any): void {
    this.paused = true;
    this.onerror?.(err || new Error('Audio playback failed'));
  }
}

interface CapturedTtsRequest {
  url: string;
  referenceId: string;
  text: string;
  model: string;
  signal?: AbortSignal;
  aborted: boolean;
}

function flushMicrotasks(ticks = 6): Promise<void> {
  return new Promise((resolve) => {
    let remaining = ticks;
    const step = () => {
      if (remaining <= 0) {
        resolve();
      } else {
        remaining--;
        setImmediate(step);
      }
    };
    setImmediate(step);
  });
}

function makeDefaultSettings(overrides?: Partial<FishAudioStoredSettings>): FishAudioStoredSettings {
  const settings: FishAudioStoredSettings = {
    model: DEFAULT_FISH_AUDIO_MODEL,
    defaultVoiceId: 'voice_narrator_main',
    narratorVoiceId: 'voice_narrator_main',
    narrativeTtsEnabled: true,
    dialogueTtsEnabled: true,
    autoPlayNarrative: true,
    autoEmotionEnabled: false,
    characterVoices: {
      'Draco Malfoy': 'voice_draco_01',
      Draco: 'voice_draco_01',
      'Hermione Granger': 'voice_hermione_02',
      Hermione: 'voice_hermione_02',
    },
    ...overrides,
  };
  saveFishAudioSettings(settings);
  return settings;
}

const TEST_CHARACTERS: CharacterAsset[] = [
  {
    id: 'char_fiona',
    name: 'Fiona Lorenz',
    aliases: ['Fiona'],
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'left',
    updatedAt: 1,
  },
  {
    id: 'char_draco',
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
  {
    id: 'char_hermione',
    name: 'Hermione Granger',
    aliases: ['Hermione'],
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
];

const FIONA_IDENTITY: ResolvedPlayerIdentity = {
  internalRole: 'protagonist',
  character: TEST_CHARACTERS[0],
  characterId: 'char_fiona',
  displayName: 'Fiona Lorenz',
  aliases: ['Fiona', 'Fiona Lorenz', 'Protagonist', 'Player'],
  source: 'character_asset',
};

function createHarness(opts?: {
  fetchHandler?: (
    req: CapturedTtsRequest,
    init?: RequestInit
  ) => Promise<Response>;
  errorFallbackAdvanceMs?: number;
}) {
  const requests: CapturedTtsRequest[] = [];
  const audioInstances: ControlledFakeAudio[] = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const entry: CapturedTtsRequest = {
      url: String(input),
      referenceId: body.reference_id || body.referenceId || '',
      text: body.text || '',
      model: body.model || '',
      signal: init?.signal || undefined,
      aborted: Boolean(init?.signal?.aborted),
    };
    if (init?.signal) {
      init.signal.addEventListener('abort', () => {
        entry.aborted = true;
      });
    }
    requests.push(entry);

    if (opts?.fetchHandler) {
      return opts.fetchHandler(entry, init);
    }

    if (init?.signal?.aborted) {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg' },
    });
  };

  const ttsService = new FishAudioService({
    fetchFn: mockFetch,
    createAudio: (src) => {
      const a = new ControlledFakeAudio(src);
      audioInstances.push(a);
      return a;
    },
    createObjectURL: () => {
      const u = `blob:mock-auto-audio-${++urlCounter}`;
      createdUrls.add(u);
      return u;
    },
    revokeObjectURL: (u: string) => {
      revokedUrls.add(u);
    },
  });

  return { ttsService, requests, audioInstances };
}

function createTurnHarness(params: {
  turn: StoryTurn;
  turnAudioKey?: string;
  fetchHandler?: (req: CapturedTtsRequest, init?: RequestInit) => Promise<Response>;
  autoAdvanceOnTtsError?: boolean;
  errorFallbackAdvanceMs?: number;
  settings?: FishAudioStoredSettings;
}) {
  const settings = params.settings || makeDefaultSettings();
  const { ttsService, requests, audioInstances } = createHarness({
    fetchHandler: params.fetchHandler,
    errorFallbackAdvanceMs: params.errorFallbackAdvanceMs,
  });

  let currentTurn = params.turn;
  let turnAudioKey = params.turnAudioKey || 'turn_1';
  let currentSegmentIndex = 0;
  let isNarrativeDismissed = false;
  let isGenerating = false;

  const playedOrder: Array<{ phase: string; label: string; fromCache: boolean }> = [];
  const snapshots: AutoPlaybackSnapshot[] = [];
  const continueGenCalls: Array<{ signal: AbortSignal }> = [];
  let abortGenCalls = 0;

  const buildCtx = (): AutoPlaybackTurnContext => ({
    turn: currentTurn,
    turnAudioKey,
    currentSegmentIndex,
    isNarrativeDismissed,
    isGenerating,
    playerIdentity: FIONA_IDENTITY,
    characters: TEST_CHARACTERS,
    apiKey: 'test_fish_key',
    fishSettings: settings,
  });

  const controller = new AutoStoryPlaybackController(
    ttsService,
    {
      onDismissNarrative: () => {
        const seg = currentTurn.segments?.[currentSegmentIndex];
        const hasSpoken = Boolean((seg?.text ?? currentTurn.dialogue ?? '').trim());
        const hasMore = Boolean(
          currentTurn.segments && currentSegmentIndex < currentTurn.segments.length - 1
        );
        const outcome = computeNarrativeDismissAction({
          hasSpokenDialogue: hasSpoken,
          hasMoreSegments: hasMore,
          currentSegmentIndex,
        });
        if (outcome.type === 'advance_segment') {
          currentSegmentIndex = outcome.nextSegmentIndex;
          isNarrativeDismissed = false;
        } else {
          isNarrativeDismissed = true;
        }
        controller.syncTurnState(buildCtx());
      },
      onAdvanceDialogueSegment: () => {
        currentSegmentIndex++;
        isNarrativeDismissed = false;
        controller.syncTurnState(buildCtx());
      },
      onRequestContinueGeneration: (signal) => {
        continueGenCalls.push({ signal });
        isGenerating = true;
        controller.syncTurnState(buildCtx());
      },
      onAbortGeneration: () => {
        abortGenCalls++;
        isGenerating = false;
      },
      onStateChange: (snap) => {
        snapshots.push(snap);
        if (snap.status === 'playing' && snap.activeBeatKey && snap.activeMode && snap.activeLabel) {
          const prev = playedOrder[playedOrder.length - 1];
          if (!prev || prev.label !== snap.activeLabel || prev.phase !== snap.activeMode) {
            playedOrder.push({
              phase: snap.activeMode,
              label: snap.activeLabel,
              fromCache: snap.activeFromCache,
            });
          }
        }
      },
    },
    {
      autoAdvanceOnTtsError: params.autoAdvanceOnTtsError,
      errorFallbackAdvanceMs: params.errorFallbackAdvanceMs ?? 40,
    }
  );

  return {
    controller,
    ttsService,
    requests,
    audioInstances,
    playedOrder,
    snapshots,
    continueGenCalls,
    getAbortGenCalls: () => abortGenCalls,
    getState: () => ({
      currentTurn,
      turnAudioKey,
      currentSegmentIndex,
      isNarrativeDismissed,
      isGenerating,
      snapshot: controller.getSnapshot(),
    }),
    setState: (patch: {
      turn?: StoryTurn;
      turnAudioKey?: string;
      currentSegmentIndex?: number;
      isNarrativeDismissed?: boolean;
      isGenerating?: boolean;
    }) => {
      if (patch.turn !== undefined) currentTurn = patch.turn;
      if (patch.turnAudioKey !== undefined) turnAudioKey = patch.turnAudioKey;
      if (patch.currentSegmentIndex !== undefined) currentSegmentIndex = patch.currentSegmentIndex;
      if (patch.isNarrativeDismissed !== undefined) isNarrativeDismissed = patch.isNarrativeDismissed;
      if (patch.isGenerating !== undefined) isGenerating = patch.isGenerating;
      controller.syncTurnState(buildCtx());
    },
    buildCtx,
  };
}

async function runTests() {
  let passed = 0;

  // =========================================================================
  // TEST 1 & 2 & 12: Narration uses Narrator voice, NPC uses NPC voice, chronological order
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_hall',
      narration: 'Rain taps steadily against the arched windows.',
      speaker: 'Draco Malfoy',
      dialogue: 'You are late again.',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'Rain taps steadily against the arched windows.',
          speaker: 'Draco Malfoy',
          text: 'You are late again.',
        },
        {
          id: 's1',
          narration: 'Hermione looks up from her stack of parchment.',
          speaker: 'Hermione Granger',
          text: 'Ignore him, we have work to finish.',
        },
      ],
      choices: [{ id: 'c1', text: 'Sit beside Hermione' }],
    };

    const h = createTurnHarness({ turn });
    h.controller.start(h.buildCtx());
    await flushMicrotasks();

    // Beat 0 narration playing with narrator voice
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeMode, 'narrative');
    assert.equal(h.requests[0].referenceId, 'voice_narrator_main');
    assert.ok(h.requests[0].text.includes('Rain taps steadily'));

    // Finish beat 0 narration -> beat 0 Draco dialogue plays with Draco's voice
    h.audioInstances[0].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeMode, 'dialogue');
    assert.equal(h.getState().snapshot.activeLabel, 'Draco Malfoy');

    const dracoReq = h.requests.find((r) => r.text.includes('You are late again'));
    assert.ok(dracoReq, 'Draco dialogue should be synthesized');
    assert.equal(dracoReq.referenceId, 'voice_draco_01');

    // Finish Draco dialogue -> beat 1 narration plays with narrator voice
    h.audioInstances[1].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.activeMode, 'narrative');
    const narr2Req = h.requests.find((r) => r.text.includes('Hermione looks up'));
    assert.ok(narr2Req);
    assert.equal(narr2Req.referenceId, 'voice_narrator_main');

    // Finish beat 1 narration -> beat 1 Hermione dialogue plays with Hermione's voice
    h.audioInstances[2].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.activeMode, 'dialogue');
    assert.equal(h.getState().snapshot.activeLabel, 'Hermione Granger');
    const hermioneReq = h.requests.find((r) => r.text.includes('Ignore him'));
    assert.ok(hermioneReq);
    assert.equal(hermioneReq.referenceId, 'voice_hermione_02');

    // Finish Hermione dialogue -> pauses cleanly at player choices
    h.audioInstances[3].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'waiting_for_player_input');
    assert.equal(h.getState().snapshot.boundaryReason, 'player_choices');

    // Verify exact chronological order (Test 12)
    assert.deepEqual(
      h.playedOrder.map((p) => `${p.phase}:${p.label}`),
      [
        'narrative:Narration',
        'dialogue:Draco Malfoy',
        'narrative:Narration',
        'dialogue:Hermione Granger',
      ]
    );
    h.controller.stop();
    passed += 3;
    console.log('PASS [1, 2, 12]: Narration voice, NPC voices, and chronological playback order');
  }

  // =========================================================================
  // TEST 3, 4, 5: Player dialogue NEVER triggers TTS; player-action narration
  // uses narrator voice; NPC dialogue addressed to player uses NPC voice
  // =========================================================================
  {
    assert.equal(isPlayerDialogueSpeaker('Fiona Lorenz', 'char_fiona', FIONA_IDENTITY), true);
    assert.equal(isPlayerDialogueSpeaker('PROTAGONIST', undefined, FIONA_IDENTITY), true);
    assert.equal(isPlayerDialogueSpeaker('You', undefined, FIONA_IDENTITY), true);
    assert.equal(isPlayerDialogueSpeaker('Narrator', undefined, FIONA_IDENTITY), false);
    assert.equal(isPlayerDialogueSpeaker('Draco Malfoy', 'char_draco', FIONA_IDENTITY), false);

    const turn: StoryTurn = {
      backgroundId: 'bg_corridor',
      narration: 'Fiona Lorenz steadies her breath and steps into the torchlit hall.',
      speaker: 'Draco Malfoy',
      dialogue: 'Fiona, what are you hiding behind your back?',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'Fiona Lorenz steadies her breath and steps into the torchlit hall.',
          speaker: 'Draco Malfoy',
          text: 'Fiona, what are you hiding behind your back?',
        },
        {
          id: 's1',
          narration: 'You tighten your grip on the letter.',
          speaker: 'Fiona Lorenz',
          text: 'That is none of your business, Malfoy.',
        },
        {
          id: 's2',
          narration: 'Draco narrows his eyes.',
          speaker: 'Draco Malfoy',
          text: 'We shall see about that.',
        },
      ],
    };

    const h = createTurnHarness({ turn });
    h.controller.start(h.buildCtx());
    await flushMicrotasks();

    // Beat 0 narration describing player's actions plays with narrator voice (Test 4)
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeMode, 'narrative');
    assert.equal(h.requests[0].referenceId, 'voice_narrator_main');
    assert.ok(h.requests[0].text.includes('Fiona Lorenz steadies her breath'));

    // Beat 0 NPC dialogue addressed to Fiona plays with Draco's voice (Test 5)
    h.audioInstances[0].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeLabel, 'Draco Malfoy');
    const dracoAddressed = h.requests.find((r) =>
      r.text.includes('Fiona, what are you hiding')
    );
    assert.ok(dracoAddressed);
    assert.equal(dracoAddressed.referenceId, 'voice_draco_01');

    // Beat 1 narration describing player's actions ("You tighten your grip...") plays with narrator voice (Test 4)
    h.audioInstances[1].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeMode, 'narrative');
    const playerActionNarr = h.requests.find((r) =>
      r.text.includes('You tighten your grip')
    );
    assert.ok(playerActionNarr);
    assert.equal(playerActionNarr.referenceId, 'voice_narrator_main');

    // Beat 1 dialogue is Fiona Lorenz -> pauses at player boundary & NEVER sends TTS (Test 3 & 6)
    h.audioInstances[2].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'waiting_for_player_input');
    assert.equal(h.getState().snapshot.boundaryReason, 'player_dialogue');

    const anyPlayerTts = h.requests.find((r) =>
      r.text.includes('none of your business')
    );
    assert.equal(anyPlayerTts, undefined, 'Player dialogue MUST NEVER trigger a TTS request');

    // Preload queue MUST ALSO stop at player boundary — beat 2 Draco must NOT have been preloaded yet!
    const beat2Preloaded = h.requests.find((r) =>
      r.text.includes('We shall see about that')
    );
    assert.equal(beat2Preloaded, undefined, 'Preload queue must stop at player input boundary');

    // Direct low-level FishAudioService guard check too
    const directRes = await h.ttsService.prepareClip({
      mode: 'dialogue',
      messageId: 'direct_player_test',
      speaker: 'Fiona Lorenz',
      text: 'I will never be synthesized.',
      isProtagonist: true,
      apiKey: 'test_fish_key',
    });
    assert.equal(directRes.status, 'skipped_player_boundary');
    assert.equal(
      h.requests.find((r) => r.text.includes('never be synthesized')),
      undefined
    );

    h.controller.stop();
    passed += 3;
    console.log('PASS [3, 4, 5]: Player dialogue never hits TTS; player-action narration & NPC-to-player dialogue play properly');
  }

  // =========================================================================
  // TEST 6, 7, 8, 9: Pause at player boundary; Click & Spacebar advance/resume
  // without triggering audio replay; auto-resume after player turn commits
  // =========================================================================
  {
    const turn1: StoryTurn = {
      backgroundId: 'bg_library',
      narration: 'Silence settles between the bookshelves.',
      speaker: 'Fiona Lorenz',
      dialogue: 'I found the restricted ledger.',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'Silence settles between the bookshelves.',
          speaker: 'Fiona Lorenz',
          text: 'I found the restricted ledger.',
        },
        {
          id: 's1',
          narration: '',
          speaker: 'Hermione Granger',
          text: 'Let me check the dates right away.',
        },
      ],
      choices: [{ id: 'c1', text: 'Hand her the ledger' }],
    };

    const h = createTurnHarness({ turn: turn1 });
    h.controller.start(h.buildCtx());
    await flushMicrotasks();

    // Finish beat 0 narration -> hits Fiona Lorenz player dialogue -> pauses (Test 6)
    h.audioInstances[0].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'waiting_for_player_input');
    assert.equal(h.getState().snapshot.boundaryReason, 'player_dialogue');

    // Test 7: Simulate user clicking dialogue box to advance past player dialogue (segment 0 -> 1)
    h.setState({ currentSegmentIndex: 1, isNarrativeDismissed: false });
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeLabel, 'Hermione Granger');

    // Finish Hermione dialogue -> pauses at player choices (Test 6)
    h.audioInstances[1].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'waiting_for_player_input');
    assert.equal(h.getState().snapshot.boundaryReason, 'player_choices');
    assert.equal(h.continueGenCalls.length, 0, 'Must NEVER auto-pick a choice or auto-submit player input');

    // Test 8: Spacebar advances dialogue/narration cleanly and NEVER triggers audio replay
    assert.equal(
      shouldAdvanceDialogueOnKey({
        key: ' ',
        code: 'Space',
        stage: 'DIALOGUE',
        isGenerating: false,
        canAdvanceDialogue: true,
        hasOpenModal: false,
      }),
      true
    );
    assert.equal(
      shouldDismissNarrativeOnKey({
        key: ' ',
        code: 'Space',
        stage: 'NARRATIVE',
        isFadingOut: false,
        hasOpenModal: false,
      }),
      true
    );
    // Audio control buttons are guarded against Spacebar activation
    let prevented = false;
    let stopped = false;
    assert.equal(
      preventSpacebarAudioActivation({
        key: ' ',
        code: 'Space',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      }),
      true
    );
    assert.equal(prevented, true);
    assert.equal(stopped, true);

    // Test 9: Player submits choice -> generation runs -> new turn commits -> auto-playback resumes automatically!
    h.setState({ isGenerating: true });
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'generating_next');

    const turn2: StoryTurn = {
      backgroundId: 'bg_library',
      narration: 'Hermione flips carefully to the yellowed index.',
      speaker: 'Hermione Granger',
      dialogue: 'Look at this signature from forty years ago.',
      characters: [],
      segments: [
        {
          id: 't2_s0',
          narration: 'Hermione flips carefully to the yellowed index.',
          speaker: 'Hermione Granger',
          text: 'Look at this signature from forty years ago.',
        },
      ],
    };
    h.setState({
      turn: turn2,
      turnAudioKey: 'turn_2',
      currentSegmentIndex: 0,
      isNarrativeDismissed: false,
      isGenerating: false,
    });
    await flushMicrotasks();

    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeMode, 'narrative');
    assert.ok(h.requests.some((r) => r.text.includes('yellowed index')));

    // Finish turn 2 narration -> Hermione plays -> turn 2 has NO choices -> auto-triggers next generation!
    h.audioInstances[2].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.activeLabel, 'Hermione Granger');

    h.audioInstances[3].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.continueGenCalls.length, 1, 'Should auto-continue story when generated beats finish without choices');
    assert.equal(h.getState().snapshot.status, 'generating_next');

    h.controller.stop();
    passed += 4;
    console.log('PASS [6, 7, 8, 9]: Pause at player boundaries, click/Spacebar advancement without replay conflict, auto-resume after player input');
  }

  // =========================================================================
  // TEST 10 & 11: Preload next 2-3 eligible segments while current plays,
  // and next audio starts IMMEDIATELY from cache with ZERO extra API request
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_courtyard',
      narration: 'Beat zero narration opens the scene.',
      speaker: 'Draco Malfoy',
      dialogue: 'Beat zero Draco dialogue line.',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'Beat zero narration opens the scene.',
          speaker: 'Draco Malfoy',
          text: 'Beat zero Draco dialogue line.',
        },
        {
          id: 's1',
          narration: 'Beat one narration follows closely.',
          speaker: 'Hermione Granger',
          text: 'Beat one Hermione dialogue line.',
        },
      ],
      choices: [{ id: 'c1', text: 'Continue' }],
    };

    const h = createTurnHarness({ turn });
    h.controller.start(h.buildCtx());
    await flushMicrotasks(12);

    // While beat 0 narration is STILL playing (not ended yet), the next 3 eligible segments
    // (Draco dialogue, Beat 1 narration, Beat 1 Hermione dialogue) should ALREADY be prepared!
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeMode, 'narrative');
    assert.equal(h.requests.length, 4, 'Current clip + 3 preloaded lookahead clips should be synthesized in advance');
    assert.equal(h.getState().snapshot.nextAudioStatus, 'ready');
    assert.equal(h.getState().snapshot.readyAheadCount, 3);

    const requestCountBeforeAdvance = h.requests.length;

    // Advance beat 0 narration -> beat 0 Draco starts IMMEDIATELY from cache with ZERO new TTS requests!
    h.audioInstances[0].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.requests.length, requestCountBeforeAdvance, 'Zero new TTS requests when next clip was preloaded');
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeLabel, 'Draco Malfoy');
    assert.equal(h.getState().snapshot.activeFromCache, true);

    // Advance Draco -> beat 1 narration starts immediately from cache
    h.audioInstances[1].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.requests.length, requestCountBeforeAdvance);
    assert.equal(h.getState().snapshot.activeMode, 'narrative');
    assert.equal(h.getState().snapshot.activeFromCache, true);

    // Advance beat 1 narration -> Hermione starts immediately from cache
    h.audioInstances[2].triggerEnded();
    await flushMicrotasks();
    assert.equal(h.requests.length, requestCountBeforeAdvance);
    assert.equal(h.getState().snapshot.activeLabel, 'Hermione Granger');
    assert.equal(h.getState().snapshot.activeFromCache, true);

    h.controller.stop();
    passed += 2;
    console.log('PASS [10, 11]: Preload queue prepares 3 segments ahead while playing and starts next clip instantaneously from cache');
  }

  // =========================================================================
  // TEST 13 & 14: Stop halts active audio, preload queue, auto-progression,
  // preserves current beat, and prevents pending TTS requests from playing later
  // =========================================================================
  {
    const deferredResolvers: Array<() => void> = [];
    let fetchIndex = 0;

    const turn: StoryTurn = {
      backgroundId: 'bg_tower',
      narration: 'Wind howls across the astronomy tower.',
      speaker: 'Draco Malfoy',
      dialogue: 'Step back from the railing.',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'Wind howls across the astronomy tower.',
          speaker: 'Draco Malfoy',
          text: 'Step back from the railing.',
        },
        {
          id: 's1',
          narration: 'Clouds drift across the silver moon.',
          speaker: 'Hermione Granger',
          text: 'We should go back inside.',
        },
      ],
    };

    const h = createTurnHarness({
      turn,
      fetchHandler: (req, init) => {
        fetchIndex++;
        return new Promise<Response>((resolve, reject) => {
          const onAbort = () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener('abort', onAbort, { once: true });

          // Hold the request pending until test resolves it manually
          deferredResolvers.push(() => {
            if (init?.signal?.aborted) return;
            resolve(
              new Response(new Uint8Array([9, 8, 7]), {
                status: 200,
                headers: { 'Content-Type': 'audio/mpeg' },
              })
            );
          });
        });
      },
    });

    h.controller.start(h.buildCtx());
    await flushMicrotasks();

    // Pending TTS requests are now in flight
    assert.equal(h.getState().snapshot.isActive, true);
    assert.equal(h.getState().snapshot.status, 'preparing');
    assert.ok(h.requests.length >= 1, 'Pending TTS fetch should be in flight');

    // User clicks Stop while TTS requests are still pending (Test 14)
    h.controller.stop();
    await flushMicrotasks();

    assert.equal(h.getState().snapshot.isActive, false);
    assert.equal(h.getState().snapshot.status, 'stopped');
    assert.equal(h.getState().currentSegmentIndex, 0, 'Current beat must be preserved');
    assert.equal(h.getState().isNarrativeDismissed, false, 'Current stage must be preserved');
    assert.equal(h.continueGenCalls.length, 0, 'Stop must never submit input or trigger generation');
    assert.ok(
      h.requests.every((r) => r.aborted),
      'All in-flight TTS requests must be aborted on Stop'
    );

    // Even if a stale promise somehow resolves later, NO audio may play!
    for (const r of deferredResolvers) r();
    await flushMicrotasks();
    assert.equal(h.audioInstances.length, 0, 'Stale pending TTS response MUST NOT start playing after Stop');

    // Also test Stop while audio IS actively playing (Test 13)
    const h2 = createTurnHarness({ turn });
    h2.controller.start(h2.buildCtx());
    await flushMicrotasks();
    assert.equal(h2.getState().snapshot.status, 'playing');
    assert.equal(h2.audioInstances[0].paused, false);

    h2.controller.stop();
    await flushMicrotasks();
    assert.equal(h2.getState().snapshot.isActive, false);
    assert.equal(h2.getState().snapshot.status, 'stopped');
    assert.equal(h2.audioInstances[0].paused, true, 'Active audio must pause/stop immediately');
    assert.equal(h2.getState().currentSegmentIndex, 0, 'Current beat preserved on Stop');

    passed += 2;
    console.log('PASS [13, 14]: Stop immediately halts active audio, aborts pending TTS/preloads, preserves beat, prevents stale playback');
  }

  // =========================================================================
  // TEST 15: Manual advancement during automatic playback cancels stale beat
  // and does not produce duplicate or stale audio
  // =========================================================================
  {
    const turn: StoryTurn = {
      backgroundId: 'bg_hall',
      narration: 'First narration beat.',
      speaker: 'Draco Malfoy',
      dialogue: 'First dialogue beat.',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'First narration beat.',
          speaker: 'Draco Malfoy',
          text: 'First dialogue beat.',
        },
        {
          id: 's1',
          narration: 'Second narration beat.',
          speaker: 'Hermione Granger',
          text: 'Second dialogue beat.',
        },
      ],
      choices: [{ id: 'c1', text: 'Done' }],
    };

    const h = createTurnHarness({ turn });
    h.controller.start(h.buildCtx());
    await flushMicrotasks();

    const firstAudio = h.audioInstances[0];
    assert.equal(h.getState().snapshot.activeMode, 'narrative');

    // User manually clicks/presses Spacebar to skip Beat 0 straight to Beat 1 dialogue!
    h.setState({ currentSegmentIndex: 1, isNarrativeDismissed: true });
    await flushMicrotasks();

    assert.equal(firstAudio.paused, true, 'Previous audio clip must be stopped on manual skip');
    assert.equal(h.getState().snapshot.activeLabel, 'Hermione Granger');

    // Even if the old audio fires onended belatedly, it MUST NOT advance or duplicate anything!
    const segBefore = h.getState().currentSegmentIndex;
    firstAudio.triggerEnded();
    await flushMicrotasks();
    assert.equal(h.getState().currentSegmentIndex, segBefore);
    assert.equal(h.getState().snapshot.activeLabel, 'Hermione Granger');

    h.controller.stop();
    passed += 1;
    console.log('PASS [15]: Manual advancement during auto-play cleanly cancels stale beat with no duplicate/stale audio');
  }

  // =========================================================================
  // TEST 16: Voice changes invalidate affected prepared audio & re-prepare
  // =========================================================================
  {
    const initialSettings = makeDefaultSettings({
      characterVoices: {
        'Draco Malfoy': 'voice_draco_OLD',
        Draco: 'voice_draco_OLD',
      },
    });

    const turn: StoryTurn = {
      backgroundId: 'bg_hall',
      narration: 'The fire crackles softly.',
      speaker: 'Draco Malfoy',
      dialogue: 'My voice is about to change.',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'The fire crackles softly.',
          speaker: 'Draco Malfoy',
          text: 'My voice is about to change.',
        },
      ],
      choices: [{ id: 'c1', text: 'Reply' }],
    };

    const h = createTurnHarness({ turn, settings: initialSettings });
    h.controller.start(h.buildCtx());
    await flushMicrotasks(10);

    // Draco was preloaded with OLD voice
    const oldDracoReq = h.requests.find(
      (r) => r.text.includes('My voice is about to change') && r.referenceId === 'voice_draco_OLD'
    );
    assert.ok(oldDracoReq, 'Draco should initially preload with voice_draco_OLD');

    // User updates Draco's assigned voice in settings!
    const updatedSettings = makeDefaultSettings({
      characterVoices: {
        'Draco Malfoy': 'voice_draco_NEW',
        Draco: 'voice_draco_NEW',
      },
    });
    h.controller.handleVoiceSettingsChanged({
      ...h.buildCtx(),
      fishSettings: updatedSettings,
    });
    await flushMicrotasks(10);

    // Preload queue must have invalidated the old clip and re-prepared Draco with voice_draco_NEW!
    const newDracoReq = h.requests.find(
      (r) => r.text.includes('My voice is about to change') && r.referenceId === 'voice_draco_NEW'
    );
    assert.ok(newDracoReq, 'Draco must be re-prepared with voice_draco_NEW after voice change');

    h.controller.stop();
    passed += 1;
    console.log('PASS [16]: Voice configuration changes invalidate stale clips and re-prepare with new voice');
  }

  // =========================================================================
  // TEST 17: Both Gemini and DeepSeek streaming JSON deltas prepare upcoming
  // beats mid-stream, stop at player boundaries, and reuse cache on commit
  // =========================================================================
  {
    makeDefaultSettings();
    const h = createTurnHarness({
      turn: {
        backgroundId: 'bg_hall',
        narration: 'Previous turn.',
        speaker: 'Draco Malfoy',
        dialogue: 'Previous line.',
        characters: [],
      },
    });

    h.controller.start(h.buildCtx());
    await flushMicrotasks();

    // Enter generating_next state
    h.setState({ isGenerating: true });
    await flushMicrotasks();
    const reqCountBeforeStream = h.requests.length;

    // Simulate incremental streaming JSON arriving from Gemini or DeepSeek
    const partialChunk1 = `{"backgroundId":"bg_hall","segments":[{"id":"seg_0","narration":"Torchlight flickers across the stone floor.","speaker":"Draco Malfoy","text":"Listen carefully before anyone arrives."}`;
    const enqueued1 = h.controller.handleStreamedGenerationText(partialChunk1, 'stream_req_1');
    await flushMicrotasks(10);

    assert.equal(enqueued1, 2, 'Should enqueue narration + NPC dialogue from completed first streamed segment');
    assert.equal(h.requests.length, reqCountBeforeStream + 2);
    assert.ok(
      h.requests.some(
        (r) =>
          r.referenceId === 'voice_narrator_main' &&
          r.text.includes('Torchlight flickers')
      )
    );
    assert.ok(
      h.requests.some(
        (r) =>
          r.referenceId === 'voice_draco_01' &&
          r.text.includes('Listen carefully')
      )
    );

    // Second chunk includes a Fiona Lorenz player dialogue beat AND a beat after it —
    // streaming preload MUST stop at Fiona's dialogue and NOT preload Fiona or later beats!
    const partialChunk2 =
      partialChunk1 +
      `,{"id":"seg_1","narration":"Fiona steps closer.","speaker":"Fiona Lorenz","text":"Why should I trust you?"},{"id":"seg_2","narration":"After player beat.","speaker":"Draco Malfoy","text":"Because you have no choice."}]}`;
    h.controller.handleStreamedGenerationText(partialChunk2, 'stream_req_1');
    await flushMicrotasks(10);

    assert.equal(
      h.requests.find((r) => r.text.includes('Why should I trust you')),
      undefined,
      'Streamed player dialogue must NEVER trigger TTS'
    );
    assert.equal(
      h.requests.find((r) => r.text.includes('Because you have no choice')),
      undefined,
      'Streamed preload must stop at player boundary'
    );

    // When the full streamed turn commits, Beat 0 narration + Draco play IMMEDIATELY from cache!
    const reqCountBeforeCommit = h.requests.length;
    const committedTurn: StoryTurn = {
      backgroundId: 'bg_hall',
      narration: 'Torchlight flickers across the stone floor.',
      speaker: 'Draco Malfoy',
      dialogue: 'Listen carefully before anyone arrives.',
      characters: [],
      segments: [
        {
          id: 'seg_0',
          narration: 'Torchlight flickers across the stone floor.',
          speaker: 'Draco Malfoy',
          text: 'Listen carefully before anyone arrives.',
        },
        {
          id: 'seg_1',
          narration: 'Fiona steps closer.',
          speaker: 'Fiona Lorenz',
          text: 'Why should I trust you?',
        },
      ],
    };

    h.setState({
      turn: committedTurn,
      turnAudioKey: 'turn_committed_99',
      currentSegmentIndex: 0,
      isNarrativeDismissed: false,
      isGenerating: false,
    });
    await flushMicrotasks();

    assert.equal(
      h.requests.length,
      reqCountBeforeCommit,
      'Committed turn beats prepared mid-stream must play directly from cache with ZERO duplicate TTS fetches'
    );
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeFromCache, true);

    // Verify server.ts emits textDelta for BOTH Gemini and DeepSeek SSE progress events
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(
      serverSrc.includes('textDelta,'),
      'Gemini server SSE stream must emit textDelta for mid-stream audio preloading'
    );
    assert.ok(
      serverSrc.includes('textDelta: emittedTextDelta'),
      'DeepSeek server SSE stream must emit textDelta for mid-stream audio preloading'
    );

    // Also verify partial JSON extractor handles escaped quotes & fenced markdown
    const extracted = extractCompletedSegmentsFromPartialJson(
      '```json\n{"segments":[{"narration":"She said \\"wait\\" softly.","speaker":"Hermione Granger","text":"Hold on!"},{"narration":"Unfinished...'
    );
    assert.equal(extracted.length, 1);
    assert.equal(extracted[0].speaker, 'Hermione Granger');
    assert.equal(extracted[0].text, 'Hold on!');

    h.controller.stop();
    passed += 1;
    console.log('PASS [17]: Gemini & DeepSeek streaming deltas prepare upcoming audio mid-stream, stop at player boundaries, and hit cache on commit');
  }

  // =========================================================================
  // TEST 18: Normal Play & Focus Mode expose Play Story Automatically, clearly
  // visible Stop button, live playback status, preload status, and Your turn
  // =========================================================================
  {
    const toolbarSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryPlayToolbar.tsx'),
      'utf8'
    );
    const engineSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
      'utf8'
    );

    // Normal Play controls in toolbar + status bar
    assert.ok(toolbarSrc.includes('Play Story Automatically'));
    assert.ok(toolbarSrc.includes('toolbar-auto-playback-start-btn'));
    assert.ok(toolbarSrc.includes('toolbar-auto-playback-stop-btn'));
    assert.ok(engineSrc.includes('data-testid="normal-auto-playback-bar"'));
    assert.ok(engineSrc.includes('data-testid="auto-playback-stop-btn"'));

    // Focus Mode controls: Play Story Automatically + persistent always-visible Stop bar
    assert.ok(engineSrc.includes('data-testid="focus-auto-playback-start-btn"'));
    assert.ok(engineSrc.includes('data-testid="focus-auto-playback-bar"'));
    assert.ok(engineSrc.includes('data-testid="focus-auto-playback-stop-btn"'));

    // Shared status indicators: playback state, preload readiness, and subtle Your turn badge
    assert.ok(engineSrc.includes('data-testid="auto-playback-status-indicator"'));
    assert.ok(engineSrc.includes('data-testid="auto-playback-preload-status"'));
    assert.ok(engineSrc.includes('data-testid="auto-playback-your-turn-indicator"'));

    // Passive narrative auto-play yields while Automatic Story Playback is active
    assert.ok(engineSrc.includes('autoPlaybackState.isActive ||'));

    passed += 1;
    console.log('PASS [18]: Normal Play and Focus Mode both provide Play Story Automatically, persistent Stop, playback status, preload status, and Your turn indicators');
  }

  // =========================================================================
  // RELIABILITY BONUS: Transient TTS errors continue without freezing;
  // 401/402/429 auth/credit errors stop retrying cleanly; bounded LRU cache
  // revokes Object URLs on eviction
  // =========================================================================
  {
    // Transient 500 error on beat 0 narration -> advances via fallback to beat 0 Draco which succeeds
    let callNum = 0;
    const turn: StoryTurn = {
      backgroundId: 'bg_hall',
      narration: 'Transient failure narration.',
      speaker: 'Draco Malfoy',
      dialogue: 'Recovered dialogue line.',
      characters: [],
      segments: [
        {
          id: 's0',
          narration: 'Transient failure narration.',
          speaker: 'Draco Malfoy',
          text: 'Recovered dialogue line.',
        },
      ],
      choices: [{ id: 'c1', text: 'Next' }],
    };

    const h = createTurnHarness({
      turn,
      autoAdvanceOnTtsError: true,
      errorFallbackAdvanceMs: 25,
      fetchHandler: async (req) => {
        callNum++;
        if (req.text.includes('Transient failure')) {
          return new Response(JSON.stringify({ error: 'Temporary upstream 500' }), {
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

    h.controller.start(h.buildCtx());
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'error');
    assert.equal(h.getState().snapshot.isAuthOrCreditError, false);

    // Wait past fallback advance timer -> automatically continues to Draco dialogue!
    await new Promise((r) => setTimeout(r, 60));
    await flushMicrotasks();
    assert.equal(h.getState().snapshot.status, 'playing');
    assert.equal(h.getState().snapshot.activeLabel, 'Draco Malfoy');
    h.controller.stop();

    // Auth/credit 402 error -> halts without endless retry spam
    const hAuth = createTurnHarness({
      turn,
      errorFallbackAdvanceMs: 25,
      fetchHandler: async () =>
        new Response(JSON.stringify({ error: 'Insufficient Fish Audio credits' }), {
          status: 402,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    hAuth.controller.start(hAuth.buildCtx());
    await flushMicrotasks();
    assert.equal(hAuth.getState().snapshot.status, 'error');
    assert.equal(hAuth.getState().snapshot.isAuthOrCreditError, true);
    const reqsAfter402 = hAuth.requests.length;
    await new Promise((r) => setTimeout(r, 60));
    await flushMicrotasks();
    assert.equal(hAuth.requests.length, reqsAfter402, '402 credit error must stop retrying cleanly');
    hAuth.controller.stop();

    // Bounded LRU cache eviction check
    const { ttsService } = createHarness();
    for (let i = 0; i < MAX_AUDIO_CACHE_ENTRIES + 8; i++) {
      await ttsService.prepareClip({
        mode: 'narrative',
        messageId: `lru_${i}`,
        narrationText: `Unique narration entry number ${i}.`,
        apiKey: 'test_fish_key',
      });
    }
    assert.ok(
      ttsService.getCacheSize() <= MAX_AUDIO_CACHE_ENTRIES,
      `Cache size (${ttsService.getCacheSize()}) must stay bounded <= ${MAX_AUDIO_CACHE_ENTRIES}`
    );

    // Verify Object URLs created during playback are cleanly revoked on stop
    const revokedBefore = revokedUrls.size;
    await ttsService.playPreparedOrSynthesizeClip({
      mode: 'narrative',
      messageId: 'lru_last',
      narrationText: `Unique narration entry number ${MAX_AUDIO_CACHE_ENTRIES + 7}.`,
      apiKey: 'test_fish_key',
    });
    ttsService.stop();
    assert.ok(
      revokedUrls.size > revokedBefore,
      'Object URL must be revoked cleanly when playback stops'
    );

    // Double-check plan builder handles empty choices & trailing player dialogue cleanly
    const plan = buildAutoPlaybackPlanForTurn({
      turn: {
        backgroundId: 'bg_hall',
        narration: '',
        speaker: 'Fiona Lorenz',
        dialogue: 'My turn right away.',
        characters: [],
      },
      turnAudioKey: 'plan_test',
      currentSegmentIndex: 0,
      isNarrativeDismissed: true,
      playerIdentity: FIONA_IDENTITY,
      characters: TEST_CHARACTERS,
      fishSettings: makeDefaultSettings(),
    });
    assert.equal(plan.length, 1);
    assert.equal(plan[0].kind, 'player_boundary');
    assert.equal(AUTO_STORY_CONTINUE_PROMPT.length > 0, true);
    assert.equal(FishAudioTtsError.name, 'FishAudioTtsError');

    console.log('PASS [Reliability]: Transient error fallback, 402 auth/credit halt, bounded LRU cache, and Object URL cleanup verified');
  }

  console.log(`\nALL AUTOMATIC STORY PLAYBACK TESTS PASSED (${passed}/18 core requirements + reliability checks)`);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
