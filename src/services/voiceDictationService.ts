/**
 * Browser-Native Voice Dictation Service for NovelCraft Player Dialogue.
 *
 * Strictly isolated from Gemini, DeepSeek, Fish Audio, and all LLM / story-generation APIs:
 * - Uses ONLY the browser's native Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`).
 * - Never sends audio to NovelCraft's backend, Gemini, or DeepSeek.
 * - Never consumes AI tokens or triggers story generation.
 * - Persists ONLY user preferences (selected language & local-recognition preference) in localStorage.
 * - Never persists raw microphone recordings, temporary sessions, or separate transcript histories.
 */

export const VOICE_DICTATION_PREFS_STORAGE_KEY = 'novelcraft_voice_dictation_prefs_v1';

export type VoiceDictationState =
  | 'idle'
  | 'checking_local'
  | 'listening'
  | 'paused'
  | 'processing'
  | 'stopped'
  | 'permission_denied'
  | 'unsupported'
  | 'error';

export type VoiceRecognitionMode =
  | 'on_device'
  | 'browser_standard'
  | 'unavailable';

export type LocalPackAvailabilityStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'unknown';

export interface VoiceDictationLanguageOption {
  code: string;
  label: string;
  shortLabel: string;
}

export const VOICE_DICTATION_LANGUAGES: VoiceDictationLanguageOption[] = [
  { code: 'en-US', label: 'English (US)', shortLabel: 'EN' },
  { code: 'en-GB', label: 'English (UK)', shortLabel: 'EN-UK' },
  { code: 'de-DE', label: 'Deutsch (DE)', shortLabel: 'DE' },
  { code: 'fr-FR', label: 'Français (FR)', shortLabel: 'FR' },
  { code: 'es-ES', label: 'Español (ES)', shortLabel: 'ES' },
  { code: 'ja-JP', label: '日本語 (JP)', shortLabel: 'JA' },
];

export const DEFAULT_VOICE_DICTATION_LANGUAGE = 'en-US';

export interface VoiceDictationPreferences {
  language: string;
  /**
   * When true, explicitly requests on-device recognition (`processLocally = true`)
   * and refuses to silently fall back to cloud/standard browser recognition.
   */
  preferLocalRecognition: boolean;
}

// ---------------------------------------------------------------------------
// Typed Browser Web Speech API Interfaces (including On-Device extensions)
// ---------------------------------------------------------------------------

export interface BrowserSpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence?: number;
}

export interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

export interface BrowserSpeechRecognitionResultList {
  readonly length: number;
  [index: number]: BrowserSpeechRecognitionResult;
}

export interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechRecognitionResultList;
}

export interface BrowserSpeechRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

export interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onstart: ((ev?: Event) => void) | null;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: ((ev?: Event) => void) | null;
  onspeechstart?: ((ev?: Event) => void) | null;
  onspeechend?: ((ev?: Event) => void) | null;
  onaudioend?: ((ev?: Event) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface BrowserSpeechRecognitionConstructor {
  new (): BrowserSpeechRecognitionInstance;
  prototype?: Record<string, unknown>;
  available?: (options: {
    langs: string[];
    processLocally?: boolean;
  }) => Promise<LocalPackAvailabilityStatus | string>;
  install?: (options: {
    langs: string[];
    processLocally?: boolean;
  }) => Promise<boolean | void>;
}

export interface VoiceDictationHostEnvironment {
  SpeechRecognition?: BrowserSpeechRecognitionConstructor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  navigator?: {
    userAgent?: string;
  };
  document?: {
    visibilityState?: string;
    addEventListener?: (type: string, listener: () => void) => void;
    removeEventListener?: (type: string, listener: () => void) => void;
  };
}

export interface VoiceDictationCapabilities {
  supported: boolean;
  apiName: 'SpeechRecognition' | 'webkitSpeechRecognition' | 'none';
  constructor: BrowserSpeechRecognitionConstructor | null;
  supportsProcessLocally: boolean;
  supportsLanguagePackAvailability: boolean;
  supportsLanguagePackInstall: boolean;
  browserNote: string;
}

export interface DictationTextboxAnchor {
  beforeText: string;
  afterText: string;
}

export interface DictationTextboxComposition {
  value: string;
  caretPosition: number;
  insertedText: string;
}

export interface VoiceDictationSnapshot {
  state: VoiceDictationState;
  recognitionMode: VoiceRecognitionMode;
  language: string;
  preferLocalRecognition: boolean;
  capabilities: VoiceDictationCapabilities;
  localPackStatus: LocalPackAvailabilityStatus;
  interimTranscript: string;
  finalTranscript: string;
  hasTranscriptInSession: boolean;
  statusMessage: string;
  errorMessage: string | null;
  errorCode: string | null;
  canOfferStandardFallback: boolean;
  privacyExplanation: string;
}

// ---------------------------------------------------------------------------
// Browser Capability Detection (Inspects Actual Runtime APIs)
// ---------------------------------------------------------------------------

function getDefaultHostEnvironment(): VoiceDictationHostEnvironment {
  if (typeof window === 'undefined') {
    return {};
  }
  const win = window as unknown as VoiceDictationHostEnvironment;
  return {
    SpeechRecognition: win.SpeechRecognition,
    webkitSpeechRecognition: win.webkitSpeechRecognition,
    navigator: typeof navigator !== 'undefined' ? navigator : undefined,
    document: typeof document !== 'undefined' ? document : undefined,
  };
}

export function detectVoiceDictationSupport(
  host: VoiceDictationHostEnvironment = getDefaultHostEnvironment()
): VoiceDictationCapabilities {
  const stdCtor = host.SpeechRecognition;
  const webkitCtor = host.webkitSpeechRecognition;
  const ctor = stdCtor || webkitCtor || null;
  const apiName: VoiceDictationCapabilities['apiName'] = stdCtor
    ? 'SpeechRecognition'
    : webkitCtor
    ? 'webkitSpeechRecognition'
    : 'none';

  if (!ctor) {
    const ua = host.navigator?.userAgent || '';
    const isFirefox = /firefox/i.test(ua);
    return {
      supported: false,
      apiName: 'none',
      constructor: null,
      supportsProcessLocally: false,
      supportsLanguagePackAvailability: false,
      supportsLanguagePackInstall: false,
      browserNote: isFirefox
        ? 'Firefox does not currently support the browser Web Speech API for voice dictation. You can continue typing normally in the dialogue box.'
        : 'This browser does not support native Web Speech API voice dictation. You can continue typing normally in the dialogue box.',
    };
  }

  let supportsProcessLocally = false;
  try {
    if (ctor.prototype && 'processLocally' in ctor.prototype) {
      supportsProcessLocally = true;
    } else {
      const probe = new ctor();
      supportsProcessLocally = 'processLocally' in probe;
      try {
        probe.abort();
      } catch {
        // Ignore probe cleanup errors
      }
    }
  } catch {
    supportsProcessLocally = false;
  }

  const supportsLanguagePackAvailability = typeof ctor.available === 'function';
  const supportsLanguagePackInstall = typeof ctor.install === 'function';

  const browserNote = supportsProcessLocally
    ? 'Native browser Web Speech API detected with on-device (processLocally) support.'
    : `Native browser ${apiName} detected. On-device recognition (processLocally) is not exposed by this browser; standard browser recognition may process audio via the browser vendor's speech service.`;

  return {
    supported: true,
    apiName,
    constructor: ctor,
    supportsProcessLocally,
    supportsLanguagePackAvailability,
    supportsLanguagePackInstall,
    browserNote,
  };
}

// ---------------------------------------------------------------------------
// Preference Persistence (Language & On-Device Preference ONLY)
// ---------------------------------------------------------------------------

export function isSupportedDictationLanguage(code: string): boolean {
  return VOICE_DICTATION_LANGUAGES.some((opt) => opt.code === code);
}

export function getDictationLanguageOption(code: string): VoiceDictationLanguageOption {
  return (
    VOICE_DICTATION_LANGUAGES.find((opt) => opt.code === code) ||
    VOICE_DICTATION_LANGUAGES[0]
  );
}

export function loadVoiceDictationPreferences(
  capabilities?: VoiceDictationCapabilities
): VoiceDictationPreferences {
  const defaultPreferLocal = Boolean(capabilities?.supportsProcessLocally);
  const fallback: VoiceDictationPreferences = {
    language: DEFAULT_VOICE_DICTATION_LANGUAGE,
    preferLocalRecognition: defaultPreferLocal,
  };

  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return fallback;
    }
    const raw = window.localStorage.getItem(VOICE_DICTATION_PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;

    const language =
      typeof parsed.language === 'string' && parsed.language.trim().length >= 2
        ? parsed.language.trim()
        : DEFAULT_VOICE_DICTATION_LANGUAGE;
    const preferLocalRecognition =
      typeof parsed.preferLocalRecognition === 'boolean'
        ? parsed.preferLocalRecognition
        : defaultPreferLocal;

    return { language, preferLocalRecognition };
  } catch {
    return fallback;
  }
}

export function saveVoiceDictationPreferences(
  prefs: VoiceDictationPreferences
): VoiceDictationPreferences {
  const sanitized: VoiceDictationPreferences = {
    language:
      typeof prefs.language === 'string' && prefs.language.trim().length >= 2
        ? prefs.language.trim()
        : DEFAULT_VOICE_DICTATION_LANGUAGE,
    preferLocalRecognition: Boolean(prefs.preferLocalRecognition),
  };

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        VOICE_DICTATION_PREFS_STORAGE_KEY,
        JSON.stringify(sanitized)
      );
    }
  } catch {
    // Ignore storage quota or restricted-environment errors cleanly
  }

  return sanitized;
}

// ---------------------------------------------------------------------------
// Pure Cursor-Safe Transcript Composition (Zero Duplication, Preserves Text)
// ---------------------------------------------------------------------------

const PUNCTUATION_NO_LEADING_SPACE_RE = /^[,.;:!?)\]}]/;
const NO_SPACE_AFTER_BEFORE_RE = /[\s(["'{\n\r]$/;
const NO_SPACE_BEFORE_AFTER_RE = /^[\s,.;:!?)\]}"'\n\r]/;

/**
 * Normalizes spacing within spoken chunks while leaving existing textbox line breaks untouched.
 */
export function normalizeSpokenChunk(text: string): string {
  return text.replace(/[ \t]+/g, ' ').trim();
}

/**
 * Joins finalized speech segments with an optional live interim transcript without duplication.
 */
export function joinFinalAndInterimTranscripts(
  finalText: string,
  interimText: string
): string {
  const cleanFinal = normalizeSpokenChunk(finalText);
  const cleanInterim = normalizeSpokenChunk(interimText);
  if (!cleanFinal) return cleanInterim;
  if (!cleanInterim) return cleanFinal;
  if (PUNCTUATION_NO_LEADING_SPACE_RE.test(cleanInterim)) {
    return `${cleanFinal}${cleanInterim}`;
  }
  return `${cleanFinal} ${cleanInterim}`;
}

/**
 * Extracts deduplicated final and interim transcripts from a Web Speech API SpeechRecognitionResultList.
 * Iterating from index 0 across the full result list prevents duplicate appends across interim updates
 * and continuous multi-sentence dictation.
 */
export function extractSpeechRecognitionTranscripts(
  results: BrowserSpeechRecognitionResultList | null | undefined
): { finalTranscript: string; interimTranscript: string; combinedTranscript: string } {
  if (!results || typeof results.length !== 'number' || results.length === 0) {
    return { finalTranscript: '', interimTranscript: '', combinedTranscript: '' };
  }

  const finalParts: string[] = [];
  const interimParts: string[] = [];

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (!result || result.length === 0) continue;
    const primary = result[0];
    const rawChunk = typeof primary?.transcript === 'string' ? primary.transcript : '';
    const cleaned = normalizeSpokenChunk(rawChunk);
    if (!cleaned) continue;

    if (result.isFinal) {
      // Avoid consecutive exact-duplicate final segments emitted by some mobile/Chromium engines
      if (finalParts.length === 0 || finalParts[finalParts.length - 1] !== cleaned) {
        finalParts.push(cleaned);
      }
    } else {
      interimParts.push(cleaned);
    }
  }

  let finalTranscript = '';
  for (const part of finalParts) {
    if (!finalTranscript) {
      finalTranscript = part;
    } else if (PUNCTUATION_NO_LEADING_SPACE_RE.test(part)) {
      finalTranscript += part;
    } else {
      finalTranscript += ` ${part}`;
    }
  }

  let interimTranscript = '';
  for (const part of interimParts) {
    if (!interimTranscript) {
      interimTranscript = part;
    } else if (PUNCTUATION_NO_LEADING_SPACE_RE.test(part)) {
      interimTranscript += part;
    } else {
      interimTranscript += ` ${part}`;
    }
  }

  const combinedTranscript = joinFinalAndInterimTranscripts(
    finalTranscript,
    interimTranscript
  );

  return { finalTranscript, interimTranscript, combinedTranscript };
}

/**
 * Creates a cursor/selection anchor from the current textbox value and selection range.
 * If the user selected a range (selectionStart < selectionEnd), replacing that selection
 * follows standard text-editing behavior while preserving surrounding text and line breaks.
 */
export function createTextboxAnchor(
  currentValue: string,
  selectionStart?: number | null,
  selectionEnd?: number | null
): DictationTextboxAnchor {
  const safeVal = typeof currentValue === 'string' ? currentValue : '';
  const len = safeVal.length;
  const rawStart =
    typeof selectionStart === 'number' && Number.isFinite(selectionStart)
      ? Math.max(0, Math.min(len, selectionStart))
      : len;
  const rawEnd =
    typeof selectionEnd === 'number' && Number.isFinite(selectionEnd)
      ? Math.max(rawStart, Math.min(len, selectionEnd))
      : rawStart;

  return {
    beforeText: safeVal.slice(0, rawStart),
    afterText: safeVal.slice(rawEnd),
  };
}

/**
 * Composes the full textbox string by inserting spoken text between beforeText and afterText.
 * Preserves existing text, line breaks, and punctuation, and computes the updated caret index.
 */
export function composeDictationTextboxValue(
  anchor: DictationTextboxAnchor,
  spokenText: string
): DictationTextboxComposition {
  const cleanSpoken = normalizeSpokenChunk(spokenText);
  if (!cleanSpoken) {
    return {
      value: `${anchor.beforeText}${anchor.afterText}`,
      caretPosition: anchor.beforeText.length,
      insertedText: '',
    };
  }

  const needsLeadingSpace =
    anchor.beforeText.length > 0 &&
    !NO_SPACE_AFTER_BEFORE_RE.test(anchor.beforeText) &&
    !PUNCTUATION_NO_LEADING_SPACE_RE.test(cleanSpoken);

  const needsTrailingSpace =
    anchor.afterText.length > 0 && !NO_SPACE_BEFORE_AFTER_RE.test(anchor.afterText);

  const insertedWithPadding = `${needsLeadingSpace ? ' ' : ''}${cleanSpoken}${
    needsTrailingSpace ? ' ' : ''
  }`;
  const value = `${anchor.beforeText}${insertedWithPadding}${anchor.afterText}`;
  const caretPosition =
    anchor.beforeText.length + (needsLeadingSpace ? 1 : 0) + cleanSpoken.length;

  return {
    value,
    caretPosition,
    insertedText: cleanSpoken,
  };
}

// ---------------------------------------------------------------------------
// Privacy & Error Copy Helpers
// ---------------------------------------------------------------------------

export function buildPrivacyExplanation(params: {
  capabilities: VoiceDictationCapabilities;
  recognitionMode: VoiceRecognitionMode;
  preferLocalRecognition: boolean;
}): string {
  const { capabilities, recognitionMode, preferLocalRecognition } = params;
  if (!capabilities.supported) {
    return capabilities.browserNote;
  }
  if (recognitionMode === 'on_device') {
    return 'On-device recognition active (processLocally). Audio stays on your device and is never sent to NovelCraft, Gemini, or DeepSeek.';
  }
  if (preferLocalRecognition && !capabilities.supportsProcessLocally) {
    return 'On-device recognition (processLocally) is not supported in this browser. Standard browser recognition is not enabled automatically—switch to Standard Browser Mode only if you accept browser-managed speech processing.';
  }
  return 'Standard browser speech recognition (Web Speech API). Your browser may process audio via its built-in speech service. Audio is never uploaded to NovelCraft, Gemini, or DeepSeek, and no AI tokens are used.';
}

export function mapSpeechRecognitionError(
  errorCode: string,
  languageCode: string
): { state: VoiceDictationState; message: string } {
  const langLabel = getDictationLanguageOption(languageCode).label;
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        state: 'permission_denied',
        message:
          'Microphone permission was denied or blocked by the browser. Allow microphone access in your browser site settings, then click the microphone button again. Your text has been preserved.',
      };
    case 'audio-capture':
      return {
        state: 'error',
        message:
          'No microphone could be accessed (it may be disconnected or already in use by another app). Your text has been preserved.',
      };
    case 'network':
      return {
        state: 'error',
        message:
          'Browser speech recognition encountered a network or service error. Check your connection or try again. Your text has been preserved.',
      };
    case 'language-not-supported':
      return {
        state: 'error',
        message: `Speech recognition for ${langLabel} (${languageCode}) is not supported by this browser. Try selecting another language.`,
      };
    case 'no-speech':
      return {
        state: 'stopped',
        message:
          'No speech was detected before stopping. Click the microphone to try again.',
      };
    case 'aborted':
      return {
        state: 'stopped',
        message: 'Dictation was interrupted. Any recognized text has been preserved.',
      };
    default:
      return {
        state: 'error',
        message: `Speech recognition stopped unexpectedly (${errorCode || 'unknown error'}). Any recognized text has been preserved.`,
      };
  }
}

// ---------------------------------------------------------------------------
// VoiceDictationController — Isolated Client-Side Speech Session Manager
// ---------------------------------------------------------------------------

export interface VoiceDictationControllerCallbacks {
  onStateChange: (snapshot: VoiceDictationSnapshot) => void;
  onTranscriptUpdate: (composition: DictationTextboxComposition) => void;
}

export class VoiceDictationController {
  private host: VoiceDictationHostEnvironment;
  private callbacks: VoiceDictationControllerCallbacks;
  private capabilities: VoiceDictationCapabilities;
  private prefs: VoiceDictationPreferences;
  private recognition: BrowserSpeechRecognitionInstance | null = null;
  private activeAnchor: DictationTextboxAnchor | null = null;

  private state: VoiceDictationState;
  private recognitionMode: VoiceRecognitionMode;
  private localPackStatus: LocalPackAvailabilityStatus = 'unknown';
  private finalTranscript = '';
  private interimTranscript = '';
  private lastCommittedText = '';
  private statusMessage = '';
  private errorMessage: string | null = null;
  private errorCode: string | null = null;
  private canOfferStandardFallback = false;

  private sessionToken = 0;
  private isStarting = false;
  private stopReason: 'none' | 'user_stop' | 'user_pause' | 'external_interrupt' = 'none';
  private stopSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor(
    callbacks: VoiceDictationControllerCallbacks,
    host: VoiceDictationHostEnvironment = getDefaultHostEnvironment(),
    initialPrefs?: VoiceDictationPreferences
  ) {
    this.host = host;
    this.callbacks = callbacks;
    this.capabilities = detectVoiceDictationSupport(host);
    this.prefs = initialPrefs || loadVoiceDictationPreferences(this.capabilities);

    if (!this.capabilities.supported) {
      this.state = 'unsupported';
      this.recognitionMode = 'unavailable';
      this.errorMessage = this.capabilities.browserNote;
      this.errorCode = 'unsupported';
    } else {
      this.state = 'idle';
      this.recognitionMode =
        this.prefs.preferLocalRecognition && this.capabilities.supportsProcessLocally
          ? 'on_device'
          : this.prefs.preferLocalRecognition && !this.capabilities.supportsProcessLocally
          ? 'unavailable'
          : 'browser_standard';
    }

    this.attachVisibilityGuard();
  }

  public getSnapshot(): VoiceDictationSnapshot {
    return {
      state: this.state,
      recognitionMode: this.recognitionMode,
      language: this.prefs.language,
      preferLocalRecognition: this.prefs.preferLocalRecognition,
      capabilities: this.capabilities,
      localPackStatus: this.localPackStatus,
      interimTranscript: this.interimTranscript,
      finalTranscript: this.finalTranscript,
      hasTranscriptInSession: Boolean(
        this.finalTranscript || this.interimTranscript || this.lastCommittedText
      ),
      statusMessage: this.statusMessage,
      errorMessage: this.errorMessage,
      errorCode: this.errorCode,
      canOfferStandardFallback: this.canOfferStandardFallback,
      privacyExplanation: buildPrivacyExplanation({
        capabilities: this.capabilities,
        recognitionMode: this.recognitionMode,
        preferLocalRecognition: this.prefs.preferLocalRecognition,
      }),
    };
  }

  public isActivelyDictating(): boolean {
    return (
      this.state === 'checking_local' ||
      this.state === 'listening' ||
      this.state === 'processing'
    );
  }

  public updatePreferences(
    patch: Partial<VoiceDictationPreferences>
  ): VoiceDictationSnapshot {
    const nextPrefs: VoiceDictationPreferences = {
      language: patch.language ?? this.prefs.language,
      preferLocalRecognition:
        patch.preferLocalRecognition ?? this.prefs.preferLocalRecognition,
    };
    const langChanged = nextPrefs.language !== this.prefs.language;
    const modeChanged =
      nextPrefs.preferLocalRecognition !== this.prefs.preferLocalRecognition;

    this.prefs = saveVoiceDictationPreferences(nextPrefs);

    if (langChanged || modeChanged) {
      this.localPackStatus = 'unknown';
      this.canOfferStandardFallback = false;
      if (this.capabilities.supported) {
        this.recognitionMode =
          this.prefs.preferLocalRecognition && this.capabilities.supportsProcessLocally
            ? 'on_device'
            : this.prefs.preferLocalRecognition && !this.capabilities.supportsProcessLocally
            ? 'unavailable'
            : 'browser_standard';

        // Clear prior local-mode error once user explicitly changes language or switches mode
        if (this.state === 'error' && this.errorCode === 'local_unavailable') {
          this.state = 'idle';
          this.errorMessage = null;
          this.errorCode = null;
        }
      }
      // If currently listening, safely stop the running session so the new language/mode applies cleanly
      if (this.isActivelyDictating()) {
        this.stop();
      }
    }

    this.emitState();
    return this.getSnapshot();
  }

  /**
   * Starts a new dictation session anchored at the user's current cursor/selection in the textbox.
   * Never creates duplicate recognition sessions.
   */
  public async start(anchor: DictationTextboxAnchor): Promise<boolean> {
    if (!this.capabilities.supported || !this.capabilities.constructor) {
      this.state = 'unsupported';
      this.recognitionMode = 'unavailable';
      this.errorCode = 'unsupported';
      this.errorMessage = this.capabilities.browserNote;
      this.emitState();
      return false;
    }

    // Prevent duplicate concurrent sessions
    if (this.isStarting || this.state === 'listening' || this.state === 'checking_local') {
      return false;
    }

    // Clean up any lingering recognition instance before creating a fresh one
    this.cleanupRecognitionInstance();
    this.clearStopSafetyTimer();

    const token = ++this.sessionToken;
    this.isStarting = true;
    this.stopReason = 'none';
    this.activeAnchor = { ...anchor };
    this.finalTranscript = '';
    this.interimTranscript = '';
    this.lastCommittedText = '';
    this.errorMessage = null;
    this.errorCode = null;
    this.canOfferStandardFallback = false;

    const ctor = this.capabilities.constructor;
    let useLocal = false;

    // Strict on-device recognition enforcement: NEVER silently switch from requested local to cloud!
    if (this.prefs.preferLocalRecognition) {
      if (!this.capabilities.supportsProcessLocally) {
        this.isStarting = false;
        this.state = 'error';
        this.recognitionMode = 'unavailable';
        this.errorCode = 'local_unavailable';
        this.canOfferStandardFallback = true;
        this.errorMessage =
          'On-device speech recognition (processLocally) is not supported in this browser. NovelCraft did not fall back to external speech processing. Switch to Standard Browser Mode in dictation settings if you want to use browser-managed recognition.';
        this.emitState();
        return false;
      }

      if (typeof ctor.available === 'function') {
        this.state = 'checking_local';
        this.statusMessage = `Checking on-device language pack for ${getDictationLanguageOption(this.prefs.language).label}...`;
        this.emitState();

        try {
          const rawStatus = await ctor.available({
            langs: [this.prefs.language],
            processLocally: true,
          });
          if (token !== this.sessionToken) {
            this.isStarting = false;
            return false;
          }

          const status = (typeof rawStatus === 'string'
            ? rawStatus
            : 'unknown') as LocalPackAvailabilityStatus;
          this.localPackStatus = status;

          if (status === 'downloadable' && typeof ctor.install === 'function') {
            this.statusMessage = `Installing on-device language pack for ${getDictationLanguageOption(this.prefs.language).label}...`;
            this.emitState();
            const installed = await ctor.install({
              langs: [this.prefs.language],
              processLocally: true,
            });
            if (token !== this.sessionToken) {
              this.isStarting = false;
              return false;
            }
            if (installed === false) {
              this.isStarting = false;
              this.state = 'error';
              this.recognitionMode = 'unavailable';
              this.localPackStatus = 'unavailable';
              this.errorCode = 'local_pack_install_failed';
              this.canOfferStandardFallback = true;
              this.errorMessage = `Failed to install the on-device language pack for ${getDictationLanguageOption(this.prefs.language).label}. NovelCraft will not silently switch to cloud speech recognition.`;
              this.emitState();
              return false;
            }
            this.localPackStatus = 'available';
          } else if (status === 'unavailable') {
            this.isStarting = false;
            this.state = 'error';
            this.recognitionMode = 'unavailable';
            this.errorCode = 'local_unavailable';
            this.canOfferStandardFallback = true;
            this.errorMessage = `On-device speech recognition is unavailable for ${getDictationLanguageOption(this.prefs.language).label} in this browser. NovelCraft did not switch to external recognition automatically.`;
            this.emitState();
            return false;
          }
        } catch (err: any) {
          if (token !== this.sessionToken) {
            this.isStarting = false;
            return false;
          }
          this.isStarting = false;
          this.state = 'error';
          this.recognitionMode = 'unavailable';
          this.localPackStatus = 'unavailable';
          this.errorCode = 'local_pack_error';
          this.canOfferStandardFallback = true;
          this.errorMessage = `Could not prepare the on-device language pack (${err?.message || 'installation error'}). NovelCraft did not switch to external recognition automatically.`;
          this.emitState();
          return false;
        }
      }

      useLocal = true;
    }

    try {
      const rec = new ctor();
      rec.lang = this.prefs.language;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      if (this.capabilities.supportsProcessLocally) {
        rec.processLocally = useLocal;
      }

      this.recognitionMode = useLocal ? 'on_device' : 'browser_standard';
      this.recognition = rec;

      rec.onstart = () => {
        if (token !== this.sessionToken) return;
        this.isStarting = false;
        this.state = 'listening';
        this.statusMessage = useLocal
          ? `Listening on-device (${getDictationLanguageOption(this.prefs.language).label})...`
          : `Listening (${getDictationLanguageOption(this.prefs.language).label})...`;
        this.errorMessage = null;
        this.errorCode = null;
        this.emitState();
      };

      rec.onresult = (event: BrowserSpeechRecognitionEvent) => {
        if (token !== this.sessionToken || !this.activeAnchor) return;
        const extracted = extractSpeechRecognitionTranscripts(event.results);
        this.finalTranscript = extracted.finalTranscript;
        this.interimTranscript = extracted.interimTranscript;

        if (extracted.combinedTranscript) {
          this.lastCommittedText = extracted.combinedTranscript;
          const composed = composeDictationTextboxValue(
            this.activeAnchor,
            extracted.combinedTranscript
          );
          this.callbacks.onTranscriptUpdate(composed);
        }
        this.emitState();
      };

      rec.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
        if (token !== this.sessionToken) return;
        this.isStarting = false;
        this.clearStopSafetyTimer();

        // Preserve any already recognized transcript on error
        this.commitPreservedTranscriptIfNeeded();

        const code = event?.error || 'unknown';
        // If user intentionally paused or stopped, don't overwrite with an 'aborted' error
        if (code === 'aborted' && (this.stopReason === 'user_stop' || this.stopReason === 'user_pause')) {
          return;
        }

        const mapped = mapSpeechRecognitionError(code, this.prefs.language);
        this.state = mapped.state;
        this.errorCode = code;
        this.errorMessage = mapped.message;
        this.statusMessage = '';
        this.interimTranscript = '';
        this.emitState();
      };

      rec.onend = () => {
        if (token !== this.sessionToken) return;
        this.isStarting = false;
        this.clearStopSafetyTimer();
        this.cleanupRecognitionInstance();

        // Commit any remaining finalized/interim text so nothing is lost on stop or natural end
        const hadAnyText = this.commitPreservedTranscriptIfNeeded();
        this.interimTranscript = '';

        if (this.state === 'permission_denied' || this.state === 'error' || this.state === 'unsupported') {
          this.emitState();
          return;
        }

        if (this.stopReason === 'user_pause') {
          this.state = 'paused';
          this.statusMessage = 'Dictation paused. Click Resume to continue at your cursor.';
        } else {
          this.state = 'stopped';
          this.statusMessage = hadAnyText
            ? 'Dictation finished. Review or edit your text before submitting.'
            : 'No speech detected. Click the microphone to try again.';
        }
        this.stopReason = 'none';
        this.emitState();
      };

      // Optimistically show listening/starting state and invoke native browser start()
      rec.start();
      return true;
    } catch (err: any) {
      if (token !== this.sessionToken) return false;
      this.isStarting = false;
      this.cleanupRecognitionInstance();
      this.state = 'error';
      this.errorCode = 'start_failed';
      this.errorMessage = `Unable to start speech recognition (${err?.message || 'microphone unavailable'}). Your text has been preserved.`;
      this.emitState();
      return false;
    }
  }

  /**
   * Stops the active recording cleanly, waits briefly for final results, and preserves all recognized text.
   */
  public stop(): void {
    if (!this.recognition && !this.isStarting) {
      if (this.state === 'paused') {
        this.state = 'stopped';
        this.statusMessage = 'Dictation stopped.';
        this.emitState();
      }
      return;
    }

    this.stopReason = 'user_stop';
    if (this.state === 'checking_local') {
      this.sessionToken += 1;
      this.isStarting = false;
      this.state = 'stopped';
      this.statusMessage = 'Dictation stopped.';
      this.emitState();
      return;
    }

    this.state = 'processing';
    this.statusMessage = 'Finalizing transcript...';
    this.emitState();

    try {
      this.recognition?.stop();
    } catch {
      this.finalizeStopImmediately('stopped');
      return;
    }

    // Safety fallback in case a browser engine fails to emit onend after stop()
    const capturedToken = this.sessionToken;
    this.clearStopSafetyTimer();
    this.stopSafetyTimer = setTimeout(() => {
      if (capturedToken === this.sessionToken && this.state === 'processing') {
        this.finalizeStopImmediately('stopped');
      }
    }, 1200);
  }

  /**
   * Pauses continuous dictation while preserving all recognized text so the user can resume cleanly.
   */
  public pause(): void {
    if (!this.recognition || (this.state !== 'listening' && this.state !== 'processing')) {
      return;
    }
    this.stopReason = 'user_pause';
    this.state = 'processing';
    this.statusMessage = 'Pausing dictation...';
    this.emitState();

    try {
      this.recognition.stop();
    } catch {
      this.finalizeStopImmediately('paused');
      return;
    }

    const capturedToken = this.sessionToken;
    this.clearStopSafetyTimer();
    this.stopSafetyTimer = setTimeout(() => {
      if (capturedToken === this.sessionToken && this.state === 'processing') {
        this.finalizeStopImmediately('paused');
      }
    }, 1000);
  }

  /**
   * Resumes from a paused state at the user's current cursor/selection position.
   */
  public async resume(anchor: DictationTextboxAnchor): Promise<boolean> {
    return this.start(anchor);
  }

  /**
   * Immediately halts microphone capture (used on book/scene change, close, or unmount)
   * while still preserving any text already inserted into the textbox.
   */
  public interruptSafely(reasonMessage?: string): void {
    const wasActive = this.isActivelyDictating() || this.state === 'paused';
    this.commitPreservedTranscriptIfNeeded();
    this.stopReason = 'external_interrupt';
    this.sessionToken += 1;
    this.isStarting = false;
    this.clearStopSafetyTimer();

    if (this.recognition) {
      const rec = this.recognition;
      this.cleanupRecognitionInstance();
      try {
        rec.abort();
      } catch {
        // Ignore abort cleanup errors
      }
    }

    this.interimTranscript = '';
    if (wasActive) {
      this.state = 'stopped';
      this.statusMessage = reasonMessage || 'Microphone stopped safely.';
      this.emitState();
    }
  }

  public clearError(): void {
    if (this.state === 'error' || this.state === 'permission_denied' || this.state === 'stopped') {
      this.state = this.capabilities.supported ? 'idle' : 'unsupported';
      this.errorMessage = this.capabilities.supported ? null : this.capabilities.browserNote;
      this.errorCode = this.capabilities.supported ? null : 'unsupported';
      this.statusMessage = '';
      this.canOfferStandardFallback = false;
      this.emitState();
    }
  }

  public destroy(): void {
    this.interruptSafely();
    this.detachVisibilityGuard();
  }

  private commitPreservedTranscriptIfNeeded(): boolean {
    if (!this.activeAnchor) return false;
    const textToPreserve = joinFinalAndInterimTranscripts(
      this.finalTranscript,
      this.interimTranscript
    ) || this.lastCommittedText;

    if (!textToPreserve) return false;

    const composed = composeDictationTextboxValue(this.activeAnchor, textToPreserve);
    this.callbacks.onTranscriptUpdate(composed);
    this.finalTranscript = textToPreserve;
    this.lastCommittedText = textToPreserve;
    return true;
  }

  private finalizeStopImmediately(targetState: 'stopped' | 'paused'): void {
    this.clearStopSafetyTimer();
    this.isStarting = false;
    const rec = this.recognition;
    this.cleanupRecognitionInstance();
    if (rec) {
      try {
        rec.abort();
      } catch {
        // Ignore
      }
    }
    const hadText = this.commitPreservedTranscriptIfNeeded();
    this.interimTranscript = '';
    this.state = targetState;
    this.statusMessage =
      targetState === 'paused'
        ? 'Dictation paused. Click Resume to continue at your cursor.'
        : hadText
        ? 'Dictation finished. Review or edit your text before submitting.'
        : 'Dictation stopped.';
    this.stopReason = 'none';
    this.emitState();
  }

  private cleanupRecognitionInstance(): void {
    if (!this.recognition) return;
    this.recognition.onstart = null;
    this.recognition.onresult = null;
    this.recognition.onerror = null;
    this.recognition.onend = null;
    this.recognition.onspeechstart = null;
    this.recognition.onspeechend = null;
    this.recognition.onaudioend = null;
    this.recognition = null;
  }

  private clearStopSafetyTimer(): void {
    if (this.stopSafetyTimer !== null) {
      clearTimeout(this.stopSafetyTimer);
      this.stopSafetyTimer = null;
    }
  }

  private attachVisibilityGuard(): void {
    const doc = this.host.document;
    if (!doc || typeof doc.addEventListener !== 'function') return;
    this.visibilityListener = () => {
      if (doc.visibilityState === 'hidden' && this.isActivelyDictating()) {
        this.interruptSafely(
          'Microphone stopped because the browser tab lost focus. Your recognized text has been preserved.'
        );
      }
    };
    doc.addEventListener('visibilitychange', this.visibilityListener);
  }

  private detachVisibilityGuard(): void {
    const doc = this.host.document;
    if (!doc || !this.visibilityListener || typeof doc.removeEventListener !== 'function') {
      return;
    }
    doc.removeEventListener('visibilitychange', this.visibilityListener);
    this.visibilityListener = null;
  }

  private emitState(): void {
    this.callbacks.onStateChange(this.getSnapshot());
  }
}
