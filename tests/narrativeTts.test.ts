import fs from 'fs';
import path from 'path';
import {
  CHARACTER_VOICES,
  DEFAULT_FISH_AUDIO_VOICE_ID,
  FISH_AUDIO_MODELS,
  StorageLike,
  clearFishAudioSettings,
  loadFishAudioSettings,
  resolveCharacterVoiceId,
  resolveNarratorVoiceId,
  saveFishAudioSettings,
  updateFishAudioSettings,
} from '../src/config/characterVoices';
import {
  AudioPlayerLike,
  FISH_AUDIO_PROXY_ENDPOINT,
  FishAudioService,
} from '../src/services/fishAudioService';
import {
  prepareFishAudioNarration,
  stripMarkdownForNarrationTts,
} from '../src/services/ttsEmotionService';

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
  console.log('--- Running Narrative TTS Extension Tests ---\n');

  // 1. Independent Narrator Voice settings & preservation of existing character voice assignments
  const storage = createMemoryStorage();
  saveFishAudioSettings(
    {
      model: 's2-pro',
      defaultVoiceId: 'fallback_voice_001',
      narratorVoiceId: 'narrator_voice_dedicated_999',
      narrativeTtsEnabled: true,
      dialogueTtsEnabled: true,
      autoPlayNarrative: true,
      characterVoices: {
        'Draco Malfoy': 'draco_voice_111',
        'Hermione Granger': 'hermione_voice_222',
      },
      autoEmotionEnabled: true,
    },
    storage
  );

  // Toggling narrativeTtsEnabled via updateFishAudioSettings must preserve all existing voice mappings
  updateFishAudioSettings({ narrativeTtsEnabled: false }, storage);
  const afterToggle = loadFishAudioSettings(storage);
  assert(
    afterToggle.narrativeTtsEnabled === false &&
      afterToggle.dialogueTtsEnabled === true &&
      afterToggle.narratorVoiceId === 'narrator_voice_dedicated_999' &&
      afterToggle.defaultVoiceId === 'fallback_voice_001' &&
      afterToggle.characterVoices['Draco Malfoy'] === 'draco_voice_111' &&
      afterToggle.characterVoices['Hermione Granger'] === 'hermione_voice_222',
    'Updating narrativeTtsEnabled must preserve existing narratorVoiceId, defaultVoiceId, and characterVoices'
  );

  updateFishAudioSettings({ narrativeTtsEnabled: true }, storage);
  assert(
    resolveNarratorVoiceId(
      afterToggle.characterVoices,
      afterToggle.narratorVoiceId,
      afterToggle.defaultVoiceId
    ) === 'narrator_voice_dedicated_999',
    'Dedicated narratorVoiceId must resolve for Narrator'
  );
  assert(
    resolveNarratorVoiceId(
      { 'Draco Malfoy': 'draco_voice_111' },
      '',
      'fallback_voice_001'
    ) === 'fallback_voice_001',
    'Blank narratorVoiceId should fall back to defaultVoiceId without touching character voices'
  );
  assert(
    resolveNarratorVoiceId({}, '', '') ===
      (CHARACTER_VOICES.Narrator || DEFAULT_FISH_AUDIO_VOICE_ID),
    'Empty settings should fall back to static Narrator voice default'
  );
  assert(
    resolveCharacterVoiceId(
      'Narrator',
      afterToggle.characterVoices,
      afterToggle.defaultVoiceId,
      afterToggle.narratorVoiceId
    ) === 'narrator_voice_dedicated_999',
    'resolveCharacterVoiceId("Narrator") must delegate to dedicated Narrator voice'
  );
  console.log('✓ Test 1: Independent narrator voice settings & preservation verified');

  // 2. Narrative text preparation preserves italicized emphasis while stripping markdown
  const cleanNarration = stripMarkdownForNarrationTts(
    '## The Corridor\n*Finally*, she pushed open the **heavy** oak door behind _them_.'
  );
  assert(
    cleanNarration === 'The Corridor\nFinally, she pushed open the heavy oak door behind them.',
    `Expected clean fluent narrative prose, got "${cleanNarration}"`
  );
  const prepNarr = prepareFishAudioNarration({
    narrationText: '*Slowly*, mist crept across the stone floor.',
    model: 's2-pro',
    autoToneEnabled: true,
  });
  assert(
    prepNarr.cleanSpokenText === 'Slowly, mist crept across the stone floor.' &&
      prepNarr.ttsText === 'Slowly, mist crept across the stone floor.' &&
      prepNarr.resolution.toneKey === 'neutral',
    'Standard narrative prose should stay natural without inheriting dialogue tags'
  );
  console.log('✓ Test 2: Narrative markdown unwrapping & tone isolation verified');

  // 3. Narrator never inherits previous character voice or emotional tone; Play/Pause/Resume/Stop work cleanly
  const players: MockAudioPlayer[] = [];
  const requests: Array<{ text: string; reference_id: string; model: string }> = [];
  const revokedUrls: string[] = [];
  let seq = 0;

  const service = new FishAudioService({
    endpoint: FISH_AUDIO_PROXY_ENDPOINT,
    storage,
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      requests.push({
        text: body.text,
        reference_id: body.reference_id,
        model: body.model,
      });
      return new Response(new Blob([new Uint8Array([0x49, 0x44, 0x33, 0x03])], { type: 'audio/mpeg' }), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    },
    createAudio: (src) => {
      const p = new MockAudioPlayer(src);
      players.push(p);
      return p;
    },
    createObjectURL: () => `blob:narr_${++seq}`,
    revokeObjectURL: (u) => {
      revokedUrls.push(u);
    },
  });

  // Play Draco angrily first
  await service.togglePlayDialogue({
    messageId: 'turn1_draco',
    speaker: 'Draco Malfoy',
    text: 'Stay away from me!',
    narrationText: 'Draco glares furiously.',
    apiKey: 'fish_test_key',
  });
  service.stop();

  // Immediately play narrative next -> MUST use dedicated Narrator voice and MUST NOT inherit Draco's angry tone or voice!
  const narrPlay = await service.playNarration({
    messageId: 'turn2_narr',
    narrationText: 'Rain tapped gently against the tall library windows.',
    apiKey: 'fish_test_key',
  });
  assert(narrPlay.action === 'playing', 'playNarration should start playing');
  assert(
    requests.length === 2 &&
      requests[0].reference_id === 'draco_voice_111' &&
      requests[1].reference_id === 'narrator_voice_dedicated_999' &&
      requests[1].text === 'Rain tapped gently against the tall library windows.',
    `Narrative must use narratorVoiceId and untagged prose (got ${JSON.stringify(requests[1])})`
  );
  assert(
    service.getState().activeMode === 'narrative' &&
      service.getState().playingMessageId === 'turn2_narr',
    'Playback state must report activeMode="narrative" and playingMessageId="turn2_narr"'
  );

  // Pause -> preserves currentTime and moves ID to pausedMessageId
  players[1].currentTime = 4.25;
  const pauseRes = service.pause();
  assert(
    pauseRes.action === 'paused' &&
      players[1].paused === true &&
      players[1].currentTime === 4.25 &&
      service.getState().playingMessageId === null &&
      service.getState().pausedMessageId === 'turn2_narr',
    'pause() must preserve currentTime and move active clip to pausedMessageId'
  );

  // Resume -> continues same player at preserved currentTime
  const resumeRes = await service.resume();
  assert(
    resumeRes.action === 'resumed' &&
      players[1].paused === false &&
      players[1].currentTime === 4.25 &&
      players[1].playedCount === 2 &&
      service.getState().playingMessageId === 'turn2_narr' &&
      service.getState().pausedMessageId === null,
    'resume() must continue playback from preserved currentTime'
  );

  // Stop -> resets currentTime, clears paused/playing state, revokes URL
  service.stop();
  assert(
    players[1].paused === true &&
      players[1].currentTime === 0 &&
      service.getState().playingMessageId === null &&
      service.getState().pausedMessageId === null &&
      service.getState().activeMode === null,
    'stop() must reset playback state and position cleanly'
  );
  console.log('✓ Test 3: Narrator voice/tone isolation and Play/Pause/Resume/Stop verified');

  // 4. Sequential playback preserves Narrative -> Dialogue order & prevents audio overlap (even with Pause/Resume)
  const seqStartPlayerIdx = players.length;
  const seqStartReqIdx = requests.length;

  const sequencePromise = service.playSequence([
    {
      mode: 'narrative',
      messageId: 'seq_1_narr',
      narrationText: 'The candles flickered along the hall.',
      apiKey: 'fish_test_key',
    },
    {
      mode: 'dialogue',
      messageId: 'seq_1_dlg',
      speaker: 'Hermione Granger',
      text: 'Did you hear that?',
      apiKey: 'fish_test_key',
    },
    {
      mode: 'narrative',
      messageId: 'seq_2_narr',
      narrationText: 'Footsteps echoed near the staircase.',
      apiKey: 'fish_test_key',
    },
  ]);

  // Wait microtasks for first item to start playing
  await new Promise((r) => setTimeout(r, 10));
  assert(
    service.getState().sequenceActive === true &&
      service.getState().sequenceIndex === 0 &&
      service.getState().sequenceLength === 3 &&
      service.getState().playingMessageId === 'seq_1_narr' &&
      requests.length === seqStartReqIdx + 1,
    'Sequence must begin strictly with item 0 (narrative) without starting item 1 yet'
  );

  // Pause & resume item 0 mid-sequence -> item 1 must STILL wait until item 0 ends!
  service.pause();
  await new Promise((r) => setTimeout(r, 10));
  assert(
    requests.length === seqStartReqIdx + 1 && service.getState().pausedMessageId === 'seq_1_narr',
    'Pausing mid-sequence must NOT advance early to the next segment'
  );
  await service.resume();

  // Finish item 0 -> item 1 (Hermione) starts with Hermione's assigned voice
  players[seqStartPlayerIdx].onended?.();
  await new Promise((r) => setTimeout(r, 10));
  assert(
    service.getState().playingMessageId === 'seq_1_dlg' &&
      service.getState().activeMode === 'dialogue' &&
      players[seqStartPlayerIdx].paused === true &&
      requests[seqStartReqIdx + 1].reference_id === 'hermione_voice_222',
    'After narrative ends, sequence must advance to Hermione dialogue using her assigned voice with zero overlap'
  );

  // Finish item 1 -> item 2 (narrative) starts with Narrator voice (NOT Hermione's voice!)
  players[seqStartPlayerIdx + 1].onended?.();
  await new Promise((r) => setTimeout(r, 10));
  assert(
    service.getState().playingMessageId === 'seq_2_narr' &&
      service.getState().activeMode === 'narrative' &&
      requests[seqStartReqIdx + 2].reference_id === 'narrator_voice_dedicated_999',
    'After character dialogue ends, next narrative segment must revert to Narrator voice'
  );

  // Finish item 2 -> sequence completes cleanly
  players[seqStartPlayerIdx + 2].onended?.();
  const seqOutcome = await sequencePromise;
  assert(
    seqOutcome.action === 'completed' &&
      seqOutcome.playedCount === 3 &&
      service.getState().sequenceActive === false,
    'Sequence must complete cleanly after all 3 segments play in order'
  );

  // Interrupting a sequence mid-way cancels remaining segments with zero overlap
  const interruptPromise = service.playSequence([
    {
      mode: 'narrative',
      messageId: 'int_narr',
      narrationText: 'First segment.',
      apiKey: 'fish_test_key',
    },
    {
      mode: 'dialogue',
      messageId: 'int_dlg',
      speaker: 'Draco Malfoy',
      text: 'Second segment.',
      apiKey: 'fish_test_key',
    },
  ]);
  await new Promise((r) => setTimeout(r, 10));
  const reqCountBeforeInterrupt = requests.length;
  service.stop();
  const interruptRes = await interruptPromise;
  assert(
    interruptRes.action === 'cancelled' &&
      requests.length === reqCountBeforeInterrupt &&
      service.getState().sequenceActive === false,
    'Stopping mid-sequence must cancel queued segments cleanly without fetching or overlapping'
  );
  console.log('✓ Test 4: Sequential playback order & zero-overlap interruption verified');

  // 5. Independent enable/disable toggles & provider model compatibility
  updateFishAudioSettings(
    { narrativeTtsEnabled: false, dialogueTtsEnabled: true, model: 'drama-3' },
    storage
  );
  const reqBeforeDisabledNarr = requests.length;
  const disabledNarrRes = await service.playNarration({
    messageId: 'disabled_narr_1',
    narrationText: 'This should not play when narrative TTS is disabled.',
    apiKey: 'fish_test_key',
  });
  assert(
    disabledNarrRes.action === 'disabled' && requests.length === reqBeforeDisabledNarr,
    'Disabling narrativeTtsEnabled must prevent narrative TTS calls'
  );

  // Character dialogue MUST still work when narrative TTS is disabled, using drama-3!
  const dlgWhileNarrOff = await service.togglePlayDialogue({
    messageId: 'dlg_while_narr_off',
    speaker: 'Draco Malfoy',
    text: 'Wait right there.',
    apiKey: 'fish_test_key',
  });
  service.stop();
  assert(
    dlgWhileNarrOff.action === 'playing' &&
      requests[requests.length - 1].model === 'drama-3' &&
      requests[requests.length - 1].reference_id === 'draco_voice_111',
    'Character dialogue must keep working with selected model when narrative TTS is disabled'
  );

  // Flip toggles: narrative ON, dialogue OFF, model s2.1-pro-free
  updateFishAudioSettings(
    { narrativeTtsEnabled: true, dialogueTtsEnabled: false, model: 's2.1-pro-free' },
    storage
  );
  const reqBeforeDisabledDlg = requests.length;
  const disabledDlgRes = await service.togglePlayDialogue({
    messageId: 'disabled_dlg_1',
    speaker: 'Hermione Granger',
    text: 'This dialogue should not play.',
    apiKey: 'fish_test_key',
  });
  assert(
    disabledDlgRes.action === 'disabled' && requests.length === reqBeforeDisabledDlg,
    'Disabling dialogueTtsEnabled must prevent dialogue TTS calls independently'
  );

  for (const modelName of FISH_AUDIO_MODELS) {
    updateFishAudioSettings({ model: modelName }, storage);
    const modelPlay = await service.playNarration({
      messageId: `narr_model_${modelName}`,
      narrationText: `Testing narration with ${modelName}.`,
      apiKey: 'fish_test_key',
    });
    service.stop();
    assert(
      modelPlay.action === 'playing' &&
        requests[requests.length - 1].model === modelName &&
        requests[requests.length - 1].reference_id === 'narrator_voice_dedicated_999',
      `Narrative TTS must work seamlessly with Fish Audio model ${modelName}`
    );
  }
  clearFishAudioSettings(storage);
  console.log('✓ Test 5: Independent narrative/dialogue toggles & all provider models verified');

  // 6. UI, Focus Mode & Workspace Backup integration checks
  const storyEngineSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
    'utf-8'
  );
  const narrationOverlaySrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Stage/StageNarrationOverlay.tsx'),
    'utf-8'
  );
  const settingsModalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Settings/AiSettingsModal.tsx'),
    'utf-8'
  );
  const backupSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/workspaceBackupService.ts'),
    'utf-8'
  );

  assert(
    narrationOverlaySrc.includes('audioControls') &&
      storyEngineSrc.includes('data-testid="narrative-audio-controls"') &&
      storyEngineSrc.includes('handlePlayNarrativeAudio') &&
      storyEngineSrc.includes('handlePlayBeatSequence'),
    'StageNarrationOverlay and StoryEngine must expose narrative TTS & sequence controls'
  );
  assert(
    storyEngineSrc.includes('handleToggleNarrativeTtsEnabled') &&
      storyEngineSrc.includes('fishAudioService.pause()') &&
      storyEngineSrc.includes('fishAudioService.resume()') &&
      storyEngineSrc.includes('Narrator On'),
    'Focus Mode HUD and StoryEngine controls must expose Pause/Resume/Stop and Narrator On/Off'
  );
  assert(
    settingsModalSrc.includes('fish-audio-narrator-voice-input') &&
      settingsModalSrc.includes('fish-audio-narrative-tts-toggle') &&
      settingsModalSrc.includes('fish-audio-dialogue-tts-toggle') &&
      settingsModalSrc.includes('fish-audio-autoplay-narrative-toggle'),
    'AiSettingsModal must include independent Narrator voice and Narrative/Dialogue TTS toggles'
  );
  assert(
    backupSrc.includes('narratorVoiceId') &&
      backupSrc.includes('narrativeTtsEnabled') &&
      backupSrc.includes('dialogueTtsEnabled'),
    'workspaceBackupService must preserve narrator TTS settings during restore/merge'
  );
  console.log('✓ Test 6: UI, Focus Mode, Settings & Backup integration checks verified\n');

  console.log('✅ All Narrative TTS Extension tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test runner failed:', err);
  process.exit(1);
});
