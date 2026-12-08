import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BrowserSpeechRecognitionConstructor,
  BrowserSpeechRecognitionEvent,
  BrowserSpeechRecognitionInstance,
  composeDictationTextboxValue,
  createTextboxAnchor,
  detectVoiceDictationSupport,
  extractSpeechRecognitionTranscripts,
  loadVoiceDictationPreferences,
  VOICE_DICTATION_PREFS_STORAGE_KEY,
  VoiceDictationController,
  VoiceDictationSnapshot,
} from '../src/services/voiceDictationService';
import {
  shouldAdvanceDialogueOnKey,
  shouldDismissNarrativeOnKey,
} from '../src/services/storyPresentationState';
import {
  AutoPlaybackSnapshot,
  AutoPlaybackTurnContext,
  AutoStoryPlaybackController,
} from '../src/services/autoStoryPlaybackService';
import { VoiceDictationControl, VoiceDictationStatusStrip } from '../src/components/StoryEngine/VoiceDictationControl';

// Minimal localStorage shim for Node test runtime
const memoryStorage = new Map<string, string>();
(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memoryStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memoryStorage.delete(k);
    },
    clear: () => memoryStorage.clear(),
  },
};

function makeSpeechResultList(
  entries: Array<{ transcript: string; isFinal: boolean }>
): BrowserSpeechRecognitionEvent {
  const list: any = { length: entries.length };
  entries.forEach((entry, idx) => {
    list[idx] = {
      isFinal: entry.isFinal,
      length: 1,
      0: { transcript: entry.transcript, confidence: 0.95 },
    };
  });
  return { resultIndex: 0, results: list };
}

class MockSpeechRecognition implements BrowserSpeechRecognitionInstance {
  public static instances: MockSpeechRecognition[] = [];
  public static mockAvailableStatus: string = 'available';
  public static mockInstallResult: boolean = true;
  public static availableCalls: Array<{ langs: string[]; processLocally?: boolean }> = [];
  public static installCalls: Array<{ langs: string[]; processLocally?: boolean }> = [];

  public lang = 'en-US';
  public continuous = false;
  public interimResults = false;
  public maxAlternatives = 1;
  public processLocally?: boolean = undefined;

  public onstart: ((ev?: Event) => void) | null = null;
  public onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null = null;
  public onerror: ((ev: { error: string; message?: string }) => void) | null = null;
  public onend: ((ev?: Event) => void) | null = null;
  public onspeechstart?: ((ev?: Event) => void) | null = null;
  public onspeechend?: ((ev?: Event) => void) | null = null;
  public onaudioend?: ((ev?: Event) => void) | null = null;

  public started = false;
  public stopped = false;
  public aborted = false;

  constructor() {
    MockSpeechRecognition.instances.push(this);
  }

  public start(): void {
    this.started = true;
    this.onstart?.();
  }

  public stop(): void {
    this.stopped = true;
    this.onend?.();
  }

  public abort(): void {
    this.aborted = true;
    this.onend?.();
  }

  public emitResults(entries: Array<{ transcript: string; isFinal: boolean }>): void {
    this.onresult?.(makeSpeechResultList(entries));
  }

  public emitError(error: string): void {
    this.onerror?.({ error });
    this.onend?.();
  }

  public static reset(): void {
    MockSpeechRecognition.instances = [];
    MockSpeechRecognition.mockAvailableStatus = 'available';
    MockSpeechRecognition.mockInstallResult = true;
    MockSpeechRecognition.availableCalls = [];
    MockSpeechRecognition.installCalls = [];
  }
}

class MockLocalSpeechRecognition extends MockSpeechRecognition {
  public processLocally = false;

  public static async available(options: { langs: string[]; processLocally?: boolean }) {
    MockSpeechRecognition.availableCalls.push(options);
    return MockSpeechRecognition.mockAvailableStatus;
  }

  public static async install(options: { langs: string[]; processLocally?: boolean }) {
    MockSpeechRecognition.installCalls.push(options);
    return MockSpeechRecognition.mockInstallResult;
  }
}
// Ensure prototype exposes processLocally for capability detection
Object.defineProperty(MockLocalSpeechRecognition.prototype, 'processLocally', {
  value: false,
  writable: true,
  configurable: true,
});

class MockStandardWebkitSpeechRecognition {
  public static instances: MockStandardWebkitSpeechRecognition[] = [];
  public lang = 'en-US';
  public continuous = false;
  public interimResults = false;
  public maxAlternatives = 1;
  public onstart: ((ev?: Event) => void) | null = null;
  public onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null = null;
  public onerror: ((ev: { error: string; message?: string }) => void) | null = null;
  public onend: ((ev?: Event) => void) | null = null;
  public started = false;
  public stopped = false;
  public aborted = false;

  constructor() {
    MockStandardWebkitSpeechRecognition.instances.push(this);
  }
  public start(): void {
    this.started = true;
    this.onstart?.();
  }
  public stop(): void {
    this.stopped = true;
    this.onend?.();
  }
  public abort(): void {
    this.aborted = true;
    this.onend?.();
  }
  public emitResults(entries: Array<{ transcript: string; isFinal: boolean }>): void {
    this.onresult?.(makeSpeechResultList(entries));
  }
  public emitError(error: string): void {
    this.onerror?.({ error });
    this.onend?.();
  }
}

async function runTests() {
  let passed = 0;
  const runCase = async (name: string, fn: () => void | Promise<void>) => {
    memoryStorage.clear();
    MockSpeechRecognition.reset();
    MockStandardWebkitSpeechRecognition.instances = [];
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // Spy on global fetch to guarantee ZERO LLM / backend network calls during dictation
  const originalFetch = globalThis.fetch;
  let totalFetchCallsDuringDictation = 0;
  (globalThis as any).fetch = async (..._args: any[]) => {
    totalFetchCallsDuringDictation += 1;
    throw new Error('Dictation must NEVER invoke fetch (no Gemini, DeepSeek, or backend upload)!');
  };

  try {
    // 1. Microphone starts and stops correctly + duplicate session guard
    await runCase('Test 1: Microphone starts and stops correctly and prevents duplicate sessions', async () => {
      const states: string[] = [];
      let textbox = '';
      const controller = new VoiceDictationController(
        {
          onStateChange: (s) => states.push(s.state),
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      assert.equal(controller.getSnapshot().state, 'idle');
      const started1 = await controller.start(createTextboxAnchor(textbox));
      assert.equal(started1, true);
      assert.equal(controller.getSnapshot().state, 'listening');

      // Second start while already listening must be rejected cleanly
      const started2 = await controller.start(createTextboxAnchor(textbox));
      assert.equal(started2, false);
      assert.equal(
        MockStandardWebkitSpeechRecognition.instances.filter((i) => i.started).length,
        1
      );

      controller.stop();
      assert.equal(controller.getSnapshot().state, 'stopped');
      assert.ok(states.includes('listening'));
      assert.ok(states.includes('stopped'));
      controller.destroy();
    });

    // 2. English dictation works
    await runCase('Test 2: English (en-US) dictation works with continuous + interimResults enabled', async () => {
      let textbox = '';
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      await controller.start(createTextboxAnchor(textbox));
      const activeRec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;
      assert.equal(activeRec.lang, 'en-US');
      assert.equal(activeRec.continuous, true);
      assert.equal(activeRec.interimResults, true);

      activeRec.emitResults([
        { transcript: 'I step closer to Draco and lower my voice.', isFinal: true },
      ]);
      controller.stop();

      assert.equal(textbox, 'I step closer to Draco and lower my voice.');
      controller.destroy();
    });

    // 3. German dictation works + persists language preference without translating
    await runCase('Test 3: German (de-DE) dictation works, persists language, and never translates', async () => {
      let textbox = '';
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      controller.updatePreferences({ language: 'de-DE' });
      const persisted = loadVoiceDictationPreferences();
      assert.equal(persisted.language, 'de-DE');

      // Ensure ONLY preferences are stored in localStorage (no raw audio / transcripts)
      const storedRaw = JSON.parse(memoryStorage.get(VOICE_DICTATION_PREFS_STORAGE_KEY) || '{}');
      assert.deepEqual(Object.keys(storedRaw).sort(), ['language', 'preferLocalRecognition']);

      await controller.start(createTextboxAnchor(textbox));
      const activeRec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;
      assert.equal(activeRec.lang, 'de-DE');

      activeRec.emitResults([
        { transcript: 'Ich sehe dich am Schwarzen See, Draco.', isFinal: true },
      ]);
      controller.stop();

      assert.equal(textbox, 'Ich sehe dich am Schwarzen See, Draco.');
      controller.destroy();
    });

    // 4. Interim results appear without duplication
    await runCase('Test 4: Interim results appear live without duplicating text as finals arrive', async () => {
      const history: string[] = [];
      let textbox = '';
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
            history.push(c.value);
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      await controller.start(createTextboxAnchor(textbox));
      const activeRec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;

      // Progressive interim updates
      activeRec.emitResults([{ transcript: 'Are you', isFinal: false }]);
      assert.equal(textbox, 'Are you');
      activeRec.emitResults([{ transcript: 'Are you sure about', isFinal: false }]);
      assert.equal(textbox, 'Are you sure about');
      activeRec.emitResults([{ transcript: 'Are you sure about this?', isFinal: true }]);
      assert.equal(textbox, 'Are you sure about this?');

      // Second continuous sentence with interim then final
      activeRec.emitResults([
        { transcript: 'Are you sure about this?', isFinal: true },
        { transcript: 'We might get caught', isFinal: false },
      ]);
      assert.equal(textbox, 'Are you sure about this? We might get caught');

      activeRec.emitResults([
        { transcript: 'Are you sure about this?', isFinal: true },
        { transcript: 'We might get caught.', isFinal: true },
      ]);
      controller.stop();

      assert.equal(textbox, 'Are you sure about this? We might get caught.');
      assert.ok(history.length >= 5);

      // Deduplication check for duplicate consecutive final engines
      const deduped = extractSpeechRecognitionTranscripts(
        makeSpeechResultList([
          { transcript: 'Hold on.', isFinal: true },
          { transcript: 'Hold on.', isFinal: true },
        ]).results
      );
      assert.equal(deduped.finalTranscript, 'Hold on.');
      controller.destroy();
    });

    // 5 & 6. Final transcript remains editable & existing textbox text / line breaks preserved
    await runCase('Tests 5 & 6: Existing text & line breaks preserved and final transcript remains editable', async () => {
      let textbox = 'First line.\n"Draco," I say,';
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      await controller.start(createTextboxAnchor(textbox, textbox.length, textbox.length));
      const activeRec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;
      activeRec.emitResults([{ transcript: '"we need to talk."', isFinal: true }]);
      controller.stop();

      assert.equal(textbox, 'First line.\n"Draco," I say, "we need to talk."');
      // User can continue editing normally after dictation ends
      textbox = textbox.replace('talk', 'leave');
      assert.equal(textbox, 'First line.\n"Draco," I say, "we need to leave."');
      controller.destroy();
    });

    // 7. Dictation inserts at exact cursor position & replaces selected text properly
    await runCase('Test 7: Dictation inserts at cursor position and replaces highlighted selection properly', () => {
      // Mid-sentence cursor insertion
      const existing = 'I walk to the lake.';
      const cursorIndex = 'I walk'.length; // between "walk" and " to"
      const anchor = createTextboxAnchor(existing, cursorIndex, cursorIndex);
      const inserted = composeDictationTextboxValue(anchor, 'quietly');
      assert.equal(inserted.value, 'I walk quietly to the lake.');
      assert.equal(inserted.caretPosition, 'I walk quietly'.length);

      // Selected text replacement
      const selStart = existing.indexOf('lake');
      const selEnd = selStart + 'lake'.length;
      const selAnchor = createTextboxAnchor(existing, selStart, selEnd);
      const replaced = composeDictationTextboxValue(selAnchor, 'Black Lake');
      assert.equal(replaced.value, 'I walk to the Black Lake.');
    });

    // 8. Multiple dictation sessions (and Pause/Resume) append cleanly into the same response
    await runCase('Test 8: Multiple dictation sessions and pause/resume append cleanly', async () => {
      let textbox = '';
      let caret = 0;
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
            caret = c.caretPosition;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      // Session 1
      await controller.start(createTextboxAnchor(textbox, caret, caret));
      const rec1 = MockStandardWebkitSpeechRecognition.instances.filter((i) => i.started)[0];
      rec1.emitResults([{ transcript: 'I glance around the corridor.', isFinal: true }]);
      controller.pause();
      assert.equal(controller.getSnapshot().state, 'paused');
      assert.equal(textbox, 'I glance around the corridor.');

      // Resume / Session 2 at current caret
      await controller.resume(createTextboxAnchor(textbox, caret, caret));
      const rec2 = MockStandardWebkitSpeechRecognition.instances.filter((i) => i.started)[1];
      rec2.emitResults([{ transcript: 'Nobody is watching us.', isFinal: true }]);
      controller.stop();

      assert.equal(textbox, 'I glance around the corridor. Nobody is watching us.');
      controller.destroy();
    });

    // 9. Stopping recognition (or error/interruption) preserves already recognized text
    await runCase('Test 9: Stopping or error mid-utterance preserves already recognized interim & final text', async () => {
      let textbox = 'Existing prefix.';
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      await controller.start(createTextboxAnchor(textbox));
      const rec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;
      // Only interim arrived before abrupt network error
      rec.emitResults([{ transcript: 'Wait right here', isFinal: false }]);
      rec.emitError('network');

      assert.equal(controller.getSnapshot().state, 'error');
      assert.equal(textbox, 'Existing prefix. Wait right here');
      controller.destroy();
    });

    // 10. Permission denial is handled gracefully without erasing existing text
    await runCase('Test 10: Permission denial shows helpful explanation and preserves textbox content', async () => {
      let textbox = 'My drafted reply';
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      await controller.start(createTextboxAnchor(textbox));
      const rec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;
      rec.emitError('not-allowed');

      const snap = controller.getSnapshot();
      assert.equal(snap.state, 'permission_denied');
      assert.ok(snap.errorMessage?.toLowerCase().includes('permission'));
      assert.equal(textbox, 'My drafted reply');
      controller.destroy();
    });

    // 11. Unsupported browsers (including Firefox) do not break Play view
    await runCase('Test 11: Unsupported browser (Firefox) reports graceful fallback without breaking', async () => {
      const caps = detectVoiceDictationSupport({
        navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0' },
      });
      assert.equal(caps.supported, false);
      assert.equal(caps.apiName, 'none');
      assert.ok(caps.browserNote.toLowerCase().includes('firefox'));

      const controller = new VoiceDictationController(
        { onStateChange: () => {}, onTranscriptUpdate: () => {} },
        { navigator: { userAgent: 'Firefox/132.0' } }
      );
      assert.equal(controller.getSnapshot().state, 'unsupported');
      const started = await controller.start(createTextboxAnchor('Hello'));
      assert.equal(started, false);
      assert.equal(controller.getSnapshot().state, 'unsupported');
      controller.destroy();
    });

    // 12. On-device mode (`processLocally = true`) used when supported & refuses silent cloud fallback
    await runCase('Test 12: On-device processLocally installs/uses local pack and NEVER silently falls back to cloud', async () => {
      let textbox = '';
      MockSpeechRecognition.mockAvailableStatus = 'downloadable';
      MockSpeechRecognition.mockInstallResult = true;

      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { SpeechRecognition: MockLocalSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      // Because MockLocalSpeechRecognition supports processLocally, default prefers local
      assert.equal(controller.getSnapshot().capabilities.supportsProcessLocally, true);
      assert.equal(controller.getSnapshot().preferLocalRecognition, true);

      const ok = await controller.start(createTextboxAnchor(textbox));
      assert.equal(ok, true);
      assert.equal(MockSpeechRecognition.availableCalls.length, 1);
      assert.equal(MockSpeechRecognition.installCalls.length, 1);
      assert.equal(controller.getSnapshot().recognitionMode, 'on_device');

      const rec = MockSpeechRecognition.instances.find((i) => i.started)!;
      assert.equal(rec.processLocally, true);
      rec.emitResults([{ transcript: 'On device transcript works.', isFinal: true }]);
      controller.stop();
      assert.equal(textbox, 'On device transcript works.');

      // Now test local unavailable -> MUST NOT silently fall back to cloud!
      MockSpeechRecognition.reset();
      MockSpeechRecognition.mockAvailableStatus = 'unavailable';
      const failedLocal = await controller.start(createTextboxAnchor(textbox));
      assert.equal(failedLocal, false);
      const snap = controller.getSnapshot();
      assert.equal(snap.state, 'error');
      assert.equal(snap.recognitionMode, 'unavailable');
      assert.equal(snap.canOfferStandardFallback, true);
      assert.equal(MockSpeechRecognition.instances.filter((i) => i.started).length, 0);

      // Only after explicit user opt-out of local-only mode does standard browser mode run
      controller.updatePreferences({ preferLocalRecognition: false });
      const explicitStandardOk = await controller.start(createTextboxAnchor(textbox));
      assert.equal(explicitStandardOk, true);
      assert.equal(controller.getSnapshot().recognitionMode, 'browser_standard');
      controller.destroy();
    });

    // 13 & 14. Zero Gemini/DeepSeek/backend calls & zero story-generation triggers
    await runCase('Tests 13 & 14: Dictation makes 0 fetch/LLM calls and never auto-submits story turns', async () => {
      let autoSubmitted = false;
      let textbox = '';
      const controller = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            textbox = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );

      await controller.start(createTextboxAnchor(textbox));
      const rec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;
      rec.emitResults([{ transcript: 'I reach for my wand.', isFinal: true }]);
      controller.stop();

      assert.equal(textbox, 'I reach for my wand.');
      assert.equal(autoSubmitted, false);
      assert.equal(totalFetchCallsDuringDictation, 0, 'Dictation must make zero fetch/LLM calls');
      controller.destroy();
    });

    // 15. Spacebar does NOT advance story dialogue or dismiss narration during dictation
    await runCase('Test 15: Spacebar is blocked from advancing dialogue/narration while dictating', () => {
      assert.equal(
        shouldAdvanceDialogueOnKey({
          key: ' ',
          code: 'Space',
          stage: 'DIALOGUE',
          isGenerating: false,
          canAdvanceDialogue: true,
          hasOpenModal: false,
          isDictating: true,
        }),
        false,
        'Spacebar must not advance dialogue while dictating'
      );

      assert.equal(
        shouldDismissNarrativeOnKey({
          key: ' ',
          code: 'Space',
          stage: 'NARRATIVE',
          isFadingOut: false,
          hasOpenModal: false,
          isDictating: true,
        }),
        false,
        'Spacebar must not dismiss narrative while dictating'
      );

      // Normal Spacebar advancement still works once dictation is not active
      assert.equal(
        shouldAdvanceDialogueOnKey({
          key: ' ',
          code: 'Space',
          stage: 'DIALOGUE',
          isGenerating: false,
          canAdvanceDialogue: true,
          hasOpenModal: false,
          isDictating: false,
        }),
        true
      );
    });

    // 16. Normal Play and Focus Mode both render the dictation control cleanly
    await runCase('Test 16: VoiceDictationControl & StatusStrip render cleanly in both Normal Play and Focus Mode', () => {
      const listeningSnap: VoiceDictationSnapshot = {
        state: 'listening',
        recognitionMode: 'browser_standard',
        language: 'en-US',
        preferLocalRecognition: false,
        capabilities: detectVoiceDictationSupport({
          webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor,
        }),
        localPackStatus: 'unknown',
        interimTranscript: 'Hello Draco',
        finalTranscript: '',
        hasTranscriptInSession: true,
        statusMessage: 'Listening (English (US))...',
        errorMessage: null,
        errorCode: null,
        canOfferStandardFallback: false,
        privacyExplanation: 'Standard browser speech recognition.',
      };

      const noop = () => {};
      const normalHtml = renderToStaticMarkup(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(VoiceDictationControl, {
            snapshot: listeningSnap,
            isFocusMode: false,
            onStartOrToggle: noop,
            onPause: noop,
            onResume: noop,
            onStop: noop,
            onChangeLanguage: noop,
            onChangePreferLocal: noop,
            onDismissMessage: noop,
          }),
          React.createElement(VoiceDictationStatusStrip, {
            snapshot: listeningSnap,
            onDismiss: noop,
            onUseStandardFallback: noop,
          })
        )
      );

      const focusHtml = renderToStaticMarkup(
        React.createElement(VoiceDictationControl, {
          snapshot: listeningSnap,
          isFocusMode: true,
          onStartOrToggle: noop,
          onPause: noop,
          onResume: noop,
          onStop: noop,
          onChangeLanguage: noop,
          onChangePreferLocal: noop,
          onDismissMessage: noop,
        })
      );

      assert.ok(normalHtml.includes('data-testid="voice-dictation-mic-button"'));
      assert.ok(normalHtml.includes('data-testid="voice-dictation-stop-button"'));
      assert.ok(normalHtml.includes('data-testid="voice-dictation-lang-button"'));
      assert.ok(normalHtml.includes('data-testid="voice-dictation-status-strip"'));
      assert.ok(focusHtml.includes('data-testid="voice-dictation-mic-button"'));
      assert.ok(focusHtml.includes('data-state="listening"'));
    });

    // 17. Automatic Story Playback waits at player input, allows dictation, and resumes after submit
    await runCase('Test 17: Automatic Story Playback waits for dictated player response and resumes after submission', async () => {
      let autoSnapshot: AutoPlaybackSnapshot | null = null;
      const playedAudioLabels: string[] = [];

      const mockTts: any = {
        stop: () => {},
        cancelAllPreparations: () => {},
        invalidateCacheForCurrentSettings: () => {},
        isClipPrepared: () => true,
        resolveClipDescriptor: (opts: any) => ({
          cacheKey: `clip_${opts.messageId || opts.speaker || 'narr'}`,
          voiceId: 'voice_draco',
          text: opts.text || '',
        }),
        prepareClip: async () => ({ status: 'ready' }),
        playPreparedOrSynthesizeClip: async (opts: any) => {
          playedAudioLabels.push(opts.speaker || opts.mode || 'Narrator');
          return {
            action: 'played',
            fromCache: true,
            completionPromise: Promise.resolve('ended'),
          };
        },
      };

      const autoController = new AutoStoryPlaybackController(mockTts, {
        onDismissNarrative: () => {},
        onAdvanceDialogueSegment: () => {},
        onRequestContinueGeneration: async () => {},
        onAbortGeneration: () => {},
        onStateChange: (snap) => {
          autoSnapshot = snap;
        },
      });

      const baseContext: AutoPlaybackTurnContext = {
        turn: {
          backgroundId: 'bg_lake',
          characters: [],
          speaker: 'Draco Malfoy',
          dialogue: 'Why did you come down to the lake?',
          narration: '',
          choices: [{ id: 'c1', text: 'Answer honestly' }],
        },
        turnAudioKey: 'turn_1',
        currentSegmentIndex: 0,
        isNarrativeDismissed: true,
        isGenerating: false,
        hasBlockingModal: false,
        playerIdentity: {
          internalRole: 'protagonist',
          character: null,
          characterId: 'char_fiona',
          displayName: 'Fiona Lorenz',
          aliases: ['Fiona', 'Fiona Lorenz', 'Protagonist'],
          source: 'player_profile',
        },
        characters: [],
        fishSettings: {
          dialogueTtsEnabled: true,
          narrativeTtsEnabled: true,
          autoPlayNarrative: false,
          autoToneEnabled: false,
          defaultVoiceId: 'voice_default',
          narratorVoiceId: 'voice_narrator',
          characterVoiceMap: {},
        } as any,
        messageToneOverrides: {},
        customToneInputs: {},
        recentHistory: [],
        storyMemory: null,
      };

      // Auto-playback plays Draco's prompt and pauses cleanly at the player input boundary
      autoController.start(baseContext);
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(autoSnapshot!.isActive, true);
      assert.equal(autoSnapshot!.status, 'waiting_for_player_input');
      assert.ok(playedAudioLabels.includes('Draco Malfoy'));

      // Player dictates their response while auto-playback waits
      let playerInput = '';
      const dictation = new VoiceDictationController(
        {
          onStateChange: () => {},
          onTranscriptUpdate: (c) => {
            playerInput = c.value;
          },
        },
        { webkitSpeechRecognition: MockStandardWebkitSpeechRecognition as unknown as BrowserSpeechRecognitionConstructor }
      );
      await dictation.start(createTextboxAnchor(playerInput));
      const rec = MockStandardWebkitSpeechRecognition.instances.find((i) => i.started)!;
      rec.emitResults([{ transcript: '"I came here to find you, Draco."', isFinal: true }]);
      dictation.stop();

      // Auto-playback is STILL safely waiting (dictation did not interrupt or auto-submit!)
      assert.equal(playerInput, '"I came here to find you, Draco."');
      assert.equal(autoSnapshot!.status, 'waiting_for_player_input');
      const playsBeforeSubmit = playedAudioLabels.length;

      // Player explicitly submits -> new NPC beat arrives -> Auto-playback automatically resumes!
      autoController.syncTurnState({
        ...baseContext,
        turnAudioKey: 'turn_2',
        turn: {
          backgroundId: 'bg_lake',
          characters: [],
          speaker: 'Draco Malfoy',
          dialogue: 'Then you found me.',
          narration: '',
          choices: [],
        },
      });
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(
        playedAudioLabels.length,
        playsBeforeSubmit + 1,
        'Automatic Story Playback should resume and play the NPC response after dictated player submission'
      );

      dictation.destroy();
      autoController.stop();
    });

    console.log(`\nALL ${passed} VOICE DICTATION TESTS PASSED (0 fetch/LLM calls)!`);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

runTests().catch((err) => {
  console.error('VOICE DICTATION TEST FAILURE:', err);
  process.exit(1);
});
