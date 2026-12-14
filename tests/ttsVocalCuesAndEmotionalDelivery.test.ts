import assert from 'node:assert/strict';
import {
  DEFAULT_LONG_PAUSE_DURATION_MS,
  DEFAULT_PAUSE_DURATION_MS,
  SUPPORTED_VOCAL_CUES,
  analyzeDialogueEmotionalTone,
  buildTtsDeliveryPlan,
  parseInlineVocalCues,
  prepareFishAudioDialogue,
} from '../src/services/ttsEmotionService';
import {
  AudioPlayerLike,
  FishAudioService,
  buildAudioClipFingerprint,
} from '../src/services/fishAudioService';
import {
  AutoStoryPlaybackController,
  buildAutoPlaybackPlanForTurn,
} from '../src/services/autoStoryPlaybackService';
import {
  FishAudioStoredSettings,
  StorageLike,
  loadFishAudioSettings,
  saveFishAudioSettings,
} from '../src/config/characterVoices';
import { CharacterAsset, StoryTurn } from '../src/types/vn';

class TestMemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const mkExpr = (expression: string) => ({
  expression,
  blobId: `blob_${expression}`,
  label: expression,
  mimeType: 'image/png',
  updatedAt: 0,
});

const dracoChar: CharacterAsset = {
  id: 'draco_malfoy',
  name: 'Draco Malfoy',
  role: 'Rival / Reluctant Ally',
  description:
    'Guarded, proud, sarcastic, dry, emotionally restrained; rarely shows vulnerability openly.',
  expressions: {
    neutral: mkExpr('neutral'),
    smirking: mkExpr('smirking'),
    angry: mkExpr('angry'),
  },
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'center',
  updatedAt: 0,
};

const hermioneChar: CharacterAsset = {
  id: 'hermione_granger',
  name: 'Hermione Granger',
  role: 'Best Friend',
  description: 'Warm, sincere, thoughtful, expressive when worried or relieved.',
  expressions: {
    neutral: mkExpr('neutral'),
    worried: mkExpr('worried'),
    smiling: mkExpr('smiling'),
  },
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'center',
  updatedAt: 0,
};

function createFakeAudioEngine() {
  const events: Array<{ type: string; src: string; at: number }> = [];
  const players: AudioPlayerLike[] = [];

  const createAudio = (src: string): AudioPlayerLike => {
    const player: AudioPlayerLike = {
      src,
      currentTime: 0,
      paused: true,
      onended: null,
      onerror: null,
      async play() {
        player.paused = false;
        events.push({ type: 'play', src, at: Date.now() });
      },
      pause() {
        player.paused = true;
        events.push({ type: 'pause', src, at: Date.now() });
      },
    };
    players.push(player);
    return player;
  };

  return { events, players, createAudio };
}

function createFakeFetch() {
  const requests: Array<{ text: string; reference_id: string; model: string }> = [];
  let callCount = 0;

  const fetchFn = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    callCount++;
    const body = JSON.parse(String(init?.body || '{}'));
    requests.push({
      text: body.text,
      reference_id: body.reference_id,
      model: body.model,
    });
    const fakeMp3 = new Blob([`FAKE_MP3_${callCount}_${body.text}`], {
      type: 'audio/mpeg',
    });
    return new Response(fakeMp3, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    });
  }) as typeof fetch;

  return { requests, fetchFn, getCallCount: () => callCount };
}

async function runTests() {
  let passed = 0;

  // =========================================================================
  // 1. Genuine relief (user's exact benchmark sentence -> NOT neutral!)
  // =========================================================================
  {
    const res = analyzeDialogueEmotionalTone({
      dialogueText:
        "That's the first time it's felt like it's actually mine and not just luck.",
      speaker: 'Hermione Granger',
      character: hermioneChar,
      narrationText: 'She exhales quietly, staring down at the finished parchment.',
      recentHistory: [
        {
          speaker: 'Fiona',
          dialogue: 'You pulled off the spell cleanly on the first try.',
        },
      ],
    });
    assert.equal(res.toneKey, 'relieved', `Expected relieved, got ${res.toneKey}`);
    assert.ok(res.instructionTag, 'Relief must receive a Fish Audio emotional tag');
    assert.match(res.instructionTag!, /relieved/i);

    // Character identity consistency: reserved Draco expresses relief quietly/restrained
    const dracoRelief = analyzeDialogueEmotionalTone({
      dialogueText:
        "That's the first time it's felt like it's actually mine and not just luck.",
      speaker: 'Draco Malfoy',
      character: dracoChar,
      narrationText: 'His shoulders drop a fraction as he looks away.',
    });
    assert.equal(dracoRelief.toneKey, 'relieved');
    assert.match(dracoRelief.instructionTag || '', /quietly relieved|restrained/i);
    passed++;
  }

  // =========================================================================
  // 2. Context-aware disambiguation of ambiguous everyday lines
  // =========================================================================
  {
    // "Are you serious?" — annoyed/disbelieving vs amused
    const annoyedSerious = analyzeDialogueEmotionalTone({
      dialogueText: 'Are you serious?',
      speaker: 'Draco Malfoy',
      character: dracoChar,
      narrationText: 'His jaw tightens and he glares at the shattered phial.',
      recentHistory: [{ speaker: 'Ron', dialogue: 'I accidentally dropped the whole cauldron.' }],
    });
    assert.notEqual(annoyedSerious.toneKey, 'neutral');
    assert.ok(
      ['irritated', 'frustrated', 'angry', 'skeptical'].includes(annoyedSerious.toneKey),
      `Expected irritated/frustrated/angry/skeptical, got ${annoyedSerious.toneKey}`
    );

    const amusedSerious = analyzeDialogueEmotionalTone({
      dialogueText: 'Are you serious?',
      speaker: 'Hermione Granger',
      character: hermioneChar,
      narrationText: 'She laughs and shakes her head, grinning.',
    });
    assert.equal(amusedSerious.toneKey, 'amused');

    // "I'm fine." — emotionally exhausted vs irritated vs reassuring
    const exhaustedFine = analyzeDialogueEmotionalTone({
      dialogueText: "I'm fine.",
      speaker: 'Hermione Granger',
      character: hermioneChar,
      narrationText: 'Dark circles sit beneath her eyes and she rubs her temples tiredly.',
    });
    assert.equal(exhaustedFine.toneKey, 'exhausted');

    const reassuringFine = analyzeDialogueEmotionalTone({
      dialogueText: "I'm fine.",
      speaker: 'Hermione Granger',
      character: hermioneChar,
      narrationText: 'She squeezes your hand gently and offers a steady smile.',
      recentHistory: [{ speaker: 'Fiona', dialogue: 'Are you hurt? Let me check your wrist.' }],
    });
    assert.equal(reassuringFine.toneKey, 'reassuring');

    // "I missed you." — hesitant vs affectionate/tender
    const hesitantMissed = analyzeDialogueEmotionalTone({
      dialogueText: 'I missed you.',
      speaker: 'Draco Malfoy',
      character: dracoChar,
      narrationText: 'He looks down at his cuffs, hesitating before speaking softly.',
    });
    assert.ok(
      ['hesitant', 'tender', 'affectionate', 'vulnerable'].includes(hesitantMissed.toneKey),
      `Expected hesitant/tender/affectionate/vulnerable, got ${hesitantMissed.toneKey}`
    );
    assert.notEqual(hesitantMissed.toneKey, 'neutral');
    passed++;
  }

  // =========================================================================
  // 3. Sincere apology (NOT neutral)
  // =========================================================================
  {
    const res = analyzeDialogueEmotionalTone({
      dialogueText: "I'm really sorry I snapped at you earlier. I shouldn't have said that.",
      speaker: 'Hermione Granger',
      character: hermioneChar,
      narrationText: 'She lowers her gaze, guilt plain on her face.',
    });
    assert.ok(
      ['sincere', 'vulnerable'].includes(res.toneKey),
      `Expected sincere or vulnerable for apology, got ${res.toneKey}`
    );
    assert.ok(res.instructionTag);
    passed++;
  }

  // =========================================================================
  // 4. Sarcastic response (dry humor, NOT overly cheerful)
  // =========================================================================
  {
    const res = analyzeDialogueEmotionalTone({
      dialogueText:
        'Oh, brilliant plan. Because sneaking past Filch worked out so well last time.',
      speaker: 'Draco Malfoy',
      character: dracoChar,
      narrationText: 'He raises a dry eyebrow.',
    });
    assert.equal(res.toneKey, 'sarcastic');
    assert.match(res.instructionTag || '', /sarcastic|dry/i);
    passed++;
  }

  // =========================================================================
  // 5. Angry but trying to remain calm (restrained, tense — NOT shouting, NOT neutral)
  // =========================================================================
  {
    const res = analyzeDialogueEmotionalTone({
      dialogueText: "Put the wand down. We're going to talk about this calmly, right now.",
      speaker: 'Draco Malfoy',
      character: dracoChar,
      narrationText:
        'His jaw clenches tight, keeping his voice deliberately low and controlled despite his fury.',
      aiEmotion: 'restrained anger',
    });
    assert.equal(res.toneKey, 'restrained');
    assert.equal(res.secondaryToneKey, 'angry');
    assert.ok(res.instructionTag);
    assert.doesNotMatch(res.instructionTag!, /shouting|cheerful|happy/i);
    assert.match(res.instructionTag!, /restrained|controlled|tense|anger/i);
    passed++;
  }

  // =========================================================================
  // 6. Inline vocal cues: [pause] and [long pause] produce real silence & NEVER spoken aloud
  // =========================================================================
  {
    const plan = buildTtsDeliveryPlan({
      dialogueText: '"Are you okay?" [pause] "You look exhausted."',
      speaker: 'Hermione Granger',
      character: hermioneChar,
    });

    assert.equal(plan.hasPauses, true);
    assert.equal(plan.steps.length, 3);
    assert.equal(plan.steps[0].kind, 'speech');
    assert.equal(plan.steps[1].kind, 'pause');
    assert.equal(plan.steps[2].kind, 'speech');

    if (plan.steps[1].kind === 'pause') {
      assert.equal(plan.steps[1].durationMs, DEFAULT_PAUSE_DURATION_MS);
    }
    if (plan.steps[0].kind === 'speech' && plan.steps[2].kind === 'speech') {
      assert.equal(plan.steps[0].cleanSpokenText, 'Are you okay?');
      assert.equal(plan.steps[2].cleanSpokenText, 'You look exhausted.');
      assert.doesNotMatch(plan.steps[0].ttsText, /\[pause\]/i);
      assert.doesNotMatch(plan.steps[2].ttsText, /\[pause\]/i);
    }

    // Long pause duration check
    const longPlan = buildTtsDeliveryPlan({
      dialogueText: 'Wait. [long pause] Did you hear that?',
      speaker: 'Hermione Granger',
    });
    const pauseStep = longPlan.steps.find((s) => s.kind === 'pause');
    assert.ok(pauseStep && pauseStep.kind === 'pause');
    assert.equal(pauseStep.durationMs, DEFAULT_LONG_PAUSE_DURATION_MS);

    // Original dialogue text is 100% untouched
    assert.equal(
      plan.originalDialogue,
      '"Are you okay?" [pause] "You look exhausted."'
    );

    // Actual timed playback silence between segment 0 and segment 1
    const fakeAudio = createFakeAudioEngine();
    const fakeFetch = createFakeFetch();
    const svc = new FishAudioService({
      fetchFn: fakeFetch.fetchFn,
      createAudio: fakeAudio.createAudio,
      createObjectURL: (b) => `blob://fake/${b.size}/${Math.random()}`,
      revokeObjectURL: () => {},
      pauseDurationScale: 0.12, // ~58ms real timer so test proves real timed delay without slowing CI
      loadSettings: () => ({
        model: 's2-pro',
        defaultVoiceId: 'voice_default',
        narratorVoiceId: 'voice_narrator',
        narrativeTtsEnabled: true,
        dialogueTtsEnabled: true,
        autoPlayNarrative: true,
        autoEmotionEnabled: true,
        inlineVocalCuesEnabled: true,
        characterVoices: { 'Hermione Granger': 'voice_hermione' },
      }),
    });

    const res = await svc.playPreparedOrSynthesizeClip({
      mode: 'dialogue',
      messageId: 'msg_pause_demo',
      speaker: 'Hermione Granger',
      text: '"Are you okay?" [pause] "You look exhausted."',
      character: hermioneChar,
    });
    assert.equal(res.action, 'playing');
    assert.equal(fakeFetch.requests.length, 2, 'Two separate speech segments synthesized');
    assert.doesNotMatch(fakeFetch.requests[0].text, /\bpause\b/i);
    assert.doesNotMatch(fakeFetch.requests[1].text, /\bpause\b/i);

    // Segment 0 starts immediately
    assert.equal(fakeAudio.players.length, 1);
    const seg0EndedAt = Date.now();
    fakeAudio.players[0].onended?.();

    // Immediately after seg 0 ends, seg 1 MUST NOT have started yet (silence pause active!)
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fakeAudio.players.length, 1, 'Segment 1 must wait during [pause]');
    assert.equal(svc.getState().playingMessageId, 'msg_pause_demo');

    // Test pause() and resume() right inside the silence gap!
    const pauseAction = svc.pause();
    assert.equal(pauseAction.action, 'paused');
    assert.equal(svc.getState().pausedMessageId, 'msg_pause_demo');
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(fakeAudio.players.length, 1, 'While paused inside [pause], segment 1 must stay paused');

    const resumeAction = await svc.resume();
    assert.equal(resumeAction.action, 'resumed');
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(fakeAudio.players.length, 2, 'Segment 1 starts after resumed pause elapses');
    assert.ok(Date.now() - seg0EndedAt >= 120, 'Real silence duration elapsed before segment 1');

    fakeAudio.players[1].onended?.();
    const outcome = await res.completionPromise;
    assert.equal(outcome, 'ended');
    assert.equal(svc.getState().playingMessageId, null);
    passed++;
  }

  // =========================================================================
  // 7. Inline vocal cues: [sigh], [soft sigh], [laughs], [nervous laugh], [panting],
  //    AND graceful stripping of unsupported cues + inline cues disabled toggle
  // =========================================================================
  {
    const sighPrep = prepareFishAudioDialogue({
      dialogueText: '[soft sigh] I suppose we can try again tomorrow.',
      speaker: 'Hermione Granger',
      character: hermioneChar,
    });
    assert.equal(sighPrep.deliveryPlan.hasVocalizations, true);
    assert.match(sighPrep.ttsText, /\[soft sigh\]/);
    assert.equal(sighPrep.cleanSpokenText, 'I suppose we can try again tomorrow.');
    assert.equal(
      sighPrep.originalDialogue,
      '[soft sigh] I suppose we can try again tomorrow.'
    );

    const laughPant = prepareFishAudioDialogue({
      dialogueText: '[panting] We made it— [nervous laugh] barely.',
      speaker: 'Hermione Granger',
      character: hermioneChar,
    });
    assert.match(laughPant.ttsText, /\[panting\]/);
    assert.match(laughPant.ttsText, /\[nervous laugh\]/);

    // Unsupported bracketed stage direction MUST be stripped cleanly (never sent to Fish Audio!)
    const unsupported = prepareFishAudioDialogue({
      dialogueText: '[walks slowly toward the window] It is starting to rain.',
      speaker: 'Draco Malfoy',
      character: dracoChar,
    });
    assert.deepEqual(unsupported.deliveryPlan.unsupportedCuesStripped, [
      'walks slowly toward the window',
    ]);
    assert.doesNotMatch(unsupported.ttsText, /walks slowly/i);
    assert.equal(unsupported.cleanSpokenText, 'It is starting to rain.');
    assert.equal(
      unsupported.originalDialogue,
      '[walks slowly toward the window] It is starting to rain.'
    );

    // Inline cues disabled strips supported cues cleanly without speaking them aloud or pausing
    const disabledCues = prepareFishAudioDialogue({
      dialogueText: '[sigh] Are you okay? [pause] You look exhausted.',
      speaker: 'Hermione Granger',
      inlineVocalCuesEnabled: false,
    });
    assert.equal(disabledCues.deliveryPlan.hasPauses, false);
    assert.equal(disabledCues.deliveryPlan.hasVocalizations, false);
    assert.equal(disabledCues.deliveryPlan.steps.length, 1);
    assert.doesNotMatch(disabledCues.ttsText, /\[sigh\]|\[pause\]/i);

    // Verify full registry coverage for requested cues
    const requiredCueTests = [
      '[pause]',
      '[long pause]',
      '[sigh]',
      '[soft sigh]',
      '[laughs]',
      '[chuckles]',
      '[nervous laugh]',
      '[gasps]',
      '[panting]',
      '[whispers]',
      '[shouting]',
      '[hesitates]',
      '[voice trembling]',
      '[clears throat]',
      '[sobs]',
    ];
    for (const cue of requiredCueTests) {
      const parsed = parseInlineVocalCues(cue);
      assert.equal(parsed.length, 1);
      assert.equal(parsed[0].type, 'cue');
      assert.ok(parsed[0].spec, `Expected ${cue} to be recognized in SUPPORTED_VOCAL_CUES`);
    }
    assert.ok(SUPPORTED_VOCAL_CUES.length >= 15);
    passed++;
  }

  // =========================================================================
  // 8. Multi-segment delivery shifts (mid-line [whispers] & emotional shift)
  // =========================================================================
  {
    const whisperShift = buildTtsDeliveryPlan({
      dialogueText: 'Act normal. [whispers] Someone is watching us from the balcony.',
      speaker: 'Draco Malfoy',
      character: dracoChar,
    });
    const speechSteps = whisperShift.steps.filter((s) => s.kind === 'speech');
    assert.equal(speechSteps.length, 2, 'Mid-line [whispers] should split into 2 delivery segments');
    assert.equal(speechSteps[1].kind === 'speech' && speechSteps[1].resolution.toneKey, 'whispering');
    assert.match(speechSteps[1].kind === 'speech' ? speechSteps[1].ttsText : '', /\[whispering/i);
    passed++;
  }

  // =========================================================================
  // 9. Automatic Story Playback compatibility with pauses & vocal cues
  // =========================================================================
  {
    const fakeAudio = createFakeAudioEngine();
    const fakeFetch = createFakeFetch();
    const settings: FishAudioStoredSettings = {
      model: 's2-pro',
      defaultVoiceId: 'voice_default',
      narratorVoiceId: 'voice_narrator',
      narrativeTtsEnabled: true,
      dialogueTtsEnabled: true,
      autoPlayNarrative: true,
      autoEmotionEnabled: true,
      inlineVocalCuesEnabled: true,
      characterVoices: {
        'Hermione Granger': 'voice_hermione',
      },
    };
    const svc = new FishAudioService({
      fetchFn: fakeFetch.fetchFn,
      createAudio: fakeAudio.createAudio,
      createObjectURL: (b) => `blob://auto/${b.size}/${Math.random()}`,
      revokeObjectURL: () => {},
      pauseDurationScale: 0.05,
      loadSettings: () => settings,
    });

    const turn: StoryTurn = {
      backgroundId: 'common_room',
      characters: [],
      narration: 'Rain tapped gently against the windowpane.',
      speaker: 'Hermione Granger',
      dialogue: '[soft sigh] Are you okay? [pause] You look exhausted.',
      segments: [
        {
          id: 'seg_0',
          narration: 'Rain tapped gently against the windowpane.',
          speaker: 'Hermione Granger',
          text: '[soft sigh] Are you okay? [pause] You look exhausted.',
          characterId: 'hermione_granger',
          emotion: 'worried, tender',
        },
      ],
      choices: [{ id: 'c1', text: "I'm alright, thanks.", promptHint: 'Reassure Hermione' }],
    };

    const playerIdentity = {
      internalRole: 'protagonist' as const,
      character: null,
      characterId: null,
      displayName: 'Fiona',
      aliases: ['Fiona'],
      source: 'player_profile' as const,
    };

    const planSteps = buildAutoPlaybackPlanForTurn({
      turn,
      turnAudioKey: 'turn_auto_1',
      currentSegmentIndex: 0,
      isNarrativeDismissed: false,
      playerIdentity,
      characters: [hermioneChar],
      fishSettings: settings,
    });
    assert.equal(planSteps[0].kind, 'audio');
    assert.equal(planSteps[1].kind, 'audio');
    assert.equal(planSteps[2].kind, 'player_boundary');

    let narrativeDismissed = false;
    let waitingReached = false;
    const controller = new AutoStoryPlaybackController(svc, {
      onDismissNarrative: () => {
        narrativeDismissed = true;
        controller.syncTurnState({
          turn,
          turnAudioKey: 'turn_auto_1',
          currentSegmentIndex: 0,
          isNarrativeDismissed: true,
          isGenerating: false,
          playerIdentity,
          characters: [hermioneChar],
          fishSettings: settings,
        });
      },
      onAdvanceDialogueSegment: () => {},
      onRequestContinueGeneration: () => {},
      onStateChange: (snap) => {
        if (snap.status === 'waiting_for_player_input') {
          waitingReached = true;
        }
      },
    });

    controller.start({
      turn,
      turnAudioKey: 'turn_auto_1',
      currentSegmentIndex: 0,
      isNarrativeDismissed: false,
      isGenerating: false,
      playerIdentity,
      characters: [hermioneChar],
      fishSettings: settings,
    });

    // Wait for narration + preloaded dialogue segments to start
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fakeAudio.players.length, 1, 'Narration playing first');
    fakeAudio.players[0].onended?.();

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(narrativeDismissed, true, 'Narration dismissed before dialogue');
    assert.equal(fakeAudio.players.length, 2, 'Dialogue segment 0 playing');
    // Finish dialogue segment 0 -> should NOT hit player_boundary yet because segment 1 is after [pause]!
    fakeAudio.players[1].onended?.();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(waitingReached, false, 'Must NOT advance to player choices before segment 1 plays');

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(fakeAudio.players.length, 3, 'Dialogue segment 1 playing after [pause]');
    fakeAudio.players[2].onended?.();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(waitingReached, true, 'Cleanly transitions to player choices after final segment');
    controller.stop();
    passed++;
  }

  // =========================================================================
  // 10. Delivery-aware audio caching & selective invalidation
  // =========================================================================
  {
    const storage = new TestMemoryStorage();
    saveFishAudioSettings(
      {
        model: 's2-pro',
        defaultVoiceId: 'voice_default',
        narratorVoiceId: 'voice_narrator',
        narrativeTtsEnabled: true,
        dialogueTtsEnabled: true,
        autoPlayNarrative: true,
        autoEmotionEnabled: true,
        inlineVocalCuesEnabled: true,
        characterVoices: {
          'Draco Malfoy': 'voice_draco_v1',
          'Hermione Granger': 'voice_hermione_v1',
        },
      },
      storage
    );

    // Distinct fingerprints for neutral vs emotional vs vocal-cue vs inline-cues-off
    const fpNeutral = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: 's2-pro',
      voiceId: 'voice_hermione_v1',
      ttsDirectedText: "I'm fine.",
    });
    const fpExhausted = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: 's2-pro',
      voiceId: 'voice_hermione_v1',
      ttsDirectedText: "[tired, exhausted, low energy] I'm fine.",
    });
    const fpSigh = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: 's2-pro',
      voiceId: 'voice_hermione_v1',
      ttsDirectedText: "[soft sigh] I'm fine.",
    });
    assert.notEqual(fpNeutral, fpExhausted);
    assert.notEqual(fpNeutral, fpSigh);
    assert.notEqual(fpExhausted, fpSigh);

    const fakeAudio = createFakeAudioEngine();
    const fakeFetch = createFakeFetch();
    const svc = new FishAudioService({
      fetchFn: fakeFetch.fetchFn,
      createAudio: fakeAudio.createAudio,
      createObjectURL: () => `blob://cache/${Math.random()}`,
      revokeObjectURL: () => {},
      storage,
    });

    // Synthesize Draco & Hermione lines + Hermione with neutral override (distinct cache entry!)
    const dracoClip = {
      mode: 'dialogue' as const,
      messageId: 'm_draco',
      speaker: 'Draco Malfoy',
      text: 'Not a word about this.',
      character: dracoChar,
      aiEmotion: 'restrained anger',
    };
    const hermioneReliefClip = {
      mode: 'dialogue' as const,
      messageId: 'm_hermione_relief',
      speaker: 'Hermione Granger',
      text: "That's the first time it's felt like it's actually mine and not just luck.",
      character: hermioneChar,
    };
    const hermioneNeutralClip = {
      ...hermioneReliefClip,
      messageId: 'm_hermione_neutral',
      toneOverride: 'neutral',
    };

    await svc.prepareClip(dracoClip);
    await svc.prepareClip(hermioneReliefClip);
    await svc.prepareClip(hermioneNeutralClip);

    assert.equal(fakeFetch.getCallCount(), 3, 'Emotional & neutral versions cached separately');
    assert.equal(svc.isClipPrepared(dracoClip), true);
    assert.equal(svc.isClipPrepared(hermioneReliefClip), true);
    assert.equal(svc.isClipPrepared(hermioneNeutralClip), true);

    // Replay Hermione relief -> cache hit (no extra fetch!)
    const cachedRes = await svc.prepareClip(hermioneReliefClip);
    assert.equal(cachedRes.fromCache, true);
    assert.equal(fakeFetch.getCallCount(), 3);

    // Change ONLY Draco's voice -> invalidates ONLY Draco's clip; Hermione's clips stay cached!
    const current = loadFishAudioSettings(storage);
    saveFishAudioSettings(
      {
        ...current,
        characterVoices: {
          ...current.characterVoices,
          'Draco Malfoy': 'voice_draco_v2',
        },
      },
      storage
    );
    const removed = svc.invalidateCacheForCurrentSettings();
    assert.equal(removed, 1, 'Only Draco cached clip should be invalidated');
    assert.equal(svc.isClipPrepared(dracoClip), false);
    assert.equal(svc.isClipPrepared(hermioneReliefClip), true, 'Hermione clip preserved!');
    assert.equal(svc.isClipPrepared(hermioneNeutralClip), true, 'Hermione neutral clip preserved!');

    // Toggle inlineVocalCuesEnabled -> invalidates affected auto clips cleanly
    saveFishAudioSettings(
      {
        ...loadFishAudioSettings(storage),
        inlineVocalCuesEnabled: false,
      },
      storage
    );
    const removedOnCueToggle = svc.invalidateCacheForCurrentSettings();
    assert.ok(removedOnCueToggle >= 1, 'Toggling inline vocal cues invalidates affected entries');
    passed++;
  }

  console.log(`✅ All ${passed} emotional tone & inline vocal cues test groups passed!`);
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
