/**
 * Fish Audio TTS Cost & Usage Tracking Service
 *
 * Tracks TTS usage strictly using Fish Audio's documented billing unit:
 * **UTF-8 bytes of input text** (separate from UTF-16 character counts!).
 *
 * Official documented Fish Audio Pay-As-You-Go rates (USD per 1,000,000 UTF-8 bytes):
 * - Standard Pro models (`s2-pro`, `s3-pro`): $15.00 / 1M UTF-8 bytes
 * - Free tier (`s2.1-pro-free`): $0.00 / 1M UTF-8 bytes
 * - Flagship expressive Drama 3 (`drama-3`): $50.00 / 1M UTF-8 bytes
 * - Failed requests: $0.00 unless API response headers explicitly report billed bytes.
 */

import {
  DRAMA_3_FISH_AUDIO_MODEL,
  S3_PRO_FISH_AUDIO_MODEL,
  type FishAudioModel,
  type StorageLike,
} from '../config/characterVoices';
import type { CharacterVoicePerformanceMode } from '../types/vn';

export const FISH_AUDIO_USAGE_STORAGE_KEY = 'novelcraft_fish_audio_tts_usage_v1';
export const MAX_STORED_USAGE_EVENTS = 500;

export const FISH_AUDIO_PRICING_PER_MILLION_UTF8_BYTES: Record<FishAudioModel, number> = {
  's2-pro': 15.0,
  's3-pro': 15.0,
  's2.1-pro-free': 0.0,
  'drama-3': 50.0,
};

export type TtsUsageModelGroup = 'standard' | 'drama_3';
export type TtsUsageEventStatus = 'generated' | 'cached' | 'failed';
export type TtsUsageMeasurementSource = 'provider_reported' | 'estimated_utf8_bytes';

export interface TtsUsageEvent {
  id: string;
  timestamp: number;
  bookId: string | null;
  mode: 'dialogue' | 'narrative';
  characterId: string;
  speakerName: string;
  voiceId: string;
  model: FishAudioModel;
  modelGroup: TtsUsageModelGroup;
  performanceMode?: CharacterVoicePerformanceMode;
  status: TtsUsageEventStatus;
  /** Exact UTF-8 byte length of the TTS input string (Fish Audio billing unit) */
  inputUtf8Bytes: number;
  /** Separate Unicode/UTF-16 character count (never treated as interchangeable with UTF-8 bytes) */
  inputCharacters: number;
  /** Actual billed UTF-8 bytes reported by Fish Audio headers if available */
  reportedBilledBytes?: number;
  /** Distinguishes provider-reported billing headers from client UTF-8 byte estimates */
  usageSource?: TtsUsageMeasurementSource;
  /** Effective billed UTF-8 bytes used for cost estimation (0 for cache hits and unbilled failures) */
  billedUtf8Bytes: number;
  /** Estimated USD cost using Fish Audio's documented per-1M-UTF-8-byte rates */
  estimatedCostUsd: number;
  httpStatus?: number;
  errorMessage?: string;
  isRetry?: boolean;
  fallbackUsed?: boolean;
  fallbackFromModel?: FishAudioModel;
  /** Explicitly distinguishes Fish Audio TTS API billing from LLM story-generation tokens */
  costSource?: 'fish_audio_tts';
  /** Zero-based segment index when generated as part of Drama 3 Sequential Performance Synthesis */
  performanceSegmentIndex?: number;
  /** Total performance segments in the Drama 3 performance plan */
  performanceSegmentCount?: number;
}

export interface TtsUsageBucket {
  generatedRequests: number;
  cachedHits: number;
  failedRequests: number;
  retryRequests: number;
  /** Total UTF-8 bytes sent to the Fish Audio API across newly generated requests */
  generatedUtf8Bytes: number;
  /** Total Unicode characters sent across newly generated requests (tracked separately from bytes) */
  generatedCharacters: number;
  /** Total UTF-8 bytes saved by serving cached audio instead of regenerating */
  cachedSavedUtf8Bytes: number;
  /** Total UTF-8 bytes attempted on failed requests (for visibility; billed only if API reports usage) */
  failedAttemptedUtf8Bytes: number;
  /** Total billable UTF-8 bytes (including any reported usage on failures) */
  billedUtf8Bytes: number;
  /** Count of generated requests where Fish Audio explicitly returned a billed-bytes header */
  providerReportedRequests: number;
  /** Count of generated requests estimated from exact sent UTF-8 input bytes */
  estimatedByteRequests: number;
  estimatedCostUsd: number;
  estimatedSavedCostUsd: number;
}

export interface TtsCharacterUsageSummary {
  characterId: string;
  speakerName: string;
  modelsUsed: FishAudioModel[];
  standard: TtsUsageBucket;
  drama3: TtsUsageBucket;
  totalGeneratedRequests: number;
  totalCachedHits: number;
  totalFailedRequests: number;
  totalBilledUtf8Bytes: number;
  totalEstimatedCostUsd: number;
}

export interface TtsUsageSummary {
  totalEvents: number;
  standard: TtsUsageBucket;
  s3Pro: TtsUsageBucket;
  drama3: TtsUsageBucket;
  total: TtsUsageBucket;
  byModel: Record<FishAudioModel, TtsUsageBucket>;
  byCharacter: TtsCharacterUsageSummary[];
  recentFailures: TtsUsageEvent[];
}

export function createEmptyUsageBucket(): TtsUsageBucket {
  return {
    generatedRequests: 0,
    cachedHits: 0,
    failedRequests: 0,
    retryRequests: 0,
    generatedUtf8Bytes: 0,
    generatedCharacters: 0,
    cachedSavedUtf8Bytes: 0,
    failedAttemptedUtf8Bytes: 0,
    billedUtf8Bytes: 0,
    providerReportedRequests: 0,
    estimatedByteRequests: 0,
    estimatedCostUsd: 0,
    estimatedSavedCostUsd: 0,
  };
}

/**
 * Measures the exact UTF-8 byte length of text (Fish Audio's actual TTS billing unit).
 * Multi-byte characters (accented letters, CJK, smart quotes, em-dashes, emojis) accurately
 * count as 2–4 bytes rather than 1 character.
 */
export function measureUtf8Bytes(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.byteLength(text, 'utf8');
  }
  // Safe pure-JS UTF-8 byte counter fallback
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

export function measureUnicodeCharacters(text: string): number {
  if (!text) return 0;
  return Array.from(text).length;
}

export function getModelUsageGroup(model: FishAudioModel): TtsUsageModelGroup {
  return model === DRAMA_3_FISH_AUDIO_MODEL ? 'drama_3' : 'standard';
}

export function getFishAudioRatePerMillionBytes(model: FishAudioModel): number {
  return FISH_AUDIO_PRICING_PER_MILLION_UTF8_BYTES[model] ?? 15.0;
}

export function estimateFishAudioCostUsd(
  model: FishAudioModel,
  utf8Bytes: number
): number {
  if (!Number.isFinite(utf8Bytes) || utf8Bytes <= 0) return 0;
  const ratePerMillion = getFishAudioRatePerMillionBytes(model);
  return (utf8Bytes / 1_000_000) * ratePerMillion;
}

function addEventToBucket(bucket: TtsUsageBucket, ev: TtsUsageEvent): void {
  if (ev.isRetry) {
    bucket.retryRequests += 1;
  }
  if (ev.status === 'generated') {
    bucket.generatedRequests += 1;
    bucket.generatedUtf8Bytes += ev.inputUtf8Bytes;
    bucket.generatedCharacters += ev.inputCharacters;
    bucket.billedUtf8Bytes += ev.billedUtf8Bytes;
    bucket.estimatedCostUsd += ev.estimatedCostUsd;
    if (ev.usageSource === 'provider_reported' || typeof ev.reportedBilledBytes === 'number') {
      bucket.providerReportedRequests += 1;
    } else {
      bucket.estimatedByteRequests += 1;
    }
  } else if (ev.status === 'cached') {
    bucket.cachedHits += 1;
    bucket.cachedSavedUtf8Bytes += ev.inputUtf8Bytes;
    bucket.estimatedSavedCostUsd += estimateFishAudioCostUsd(ev.model, ev.inputUtf8Bytes);
  } else if (ev.status === 'failed') {
    bucket.failedRequests += 1;
    bucket.failedAttemptedUtf8Bytes += ev.inputUtf8Bytes;
    if (ev.billedUtf8Bytes > 0) {
      bucket.billedUtf8Bytes += ev.billedUtf8Bytes;
      bucket.estimatedCostUsd += ev.estimatedCostUsd;
    }
  }
}

export function summarizeTtsUsage(
  events: TtsUsageEvent[],
  filterBookId?: string | null
): TtsUsageSummary {
  const filtered = filterBookId
    ? events.filter((e) => e.bookId === filterBookId)
    : events;

  const standard = createEmptyUsageBucket();
  const drama3 = createEmptyUsageBucket();
  const total = createEmptyUsageBucket();
  const byModel: Record<FishAudioModel, TtsUsageBucket> = {
    's2-pro': createEmptyUsageBucket(),
    's3-pro': createEmptyUsageBucket(),
    's2.1-pro-free': createEmptyUsageBucket(),
    'drama-3': createEmptyUsageBucket(),
  };

  const charMap = new Map<
    string,
    {
      characterId: string;
      speakerName: string;
      modelsSet: Set<FishAudioModel>;
      standard: TtsUsageBucket;
      drama3: TtsUsageBucket;
    }
  >();
  const failures: TtsUsageEvent[] = [];

  for (const ev of filtered) {
    addEventToBucket(total, ev);
    if (ev.modelGroup === 'drama_3') {
      addEventToBucket(drama3, ev);
    } else {
      addEventToBucket(standard, ev);
    }
    if (byModel[ev.model]) {
      addEventToBucket(byModel[ev.model], ev);
    }

    const charKey = ev.characterId || (ev.mode === 'narrative' ? 'narrator' : ev.speakerName || 'unknown');
    let charAgg = charMap.get(charKey);
    if (!charAgg) {
      charAgg = {
        characterId: charKey,
        speakerName: ev.speakerName || (ev.mode === 'narrative' ? 'Narrator' : charKey),
        modelsSet: new Set<FishAudioModel>(),
        standard: createEmptyUsageBucket(),
        drama3: createEmptyUsageBucket(),
      };
      charMap.set(charKey, charAgg);
    }
    charAgg.modelsSet.add(ev.model);
    if (ev.modelGroup === 'drama_3') {
      addEventToBucket(charAgg.drama3, ev);
    } else {
      addEventToBucket(charAgg.standard, ev);
    }

    if (ev.status === 'failed') {
      failures.push(ev);
    }
  }

  const byCharacter: TtsCharacterUsageSummary[] = Array.from(charMap.values())
    .map((entry) => ({
      characterId: entry.characterId,
      speakerName: entry.speakerName,
      modelsUsed: Array.from(entry.modelsSet),
      standard: entry.standard,
      drama3: entry.drama3,
      totalGeneratedRequests:
        entry.standard.generatedRequests + entry.drama3.generatedRequests,
      totalCachedHits: entry.standard.cachedHits + entry.drama3.cachedHits,
      totalFailedRequests: entry.standard.failedRequests + entry.drama3.failedRequests,
      totalBilledUtf8Bytes: entry.standard.billedUtf8Bytes + entry.drama3.billedUtf8Bytes,
      totalEstimatedCostUsd:
        entry.standard.estimatedCostUsd + entry.drama3.estimatedCostUsd,
    }))
    .sort((a, b) => {
      if (b.totalEstimatedCostUsd !== a.totalEstimatedCostUsd) {
        return b.totalEstimatedCostUsd - a.totalEstimatedCostUsd;
      }
      return b.totalBilledUtf8Bytes - a.totalBilledUtf8Bytes;
    });

  return {
    totalEvents: filtered.length,
    standard,
    s3Pro: byModel[S3_PRO_FISH_AUDIO_MODEL],
    drama3,
    total,
    byModel,
    byCharacter,
    recentFailures: failures.slice(-20).reverse(),
  };
}

function getDefaultStorage(storage?: StorageLike | null): StorageLike | null {
  return storage !== undefined
    ? storage
    : typeof window !== 'undefined' && window.localStorage
    ? window.localStorage
    : typeof globalThis !== 'undefined' && (globalThis as any).localStorage
    ? ((globalThis as any).localStorage as StorageLike)
    : null;
}

export interface RecordTtsUsageInput {
  bookId?: string | null;
  mode: 'dialogue' | 'narrative';
  characterId?: string | null;
  speakerName?: string | null;
  voiceId: string;
  model: FishAudioModel;
  performanceMode?: CharacterVoicePerformanceMode;
  status: TtsUsageEventStatus;
  inputText: string;
  reportedBilledBytes?: number;
  usageSource?: TtsUsageMeasurementSource;
  httpStatus?: number;
  errorMessage?: string;
  isRetry?: boolean;
  fallbackUsed?: boolean;
  fallbackFromModel?: FishAudioModel;
  performanceSegmentIndex?: number;
  performanceSegmentCount?: number;
}

export class TtsUsageTracker {
  private events: TtsUsageEvent[] = [];
  private storage?: StorageLike | null;
  private listeners = new Set<() => void>();
  private loaded = false;

  constructor(storage?: StorageLike | null) {
    this.storage = storage;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const target = getDefaultStorage(this.storage);
    if (!target) return;
    try {
      const raw = target.getItem(FISH_AUDIO_USAGE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.events = parsed.filter(
          (item) => item && typeof item === 'object' && typeof item.model === 'string'
        );
      }
    } catch {
      this.events = [];
    }
  }

  private persist(): void {
    const target = getDefaultStorage(this.storage);
    if (!target) return;
    try {
      target.setItem(FISH_AUDIO_USAGE_STORAGE_KEY, JSON.stringify(this.events));
    } catch {
      // ignore storage quota issues
    }
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  record(input: RecordTtsUsageInput): TtsUsageEvent {
    this.ensureLoaded();
    const inputUtf8Bytes = measureUtf8Bytes(input.inputText);
    const inputCharacters = measureUnicodeCharacters(input.inputText);

    const hasReportedBytes =
      typeof input.reportedBilledBytes === 'number' &&
      Number.isFinite(input.reportedBilledBytes) &&
      input.reportedBilledBytes >= 0;

    let billedUtf8Bytes = 0;
    if (input.status === 'generated') {
      billedUtf8Bytes = hasReportedBytes ? Math.round(input.reportedBilledBytes!) : inputUtf8Bytes;
    } else if (input.status === 'failed') {
      // Fish Audio docs state failed requests are free unless an API header explicitly reports usage
      billedUtf8Bytes =
        hasReportedBytes && input.reportedBilledBytes! > 0
          ? Math.round(input.reportedBilledBytes!)
          : 0;
    }

    const usageSource: TtsUsageMeasurementSource =
      input.usageSource || (hasReportedBytes ? 'provider_reported' : 'estimated_utf8_bytes');

    const estimatedCostUsd = estimateFishAudioCostUsd(input.model, billedUtf8Bytes);
    const event: TtsUsageEvent = {
      id: `tts_use_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      bookId: input.bookId?.trim() || null,
      mode: input.mode,
      characterId:
        input.characterId?.trim() ||
        (input.mode === 'narrative' ? 'narrator' : input.speakerName?.trim() || 'unknown'),
      speakerName:
        input.speakerName?.trim() || (input.mode === 'narrative' ? 'Narrator' : 'Unknown'),
      voiceId: input.voiceId,
      model: input.model,
      modelGroup: getModelUsageGroup(input.model),
      ...(input.performanceMode ? { performanceMode: input.performanceMode } : {}),
      status: input.status,
      inputUtf8Bytes,
      inputCharacters,
      ...(hasReportedBytes ? { reportedBilledBytes: Math.round(input.reportedBilledBytes!) } : {}),
      usageSource,
      billedUtf8Bytes,
      estimatedCostUsd,
      ...(typeof input.httpStatus === 'number' ? { httpStatus: input.httpStatus } : {}),
      ...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
      ...(input.isRetry ? { isRetry: true } : {}),
      ...(input.fallbackUsed ? { fallbackUsed: true } : {}),
      ...(input.fallbackFromModel ? { fallbackFromModel: input.fallbackFromModel } : {}),
      costSource: 'fish_audio_tts',
      ...(typeof input.performanceSegmentIndex === 'number'
        ? { performanceSegmentIndex: input.performanceSegmentIndex }
        : {}),
      ...(typeof input.performanceSegmentCount === 'number'
        ? { performanceSegmentCount: input.performanceSegmentCount }
        : {}),
    };

    this.events.push(event);
    if (this.events.length > MAX_STORED_USAGE_EVENTS) {
      this.events = this.events.slice(-MAX_STORED_USAGE_EVENTS);
    }
    this.persist();
    this.notify();
    return event;
  }

  getEvents(bookId?: string | null): TtsUsageEvent[] {
    this.ensureLoaded();
    if (!bookId) return [...this.events];
    return this.events.filter((e) => e.bookId === bookId);
  }

  getSummary(bookId?: string | null): TtsUsageSummary {
    this.ensureLoaded();
    return summarizeTtsUsage(this.events, bookId);
  }

  reset(bookId?: string | null): void {
    this.ensureLoaded();
    if (bookId) {
      this.events = this.events.filter((e) => e.bookId !== bookId);
    } else {
      this.events = [];
    }
    this.persist();
    this.notify();
  }
}

export const ttsUsageTracker = new TtsUsageTracker();

export function formatUsdEstimate(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0.0000';
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  if (amount < 1) return `$${amount.toFixed(3)}`;
  return `$${amount.toFixed(2)}`;
}

export function formatUtf8Bytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1_000) return `${Math.round(bytes).toLocaleString()} B`;
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(2)} KB`;
  return `${(bytes / 1_000_000).toFixed(3)} MB`;
}
