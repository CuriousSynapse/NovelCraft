import {
  DEFAULT_FISH_AUDIO_MODEL,
  DRAMA_3_FISH_AUDIO_MODEL,
  S3_PRO_FISH_AUDIO_MODEL,
  FishAudioModel,
  FishAudioStandardModel,
  FishAudioStoredSettings,
  StorageLike,
  isPlaceholderVoiceId,
  isValidFishAudioModel,
  loadFishAudioSettings,
  lookupRegisteredCharacterVoice,
  resolveCharacterTtsRouting,
  resolveCharacterVoiceId,
  resolveNarratorVoiceId,
  resolveStandardFishAudioModel,
} from '../config/characterVoices';
import {
  BookVoiceRoutingConfig,
  CharacterAsset,
  CharacterVoiceModelTier,
  CharacterVoicePerformanceMode,
} from '../types/vn';
import { resolveCharacterAsset } from './assetMatcher';
import {
  PreviousTtsToneContext,
  RecentDialogueTurnContext,
  TtsDeliveryPlan,
  TtsManualToneSelection,
  TtsSpeechStep,
  TtsToneResolution,
  prepareFishAudioDialogue,
  prepareFishAudioNarration,
  stripMarkdownForNarrationTts,
  stripStageDirectionsForTts,
} from './ttsEmotionService';
import {
  Drama3PerformanceDiagnosticRecord,
  Drama3PerformancePlan,
  Drama3PerformanceSegment,
  Drama3SegmentDiagnostic,
  planDrama3Performance,
} from './drama3PerformancePlanner';
import {
  TtsUsageMeasurementSource,
  TtsUsageTracker,
  estimateFishAudioCostUsd,
  measureUtf8Bytes,
  ttsUsageTracker,
} from './ttsUsageService';

export { stripStageDirectionsForTts, stripMarkdownForNarrationTts };
export type {
  Drama3PerformanceDiagnosticRecord,
  Drama3PerformancePlan,
  Drama3PerformanceSegment,
  Drama3SegmentDiagnostic,
  PreviousTtsToneContext,
  RecentDialogueTurnContext,
  TtsDeliveryPlan,
  TtsManualToneSelection,
  TtsSpeechStep,
  TtsToneResolution,
};

export const FISH_AUDIO_TTS_ENDPOINT = 'https://api.fish.audio/v1/tts';
export const FISH_AUDIO_MODEL: FishAudioModel = DEFAULT_FISH_AUDIO_MODEL;
export const FISH_AUDIO_PROXY_ENDPOINT = '/api/tts/fish-audio';
export const FISH_AUDIO_STATUS_ENDPOINT = '/api/tts/status';

export const FISH_AUDIO_CREDIT_OR_KEY_ERROR =
  'Not enough Fish Audio API credits (or invalid API key). Please check your Fish Audio balance or update your API key.';

export const FISH_AUDIO_NETWORK_ERROR =
  'Unable to reach Fish Audio TTS service due to a network or CORS issue. Please check your connection and try again.';

export type FishAudioSegmentMode = 'dialogue' | 'narrative';

export interface FishAudioPlaybackState {
  loadingMessageId: string | null;
  playingMessageId: string | null;
  pausedMessageId: string | null;
  activeMode: FishAudioSegmentMode | null;
  sequenceActive: boolean;
  sequenceIndex: number;
  sequenceLength: number;
  /** Zero-based segment index of an active multi-segment performance (null when idle) */
  activePerformanceSegmentIndex?: number | null;
  /** Total speech segments in the active performance (0 when idle) */
  activePerformanceSegmentCount?: number;
}

export class FishAudioTtsError extends Error {
  status?: number;
  isAuthOrCreditError: boolean;
  isNetworkError: boolean;
  model?: FishAudioModel;
  isPremiumModelFailure: boolean;
  characterId?: string;
  speaker?: string;
  fallbackAttempted: boolean;
  reportedBilledBytes?: number;

  constructor(
    message: string,
    options?: {
      status?: number;
      isAuthOrCreditError?: boolean;
      isNetworkError?: boolean;
      model?: FishAudioModel;
      isPremiumModelFailure?: boolean;
      characterId?: string;
      speaker?: string;
      fallbackAttempted?: boolean;
      reportedBilledBytes?: number;
    }
  ) {
    super(message);
    this.name = 'FishAudioTtsError';
    this.status = options?.status;
    this.isAuthOrCreditError = Boolean(options?.isAuthOrCreditError);
    this.isNetworkError = Boolean(options?.isNetworkError);
    this.model = options?.model;
    this.isPremiumModelFailure = Boolean(
      options?.isPremiumModelFailure ?? options?.model === DRAMA_3_FISH_AUDIO_MODEL
    );
    this.characterId = options?.characterId;
    this.speaker = options?.speaker;
    this.fallbackAttempted = Boolean(options?.fallbackAttempted);
    this.reportedBilledBytes = options?.reportedBilledBytes;
  }
}

/**
 * Builds the canonical Fish Audio REST headers & JSON payload for POST https://api.fish.audio/v1/tts
 */
export function buildFishAudioHeaders(
  apiKey: string,
  model: FishAudioModel = DEFAULT_FISH_AUDIO_MODEL
): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey.trim()}`,
    'Content-Type': 'application/json',
    model: isValidFishAudioModel(model) ? model : DEFAULT_FISH_AUDIO_MODEL,
  };
}

export interface FishAudioS3ProRequestOptions {
  /** S3 Pro context-aware text normalization (default true for natural conversational speech) */
  normalize?: boolean;
  /** S3 Pro structured prosody controls (speed: 0.5-2.0, volume: -20..20 dB, normalize_loudness) */
  prosody?: {
    speed?: number;
    volume?: number;
    normalize_loudness?: boolean;
  };
  /** S3 Pro sampling temperature (0.1-1.0) */
  temperature?: number;
  /** S3 Pro nucleus sampling top_p (0.1-1.0) */
  top_p?: number;
  /** Latency preference ('normal' | 'balanced') */
  latency?: 'normal' | 'balanced';
}

export function buildFishAudioRequestBody(params: {
  text: string;
  referenceId: string;
  format?: 'mp3' | 'wav' | 'opus';
  model?: FishAudioModel;
  s3ProOptions?: FishAudioS3ProRequestOptions;
}): Record<string, unknown> & { text: string; reference_id: string; format: string } {
  const body: Record<string, unknown> & { text: string; reference_id: string; format: string } = {
    text: params.text,
    reference_id: params.referenceId,
    format: params.format || 'mp3',
  };

  // Attach verified S3 Pro structured API parameters ONLY when targeting s3-pro
  if (params.model === S3_PRO_FISH_AUDIO_MODEL && params.s3ProOptions) {
    const opts = params.s3ProOptions;
    if (typeof opts.normalize === 'boolean') {
      body.normalize = opts.normalize;
    }
    if (typeof opts.temperature === 'number' && Number.isFinite(opts.temperature)) {
      body.temperature = opts.temperature;
    }
    if (typeof opts.top_p === 'number' && Number.isFinite(opts.top_p)) {
      body.top_p = opts.top_p;
    }
    if (opts.latency === 'normal' || opts.latency === 'balanced') {
      body.latency = opts.latency;
    }
    if (opts.prosody && typeof opts.prosody === 'object') {
      const cleanProsody: Record<string, unknown> = {};
      if (typeof opts.prosody.speed === 'number' && Number.isFinite(opts.prosody.speed)) {
        cleanProsody.speed = opts.prosody.speed;
      }
      if (typeof opts.prosody.volume === 'number' && Number.isFinite(opts.prosody.volume)) {
        cleanProsody.volume = opts.prosody.volume;
      }
      if (typeof opts.prosody.normalize_loudness === 'boolean') {
        cleanProsody.normalize_loudness = opts.prosody.normalize_loudness;
      }
      if (Object.keys(cleanProsody).length > 0) {
        body.prosody = cleanProsody;
      }
    }
  }

  return body;
}

export function serializeS3ProOptionsForFingerprint(
  model: FishAudioModel,
  opts?: FishAudioS3ProRequestOptions
): string {
  if (model !== S3_PRO_FISH_AUDIO_MODEL || !opts) return '';
  const parts: string[] = [];
  if (typeof opts.normalize === 'boolean') parts.push(`norm:${opts.normalize ? 1 : 0}`);
  if (typeof opts.temperature === 'number' && Number.isFinite(opts.temperature)) {
    parts.push(`temp:${opts.temperature}`);
  }
  if (typeof opts.top_p === 'number' && Number.isFinite(opts.top_p)) {
    parts.push(`topp:${opts.top_p}`);
  }
  if (opts.latency) parts.push(`lat:${opts.latency}`);
  if (opts.prosody) {
    if (typeof opts.prosody.speed === 'number') parts.push(`spd:${opts.prosody.speed}`);
    if (typeof opts.prosody.volume === 'number') parts.push(`vol:${opts.prosody.volume}`);
    if (typeof opts.prosody.normalize_loudness === 'boolean') {
      parts.push(`loud:${opts.prosody.normalize_loudness ? 1 : 0}`);
    }
  }
  return parts.join(';');
}

export function isAuthOrBalanceStatus(status?: number): boolean {
  return status === 401 || status === 402 || status === 429;
}

export interface AudioPlayerLike {
  play: () => Promise<void> | void;
  pause: () => void;
  currentTime: number;
  src: string;
  paused?: boolean;
  onended: ((...args: any[]) => any) | null;
  onerror: ((...args: any[]) => any) | null;
}

export const MAX_AUDIO_CACHE_ENTRIES = 36;
export const DEFAULT_TTS_REQUEST_TIMEOUT_MS = 25_000;

export interface ResolvedClipDescriptor {
  messageId: string;
  mode: FishAudioSegmentMode;
  speaker?: string;
  characterId?: string | null;
  bookId?: string | null;
  voiceId: string;
  model: FishAudioModel;
  standardModel: FishAudioStandardModel;
  routingTier: CharacterVoiceModelTier;
  performanceMode?: CharacterVoicePerformanceMode;
  voiceDisabled: boolean;
  allowFallbackToStandard: boolean;
  format: 'mp3' | 'wav' | 'opus';
  cleanSpokenText: string;
  ttsDirectedText: string;
  fingerprint: string;
  resolution: TtsToneResolution;
  deliveryPlan?: TtsDeliveryPlan;
  hasPlayableAudio: boolean;
  autoToneEnabled: boolean;
  inlineVocalCuesEnabled: boolean;
  hasManualToneOverride: boolean;
  enabled: boolean;
  isPlayerDialogue: boolean;
  hasRegisteredVoice: boolean;
  voiceUnavailableReason:
    | 'missing_voice'
    | 'voice_disabled'
    | 'dialogue_tts_disabled'
    | 'narrative_tts_disabled'
    | 'empty_text'
    | null;
}

export interface PrepareClipResult {
  status:
    | 'ready'
    | 'disabled'
    | 'missing_voice'
    | 'empty'
    | 'skipped_player_boundary'
    | 'aborted';
  fromCache: boolean;
  fingerprint?: string;
  voiceId?: string;
  model?: FishAudioModel;
  actualModel?: FishAudioModel;
  performanceMode?: CharacterVoicePerformanceMode;
  fallbackUsed?: boolean;
  voiceDisabled?: boolean;
  unavailableReason?: ResolvedClipDescriptor['voiceUnavailableReason'];
  resolution?: TtsToneResolution;
}

export interface PlayPreparedClipResult {
  action:
    | 'playing'
    | 'stopped'
    | 'disabled'
    | 'missing_voice'
    | 'voice_disabled'
    | 'skipped_player_boundary';
  fromCache: boolean;
  unavailableReason?: ResolvedClipDescriptor['voiceUnavailableReason'];
  actualModel?: FishAudioModel;
  performanceMode?: CharacterVoicePerformanceMode;
  fallbackUsed?: boolean;
  appliedTone?: TtsToneResolution;
  deliveryPlan?: TtsDeliveryPlan;
  completionPromise?: Promise<ClipCompletionOutcome>;
}

export interface VoiceComparisonSampleOptions {
  voiceId: string;
  text: string;
  model: FishAudioModel;
  performanceMode: CharacterVoicePerformanceMode;
  speaker?: string;
  characterId?: string | null;
  character?: CharacterAsset | null;
  bookId?: string | null;
  narrationText?: string;
  aiEmotion?: string | null;
  aiVocalDelivery?: string | null;
  apiKey?: string;
  format?: 'mp3' | 'wav' | 'opus';
  autoToneEnabled?: boolean;
  inlineVocalCuesEnabled?: boolean;
  s3ProOptions?: FishAudioS3ProRequestOptions;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface VoiceComparisonSampleResult {
  status: 'ok';
  model: FishAudioModel;
  performanceMode: CharacterVoicePerformanceMode;
  voiceId: string;
  cleanSpokenText: string;
  sentText: string;
  appliedTag: string | null;
  segmentCount: number;
  fromCache: boolean;
  audioBlob: Blob;
  inputUtf8Bytes: number;
  reportedBilledBytes?: number;
  usageSource: TtsUsageMeasurementSource;
  estimatedCostUsd: number;
  durationMs: number;
  resolution: TtsToneResolution;
}

export function buildAudioClipFingerprint(params: {
  mode: FishAudioSegmentMode;
  model: FishAudioModel;
  voiceId: string;
  ttsDirectedText: string;
  format?: 'mp3' | 'wav' | 'opus';
  performanceMode?: CharacterVoicePerformanceMode;
  autoToneEnabled?: boolean;
  inlineVocalCuesEnabled?: boolean;
  toneKey?: string;
  emotion?: string;
  delivery?: string | null;
  s3ProOptions?: FishAudioS3ProRequestOptions;
}): string {
  const format = params.format || 'mp3';
  const effectivePerformanceMode =
    params.performanceMode ||
    (params.mode === 'dialogue'
      ? params.model === S3_PRO_FISH_AUDIO_MODEL
        ? 'natural'
        : 'minimal_direction'
      : undefined);
  const s3Sig = serializeS3ProOptionsForFingerprint(params.model, params.s3ProOptions);
  const settingsSig = [
    format,
    effectivePerformanceMode ? `pm:${effectivePerformanceMode}` : '',
    typeof params.autoToneEnabled === 'boolean' ? `auto:${params.autoToneEnabled ? 1 : 0}` : '',
    typeof params.inlineVocalCuesEnabled === 'boolean'
      ? `cues:${params.inlineVocalCuesEnabled ? 1 : 0}`
      : '',
    params.toneKey ? `tone:${params.toneKey}` : '',
    params.emotion ? `emo:${params.emotion}` : '',
    params.delivery && params.delivery !== 'natural' ? `del:${params.delivery}` : '',
    s3Sig ? `s3:${s3Sig}` : '',
  ]
    .filter(Boolean)
    .join(',');
  return `${params.mode}|${params.model}|${params.voiceId}|${settingsSig}|${params.ttsDirectedText}`;
}

interface CacheEntry {
  mode: FishAudioSegmentMode;
  blob: Blob;
  voiceId: string;
  model: FishAudioModel;
  performanceMode?: CharacterVoicePerformanceMode;
  format: 'mp3' | 'wav' | 'opus';
  text: string;
  speaker?: string;
  characterId?: string | null;
  bookId?: string | null;
  fingerprint: string;
  resolution?: TtsToneResolution;
  autoToneEnabled?: boolean;
  inlineVocalCuesEnabled?: boolean;
  hasManualToneOverride?: boolean;
  reportedBilledBytes?: number;
  usageSource?: TtsUsageMeasurementSource;
  cachedAt: number;
}

export interface FishAudioServiceDeps {
  fetchFn?: typeof fetch;
  endpoint?: string;
  createAudio?: (src: string) => AudioPlayerLike;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  storage?: StorageLike | null;
  loadSettings?: () => FishAudioStoredSettings;
  usageTracker?: TtsUsageTracker;
  /** Optional multiplier for `[pause]` / `[long pause]` durations (defaults to 1.0 real milliseconds) */
  pauseDurationScale?: number;
}

export interface PlayDialogueOptions {
  messageId: string;
  speaker?: string;
  characterId?: string | null;
  text: string;
  apiKey?: string;
  model?: FishAudioModel;
  format?: 'mp3' | 'wav' | 'opus';
  bookId?: string | null;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  tierOverride?: CharacterVoiceModelTier;
  performanceModeOverride?: CharacterVoicePerformanceMode;
  allowFallbackToStandard?: boolean;
  s3ProOptions?: FishAudioS3ProRequestOptions;
  voiceIdOverride?: string;
  defaultVoiceIdOverride?: string;
  customVoiceMap?: Record<string, string>;
  // Optional emotional delivery context (never mutates visible dialogue or history)
  narrationText?: string;
  character?: CharacterAsset | null;
  allCharacters?: CharacterAsset[];
  isProtagonist?: boolean;
  aiEmotion?: string | null;
  aiExpression?: string | null;
  aiVocalDelivery?: string | null;
  recentHistory?: RecentDialogueTurnContext[];
  previousTtsTone?: PreviousTtsToneContext | null;
  relationshipHints?: string[];
  autoToneEnabled?: boolean;
  inlineVocalCuesEnabled?: boolean;
  toneOverride?: TtsManualToneSelection | null;
  forcePlay?: boolean;
}

export interface PlayNarrationOptions {
  messageId: string;
  narrationText: string;
  apiKey?: string;
  model?: FishAudioModel;
  format?: 'mp3' | 'wav' | 'opus';
  bookId?: string | null;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  narratorVoiceIdOverride?: string;
  defaultVoiceIdOverride?: string;
  autoToneEnabled?: boolean;
  toneOverride?: TtsManualToneSelection | null;
  forcePlay?: boolean;
}

export type FishAudioSequenceItem =
  | ({ mode: 'narrative' } & PlayNarrationOptions)
  | ({ mode: 'dialogue' } & PlayDialogueOptions);

type ClipCompletionOutcome = 'ended' | 'cancelled' | 'error';

export class FishAudioService {
  private audioCache = new Map<string, CacheEntry>();
  private messageIdToFingerprint = new Map<string, string>();
  private failedFingerprints = new Set<string>();
  private inFlightSyntheses = new Map<
    string,
    {
      promise: Promise<CacheEntry>;
      controller: AbortController;
      refCount: number;
    }
  >();
  private activePlaybackAbortController: AbortController | null = null;
  private activeAudio: AudioPlayerLike | null = null;
  private activeObjectUrl: string | null = null;
  private activeClipEndResolver: ((outcome: ClipCompletionOutcome) => void) | null = null;
  private activePauseState: {
    timer: ReturnType<typeof setTimeout> | null;
    remainingMs: number;
    startedAt: number;
    paused: boolean;
    resolve: (outcome: ClipCompletionOutcome) => void;
  } | null = null;
  private state: FishAudioPlaybackState = {
    loadingMessageId: null,
    playingMessageId: null,
    pausedMessageId: null,
    activeMode: null,
    sequenceActive: false,
    sequenceIndex: 0,
    sequenceLength: 0,
    activePerformanceSegmentIndex: null,
    activePerformanceSegmentCount: 0,
  };
  private listeners = new Set<(state: FishAudioPlaybackState) => void>();
  private performanceDiagnostics = new Map<string, Drama3PerformanceDiagnosticRecord>();
  private diagnosticListeners = new Set<() => void>();
  private muted = false;
  private muteListeners = new Set<(muted: boolean) => void>();
  private requestCounter = 0;
  private sequenceToken = 0;

  private fetchFn: typeof fetch;
  private endpoint: string;
  private createAudio: (src: string) => AudioPlayerLike;
  private createObjectURL: (blob: Blob) => string;
  private revokeObjectURL: (url: string) => void;
  private loadSettingsFn: () => FishAudioStoredSettings;
  private usageTracker: TtsUsageTracker;
  private pauseDurationScale: number;

  constructor(deps?: FishAudioServiceDeps) {
    this.fetchFn = deps?.fetchFn || ((...args) => globalThis.fetch(...args));
    this.endpoint = deps?.endpoint || FISH_AUDIO_PROXY_ENDPOINT;
    this.createAudio =
      deps?.createAudio ||
      ((src: string) => {
        if (typeof Audio === 'undefined') {
          throw new Error('Browser Audio API is unavailable in this environment.');
        }
        return new Audio(src) as unknown as AudioPlayerLike;
      });
    this.createObjectURL =
      deps?.createObjectURL ||
      ((blob: Blob) => URL.createObjectURL(blob));
    this.revokeObjectURL =
      deps?.revokeObjectURL ||
      ((url: string) => {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      });
    this.loadSettingsFn =
      deps?.loadSettings || (() => loadFishAudioSettings(deps?.storage));
    this.usageTracker =
      deps?.usageTracker ||
      (deps?.storage !== undefined ? new TtsUsageTracker(deps.storage) : ttsUsageTracker);
    this.pauseDurationScale =
      typeof deps?.pauseDurationScale === 'number' && deps.pauseDurationScale >= 0
        ? deps.pauseDurationScale
        : 1;
  }

  getUsageTracker(): TtsUsageTracker {
    return this.usageTracker;
  }

  getPerformanceDiagnostic(messageId: string): Drama3PerformanceDiagnosticRecord | null {
    const rec = this.performanceDiagnostics.get(messageId);
    if (!rec) return null;
    return {
      ...rec,
      segments: rec.segments.map((s) => ({ ...s, emphasis: [...s.emphasis], vocalEvents: [...s.vocalEvents] })),
      synthesisFailures: rec.synthesisFailures.map((f) => ({ ...f })),
      playbackOrder: [...rec.playbackOrder],
      reusedAnalysis: { ...rec.reusedAnalysis },
    };
  }

  getRecentPerformanceDiagnostics(): Drama3PerformanceDiagnosticRecord[] {
    return Array.from(this.performanceDiagnostics.values())
      .map((rec) => ({
        ...rec,
        segments: rec.segments.map((s) => ({ ...s, emphasis: [...s.emphasis], vocalEvents: [...s.vocalEvents] })),
        synthesisFailures: rec.synthesisFailures.map((f) => ({ ...f })),
        playbackOrder: [...rec.playbackOrder],
        reusedAnalysis: { ...rec.reusedAnalysis },
      }))
      .reverse();
  }

  clearPerformanceDiagnostics(): void {
    this.performanceDiagnostics.clear();
    this.notifyDiagnosticListeners();
  }

  subscribeDiagnostics(listener: () => void): () => void {
    this.diagnosticListeners.add(listener);
    return () => {
      this.diagnosticListeners.delete(listener);
    };
  }

  private notifyDiagnosticListeners(): void {
    this.diagnosticListeners.forEach((fn) => fn());
  }

  private upsertPerformanceDiagnostic(
    record: Drama3PerformanceDiagnosticRecord
  ): Drama3PerformanceDiagnosticRecord {
    if (this.performanceDiagnostics.has(record.messageId)) {
      this.performanceDiagnostics.delete(record.messageId);
    }
    this.performanceDiagnostics.set(record.messageId, record);
    while (this.performanceDiagnostics.size > 25) {
      const oldest = this.performanceDiagnostics.keys().next().value;
      if (!oldest) break;
      this.performanceDiagnostics.delete(oldest);
    }
    this.notifyDiagnosticListeners();
    return record;
  }

  private createPerformanceDiagnosticRecord(params: {
    messageId: string;
    speaker?: string;
    characterId?: string | null;
    bookId?: string | null;
    voiceId: string;
    model: FishAudioModel;
    plan: Drama3PerformancePlan;
    format: 'mp3' | 'wav' | 'opus';
    autoToneEnabled?: boolean;
    inlineVocalCuesEnabled?: boolean;
  }): Drama3PerformanceDiagnosticRecord {
    const {
      messageId,
      speaker,
      characterId,
      bookId,
      voiceId,
      model,
      plan,
      format,
      autoToneEnabled,
      inlineVocalCuesEnabled,
    } = params;
    const segments: Drama3SegmentDiagnostic[] = plan.segments.map((seg) => ({
      index: seg.index,
      text: seg.text,
      emotion: seg.emotion,
      intention: seg.intention,
      delivery: seg.delivery,
      intensity: seg.intensity,
      pacing: seg.pacing,
      emphasis: [...seg.emphasis],
      pauseAfterMs: seg.pauseAfterMs,
      vocalEvents: [...seg.vocalEvents],
      boundaryReason: seg.boundaryReason,
      fishAudioInstructionTag: seg.fishAudioInstructionTag,
      ttsText: seg.ttsText,
      fingerprint: buildAudioClipFingerprint({
        mode: 'dialogue',
        model,
        voiceId,
        ttsDirectedText: seg.ttsText,
        format,
        performanceMode: seg.resolution?.performanceMode,
        autoToneEnabled,
        inlineVocalCuesEnabled,
        toneKey: seg.resolution?.toneKey,
        emotion: seg.resolution?.emotion,
        delivery: seg.resolution?.delivery,
      }),
      utf8Bytes: measureUtf8Bytes(seg.ttsText),
      cacheStatus: 'pending',
      apiRequestIssued: false,
    }));

    return this.upsertPerformanceDiagnostic({
      messageId,
      timestamp: Date.now(),
      speaker: speaker || plan.speaker || 'Speaker',
      characterId: characterId || null,
      bookId: bookId || null,
      originalDialogue: plan.originalDialogue,
      selectedVoiceId: voiceId,
      selectedModel: model,
      plannerActivated: true,
      wasSegmented: plan.wasSegmented,
      segmentationSummary: plan.segmentationSummary,
      textPreservationVerified: plan.textPreservationVerified,
      reusedAnalysis: { ...plan.reusedAnalysis },
      segments,
      cacheHits: 0,
      cacheMisses: 0,
      apiRequests: 0,
      synthesisFailures: [],
      playbackOrder: [],
      totalUtf8BytesSent: 0,
      estimatedFishAudioCostUsd: 0,
      extraLlmCalls: 0,
    });
  }

  getState(): FishAudioPlaybackState {
    return { ...this.state };
  }

  getMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.stop();
    }
    this.muteListeners.forEach((fn) => fn(this.muted));
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  subscribeMute(listener: (muted: boolean) => void): () => void {
    this.muteListeners.add(listener);
    listener(this.muted);
    return () => {
      this.muteListeners.delete(listener);
    };
  }

  subscribe(listener: (state: FishAudioPlaybackState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateState(partial: Partial<FishAudioPlaybackState>) {
    this.state = {
      ...this.state,
      ...partial,
    };
    const snapshot = this.getState();
    this.listeners.forEach((fn) => fn(snapshot));
  }

  private settleActiveClip(outcome: ClipCompletionOutcome) {
    const resolver = this.activeClipEndResolver;
    this.activeClipEndResolver = null;
    if (resolver) {
      resolver(outcome);
    }
  }

  private clearActivePause(outcome: ClipCompletionOutcome = 'cancelled') {
    const pauseState = this.activePauseState;
    if (!pauseState) return;
    this.activePauseState = null;
    if (pauseState.timer) {
      clearTimeout(pauseState.timer);
      pauseState.timer = null;
    }
    pauseState.resolve(outcome);
  }

  private waitForPauseStep(
    durationMs: number,
    requestToken: number
  ): Promise<ClipCompletionOutcome> {
    const scaledMs = Math.max(0, Math.round(durationMs * this.pauseDurationScale));
    if (requestToken !== this.requestCounter) {
      return Promise.resolve('cancelled');
    }
    if (scaledMs <= 0) {
      return Promise.resolve('ended');
    }

    return new Promise<ClipCompletionOutcome>((resolve) => {
      const state = {
        timer: null as ReturnType<typeof setTimeout> | null,
        remainingMs: scaledMs,
        startedAt: Date.now(),
        paused: false,
        resolve,
      };
      this.activePauseState = state;
      state.timer = setTimeout(() => {
        if (this.activePauseState === state) {
          this.activePauseState = null;
          state.timer = null;
          resolve(requestToken === this.requestCounter ? 'ended' : 'cancelled');
        }
      }, scaledMs);
    });
  }

  private cleanupActiveAudioOnly(completionOutcome: ClipCompletionOutcome = 'cancelled') {
    this.clearActivePause(completionOutcome);
    this.settleActiveClip(completionOutcome);

    if (this.activeAudio) {
      try {
        this.activeAudio.onended = null;
        this.activeAudio.onerror = null;
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
      } catch {
        // Ignore cleanup errors on already-disposed elements
      }
      this.activeAudio = null;
    }

    if (this.activeObjectUrl) {
      try {
        this.revokeObjectURL(this.activeObjectUrl);
      } catch {
        // Ignore object URL revoke issues
      }
      this.activeObjectUrl = null;
    }
  }

  /**
   * Pauses the active TTS playback while preserving playback position (`currentTime`),
   * remaining `[pause]` silence duration, and queued sequence state so `resume()` can
   * continue seamlessly.
   */
  pause(): { action: 'paused' | 'idle'; messageId: string | null } {
    const activeId = this.state.playingMessageId;
    if (!activeId) {
      return { action: 'idle', messageId: null };
    }

    if (this.activePauseState && !this.activePauseState.paused) {
      const elapsed = Date.now() - this.activePauseState.startedAt;
      this.activePauseState.remainingMs = Math.max(
        0,
        this.activePauseState.remainingMs - elapsed
      );
      if (this.activePauseState.timer) {
        clearTimeout(this.activePauseState.timer);
        this.activePauseState.timer = null;
      }
      this.activePauseState.paused = true;
      this.updateState({
        playingMessageId: null,
        pausedMessageId: activeId,
      });
      return { action: 'paused', messageId: activeId };
    }

    if (!this.activeAudio) {
      return { action: 'idle', messageId: null };
    }

    try {
      this.activeAudio.pause();
    } catch {
      // Ignore pause issues
    }

    this.updateState({
      playingMessageId: null,
      pausedMessageId: activeId,
    });
    return { action: 'paused', messageId: activeId };
  }

  /**
   * Resumes previously paused TTS playback from its preserved audio position or silence gap.
   */
  async resume(): Promise<{ action: 'resumed' | 'idle'; messageId: string | null }> {
    const pausedId = this.state.pausedMessageId;
    if (!pausedId) {
      return { action: 'idle', messageId: null };
    }

    if (this.muted) {
      this.setMuted(false);
    }

    if (this.activePauseState && this.activePauseState.paused) {
      const state = this.activePauseState;
      const myReqToken = this.requestCounter;
      state.paused = false;
      state.startedAt = Date.now();
      this.updateState({
        playingMessageId: pausedId,
        pausedMessageId: null,
      });
      state.timer = setTimeout(() => {
        if (this.activePauseState === state) {
          this.activePauseState = null;
          state.timer = null;
          state.resolve(myReqToken === this.requestCounter ? 'ended' : 'cancelled');
        }
      }, Math.max(0, state.remainingMs));
      return { action: 'resumed', messageId: pausedId };
    }

    if (!this.activeAudio) {
      return { action: 'idle', messageId: null };
    }

    this.updateState({
      playingMessageId: pausedId,
      pausedMessageId: null,
    });

    try {
      await this.activeAudio.play();
      return { action: 'resumed', messageId: pausedId };
    } catch (err: any) {
      this.cleanupActiveAudioOnly('error');
      this.updateState({
        loadingMessageId: null,
        playingMessageId: null,
        pausedMessageId: null,
        activeMode: null,
        sequenceActive: false,
        sequenceIndex: 0,
        sequenceLength: 0,
      });
      throw new FishAudioTtsError(
        err?.message || 'Unable to resume audio playback in this browser.',
        { isAuthOrCreditError: false, isNetworkError: false }
      );
    }
  }

  async togglePauseResume(): Promise<{ action: 'paused' | 'resumed' | 'idle'; messageId: string | null }> {
    if (this.state.playingMessageId) {
      return this.pause();
    }
    if (this.state.pausedMessageId) {
      return this.resume();
    }
    return { action: 'idle', messageId: null };
  }

  /**
   * Immediately stops any active TTS playback, paused audio, pending load, or active sequence.
   */
  stop() {
    this.requestCounter++;
    this.sequenceToken++;
    if (this.activePlaybackAbortController) {
      try {
        this.activePlaybackAbortController.abort();
      } catch {
        // Ignore abort errors
      }
      this.activePlaybackAbortController = null;
    }
    this.cleanupActiveAudioOnly('cancelled');
    if (
      this.state.playingMessageId !== null ||
      this.state.loadingMessageId !== null ||
      this.state.pausedMessageId !== null ||
      this.state.activeMode !== null ||
      this.state.sequenceActive ||
      this.state.activePerformanceSegmentIndex !== null ||
      (this.state.activePerformanceSegmentCount || 0) > 0
    ) {
      this.updateState({
        loadingMessageId: null,
        playingMessageId: null,
        pausedMessageId: null,
        activeMode: null,
        sequenceActive: false,
        sequenceIndex: 0,
        sequenceLength: 0,
        activePerformanceSegmentIndex: null,
        activePerformanceSegmentCount: 0,
      });
    }
  }

  /**
   * Cancels all pending background preparation syntheses (e.g. on Stop or book switch).
   */
  cancelAllPreparations() {
    for (const entry of this.inFlightSyntheses.values()) {
      try {
        entry.controller.abort();
      } catch {
        // Ignore abort issues
      }
    }
    this.inFlightSyntheses.clear();
  }

  clearCache() {
    this.audioCache.clear();
    this.messageIdToFingerprint.clear();
    this.failedFingerprints.clear();
  }

  getCacheSize(): number {
    return this.audioCache.size;
  }

  /**
   * Invalidates cached entries matching a predicate (e.g. when a character voice,
   * narrator voice, or Fish Audio model tier changes) and cancels obsolete in-flight syntheses.
   */
  invalidateCacheEntries(predicate?: (entry: CacheEntry) => boolean): number {
    if (!predicate) {
      const count = this.audioCache.size;
      this.clearCache();
      this.cancelAllPreparations();
      return count;
    }
    let removed = 0;
    for (const [fp, entry] of Array.from(this.audioCache.entries())) {
      if (predicate(entry)) {
        this.audioCache.delete(fp);
        this.failedFingerprints.delete(fp);
        removed++;
      }
    }
    for (const [msgId, fp] of Array.from(this.messageIdToFingerprint.entries())) {
      if (!this.audioCache.has(fp)) {
        this.messageIdToFingerprint.delete(msgId);
      }
    }
    return removed;
  }

  /**
   * Selectively invalidates ONLY cached clips whose Fish Audio voice, per-character model tier,
   * or delivery settings (auto-emotion / inline vocal cues) no longer match current settings.
   * Unaffected characters' cached audio remains intact.
   */
  invalidateCacheForCurrentSettings(
    bookId?: string | null,
    bookVoiceRouting?: BookVoiceRoutingConfig | null
  ): number {
    const settings = this.loadSettingsFn();
    const standardModel = resolveStandardFishAudioModel(settings);
    const narratorVoiceId = resolveNarratorVoiceId(
      settings.characterVoices,
      settings.narratorVoiceId,
      settings.defaultVoiceId
    );
    const effectiveAutoEmotion = settings.autoEmotionEnabled !== false;
    const effectiveInlineCues = settings.inlineVocalCuesEnabled !== false;

    // Reset previous failure locks when settings change so the user can retry after fixing config
    this.failedFingerprints.clear();

    return this.invalidateCacheEntries((entry) => {
      const entryBookId = bookId ?? entry.bookId ?? null;
      const hasBookContext = Boolean(entryBookId || bookVoiceRouting);

      if (entry.mode === 'narrative') {
        const expectedNarrModel: FishAudioModel = hasBookContext
          ? standardModel
          : isValidFishAudioModel(settings.model)
          ? settings.model
          : standardModel;
        if (entry.model !== expectedNarrModel) return true;
        return entry.voiceId !== narratorVoiceId;
      }

      const routing = resolveCharacterTtsRouting({
        characterId: entry.characterId,
        speakerName: entry.speaker,
        bookId: entryBookId,
        bookVoiceRouting: entryBookId === bookId ? bookVoiceRouting : undefined,
        settings,
      });
      if (routing.voiceDisabled || entry.model !== routing.model) return true;
      if (entry.performanceMode && entry.performanceMode !== routing.performanceMode) {
        return true;
      }

      const expectedVoiceId = resolveCharacterVoiceId(
        entry.speaker,
        settings.characterVoices,
        settings.defaultVoiceId,
        settings.narratorVoiceId
      );
      if (entry.voiceId !== expectedVoiceId) return true;

      if (
        !entry.hasManualToneOverride &&
        typeof entry.autoToneEnabled === 'boolean' &&
        entry.autoToneEnabled !== effectiveAutoEmotion
      ) {
        return true;
      }
      if (
        typeof entry.inlineVocalCuesEnabled === 'boolean' &&
        entry.inlineVocalCuesEnabled !== effectiveInlineCues
      ) {
        return true;
      }
      return false;
    });
  }

  private getCachedEntry(fingerprint: string): CacheEntry | undefined {
    const existing = this.audioCache.get(fingerprint);
    if (!existing) return undefined;
    // Refresh LRU order
    this.audioCache.delete(fingerprint);
    this.audioCache.set(fingerprint, existing);
    return existing;
  }

  private setCachedEntry(messageId: string, entry: CacheEntry) {
    if (this.audioCache.has(entry.fingerprint)) {
      this.audioCache.delete(entry.fingerprint);
    }
    this.audioCache.set(entry.fingerprint, entry);
    this.messageIdToFingerprint.set(messageId, entry.fingerprint);

    // Bounded LRU eviction to prevent memory leaks during long automatic playback sessions
    while (this.audioCache.size > MAX_AUDIO_CACHE_ENTRIES) {
      const oldestKey = this.audioCache.keys().next().value;
      if (!oldestKey) break;
      this.audioCache.delete(oldestKey);
      for (const [msgId, fp] of Array.from(this.messageIdToFingerprint.entries())) {
        if (fp === oldestKey) {
          this.messageIdToFingerprint.delete(msgId);
        }
      }
    }
  }

  hasCachedAudio(messageId: string): boolean {
    const fp = this.messageIdToFingerprint.get(messageId);
    if (fp && this.audioCache.has(fp)) {
      return true;
    }
    return this.audioCache.has(messageId);
  }

  private async playBlob(
    messageId: string,
    blob: Blob,
    requestToken: number,
    mode: FishAudioSegmentMode,
    options?: { keepPlayingStateOnEnd?: boolean }
  ): Promise<{ completionPromise: Promise<ClipCompletionOutcome> }> {
    if (requestToken !== this.requestCounter) {
      return { completionPromise: Promise.resolve('cancelled') };
    }

    this.cleanupActiveAudioOnly('cancelled');
    const objectUrl = this.createObjectURL(blob);
    this.activeObjectUrl = objectUrl;

    const audio = this.createAudio(objectUrl);
    this.activeAudio = audio;

    const completionPromise = new Promise<ClipCompletionOutcome>((resolve) => {
      this.activeClipEndResolver = resolve;
    });

    audio.onended = () => {
      if (this.activeAudio === audio) {
        this.cleanupActiveAudioOnly('ended');
        if (!options?.keepPlayingStateOnEnd) {
          this.updateState({
            loadingMessageId: null,
            playingMessageId: null,
            pausedMessageId: null,
            activePerformanceSegmentIndex: null,
            activePerformanceSegmentCount: 0,
            ...(this.state.sequenceActive ? {} : { activeMode: null }),
          });
        }
      }
    };

    audio.onerror = () => {
      if (this.activeAudio === audio) {
        this.cleanupActiveAudioOnly('error');
        this.updateState({
          loadingMessageId: null,
          playingMessageId: null,
          pausedMessageId: null,
          activeMode: null,
          activePerformanceSegmentIndex: null,
          activePerformanceSegmentCount: 0,
        });
      }
    };

    this.updateState({
      loadingMessageId: null,
      playingMessageId: messageId,
      pausedMessageId: null,
      activeMode: mode,
    });

    try {
      await audio.play();
    } catch (err: any) {
      if (this.activeAudio === audio) {
        this.cleanupActiveAudioOnly('error');
        this.updateState({
          loadingMessageId: null,
          playingMessageId: null,
          pausedMessageId: null,
          activeMode: null,
        });
      }
      throw new FishAudioTtsError(
        err?.message || 'Unable to start audio playback in this browser.',
        { isAuthOrCreditError: false, isNetworkError: false }
      );
    }

    return { completionPromise };
  }

  private parseReportedBilledBytes(
    response?: Response,
    errJson?: Record<string, any> | null
  ): number | undefined {
    const fromJson = errJson?.reportedBilledBytes;
    if (typeof fromJson === 'number' && Number.isFinite(fromJson) && fromJson >= 0) {
      return Math.round(fromJson);
    }
    const headerVal =
      response?.headers?.get?.('x-fish-audio-billed-bytes') ||
      response?.headers?.get?.('x-billed-bytes') ||
      response?.headers?.get?.('x-usage-bytes');
    if (headerVal) {
      const parsed = Number(headerVal);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.round(parsed);
      }
    }
    return undefined;
  }

  private async fetchSynthesizedBlob(params: {
    mode: FishAudioSegmentMode;
    messageId: string;
    speaker?: string;
    characterId?: string | null;
    bookId?: string | null;
    ttsDirectedText: string;
    referenceId: string;
    effectiveModel: FishAudioModel;
    standardModel?: FishAudioStandardModel;
    performanceMode?: CharacterVoicePerformanceMode;
    allowFallbackToStandard?: boolean;
    format?: 'mp3' | 'wav' | 'opus';
    s3ProOptions?: FishAudioS3ProRequestOptions;
    resolution: TtsToneResolution;
    autoToneEnabled?: boolean;
    inlineVocalCuesEnabled?: boolean;
    hasManualToneOverride?: boolean;
    apiKey?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    isBackgroundPreload?: boolean;
    fallbackFromModel?: FishAudioModel;
    performanceSegmentIndex?: number;
    performanceSegmentCount?: number;
  }): Promise<CacheEntry> {
    const {
      mode,
      messageId,
      speaker,
      characterId,
      bookId,
      ttsDirectedText,
      referenceId,
      effectiveModel,
      standardModel,
      performanceMode,
      allowFallbackToStandard = false,
      format = 'mp3',
      s3ProOptions,
      resolution,
      autoToneEnabled,
      inlineVocalCuesEnabled,
      hasManualToneOverride,
      apiKey,
      signal,
      timeoutMs = DEFAULT_TTS_REQUEST_TIMEOUT_MS,
      isBackgroundPreload = false,
      fallbackFromModel,
      performanceSegmentIndex,
      performanceSegmentCount,
    } = params;

    const effectiveS3ProOptions: FishAudioS3ProRequestOptions | undefined =
      effectiveModel === S3_PRO_FISH_AUDIO_MODEL
        ? s3ProOptions || { normalize: true }
        : undefined;

    const fingerprint = buildAudioClipFingerprint({
      mode,
      model: effectiveModel,
      voiceId: referenceId,
      ttsDirectedText,
      format,
      performanceMode: performanceMode || resolution?.performanceMode,
      autoToneEnabled,
      inlineVocalCuesEnabled,
      toneKey: resolution?.toneKey,
      emotion: resolution?.emotion,
      delivery: resolution?.delivery,
      s3ProOptions: effectiveS3ProOptions,
    });

    const cached = this.getCachedEntry(fingerprint);
    if (cached) {
      this.messageIdToFingerprint.set(messageId, fingerprint);
      return cached;
    }

    if (signal?.aborted) {
      const abortErr = new Error('TTS request aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    // Prevent repeated automatic background retries for failed Drama 3 or S3 Pro clips
    if (
      isBackgroundPreload &&
      (effectiveModel === DRAMA_3_FISH_AUDIO_MODEL || effectiveModel === S3_PRO_FISH_AUDIO_MODEL) &&
      this.failedFingerprints.has(fingerprint)
    ) {
      const modelLabel =
        effectiveModel === DRAMA_3_FISH_AUDIO_MODEL ? 'Drama 3' : 'S3 Pro';
      throw new FishAudioTtsError(
        `Fish Audio ${modelLabel} previously failed for ${speaker || 'this character'}; skipping automatic background retry to avoid duplicate requests.`,
        {
          model: effectiveModel,
          isPremiumModelFailure: effectiveModel === DRAMA_3_FISH_AUDIO_MODEL,
          characterId: characterId || undefined,
          speaker,
          fallbackAttempted: false,
        }
      );
    }

    const isRetry = this.failedFingerprints.has(fingerprint);

    // Deduplicate concurrent TTS synthesis requests for the exact same fingerprint
    let shared = this.inFlightSyntheses.get(fingerprint);
    if (!shared) {
      const controller = new AbortController();
      let timedOut = false;
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              try {
                controller.abort();
              } catch {
                // ignore
              }
            }, timeoutMs)
          : null;

      const recordFailure = (opts: {
        httpStatus?: number;
        errorMessage: string;
        reportedBilledBytes?: number;
      }) => {
        this.failedFingerprints.add(fingerprint);
        this.usageTracker.record({
          bookId,
          mode,
          characterId: characterId || undefined,
          speakerName: speaker,
          voiceId: referenceId,
          model: effectiveModel,
          performanceMode: performanceMode || resolution?.performanceMode,
          status: 'failed',
          inputText: ttsDirectedText,
          reportedBilledBytes: opts.reportedBilledBytes,
          usageSource:
            typeof opts.reportedBilledBytes === 'number'
              ? 'provider_reported'
              : 'estimated_utf8_bytes',
          httpStatus: opts.httpStatus,
          errorMessage: opts.errorMessage,
          isRetry,
          fallbackUsed: Boolean(fallbackFromModel),
          fallbackFromModel,
          performanceSegmentIndex,
          performanceSegmentCount,
        });
      };

      const buildModelAwareMessage = (baseMsg: string, status?: number): string => {
        if (
          effectiveModel !== DRAMA_3_FISH_AUDIO_MODEL &&
          effectiveModel !== S3_PRO_FISH_AUDIO_MODEL
        ) {
          return baseMsg;
        }
        const modelLabel = effectiveModel === DRAMA_3_FISH_AUDIO_MODEL ? 'Drama 3' : 'S3 Pro';
        const who = speaker ? ` for ${speaker}` : '';
        const codePart = status ? ` (HTTP ${status})` : '';
        return `Fish Audio ${modelLabel} failed${who}${codePart}: ${baseMsg}`;
      };

      const promise = (async (): Promise<CacheEntry> => {
        let response: Response;
        try {
          const requestBody = buildFishAudioRequestBody({
            text: ttsDirectedText,
            referenceId,
            format,
            model: effectiveModel,
            s3ProOptions: effectiveS3ProOptions,
          });

          const isDirectFishUrl = this.endpoint.includes('api.fish.audio');
          const headers: Record<string, string> = isDirectFishUrl
            ? buildFishAudioHeaders(apiKey || '', effectiveModel)
            : { 'Content-Type': 'application/json' };

          const payload = isDirectFishUrl
            ? requestBody
            : {
                ...requestBody,
                model: effectiveModel,
                ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {}),
              };

          response = await this.fetchFn(this.endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
        } catch (err: any) {
          if (timedOut) {
            const msg = buildModelAwareMessage(
              `Request timed out after ${Math.round(timeoutMs / 1000)}s.`
            );
            recordFailure({ errorMessage: msg });
            throw new FishAudioTtsError(msg, {
              isAuthOrCreditError: false,
              isNetworkError: true,
              model: effectiveModel,
              isPremiumModelFailure: effectiveModel === DRAMA_3_FISH_AUDIO_MODEL,
              characterId: characterId || undefined,
              speaker,
              fallbackAttempted: false,
            });
          }
          if (err?.name === 'AbortError' || controller.signal.aborted) {
            const abortErr = new Error('TTS request aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          const msg = buildModelAwareMessage(FISH_AUDIO_NETWORK_ERROR);
          recordFailure({ errorMessage: msg });
          throw new FishAudioTtsError(msg, {
            isAuthOrCreditError: false,
            isNetworkError: true,
            model: effectiveModel,
            isPremiumModelFailure: effectiveModel === DRAMA_3_FISH_AUDIO_MODEL,
            characterId: characterId || undefined,
            speaker,
            fallbackAttempted: false,
          });
        } finally {
          if (timer) clearTimeout(timer);
        }

        if (!response.ok) {
          let errorBodyMessage = '';
          let errJson: Record<string, any> | null = null;
          let flaggedAuthOrCredit = isAuthOrBalanceStatus(response.status);
          try {
            const contentType = response.headers?.get?.('content-type') || '';
            if (contentType.includes('application/json')) {
              errJson = await response.json();
              errorBodyMessage = errJson?.error || errJson?.message || '';
              if (errJson?.isAuthOrCreditError) {
                flaggedAuthOrCredit = true;
              }
            } else {
              errorBodyMessage = await response.text();
            }
          } catch {
            // Ignore body parse errors
          }

          const reportedBilledBytes = this.parseReportedBilledBytes(response, errJson);

          if (flaggedAuthOrCredit) {
            const msg =
              effectiveModel === DRAMA_3_FISH_AUDIO_MODEL ||
              effectiveModel === S3_PRO_FISH_AUDIO_MODEL
                ? buildModelAwareMessage(FISH_AUDIO_CREDIT_OR_KEY_ERROR, response.status)
                : FISH_AUDIO_CREDIT_OR_KEY_ERROR;
            recordFailure({
              httpStatus: response.status,
              errorMessage: msg,
              reportedBilledBytes,
            });
            throw new FishAudioTtsError(msg, {
              status: response.status,
              isAuthOrCreditError: true,
              isNetworkError: false,
              model: effectiveModel,
              isPremiumModelFailure: effectiveModel === DRAMA_3_FISH_AUDIO_MODEL,
              characterId: characterId || undefined,
              speaker,
              fallbackAttempted: false,
              reportedBilledBytes,
            });
          }

          const rawFailure =
            errorBodyMessage || `Fish Audio TTS request failed (HTTP ${response.status}).`;
          const msg = buildModelAwareMessage(rawFailure, response.status);
          recordFailure({
            httpStatus: response.status,
            errorMessage: msg,
            reportedBilledBytes,
          });
          throw new FishAudioTtsError(msg, {
            status: response.status,
            isAuthOrCreditError: false,
            isNetworkError: false,
            model: effectiveModel,
            isPremiumModelFailure: effectiveModel === DRAMA_3_FISH_AUDIO_MODEL,
            characterId: characterId || undefined,
            speaker,
            fallbackAttempted: false,
            reportedBilledBytes,
          });
        }

        let audioBlob: Blob;
        try {
          audioBlob = await response.blob();
          if (!audioBlob || audioBlob.size === 0) {
            throw new Error('Empty audio response received from Fish Audio.');
          }
        } catch (blobErr: any) {
          if (blobErr?.name === 'AbortError' || controller.signal.aborted) {
            const abortErr = new Error('TTS request aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          const msg = buildModelAwareMessage(
            blobErr?.message || 'Failed to decode Fish Audio audio stream.'
          );
          recordFailure({ errorMessage: msg });
          throw new FishAudioTtsError(msg, {
            isAuthOrCreditError: false,
            isNetworkError: false,
            model: effectiveModel,
            isPremiumModelFailure: effectiveModel === DRAMA_3_FISH_AUDIO_MODEL,
            characterId: characterId || undefined,
            speaker,
            fallbackAttempted: false,
          });
        }

        const reportedBilledBytes = this.parseReportedBilledBytes(response, null);
        const usageSource: TtsUsageMeasurementSource =
          typeof reportedBilledBytes === 'number' ? 'provider_reported' : 'estimated_utf8_bytes';
        this.failedFingerprints.delete(fingerprint);
        this.usageTracker.record({
          bookId,
          mode,
          characterId: characterId || undefined,
          speakerName: speaker,
          voiceId: referenceId,
          model: effectiveModel,
          performanceMode: performanceMode || resolution?.performanceMode,
          status: 'generated',
          inputText: ttsDirectedText,
          reportedBilledBytes,
          usageSource,
          isRetry,
          fallbackUsed: Boolean(fallbackFromModel),
          fallbackFromModel,
          performanceSegmentIndex,
          performanceSegmentCount,
        });

        const entry: CacheEntry = {
          mode,
          blob: audioBlob,
          voiceId: referenceId,
          model: effectiveModel,
          performanceMode: performanceMode || resolution?.performanceMode,
          format,
          text: ttsDirectedText,
          speaker,
          characterId: characterId || null,
          bookId: bookId || null,
          fingerprint,
          resolution,
          autoToneEnabled,
          inlineVocalCuesEnabled,
          hasManualToneOverride,
          reportedBilledBytes,
          usageSource,
          cachedAt: Date.now(),
        };
        this.setCachedEntry(messageId, entry);
        return entry;
      })().finally(() => {
        if (this.inFlightSyntheses.get(fingerprint)?.promise === promise) {
          this.inFlightSyntheses.delete(fingerprint);
        }
      });

      shared = { promise, controller, refCount: 0 };
      this.inFlightSyntheses.set(fingerprint, shared);
    }

    shared.refCount += 1;

    const waitForShared = async (): Promise<CacheEntry> => {
      if (!signal) {
        try {
          const entry = await shared!.promise;
          this.messageIdToFingerprint.set(messageId, entry.fingerprint);
          return entry;
        } finally {
          shared!.refCount = Math.max(0, shared!.refCount - 1);
        }
      }

      // Race shared synthesis against caller's AbortSignal without aborting other active waiters
      return await new Promise<CacheEntry>((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          shared!.refCount = Math.max(0, shared!.refCount - 1);
          if (shared!.refCount === 0) {
            try {
              shared!.controller.abort();
            } catch {
              // ignore
            }
          }
          const abortErr = new Error('TTS request aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };

        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });

        shared!.promise.then(
          (entry) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', onAbort);
            shared!.refCount = Math.max(0, shared!.refCount - 1);
            this.messageIdToFingerprint.set(messageId, entry.fingerprint);
            resolve(entry);
          },
          (err) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', onAbort);
            shared!.refCount = Math.max(0, shared!.refCount - 1);
            reject(err);
          }
        );
      });
    };

    try {
      return await waitForShared();
    } catch (err: any) {
      // Explicit opt-in fallback ONLY: NEVER silently downgrade Drama 3 to Standard TTS!
      const canFallback =
        effectiveModel === DRAMA_3_FISH_AUDIO_MODEL &&
        allowFallbackToStandard === true &&
        !fallbackFromModel &&
        Boolean(standardModel) &&
        err instanceof FishAudioTtsError &&
        !err.isAuthOrCreditError &&
        !signal?.aborted;

      if (!canFallback || !standardModel) {
        throw err;
      }

      try {
        return await this.fetchSynthesizedBlob({
          ...params,
          effectiveModel: standardModel,
          allowFallbackToStandard: false,
          fallbackFromModel: DRAMA_3_FISH_AUDIO_MODEL,
        });
      } catch (fallbackErr: any) {
        if (fallbackErr?.name === 'AbortError' || signal?.aborted) {
          throw fallbackErr;
        }
        throw new FishAudioTtsError(
          `${err.message} Explicit Standard TTS fallback (${standardModel}) also failed: ${
            fallbackErr?.message || 'Unknown error'
          }`,
          {
            status: fallbackErr?.status ?? err.status,
            isAuthOrCreditError: Boolean(fallbackErr?.isAuthOrCreditError),
            isNetworkError: Boolean(fallbackErr?.isNetworkError),
            model: DRAMA_3_FISH_AUDIO_MODEL,
            isPremiumModelFailure: true,
            characterId: characterId || undefined,
            speaker,
            fallbackAttempted: true,
            reportedBilledBytes: err.reportedBilledBytes,
          }
        );
      }
    }
  }

  private async synthesizeAndPlayClip(params: {
    mode: FishAudioSegmentMode;
    messageId: string;
    speaker?: string;
    characterId?: string | null;
    bookId?: string | null;
    ttsDirectedText: string;
    referenceId: string;
    effectiveModel: FishAudioModel;
    standardModel?: FishAudioStandardModel;
    performanceMode?: CharacterVoicePerformanceMode;
    allowFallbackToStandard?: boolean;
    format?: 'mp3' | 'wav' | 'opus';
    resolution: TtsToneResolution;
    deliveryPlan?: TtsDeliveryPlan;
    autoToneEnabled?: boolean;
    inlineVocalCuesEnabled?: boolean;
    hasManualToneOverride?: boolean;
    apiKey?: string;
    cancelSequence?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<{
    action: 'playing' | 'stopped';
    fromCache: boolean;
    actualModel?: FishAudioModel;
    fallbackUsed?: boolean;
    appliedTone?: TtsToneResolution;
    deliveryPlan?: TtsDeliveryPlan;
    completionPromise?: Promise<ClipCompletionOutcome>;
  }> {
    const {
      mode,
      messageId,
      speaker,
      characterId,
      bookId,
      ttsDirectedText,
      referenceId,
      effectiveModel,
      standardModel,
      performanceMode,
      allowFallbackToStandard = false,
      format = 'mp3',
      resolution,
      deliveryPlan,
      autoToneEnabled,
      inlineVocalCuesEnabled,
      hasManualToneOverride,
      apiKey,
      cancelSequence = true,
      signal,
      timeoutMs,
    } = params;

    if (signal?.aborted) {
      return { action: 'stopped', fromCache: false };
    }

    if (this.muted) {
      this.setMuted(false);
    }

    if (cancelSequence) {
      this.sequenceToken++;
      if (this.state.sequenceActive) {
        this.updateState({
          sequenceActive: false,
          sequenceIndex: 0,
          sequenceLength: 0,
        });
      }
    }

    // Stop any previous audio before starting/loading new clip so segments never overlap
    if (this.activePlaybackAbortController) {
      try {
        this.activePlaybackAbortController.abort();
      } catch {
        // ignore
      }
      this.activePlaybackAbortController = null;
    }
    this.cleanupActiveAudioOnly('cancelled');
    const requestToken = ++this.requestCounter;

    const isMultiStepPlan = Boolean(
      deliveryPlan &&
        (deliveryPlan.steps.length > 1 ||
          (deliveryPlan.steps.length === 1 && deliveryPlan.steps[0].kind === 'pause'))
    );

    if (isMultiStepPlan && deliveryPlan) {
      return this.synthesizeAndPlayDeliveryPlan({
        mode,
        messageId,
        speaker,
        characterId,
        bookId,
        referenceId,
        effectiveModel,
        standardModel,
        performanceMode,
        allowFallbackToStandard,
        format,
        resolution,
        deliveryPlan,
        autoToneEnabled,
        inlineVocalCuesEnabled,
        hasManualToneOverride,
        apiKey,
        requestToken,
        signal,
        timeoutMs,
      });
    }

    const effectiveDirectedText =
      deliveryPlan?.steps.length === 1 && deliveryPlan.steps[0].kind === 'speech'
        ? deliveryPlan.steps[0].ttsText
        : ttsDirectedText;
    const effectiveResolution =
      deliveryPlan?.steps.length === 1 && deliveryPlan.steps[0].kind === 'speech'
        ? deliveryPlan.steps[0].resolution
        : resolution;

    const singleDiagnostic =
      deliveryPlan?.performancePlan && mode === 'dialogue'
        ? this.createPerformanceDiagnosticRecord({
            messageId,
            speaker,
            characterId,
            bookId,
            voiceId: referenceId,
            model: effectiveModel,
            plan: deliveryPlan.performancePlan,
            format,
            autoToneEnabled,
            inlineVocalCuesEnabled,
          })
        : null;

    const effectiveS3ProOptions: FishAudioS3ProRequestOptions | undefined =
      effectiveModel === S3_PRO_FISH_AUDIO_MODEL ? { normalize: true } : undefined;

    const resolvedPerfMode = performanceMode || effectiveResolution?.performanceMode;
    const fingerprint = buildAudioClipFingerprint({
      mode,
      model: effectiveModel,
      voiceId: referenceId,
      ttsDirectedText: effectiveDirectedText,
      format,
      performanceMode: resolvedPerfMode,
      autoToneEnabled,
      inlineVocalCuesEnabled,
      toneKey: effectiveResolution?.toneKey,
      emotion: effectiveResolution?.emotion,
      delivery: effectiveResolution?.delivery,
      s3ProOptions: effectiveS3ProOptions,
    });

    // Check in-memory Blob cache first (validating mode, text, voiceId, format, delivery, AND model)
    const cached = this.getCachedEntry(fingerprint);
    if (cached) {
      this.messageIdToFingerprint.set(messageId, fingerprint);
      this.usageTracker.record({
        bookId,
        mode,
        characterId: characterId || undefined,
        speakerName: speaker,
        voiceId: referenceId,
        model: cached.model,
        status: 'cached',
        inputText: effectiveDirectedText,
        ...(singleDiagnostic ? { performanceSegmentIndex: 0, performanceSegmentCount: 1 } : {}),
      });
      if (singleDiagnostic && singleDiagnostic.segments[0]) {
        singleDiagnostic.segments[0].cacheStatus = 'hit';
        singleDiagnostic.segments[0].apiRequestIssued = false;
        singleDiagnostic.segments[0].actualModel = cached.model;
        singleDiagnostic.cacheHits = 1;
        singleDiagnostic.playbackOrder.push(0);
        this.notifyDiagnosticListeners();
      }
      this.updateState({
        activePerformanceSegmentIndex: singleDiagnostic ? 0 : null,
        activePerformanceSegmentCount: singleDiagnostic ? 1 : 0,
      });
      const { completionPromise } = await this.playBlob(
        messageId,
        cached.blob,
        requestToken,
        mode
      );
      return {
        action: 'playing',
        fromCache: true,
        actualModel: cached.model,
        fallbackUsed: false,
        appliedTone: cached.resolution || effectiveResolution,
        deliveryPlan,
        completionPromise,
      };
    }

    this.updateState({
      loadingMessageId: messageId,
      playingMessageId: null,
      pausedMessageId: null,
      activeMode: mode,
      activePerformanceSegmentIndex: singleDiagnostic ? 0 : null,
      activePerformanceSegmentCount: singleDiagnostic ? 1 : 0,
    });

    const playbackAbortController = new AbortController();
    this.activePlaybackAbortController = playbackAbortController;
    const onExternalAbort = () => {
      try {
        playbackAbortController.abort();
      } catch {
        // ignore
      }
    };
    if (signal) {
      if (signal.aborted) {
        onExternalAbort();
      } else {
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    let entry: CacheEntry;
    try {
      entry = await this.fetchSynthesizedBlob({
        mode,
        messageId,
        speaker,
        characterId,
        bookId,
        ttsDirectedText: effectiveDirectedText,
        referenceId,
        effectiveModel,
        standardModel,
        performanceMode: resolvedPerfMode,
        allowFallbackToStandard,
        format,
        s3ProOptions: effectiveS3ProOptions,
        resolution: effectiveResolution,
        autoToneEnabled,
        inlineVocalCuesEnabled,
        hasManualToneOverride,
        apiKey,
        signal: playbackAbortController.signal,
        timeoutMs,
        ...(singleDiagnostic ? { performanceSegmentIndex: 0, performanceSegmentCount: 1 } : {}),
      });
    } catch (err: any) {
      if (signal) {
        signal.removeEventListener('abort', onExternalAbort);
      }
      if (this.activePlaybackAbortController === playbackAbortController) {
        this.activePlaybackAbortController = null;
      }
      if (
        requestToken !== this.requestCounter ||
        err?.name === 'AbortError' ||
        signal?.aborted
      ) {
        if (requestToken === this.requestCounter) {
          this.updateState({
            loadingMessageId: null,
            playingMessageId: null,
            pausedMessageId: null,
            activeMode: null,
            activePerformanceSegmentIndex: null,
            activePerformanceSegmentCount: 0,
          });
        }
        return { action: 'stopped', fromCache: false };
      }
      if (singleDiagnostic && singleDiagnostic.segments[0]) {
        singleDiagnostic.segments[0].cacheStatus = 'failed';
        singleDiagnostic.segments[0].apiRequestIssued = true;
        singleDiagnostic.segments[0].errorMessage = err?.message || 'Synthesis failed';
        singleDiagnostic.cacheMisses = 1;
        singleDiagnostic.apiRequests = 1;
        singleDiagnostic.synthesisFailures.push({
          segmentIndex: 0,
          message: err?.message || 'Synthesis failed',
          status: err?.status,
          timestamp: Date.now(),
        });
        this.notifyDiagnosticListeners();
      }
      this.updateState({
        loadingMessageId: null,
        playingMessageId: null,
        pausedMessageId: null,
        activeMode: null,
        activePerformanceSegmentIndex: null,
        activePerformanceSegmentCount: 0,
      });
      throw err;
    }

    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
    if (this.activePlaybackAbortController === playbackAbortController) {
      this.activePlaybackAbortController = null;
    }

    if (requestToken !== this.requestCounter || signal?.aborted) {
      return { action: 'stopped', fromCache: false };
    }

    if (singleDiagnostic && singleDiagnostic.segments[0]) {
      const segBytes = singleDiagnostic.segments[0].utf8Bytes;
      singleDiagnostic.segments[0].cacheStatus = 'miss';
      singleDiagnostic.segments[0].apiRequestIssued = true;
      singleDiagnostic.segments[0].actualModel = entry.model;
      singleDiagnostic.cacheMisses = 1;
      singleDiagnostic.apiRequests = 1;
      singleDiagnostic.totalUtf8BytesSent = segBytes;
      singleDiagnostic.estimatedFishAudioCostUsd = estimateFishAudioCostUsd(entry.model, segBytes);
      singleDiagnostic.playbackOrder.push(0);
      this.notifyDiagnosticListeners();
    }

    const { completionPromise } = await this.playBlob(
      messageId,
      entry.blob,
      requestToken,
      mode
    );
    return {
      action: 'playing',
      fromCache: false,
      actualModel: entry.model,
      fallbackUsed: entry.model !== effectiveModel,
      appliedTone: entry.resolution || effectiveResolution,
      deliveryPlan,
      completionPromise,
    };
  }

  /**
   * Executes a multi-step TTS delivery plan (e.g., Drama 3 Sequential Performance Synthesis,
   * speech -> real silence pause -> speech, or mid-line delivery shifts) in strict chronological
   * order. Uses bounded lookahead buffering so the next segment is ready before the current
   * segment finishes while avoiding wasted requests if playback stops early.
   */
  private async synthesizeAndPlayDeliveryPlan(params: {
    mode: FishAudioSegmentMode;
    messageId: string;
    speaker?: string;
    characterId?: string | null;
    bookId?: string | null;
    referenceId: string;
    effectiveModel: FishAudioModel;
    standardModel?: FishAudioStandardModel;
    performanceMode?: CharacterVoicePerformanceMode;
    allowFallbackToStandard?: boolean;
    format?: 'mp3' | 'wav' | 'opus';
    resolution: TtsToneResolution;
    deliveryPlan: TtsDeliveryPlan;
    autoToneEnabled?: boolean;
    inlineVocalCuesEnabled?: boolean;
    hasManualToneOverride?: boolean;
    apiKey?: string;
    requestToken: number;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<{
    action: 'playing' | 'stopped';
    fromCache: boolean;
    actualModel?: FishAudioModel;
    fallbackUsed?: boolean;
    appliedTone?: TtsToneResolution;
    deliveryPlan: TtsDeliveryPlan;
    completionPromise?: Promise<ClipCompletionOutcome>;
  }> {
    const {
      mode,
      messageId,
      speaker,
      characterId,
      bookId,
      referenceId,
      effectiveModel,
      standardModel,
      performanceMode,
      allowFallbackToStandard = false,
      format = 'mp3',
      resolution,
      deliveryPlan,
      autoToneEnabled,
      inlineVocalCuesEnabled,
      hasManualToneOverride,
      apiKey,
      requestToken,
      signal,
      timeoutMs,
    } = params;

    const speechSteps = deliveryPlan.steps.filter(
      (s): s is TtsSpeechStep => s.kind === 'speech'
    );
    if (speechSteps.length === 0) {
      return { action: 'stopped', fromCache: false, deliveryPlan };
    }

    const totalSpeechSegments = speechSteps.length;
    const isDrama3Performance = Boolean(deliveryPlan.performancePlan && mode === 'dialogue');
    const diagnostic =
      isDrama3Performance && deliveryPlan.performancePlan
        ? this.createPerformanceDiagnosticRecord({
            messageId,
            speaker,
            characterId,
            bookId,
            voiceId: referenceId,
            model: effectiveModel,
            plan: deliveryPlan.performancePlan,
            format,
            autoToneEnabled,
            inlineVocalCuesEnabled,
          })
        : null;

    const speechOrdinalByStepIndex = new Map<number, number>();
    speechSteps.forEach((s, ordinal) => {
      speechOrdinalByStepIndex.set(s.index, ordinal);
    });

    const stepFingerprints = new Map<number, string>();
    const preCachedSteps = new Set<number>();
    let allCached = true;
    for (const s of speechSteps) {
      const fp = buildAudioClipFingerprint({
        mode,
        model: effectiveModel,
        voiceId: referenceId,
        ttsDirectedText: s.ttsText,
        format,
        performanceMode: performanceMode || s.resolution?.performanceMode,
        autoToneEnabled,
        inlineVocalCuesEnabled,
        toneKey: s.resolution?.toneKey,
        emotion: s.resolution?.emotion,
        delivery: s.resolution?.delivery,
        s3ProOptions: effectiveModel === S3_PRO_FISH_AUDIO_MODEL ? { normalize: true } : undefined,
      });
      stepFingerprints.set(s.index, fp);
      if (this.audioCache.has(fp)) {
        preCachedSteps.add(s.index);
      } else {
        allCached = false;
      }
    }

    const playbackAbortController = new AbortController();
    this.activePlaybackAbortController = playbackAbortController;
    const onExternalAbort = () => {
      try {
        playbackAbortController.abort();
      } catch {
        // ignore
      }
    };
    if (signal) {
      if (signal.aborted) {
        onExternalAbort();
      } else {
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const cleanupController = () => {
      if (signal) {
        signal.removeEventListener('abort', onExternalAbort);
      }
      if (this.activePlaybackAbortController === playbackAbortController) {
        this.activePlaybackAbortController = null;
      }
    };

    if (!allCached) {
      this.updateState({
        loadingMessageId: messageId,
        playingMessageId: null,
        pausedMessageId: null,
        activeMode: mode,
        activePerformanceSegmentIndex: 0,
        activePerformanceSegmentCount: totalSpeechSegments,
      });
    }

    // Bounded lookahead synthesizer: ensures each uncached segment is fetched at most once,
    // caches each segment independently, and records accurate per-segment diagnostics.
    const stepPromises = new Map<number, Promise<CacheEntry>>();
    const ensureSpeechSegmentStarted = (ordinal: number): Promise<CacheEntry> | undefined => {
      const s = speechSteps[ordinal];
      if (!s) return undefined;
      const existing = stepPromises.get(s.index);
      if (existing) return existing;

      const diagSeg = diagnostic?.segments[ordinal];
      const fp = stepFingerprints.get(s.index)!;
      const cachedEntry = this.getCachedEntry(fp);
      if (cachedEntry) {
        this.usageTracker.record({
          bookId,
          mode,
          characterId: characterId || undefined,
          speakerName: speaker,
          voiceId: referenceId,
          model: cachedEntry.model,
          status: 'cached',
          inputText: s.ttsText,
          ...(isDrama3Performance
            ? {
                performanceSegmentIndex: ordinal,
                performanceSegmentCount: totalSpeechSegments,
              }
            : {}),
        });
        if (diagnostic && diagSeg && diagSeg.cacheStatus === 'pending') {
          diagSeg.cacheStatus = 'hit';
          diagSeg.apiRequestIssued = false;
          diagSeg.actualModel = cachedEntry.model;
          diagnostic.cacheHits += 1;
          this.notifyDiagnosticListeners();
        }
        const resolved = Promise.resolve(cachedEntry);
        stepPromises.set(s.index, resolved);
        return resolved;
      }

      const p = this.fetchSynthesizedBlob({
        mode,
        messageId,
        speaker,
        characterId,
        bookId,
        ttsDirectedText: s.ttsText,
        referenceId,
        effectiveModel,
        standardModel,
        performanceMode: performanceMode || s.resolution?.performanceMode,
        allowFallbackToStandard,
        format,
        resolution: s.resolution,
        autoToneEnabled,
        inlineVocalCuesEnabled,
        hasManualToneOverride,
        apiKey,
        signal: playbackAbortController.signal,
        timeoutMs,
        ...(isDrama3Performance
          ? {
              performanceSegmentIndex: ordinal,
              performanceSegmentCount: totalSpeechSegments,
            }
          : {}),
      }).then(
        (entry) => {
          if (diagnostic && diagSeg && diagSeg.cacheStatus === 'pending') {
            diagSeg.cacheStatus = 'miss';
            diagSeg.apiRequestIssued = true;
            diagSeg.actualModel = entry.model;
            diagnostic.cacheMisses += 1;
            diagnostic.apiRequests += 1;
            diagnostic.totalUtf8BytesSent += diagSeg.utf8Bytes;
            diagnostic.estimatedFishAudioCostUsd += estimateFishAudioCostUsd(
              entry.model,
              diagSeg.utf8Bytes
            );
            this.notifyDiagnosticListeners();
          }
          return entry;
        },
        (err: any) => {
          if (
            diagnostic &&
            diagSeg &&
            diagSeg.cacheStatus === 'pending' &&
            err?.name !== 'AbortError' &&
            !playbackAbortController.signal.aborted
          ) {
            diagSeg.cacheStatus = 'failed';
            diagSeg.apiRequestIssued = true;
            diagSeg.errorMessage = err?.message || 'Segment synthesis failed.';
            diagnostic.cacheMisses += 1;
            diagnostic.apiRequests += 1;
            diagnostic.synthesisFailures.push({
              segmentIndex: ordinal,
              message: err?.message || 'Segment synthesis failed.',
              status: err?.status,
              timestamp: Date.now(),
            });
            this.notifyDiagnosticListeners();
          }
          throw err;
        }
      );

      // Prevent unhandled rejection if an earlier step cancels or errors first
      p.catch(() => {});
      stepPromises.set(s.index, p);
      return p;
    };

    // For Drama 3 Sequential Performance Synthesis, use bounded lookahead of 2 segments
    // (current + next) so transitions stay seamless without firing unnecessary requests
    // for far-ahead segments if playback stops or fails early.
    const initialPrefetchCount = isDrama3Performance
      ? Math.min(2, speechSteps.length)
      : speechSteps.length;
    for (let ord = 0; ord < initialPrefetchCount; ord++) {
      ensureSpeechSegmentStarted(ord);
    }

    // Wait for the first speech step before entering 'playing' state so errors surface synchronously
    let firstEntry: CacheEntry;
    try {
      firstEntry = await ensureSpeechSegmentStarted(0)!;
    } catch (err: any) {
      try {
        playbackAbortController.abort();
      } catch {
        // ignore
      }
      cleanupController();
      if (
        requestToken !== this.requestCounter ||
        err?.name === 'AbortError' ||
        signal?.aborted
      ) {
        if (requestToken === this.requestCounter) {
          this.updateState({
            loadingMessageId: null,
            playingMessageId: null,
            pausedMessageId: null,
            activeMode: null,
            activePerformanceSegmentIndex: null,
            activePerformanceSegmentCount: 0,
          });
        }
        return { action: 'stopped', fromCache: false, deliveryPlan };
      }
      this.updateState({
        loadingMessageId: null,
        playingMessageId: null,
        pausedMessageId: null,
        activeMode: null,
        activePerformanceSegmentIndex: null,
        activePerformanceSegmentCount: 0,
      });
      throw err;
    }

    if (requestToken !== this.requestCounter || signal?.aborted) {
      cleanupController();
      return { action: 'stopped', fromCache: false, deliveryPlan };
    }

    const firstStepFp = stepFingerprints.get(speechSteps[0].index);
    if (firstStepFp) {
      this.messageIdToFingerprint.set(messageId, firstStepFp);
    }

    // Find the first step in deliveryPlan to start playing immediately
    const steps = deliveryPlan.steps;
    const firstStepIndex = steps.findIndex((st) => st.kind === 'speech');
    const isOnlyStep = firstStepIndex === steps.length - 1;

    if (diagnostic) {
      diagnostic.playbackOrder.push(0);
      this.notifyDiagnosticListeners();
    }

    this.updateState({
      activePerformanceSegmentIndex: 0,
      activePerformanceSegmentCount: totalSpeechSegments,
    });

    const firstPlay = await this.playBlob(
      messageId,
      firstEntry.blob,
      requestToken,
      mode,
      { keepPlayingStateOnEnd: !isOnlyStep }
    );

    const completionPromise: Promise<ClipCompletionOutcome> = (async () => {
      try {
        let outcome = await firstPlay.completionPromise;
        if (outcome !== 'ended' || requestToken !== this.requestCounter) {
          return outcome;
        }

        for (let idx = firstStepIndex + 1; idx < steps.length; idx++) {
          if (requestToken !== this.requestCounter || signal?.aborted) {
            return 'cancelled';
          }
          const step = steps[idx];
          const isLastStep = idx === steps.length - 1;

          if (step.kind === 'pause') {
            outcome = await this.waitForPauseStep(step.durationMs, requestToken);
            if (outcome !== 'ended' || requestToken !== this.requestCounter) {
              return outcome;
            }
            continue;
          }

          // Speech step
          const ordinal = speechOrdinalByStepIndex.get(step.index) ?? 0;

          let segEntry: CacheEntry;
          try {
            segEntry = await ensureSpeechSegmentStarted(ordinal)!;
          } catch {
            if (requestToken === this.requestCounter) {
              this.updateState({
                loadingMessageId: null,
                playingMessageId: null,
                pausedMessageId: null,
                activeMode: null,
                activePerformanceSegmentIndex: null,
                activePerformanceSegmentCount: 0,
              });
            }
            return requestToken === this.requestCounter ? 'error' : 'cancelled';
          }

          if (requestToken !== this.requestCounter || signal?.aborted) {
            return 'cancelled';
          }

          // Prefetch the next segment ONLY after the current segment is confirmed ready to play
          if (isDrama3Performance) {
            ensureSpeechSegmentStarted(ordinal + 1);
          }

          if (diagnostic) {
            diagnostic.playbackOrder.push(ordinal);
            this.notifyDiagnosticListeners();
          }

          this.updateState({
            activePerformanceSegmentIndex: ordinal,
            activePerformanceSegmentCount: totalSpeechSegments,
          });

          const segPlay = await this.playBlob(
            messageId,
            segEntry.blob,
            requestToken,
            mode,
            { keepPlayingStateOnEnd: !isLastStep }
          );
          outcome = await segPlay.completionPromise;
          if (outcome !== 'ended' || requestToken !== this.requestCounter) {
            return outcome;
          }
        }

        if (requestToken === this.requestCounter) {
          this.updateState({
            loadingMessageId: null,
            playingMessageId: null,
            pausedMessageId: null,
            activePerformanceSegmentIndex: null,
            activePerformanceSegmentCount: 0,
            ...(this.state.sequenceActive ? {} : { activeMode: null }),
          });
        }
        return 'ended';
      } finally {
        cleanupController();
      }
    })();

    return {
      action: 'playing',
      fromCache: allCached,
      actualModel: firstEntry.model,
      fallbackUsed: firstEntry.model !== effectiveModel,
      appliedTone: firstEntry.resolution || resolution,
      deliveryPlan,
      completionPromise,
    };
  }

  private resolveDialogueClipParams(options: PlayDialogueOptions) {
    const storedSettings = this.loadSettingsFn();

    // Strictly resolve ONLY the actual speaking character (never mentions, narration, or scene cast)
    const resolvedSpeakerChar =
      options.character ||
      (options.speaker && options.allCharacters?.length
        ? resolveCharacterAsset(options.characterId, options.speaker, options.allCharacters)
        : null);
    const resolvedCharacterId =
      options.characterId?.trim() || resolvedSpeakerChar?.id?.trim() || null;

    const routing = resolveCharacterTtsRouting({
      characterId: resolvedCharacterId,
      speakerName: options.speaker,
      isProtagonist: options.isProtagonist,
      bookId: options.bookId,
      bookVoiceRouting: options.bookVoiceRouting,
      explicitModelOverride: options.model,
      explicitTierOverride: options.tierOverride,
      explicitPerformanceModeOverride: options.performanceModeOverride,
      settings: storedSettings,
    });

    const effectiveModel: FishAudioModel = routing.model || routing.standardModel;
    // Strictly never allow silent fallback for S3 Pro; Drama 3 only when explicitly opted in
    const allowFallbackToStandard =
      effectiveModel === DRAMA_3_FISH_AUDIO_MODEL
        ? typeof options.allowFallbackToStandard === 'boolean'
          ? options.allowFallbackToStandard
          : routing.allowFallbackToStandard
        : false;
    const format: 'mp3' | 'wav' | 'opus' = options.format || 'mp3';

    const effectiveAutoTone =
      typeof options.autoToneEnabled === 'boolean'
        ? options.autoToneEnabled
        : storedSettings.autoEmotionEnabled !== false;

    const effectiveInlineCues =
      typeof options.inlineVocalCuesEnabled === 'boolean'
        ? options.inlineVocalCuesEnabled
        : storedSettings.inlineVocalCuesEnabled !== false;

    const manualNorm = options.toneOverride?.trim().toLowerCase();
    const hasManualToneOverride = Boolean(manualNorm && manualNorm !== 'auto');

    const toneInput = {
      dialogueText: options.text,
      speaker: options.speaker,
      narrationText: options.narrationText,
      character: resolvedSpeakerChar || options.character,
      allCharacters: options.allCharacters,
      isProtagonist: options.isProtagonist,
      aiEmotion: options.aiEmotion,
      aiExpression: options.aiExpression,
      aiVocalDelivery: options.aiVocalDelivery,
      recentHistory: options.recentHistory,
      previousTtsTone: options.previousTtsTone,
      relationshipHints: options.relationshipHints,
      model: effectiveModel,
      performanceMode: routing.performanceMode,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
      manualToneOverride: options.toneOverride,
    };

    // Selective Activation: ONLY NPC characters explicitly routed to Fish Audio Drama 3
    // enter Sequential Performance Synthesis. Standard TTS, No Voice, Player, and Narrator
    // retain the existing untouched TTS pipeline.
    const useDrama3PerformancePlanner = Boolean(
      !routing.voiceDisabled &&
        routing.tier === 'drama_3' &&
        effectiveModel === DRAMA_3_FISH_AUDIO_MODEL &&
        !options.isProtagonist
    );

    const prepared = useDrama3PerformancePlanner
      ? planDrama3Performance(toneInput).prepared
      : prepareFishAudioDialogue(toneInput);

    const mergedVoiceMap = {
      ...storedSettings.characterVoices,
      ...(options.customVoiceMap || {}),
    };
    const effectiveDefaultVoice =
      options.defaultVoiceIdOverride?.trim() || storedSettings.defaultVoiceId;

    const voiceRegistration = lookupRegisteredCharacterVoice({
      speakerName: options.speaker,
      character: resolvedSpeakerChar || options.character,
      customVoiceMap: mergedVoiceMap,
      voiceIdOverride: options.voiceIdOverride,
    });

    const referenceId =
      voiceRegistration.voiceId ||
      resolveCharacterVoiceId(
        options.speaker,
        mergedVoiceMap,
        effectiveDefaultVoice,
        storedSettings.narratorVoiceId
      );

    return {
      storedSettings,
      routing,
      resolvedCharacterId,
      effectiveModel,
      standardModel: routing.standardModel,
      allowFallbackToStandard,
      format,
      effectiveAutoTone,
      effectiveInlineCues,
      hasManualToneOverride,
      prepared,
      referenceId,
      hasRegisteredVoice: voiceRegistration.hasRegisteredVoice,
    };
  }

  private resolveNarrationClipParams(options: PlayNarrationOptions) {
    const storedSettings = this.loadSettingsFn();
    const standardModel = resolveStandardFishAudioModel(storedSettings);
    const hasBookContext = Boolean(options.bookId?.trim() || options.bookVoiceRouting);

    // Narrator NEVER gets bumped to Drama 3 by any character selection in the book.
    const effectiveModel: FishAudioModel = isValidFishAudioModel(options.model)
      ? options.model
      : hasBookContext
      ? standardModel
      : isValidFishAudioModel(storedSettings.model)
      ? storedSettings.model
      : standardModel;
    const format: 'mp3' | 'wav' | 'opus' = options.format || 'mp3';

    const effectiveAutoTone =
      typeof options.autoToneEnabled === 'boolean'
        ? options.autoToneEnabled
        : storedSettings.autoEmotionEnabled !== false;

    const manualNorm = options.toneOverride?.trim().toLowerCase();
    const hasManualToneOverride = Boolean(manualNorm && manualNorm !== 'auto');

    const prepared = prepareFishAudioNarration({
      narrationText: options.narrationText,
      model: effectiveModel,
      autoToneEnabled: effectiveAutoTone,
      manualToneOverride: options.toneOverride,
    });

    const effectiveDefaultVoice =
      options.defaultVoiceIdOverride?.trim() || storedSettings.defaultVoiceId;
    const effectiveNarratorOverride =
      options.narratorVoiceIdOverride?.trim() || storedSettings.narratorVoiceId;

    // Strictly resolves via the dedicated Narrator voice config — NEVER via a character speaker.
    const referenceId = resolveNarratorVoiceId(
      storedSettings.characterVoices,
      effectiveNarratorOverride,
      effectiveDefaultVoice
    );

    return {
      storedSettings,
      effectiveModel,
      standardModel,
      format,
      effectiveAutoTone,
      hasManualToneOverride,
      prepared,
      referenceId,
      hasRegisteredVoice: !isPlaceholderVoiceId(referenceId),
    };
  }

  /**
   * Resolves a FishAudioSequenceItem into its canonical synthesis descriptor (voice, model,
   * directed text, delivery plan, fingerprint, enabled flag, and player-dialogue boundary check)
   * without triggering any network request or playback side effects.
   */
  resolveClipDescriptor(item: FishAudioSequenceItem): ResolvedClipDescriptor {
    if (item.mode === 'narrative') {
      const {
        storedSettings,
        effectiveModel,
        standardModel,
        format,
        effectiveAutoTone,
        hasManualToneOverride,
        prepared,
        referenceId,
        hasRegisteredVoice,
      } = this.resolveNarrationClipParams(item);
      const fingerprint = buildAudioClipFingerprint({
        mode: 'narrative',
        model: effectiveModel,
        voiceId: referenceId,
        ttsDirectedText: prepared.ttsText,
        format,
        autoToneEnabled: effectiveAutoTone,
        inlineVocalCuesEnabled: false,
        toneKey: prepared.resolution?.toneKey,
      });
      const narrativeEnabled = Boolean(
        item.forcePlay || storedSettings.narrativeTtsEnabled !== false
      );
      const hasPlayableAudio = Boolean(prepared.cleanSpokenText);
      const voiceUnavailableReason: ResolvedClipDescriptor['voiceUnavailableReason'] =
        !narrativeEnabled
          ? 'narrative_tts_disabled'
          : !hasRegisteredVoice
          ? 'missing_voice'
          : !hasPlayableAudio
          ? 'empty_text'
          : null;
      return {
        messageId: item.messageId,
        mode: 'narrative',
        speaker: 'Narrator',
        characterId: 'narrator',
        bookId: item.bookId || null,
        voiceId: referenceId,
        model: effectiveModel,
        standardModel,
        routingTier: effectiveModel === DRAMA_3_FISH_AUDIO_MODEL ? 'drama_3' : 'standard',
        voiceDisabled: false,
        allowFallbackToStandard: false,
        format,
        cleanSpokenText: prepared.cleanSpokenText,
        ttsDirectedText: prepared.ttsText,
        fingerprint,
        resolution: prepared.resolution,
        hasPlayableAudio,
        autoToneEnabled: effectiveAutoTone,
        inlineVocalCuesEnabled: false,
        hasManualToneOverride,
        enabled: narrativeEnabled,
        isPlayerDialogue: false,
        hasRegisteredVoice,
        voiceUnavailableReason,
      };
    }

    const {
      storedSettings,
      routing,
      resolvedCharacterId,
      effectiveModel,
      standardModel,
      allowFallbackToStandard,
      format,
      effectiveAutoTone,
      effectiveInlineCues,
      hasManualToneOverride,
      prepared,
      referenceId,
      hasRegisteredVoice,
    } = this.resolveDialogueClipParams(item);
    const hasSpeechStep = prepared.deliveryPlan.steps.some((s) => s.kind === 'speech');
    const singleSpeechStep =
      prepared.deliveryPlan.steps.length === 1 && prepared.deliveryPlan.steps[0].kind === 'speech'
        ? prepared.deliveryPlan.steps[0]
        : null;
    const resolvedStepRes = singleSpeechStep ? singleSpeechStep.resolution : prepared.resolution;
    const fingerprint = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: effectiveModel,
      voiceId: referenceId,
      ttsDirectedText: singleSpeechStep ? singleSpeechStep.ttsText : prepared.ttsText,
      format,
      performanceMode: routing.performanceMode,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
      toneKey: resolvedStepRes?.toneKey,
      emotion: resolvedStepRes?.emotion,
      delivery: resolvedStepRes?.delivery,
      s3ProOptions: effectiveModel === S3_PRO_FISH_AUDIO_MODEL ? { normalize: true } : undefined,
    });
    const dialogueChannelEnabled = Boolean(
      item.forcePlay || storedSettings.dialogueTtsEnabled !== false
    );
    const hasPlayableAudio = Boolean(prepared.cleanSpokenText) || hasSpeechStep;
    const voiceUnavailableReason: ResolvedClipDescriptor['voiceUnavailableReason'] =
      routing.voiceDisabled
        ? 'voice_disabled'
        : !dialogueChannelEnabled
        ? 'dialogue_tts_disabled'
        : !hasRegisteredVoice
        ? 'missing_voice'
        : !hasPlayableAudio
        ? 'empty_text'
        : null;
    return {
      messageId: item.messageId,
      mode: 'dialogue',
      speaker: item.speaker,
      characterId: resolvedCharacterId,
      bookId: item.bookId || null,
      voiceId: referenceId,
      model: effectiveModel,
      standardModel,
      routingTier: routing.tier,
      performanceMode: routing.performanceMode,
      voiceDisabled: routing.voiceDisabled,
      allowFallbackToStandard,
      format,
      cleanSpokenText: prepared.cleanSpokenText,
      ttsDirectedText: prepared.ttsText,
      fingerprint,
      resolution: prepared.resolution,
      deliveryPlan: prepared.deliveryPlan,
      hasPlayableAudio,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
      hasManualToneOverride,
      enabled: Boolean(!routing.voiceDisabled && dialogueChannelEnabled),
      isPlayerDialogue: Boolean(item.isProtagonist),
      hasRegisteredVoice,
      voiceUnavailableReason,
    };
  }

  /**
   * Returns true if the exact clip (including ALL speech segments of a multi-segment delivery plan)
   * is already cached and ready for immediate zero-delay playback.
   */
  isClipPrepared(item: FishAudioSequenceItem): boolean {
    const desc = this.resolveClipDescriptor(item);
    if (
      desc.isPlayerDialogue ||
      desc.voiceDisabled ||
      !desc.enabled ||
      !desc.hasPlayableAudio
    ) {
      return false;
    }
    const speechSteps =
      desc.deliveryPlan?.steps.filter((s): s is TtsSpeechStep => s.kind === 'speech') || [];
    const s3Opts = desc.model === S3_PRO_FISH_AUDIO_MODEL ? { normalize: true } : undefined;
    if (speechSteps.length > 1) {
      return speechSteps.every((step) =>
        this.audioCache.has(
          buildAudioClipFingerprint({
            mode: desc.mode,
            model: desc.model,
            voiceId: desc.voiceId,
            ttsDirectedText: step.ttsText,
            format: desc.format,
            performanceMode: step.resolution?.performanceMode || desc.performanceMode,
            autoToneEnabled: desc.autoToneEnabled,
            inlineVocalCuesEnabled: desc.inlineVocalCuesEnabled,
            toneKey: step.resolution?.toneKey,
            emotion: step.resolution?.emotion,
            delivery: step.resolution?.delivery,
            s3ProOptions: s3Opts,
          })
        )
      );
    }
    if (speechSteps.length === 1) {
      return this.audioCache.has(
        buildAudioClipFingerprint({
          mode: desc.mode,
          model: desc.model,
          voiceId: desc.voiceId,
          ttsDirectedText: speechSteps[0].ttsText,
          format: desc.format,
          performanceMode: speechSteps[0].resolution?.performanceMode || desc.performanceMode,
          autoToneEnabled: desc.autoToneEnabled,
          inlineVocalCuesEnabled: desc.inlineVocalCuesEnabled,
          toneKey: speechSteps[0].resolution?.toneKey,
          emotion: speechSteps[0].resolution?.emotion,
          delivery: speechSteps[0].resolution?.delivery,
          s3ProOptions: s3Opts,
        })
      );
    }
    return this.audioCache.has(desc.fingerprint);
  }

  /**
   * Prepares (synthesizes and caches) audio for an upcoming narration or NPC dialogue clip
   * (including all segments of a multi-segment delivery plan) WITHOUT interrupting active audio.
   * Strictly refuses player dialogue and No Voice characters (never calls Fish Audio TTS).
   */
  async prepareClip(
    item: FishAudioSequenceItem,
    options?: { signal?: AbortSignal; timeoutMs?: number; isBackgroundPreload?: boolean }
  ): Promise<PrepareClipResult> {
    const desc = this.resolveClipDescriptor(item);
    if (desc.isPlayerDialogue) {
      return { status: 'skipped_player_boundary', fromCache: false };
    }
    if (desc.voiceDisabled || !desc.enabled) {
      return {
        status: 'disabled',
        fromCache: false,
        voiceDisabled: desc.voiceDisabled,
        unavailableReason: desc.voiceUnavailableReason,
      };
    }
    if (
      options?.isBackgroundPreload &&
      (desc.model === DRAMA_3_FISH_AUDIO_MODEL || desc.model === S3_PRO_FISH_AUDIO_MODEL) &&
      this.failedFingerprints.has(desc.fingerprint)
    ) {
      const modelLabel =
        desc.model === DRAMA_3_FISH_AUDIO_MODEL ? 'Drama 3' : 'S3 Pro';
      throw new FishAudioTtsError(
        `Fish Audio ${modelLabel} previously failed for ${desc.speaker || 'this character'}; skipping automatic background retry to avoid duplicate requests.`,
        {
          model: desc.model,
          isPremiumModelFailure: desc.model === DRAMA_3_FISH_AUDIO_MODEL,
          characterId: desc.characterId || undefined,
          speaker: desc.speaker,
          fallbackAttempted: false,
        }
      );
    }
    if (!desc.hasRegisteredVoice) {
      return {
        status: 'missing_voice',
        fromCache: false,
        unavailableReason: 'missing_voice',
      };
    }
    if (!desc.hasPlayableAudio) {
      return { status: 'empty', fromCache: false, unavailableReason: 'empty_text' };
    }

    const speechSteps =
      desc.deliveryPlan?.steps.filter((s): s is TtsSpeechStep => s.kind === 'speech') || [];

    const s3Opts = desc.model === S3_PRO_FISH_AUDIO_MODEL ? { normalize: true } : undefined;
    if (speechSteps.length > 1) {
      let allCached = true;
      for (const step of speechSteps) {
        const fp = buildAudioClipFingerprint({
          mode: desc.mode,
          model: desc.model,
          voiceId: desc.voiceId,
          ttsDirectedText: step.ttsText,
          format: desc.format,
          performanceMode: step.resolution?.performanceMode || desc.performanceMode,
          autoToneEnabled: desc.autoToneEnabled,
          inlineVocalCuesEnabled: desc.inlineVocalCuesEnabled,
          toneKey: step.resolution?.toneKey,
          emotion: step.resolution?.emotion,
          delivery: step.resolution?.delivery,
          s3ProOptions: s3Opts,
        });
        if (!this.getCachedEntry(fp)) {
          allCached = false;
        }
      }
      if (allCached) {
        return {
          status: 'ready',
          fromCache: true,
          fingerprint: desc.fingerprint,
          voiceId: desc.voiceId,
          model: desc.model,
          actualModel: desc.model,
          performanceMode: desc.performanceMode,
          fallbackUsed: false,
          resolution: desc.resolution,
        };
      }
      if (options?.signal?.aborted) {
        return { status: 'aborted', fromCache: false };
      }
      try {
        const isDrama3Perf = Boolean(desc.deliveryPlan?.performancePlan);
        const entries = await Promise.all(
          speechSteps.map((step, ordinal) =>
            this.fetchSynthesizedBlob({
              mode: desc.mode,
              messageId: item.messageId,
              speaker: desc.speaker,
              characterId: desc.characterId,
              bookId: desc.bookId,
              ttsDirectedText: step.ttsText,
              referenceId: desc.voiceId,
              effectiveModel: desc.model,
              standardModel: desc.standardModel,
              performanceMode: step.resolution?.performanceMode || desc.performanceMode,
              allowFallbackToStandard: desc.allowFallbackToStandard,
              format: desc.format,
              s3ProOptions: s3Opts,
              resolution: step.resolution,
              autoToneEnabled: desc.autoToneEnabled,
              inlineVocalCuesEnabled: desc.inlineVocalCuesEnabled,
              hasManualToneOverride: desc.hasManualToneOverride,
              apiKey: item.apiKey,
              signal: options?.signal,
              timeoutMs: options?.timeoutMs,
              isBackgroundPreload: options?.isBackgroundPreload,
              ...(isDrama3Perf
                ? {
                    performanceSegmentIndex: ordinal,
                    performanceSegmentCount: speechSteps.length,
                  }
                : {}),
            })
          )
        );
        const actualModel = entries[0]?.model || desc.model;
        return {
          status: 'ready',
          fromCache: false,
          fingerprint: desc.fingerprint,
          voiceId: desc.voiceId,
          model: actualModel,
          actualModel,
          performanceMode: desc.performanceMode,
          fallbackUsed: actualModel !== desc.model,
          resolution: desc.resolution,
        };
      } catch (err: any) {
        if (err?.name === 'AbortError' || options?.signal?.aborted) {
          return { status: 'aborted', fromCache: false };
        }
        throw err;
      }
    }

    const singleText = speechSteps.length === 1 ? speechSteps[0].ttsText : desc.ttsDirectedText;
    const singleResolution =
      speechSteps.length === 1 ? speechSteps[0].resolution : desc.resolution;
    const singleFp = buildAudioClipFingerprint({
      mode: desc.mode,
      model: desc.model,
      voiceId: desc.voiceId,
      ttsDirectedText: singleText,
      format: desc.format,
      performanceMode: singleResolution?.performanceMode || desc.performanceMode,
      autoToneEnabled: desc.autoToneEnabled,
      inlineVocalCuesEnabled: desc.inlineVocalCuesEnabled,
      toneKey: singleResolution?.toneKey,
      emotion: singleResolution?.emotion,
      delivery: singleResolution?.delivery,
      s3ProOptions: s3Opts,
    });

    const cached = this.getCachedEntry(singleFp);
    if (cached) {
      this.messageIdToFingerprint.set(item.messageId, singleFp);
      return {
        status: 'ready',
        fromCache: true,
        fingerprint: singleFp,
        voiceId: desc.voiceId,
        model: cached.model,
        actualModel: cached.model,
        fallbackUsed: false,
        resolution: cached.resolution || singleResolution,
      };
    }

    if (options?.signal?.aborted) {
      return { status: 'aborted', fromCache: false };
    }

    try {
      const entry = await this.fetchSynthesizedBlob({
        mode: desc.mode,
        messageId: item.messageId,
        speaker: desc.speaker,
        characterId: desc.characterId,
        bookId: desc.bookId,
        ttsDirectedText: singleText,
        referenceId: desc.voiceId,
        effectiveModel: desc.model,
        standardModel: desc.standardModel,
        performanceMode: singleResolution?.performanceMode || desc.performanceMode,
        allowFallbackToStandard: desc.allowFallbackToStandard,
        format: desc.format,
        s3ProOptions: s3Opts,
        resolution: singleResolution,
        autoToneEnabled: desc.autoToneEnabled,
        inlineVocalCuesEnabled: desc.inlineVocalCuesEnabled,
        hasManualToneOverride: desc.hasManualToneOverride,
        apiKey: item.apiKey,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
        isBackgroundPreload: options?.isBackgroundPreload,
      });
      return {
        status: 'ready',
        fromCache: false,
        fingerprint: entry.fingerprint,
        voiceId: entry.voiceId,
        model: entry.model,
        actualModel: entry.model,
        performanceMode: desc.performanceMode,
        fallbackUsed: entry.model !== desc.model,
        resolution: entry.resolution || singleResolution,
      };
    } catch (err: any) {
      if (err?.name === 'AbortError' || options?.signal?.aborted) {
        return { status: 'aborted', fromCache: false };
      }
      throw err;
    }
  }

  /**
   * Plays an eligible narration or NPC dialogue clip immediately from cache if already prepared,
   * or synthesizes (sharing any in-flight preparation request) and plays it, returning a
   * completionPromise that settles when ALL segments & pauses end, are cancelled, or error.
   * Strictly refuses player dialogue and No Voice characters (never triggers a TTS request).
   */
  async playPreparedOrSynthesizeClip(
    item: FishAudioSequenceItem,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<PlayPreparedClipResult> {
    const desc = this.resolveClipDescriptor(item);
    if (desc.isPlayerDialogue) {
      return { action: 'skipped_player_boundary', fromCache: false };
    }
    if (desc.voiceDisabled || !desc.enabled) {
      return {
        action: 'voice_disabled',
        fromCache: false,
        unavailableReason: desc.voiceUnavailableReason,
      };
    }
    if (!desc.hasRegisteredVoice) {
      return {
        action: 'missing_voice',
        fromCache: false,
        unavailableReason: 'missing_voice',
      };
    }
    if (!desc.hasPlayableAudio) {
      return {
        action: 'disabled',
        fromCache: false,
        unavailableReason: 'empty_text',
      };
    }

    const res = await this.synthesizeAndPlayClip({
      mode: desc.mode,
      messageId: item.messageId,
      speaker: desc.speaker,
      characterId: desc.characterId,
      bookId: desc.bookId,
      ttsDirectedText: desc.ttsDirectedText,
      referenceId: desc.voiceId,
      effectiveModel: desc.model,
      standardModel: desc.standardModel,
      performanceMode: desc.performanceMode,
      allowFallbackToStandard: desc.allowFallbackToStandard,
      format: desc.format,
      resolution: desc.resolution,
      deliveryPlan: desc.deliveryPlan,
      autoToneEnabled: desc.autoToneEnabled,
      inlineVocalCuesEnabled: desc.inlineVocalCuesEnabled,
      hasManualToneOverride: desc.hasManualToneOverride,
      apiKey: item.apiKey,
      cancelSequence: true,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });

    return {
      action: res.action,
      fromCache: res.fromCache,
      actualModel: res.actualModel,
      fallbackUsed: res.fallbackUsed,
      appliedTone: res.appliedTone,
      deliveryPlan: res.deliveryPlan,
      completionPromise: res.completionPromise,
    };
  }

  /**
   * Plays or stops dialogue audio for `messageId`.
   * - Reads saved character voice mappings, fallback ID, per-character model tier, and delivery toggles.
   * - Clicking while `messageId` is playing stops it immediately.
   * - Clicking while `messageId` is paused resumes it seamlessly.
   * - Clicking on a different line immediately stops the previous line.
   * - Reuses cached MP3 Blob(s) on repeated clicks when voice, model, and emotional delivery match.
   * - Never triggers TTS for `No Voice` characters or default player/protagonist dialogue.
   */
  async togglePlayDialogue(
    options: PlayDialogueOptions
  ): Promise<{
    action: 'playing' | 'stopped' | 'disabled';
    fromCache?: boolean;
    actualModel?: FishAudioModel;
    fallbackUsed?: boolean;
    appliedTone?: TtsToneResolution;
    deliveryPlan?: TtsDeliveryPlan;
  }> {
    const { messageId } = options;

    if (
      this.state.playingMessageId === messageId ||
      this.state.loadingMessageId === messageId
    ) {
      this.stop();
      return { action: 'stopped' };
    }

    if (this.state.pausedMessageId === messageId) {
      await this.resume();
      return { action: 'playing' };
    }

    const {
      storedSettings,
      routing,
      resolvedCharacterId,
      effectiveModel,
      standardModel,
      allowFallbackToStandard,
      format,
      effectiveAutoTone,
      effectiveInlineCues,
      hasManualToneOverride,
      prepared,
      referenceId,
    } = this.resolveDialogueClipParams(options);

    // Strictly skip when speaker is configured as No Voice (including Player default 'none')
    if (routing.voiceDisabled) {
      return { action: 'disabled' };
    }

    // Preserve protagonist protection unless explicitly opted in via book playerVoiceTier
    if (options.isProtagonist && routing.routingSource !== 'player_book_override') {
      return { action: 'disabled' };
    }

    if (!options.forcePlay && storedSettings.dialogueTtsEnabled === false) {
      return { action: 'disabled' };
    }

    const hasPlayableSpeech =
      Boolean(prepared.cleanSpokenText) ||
      prepared.deliveryPlan.steps.some((s) => s.kind === 'speech');
    if (!hasPlayableSpeech) {
      throw new FishAudioTtsError('No spoken dialogue text found in this beat.', {
        isAuthOrCreditError: false,
        isNetworkError: false,
      });
    }

    const res = await this.synthesizeAndPlayClip({
      mode: 'dialogue',
      messageId,
      speaker: options.speaker,
      characterId: resolvedCharacterId,
      bookId: options.bookId,
      ttsDirectedText: prepared.ttsText,
      referenceId,
      effectiveModel,
      standardModel,
      performanceMode: routing.performanceMode,
      allowFallbackToStandard,
      format,
      resolution: prepared.resolution,
      deliveryPlan: prepared.deliveryPlan,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
      hasManualToneOverride,
      apiKey: options.apiKey,
      cancelSequence: true,
    });

    return {
      action: res.action,
      fromCache: res.fromCache,
      actualModel: res.actualModel,
      fallbackUsed: res.fallbackUsed,
      appliedTone: res.appliedTone,
      deliveryPlan: res.deliveryPlan,
    };
  }

  /**
   * Starts or resumes dialogue playback for `messageId` (does not toggle-stop when already playing).
   * Never triggers TTS for `No Voice` characters or default player/protagonist dialogue.
   */
  async playDialogue(
    options: PlayDialogueOptions
  ): Promise<{
    action: 'playing' | 'stopped' | 'disabled';
    fromCache?: boolean;
    actualModel?: FishAudioModel;
    fallbackUsed?: boolean;
    appliedTone?: TtsToneResolution;
    deliveryPlan?: TtsDeliveryPlan;
  }> {
    if (this.state.pausedMessageId === options.messageId) {
      await this.resume();
      return { action: 'playing' };
    }
    const {
      storedSettings,
      routing,
      resolvedCharacterId,
      effectiveModel,
      standardModel,
      allowFallbackToStandard,
      format,
      effectiveAutoTone,
      effectiveInlineCues,
      hasManualToneOverride,
      prepared,
      referenceId,
    } = this.resolveDialogueClipParams(options);

    if (routing.voiceDisabled) {
      return { action: 'disabled' };
    }

    if (options.isProtagonist && routing.routingSource !== 'player_book_override') {
      return { action: 'disabled' };
    }

    if (!options.forcePlay && storedSettings.dialogueTtsEnabled === false) {
      return { action: 'disabled' };
    }

    const hasPlayableSpeech =
      Boolean(prepared.cleanSpokenText) ||
      prepared.deliveryPlan.steps.some((s) => s.kind === 'speech');
    if (!hasPlayableSpeech) {
      throw new FishAudioTtsError('No spoken dialogue text found in this beat.', {
        isAuthOrCreditError: false,
        isNetworkError: false,
      });
    }

    const res = await this.synthesizeAndPlayClip({
      mode: 'dialogue',
      messageId: options.messageId,
      speaker: options.speaker,
      characterId: resolvedCharacterId,
      bookId: options.bookId,
      ttsDirectedText: prepared.ttsText,
      referenceId,
      effectiveModel,
      standardModel,
      performanceMode: routing.performanceMode,
      allowFallbackToStandard,
      format,
      resolution: prepared.resolution,
      deliveryPlan: prepared.deliveryPlan,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
      hasManualToneOverride,
      apiKey: options.apiKey,
      cancelSequence: true,
    });

    return {
      action: res.action,
      fromCache: res.fromCache,
      actualModel: res.actualModel,
      fallbackUsed: res.fallbackUsed,
      appliedTone: res.appliedTone,
      deliveryPlan: res.deliveryPlan,
    };
  }

  /**
   * Plays narrative prose using the dedicated Narrator voice configuration and Standard TTS model.
   * Never uses a character's voice, emotional tone, or Drama 3 tier.
   */
  async playNarration(
    options: PlayNarrationOptions
  ): Promise<{
    action: 'playing' | 'stopped' | 'disabled';
    fromCache?: boolean;
    actualModel?: FishAudioModel;
    appliedTone?: TtsToneResolution;
  }> {
    if (this.state.pausedMessageId === options.messageId) {
      await this.resume();
      return { action: 'playing' };
    }

    const {
      storedSettings,
      effectiveModel,
      standardModel,
      format,
      effectiveAutoTone,
      hasManualToneOverride,
      prepared,
      referenceId,
    } = this.resolveNarrationClipParams(options);

    if (!options.forcePlay && storedSettings.narrativeTtsEnabled === false) {
      return { action: 'disabled' };
    }

    if (!prepared.cleanSpokenText) {
      throw new FishAudioTtsError('No narrative text found in this beat.', {
        isAuthOrCreditError: false,
        isNetworkError: false,
      });
    }

    const res = await this.synthesizeAndPlayClip({
      mode: 'narrative',
      messageId: options.messageId,
      speaker: 'Narrator',
      characterId: 'narrator',
      bookId: options.bookId,
      ttsDirectedText: prepared.ttsText,
      referenceId,
      effectiveModel,
      standardModel,
      allowFallbackToStandard: false,
      format,
      resolution: prepared.resolution,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: false,
      hasManualToneOverride,
      apiKey: options.apiKey,
      cancelSequence: true,
    });

    return {
      action: res.action,
      fromCache: res.fromCache,
      actualModel: res.actualModel,
      appliedTone: res.appliedTone,
    };
  }

  async togglePlayNarration(
    options: PlayNarrationOptions
  ): Promise<{
    action: 'playing' | 'stopped' | 'disabled';
    fromCache?: boolean;
    actualModel?: FishAudioModel;
    appliedTone?: TtsToneResolution;
  }> {
    if (
      this.state.playingMessageId === options.messageId ||
      this.state.loadingMessageId === options.messageId
    ) {
      this.stop();
      return { action: 'stopped' };
    }
    return this.playNarration(options);
  }

  /**
   * Plays an ordered list of narrative and dialogue segments sequentially using the shared
   * Fish Audio TTS pipeline, guaranteeing segment order and zero overlapping audio.
   * Automatically skips player dialogue and No Voice characters so they never trigger TTS.
   */
  async playSequence(
    items: FishAudioSequenceItem[]
  ): Promise<{ action: 'completed' | 'cancelled' | 'disabled'; playedCount: number }> {
    this.stop();
    const mySeqToken = ++this.sequenceToken;

    const playable = items.filter((item) => {
      const desc = this.resolveClipDescriptor(item);
      return !desc.isPlayerDialogue && !desc.voiceDisabled && desc.enabled && desc.hasPlayableAudio;
    });

    if (playable.length === 0) {
      return { action: 'disabled', playedCount: 0 };
    }

    let playedCount = 0;
    this.updateState({
      sequenceActive: true,
      sequenceIndex: 0,
      sequenceLength: playable.length,
    });

    try {
      for (let i = 0; i < playable.length; i++) {
        if (mySeqToken !== this.sequenceToken) {
          return { action: 'cancelled', playedCount };
        }

        const item = playable[i];
        this.updateState({
          sequenceActive: true,
          sequenceIndex: i,
          sequenceLength: playable.length,
        });

        let playResult: {
          action: 'playing' | 'stopped';
          completionPromise?: Promise<ClipCompletionOutcome>;
        };

        if (item.mode === 'narrative') {
          const {
            effectiveModel,
            standardModel,
            format,
            effectiveAutoTone,
            hasManualToneOverride,
            prepared,
            referenceId,
          } = this.resolveNarrationClipParams(item);
          playResult = await this.synthesizeAndPlayClip({
            mode: 'narrative',
            messageId: item.messageId,
            speaker: 'Narrator',
            characterId: 'narrator',
            bookId: item.bookId,
            ttsDirectedText: prepared.ttsText,
            referenceId,
            effectiveModel,
            standardModel,
            allowFallbackToStandard: false,
            format,
            resolution: prepared.resolution,
            autoToneEnabled: effectiveAutoTone,
            inlineVocalCuesEnabled: false,
            hasManualToneOverride,
            apiKey: item.apiKey,
            cancelSequence: false,
          });
        } else {
          const {
            resolvedCharacterId,
            effectiveModel,
            standardModel,
            allowFallbackToStandard,
            format,
            effectiveAutoTone,
            effectiveInlineCues,
            hasManualToneOverride,
            prepared,
            referenceId,
          } = this.resolveDialogueClipParams(item);
          playResult = await this.synthesizeAndPlayClip({
            mode: 'dialogue',
            messageId: item.messageId,
            speaker: item.speaker,
            characterId: resolvedCharacterId,
            bookId: item.bookId,
            ttsDirectedText: prepared.ttsText,
            referenceId,
            effectiveModel,
            standardModel,
            allowFallbackToStandard,
            format,
            resolution: prepared.resolution,
            deliveryPlan: prepared.deliveryPlan,
            autoToneEnabled: effectiveAutoTone,
            inlineVocalCuesEnabled: effectiveInlineCues,
            hasManualToneOverride,
            apiKey: item.apiKey,
            cancelSequence: false,
          });
        }

        if (playResult.action !== 'playing' || !playResult.completionPromise) {
          return { action: 'cancelled', playedCount };
        }

        playedCount++;
        const outcome = await playResult.completionPromise;
        if (outcome !== 'ended' || mySeqToken !== this.sequenceToken) {
          return { action: 'cancelled', playedCount };
        }
      }

      if (mySeqToken === this.sequenceToken) {
        this.updateState({
          activeMode: null,
          sequenceActive: false,
          sequenceIndex: 0,
          sequenceLength: 0,
        });
      }
      return { action: 'completed', playedCount };
    } catch (err) {
      if (mySeqToken === this.sequenceToken) {
        this.updateState({
          activeMode: null,
          sequenceActive: false,
          sequenceIndex: 0,
          sequenceLength: 0,
        });
      }
      throw err;
    }
  }

  /**
   * Non-mutating Voice Comparison Lab synthesizer.
   * Generates (or retrieves from cache) audio for an explicit model + performance mode + voice ID
   * without altering any saved character configuration, book voice routing, or Narrator settings.
   * Never silently falls back to another model on failure.
   */
  async synthesizeComparisonSample(
    options: VoiceComparisonSampleOptions
  ): Promise<VoiceComparisonSampleResult> {
    const startedAt = Date.now();
    const cleanVoiceId = options.voiceId.trim();
    const format: 'mp3' | 'wav' | 'opus' = options.format || 'mp3';
    const effectiveAutoTone = options.autoToneEnabled !== false;
    const effectiveInlineCues = options.inlineVocalCuesEnabled !== false;

    const toneInput = {
      dialogueText: options.text,
      speaker: options.speaker || 'Character',
      narrationText: options.narrationText,
      character: options.character || null,
      aiEmotion: options.aiEmotion || null,
      aiVocalDelivery: options.aiVocalDelivery || null,
      model: options.model,
      performanceMode: options.performanceMode,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
    };

    const prepared =
      options.model === DRAMA_3_FISH_AUDIO_MODEL
        ? planDrama3Performance(toneInput).prepared
        : prepareFishAudioDialogue(toneInput);

    const speechSteps = prepared.deliveryPlan.steps.filter(
      (s): s is TtsSpeechStep => s.kind === 'speech'
    );
    const primaryStep = speechSteps[0];
    const sentText = primaryStep ? primaryStep.ttsText : prepared.ttsText;
    const resolution = primaryStep ? primaryStep.resolution : prepared.resolution;

    if (!sentText.trim()) {
      throw new FishAudioTtsError('Enter sample dialogue text before generating comparison audio.', {
        model: options.model,
      });
    }

    const effectiveS3Opts: FishAudioS3ProRequestOptions | undefined =
      options.model === S3_PRO_FISH_AUDIO_MODEL
        ? options.s3ProOptions || { normalize: true }
        : undefined;

    const fingerprint = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: options.model,
      voiceId: cleanVoiceId,
      ttsDirectedText: sentText,
      format,
      performanceMode: options.performanceMode,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
      toneKey: resolution?.toneKey,
      emotion: resolution?.emotion,
      delivery: resolution?.delivery,
      s3ProOptions: effectiveS3Opts,
    });

    const cached = this.getCachedEntry(fingerprint);
    if (cached) {
      const inputUtf8Bytes = measureUtf8Bytes(sentText);
      const billedBytes =
        typeof cached.reportedBilledBytes === 'number'
          ? cached.reportedBilledBytes
          : inputUtf8Bytes;
      this.usageTracker.record({
        bookId: options.bookId || null,
        mode: 'dialogue',
        characterId: options.characterId || undefined,
        speakerName: options.speaker || 'Comparison Lab',
        voiceId: cleanVoiceId,
        model: cached.model,
        performanceMode: options.performanceMode,
        status: 'cached',
        inputText: sentText,
        reportedBilledBytes: cached.reportedBilledBytes,
        usageSource: cached.usageSource,
      });
      return {
        status: 'ok',
        model: cached.model,
        performanceMode: options.performanceMode,
        voiceId: cleanVoiceId,
        cleanSpokenText: prepared.cleanSpokenText,
        sentText,
        appliedTag: resolution?.instructionTag || null,
        segmentCount: Math.max(1, speechSteps.length),
        fromCache: true,
        audioBlob: cached.blob,
        inputUtf8Bytes,
        reportedBilledBytes: cached.reportedBilledBytes,
        usageSource: cached.usageSource || 'estimated_utf8_bytes',
        estimatedCostUsd: estimateFishAudioCostUsd(cached.model, billedBytes),
        durationMs: Date.now() - startedAt,
        resolution,
      };
    }

    const clipId = `__comparison_${options.model}_${options.performanceMode}_${Date.now()}`;
    const entry = await this.fetchSynthesizedBlob({
      mode: 'dialogue',
      messageId: clipId,
      speaker: options.speaker || 'Comparison Lab',
      characterId: options.characterId || null,
      bookId: options.bookId || null,
      ttsDirectedText: sentText,
      referenceId: cleanVoiceId,
      effectiveModel: options.model,
      performanceMode: options.performanceMode,
      // Strictly NO silent fallback during comparison!
      allowFallbackToStandard: false,
      format,
      s3ProOptions: effectiveS3Opts,
      resolution,
      autoToneEnabled: effectiveAutoTone,
      inlineVocalCuesEnabled: effectiveInlineCues,
      hasManualToneOverride: false,
      apiKey: options.apiKey,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
    });

    const inputUtf8Bytes = measureUtf8Bytes(sentText);
    const billedBytes =
      typeof entry.reportedBilledBytes === 'number'
        ? entry.reportedBilledBytes
        : inputUtf8Bytes;

    return {
      status: 'ok',
      model: entry.model,
      performanceMode: options.performanceMode,
      voiceId: cleanVoiceId,
      cleanSpokenText: prepared.cleanSpokenText,
      sentText,
      appliedTag: resolution?.instructionTag || null,
      segmentCount: Math.max(1, speechSteps.length),
      fromCache: false,
      audioBlob: entry.blob,
      inputUtf8Bytes,
      reportedBilledBytes: entry.reportedBilledBytes,
      usageSource: entry.usageSource || 'estimated_utf8_bytes',
      estimatedCostUsd: estimateFishAudioCostUsd(entry.model, billedBytes),
      durationMs: Date.now() - startedAt,
      resolution,
    };
  }

  /**
   * Plays or stops an already-synthesized comparison audio Blob via the shared player
   * so comparison clips never overlap each other or Story Mode audio.
   */
  async togglePlayComparisonBlob(
    clipId: string,
    blob: Blob
  ): Promise<{ action: 'playing' | 'stopped' }> {
    if (this.state.playingMessageId === clipId) {
      this.stop();
      return { action: 'stopped' };
    }
    this.stop();
    const requestToken = ++this.requestCounter;
    await this.playBlob(clipId, blob, requestToken, 'dialogue');
    return { action: 'playing' };
  }
}

export const fishAudioService = new FishAudioService();

export async function fetchFishAudioEnvStatus(
  fetchFn: typeof fetch = globalThis.fetch
): Promise<{ envKeyConfigured: boolean }> {
  try {
    const res = await fetchFn(FISH_AUDIO_STATUS_ENDPOINT);
    if (!res.ok) return { envKeyConfigured: false };
    const data = await res.json();
    return { envKeyConfigured: Boolean(data?.envKeyConfigured) };
  } catch {
    return { envKeyConfigured: false };
  }
}
