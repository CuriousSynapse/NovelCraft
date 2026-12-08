import {
  DEFAULT_FISH_AUDIO_MODEL,
  FishAudioModel,
  FishAudioStoredSettings,
  StorageLike,
  isValidFishAudioModel,
  loadFishAudioSettings,
  resolveCharacterVoiceId,
  resolveNarratorVoiceId,
} from '../config/characterVoices';
import { CharacterAsset } from '../types/vn';
import {
  PreviousTtsToneContext,
  RecentDialogueTurnContext,
  TtsManualToneSelection,
  TtsToneResolution,
  prepareFishAudioDialogue,
  prepareFishAudioNarration,
  stripMarkdownForNarrationTts,
  stripStageDirectionsForTts,
} from './ttsEmotionService';

export { stripStageDirectionsForTts, stripMarkdownForNarrationTts };
export type {
  PreviousTtsToneContext,
  RecentDialogueTurnContext,
  TtsManualToneSelection,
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
}

export class FishAudioTtsError extends Error {
  status?: number;
  isAuthOrCreditError: boolean;
  isNetworkError: boolean;

  constructor(
    message: string,
    options?: {
      status?: number;
      isAuthOrCreditError?: boolean;
      isNetworkError?: boolean;
    }
  ) {
    super(message);
    this.name = 'FishAudioTtsError';
    this.status = options?.status;
    this.isAuthOrCreditError = Boolean(options?.isAuthOrCreditError);
    this.isNetworkError = Boolean(options?.isNetworkError);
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

export function buildFishAudioRequestBody(params: {
  text: string;
  referenceId: string;
  format?: 'mp3' | 'wav' | 'opus';
}): { text: string; reference_id: string; format: string } {
  return {
    text: params.text,
    reference_id: params.referenceId,
    format: params.format || 'mp3',
  };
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
  voiceId: string;
  model: FishAudioModel;
  cleanSpokenText: string;
  ttsDirectedText: string;
  fingerprint: string;
  resolution: TtsToneResolution;
  enabled: boolean;
  isPlayerDialogue: boolean;
}

export interface PrepareClipResult {
  status: 'ready' | 'disabled' | 'empty' | 'skipped_player_boundary' | 'aborted';
  fromCache: boolean;
  fingerprint?: string;
  voiceId?: string;
  model?: FishAudioModel;
  resolution?: TtsToneResolution;
}

export interface PlayPreparedClipResult {
  action: 'playing' | 'stopped' | 'disabled' | 'skipped_player_boundary';
  fromCache: boolean;
  appliedTone?: TtsToneResolution;
  completionPromise?: Promise<ClipCompletionOutcome>;
}

export function buildAudioClipFingerprint(params: {
  mode: FishAudioSegmentMode;
  model: FishAudioModel;
  voiceId: string;
  ttsDirectedText: string;
}): string {
  return `${params.mode}|${params.model}|${params.voiceId}|${params.ttsDirectedText}`;
}

interface CacheEntry {
  mode: FishAudioSegmentMode;
  blob: Blob;
  voiceId: string;
  model: FishAudioModel;
  text: string;
  speaker?: string;
  fingerprint: string;
  resolution?: TtsToneResolution;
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
}

export interface PlayDialogueOptions {
  messageId: string;
  speaker?: string;
  text: string;
  apiKey?: string;
  model?: FishAudioModel;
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
  recentHistory?: RecentDialogueTurnContext[];
  previousTtsTone?: PreviousTtsToneContext | null;
  relationshipHints?: string[];
  autoToneEnabled?: boolean;
  toneOverride?: TtsManualToneSelection | null;
  forcePlay?: boolean;
}

export interface PlayNarrationOptions {
  messageId: string;
  narrationText: string;
  apiKey?: string;
  model?: FishAudioModel;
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
  private state: FishAudioPlaybackState = {
    loadingMessageId: null,
    playingMessageId: null,
    pausedMessageId: null,
    activeMode: null,
    sequenceActive: false,
    sequenceIndex: 0,
    sequenceLength: 0,
  };
  private listeners = new Set<(state: FishAudioPlaybackState) => void>();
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

  private cleanupActiveAudioOnly(completionOutcome: ClipCompletionOutcome = 'cancelled') {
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
   * Pauses the active TTS playback while preserving playback position (`currentTime`)
   * and queued sequence state so `resume()` can continue seamlessly.
   */
  pause(): { action: 'paused' | 'idle'; messageId: string | null } {
    const activeId = this.state.playingMessageId;
    if (!this.activeAudio || !activeId) {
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
   * Resumes previously paused TTS playback from its preserved position.
   */
  async resume(): Promise<{ action: 'resumed' | 'idle'; messageId: string | null }> {
    const pausedId = this.state.pausedMessageId;
    if (!this.activeAudio || !pausedId) {
      return { action: 'idle', messageId: null };
    }

    if (this.muted) {
      this.setMuted(false);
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
      this.state.sequenceActive
    ) {
      this.updateState({
        loadingMessageId: null,
        playingMessageId: null,
        pausedMessageId: null,
        activeMode: null,
        sequenceActive: false,
        sequenceIndex: 0,
        sequenceLength: 0,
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
  }

  getCacheSize(): number {
    return this.audioCache.size;
  }

  /**
   * Invalidates cached entries matching a predicate (e.g. when a character voice,
   * narrator voice, or Fish Audio model changes) and cancels obsolete in-flight syntheses.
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
   * Invalidates cached clips that no longer match current Fish Audio voice/model settings.
   */
  invalidateCacheForCurrentSettings(): number {
    const settings = this.loadSettingsFn();
    const effectiveModel: FishAudioModel = isValidFishAudioModel(settings.model)
      ? settings.model
      : DEFAULT_FISH_AUDIO_MODEL;
    const narratorVoiceId = resolveNarratorVoiceId(
      settings.characterVoices,
      settings.narratorVoiceId,
      settings.defaultVoiceId
    );

    return this.invalidateCacheEntries((entry) => {
      if (entry.model !== effectiveModel) return true;
      if (entry.mode === 'narrative') {
        return entry.voiceId !== narratorVoiceId;
      }
      const expectedVoiceId = resolveCharacterVoiceId(
        entry.speaker,
        settings.characterVoices,
        settings.defaultVoiceId,
        settings.narratorVoiceId
      );
      return entry.voiceId !== expectedVoiceId;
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
    mode: FishAudioSegmentMode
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
        this.updateState({
          loadingMessageId: null,
          playingMessageId: null,
          pausedMessageId: null,
          ...(this.state.sequenceActive ? {} : { activeMode: null }),
        });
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

  private async fetchSynthesizedBlob(params: {
    mode: FishAudioSegmentMode;
    messageId: string;
    speaker?: string;
    ttsDirectedText: string;
    referenceId: string;
    effectiveModel: FishAudioModel;
    resolution: TtsToneResolution;
    apiKey?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<CacheEntry> {
    const {
      mode,
      messageId,
      speaker,
      ttsDirectedText,
      referenceId,
      effectiveModel,
      resolution,
      apiKey,
      signal,
      timeoutMs = DEFAULT_TTS_REQUEST_TIMEOUT_MS,
    } = params;

    const fingerprint = buildAudioClipFingerprint({
      mode,
      model: effectiveModel,
      voiceId: referenceId,
      ttsDirectedText,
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

      const promise = (async (): Promise<CacheEntry> => {
        let response: Response;
        try {
          const requestBody = buildFishAudioRequestBody({
            text: ttsDirectedText,
            referenceId,
            format: 'mp3',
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
            throw new FishAudioTtsError(
              `Fish Audio TTS request timed out after ${Math.round(timeoutMs / 1000)}s.`,
              { isAuthOrCreditError: false, isNetworkError: true }
            );
          }
          if (err?.name === 'AbortError' || controller.signal.aborted) {
            const abortErr = new Error('TTS request aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          throw new FishAudioTtsError(FISH_AUDIO_NETWORK_ERROR, {
            isAuthOrCreditError: false,
            isNetworkError: true,
          });
        } finally {
          if (timer) clearTimeout(timer);
        }

        if (!response.ok) {
          let errorBodyMessage = '';
          let flaggedAuthOrCredit = isAuthOrBalanceStatus(response.status);
          try {
            const contentType = response.headers?.get?.('content-type') || '';
            if (contentType.includes('application/json')) {
              const errJson = await response.json();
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

          if (flaggedAuthOrCredit) {
            throw new FishAudioTtsError(FISH_AUDIO_CREDIT_OR_KEY_ERROR, {
              status: response.status,
              isAuthOrCreditError: true,
              isNetworkError: false,
            });
          }

          throw new FishAudioTtsError(
            errorBodyMessage || `Fish Audio TTS request failed (HTTP ${response.status}).`,
            {
              status: response.status,
              isAuthOrCreditError: false,
              isNetworkError: false,
            }
          );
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
          throw new FishAudioTtsError(
            blobErr?.message || 'Failed to decode Fish Audio audio stream.',
            { isAuthOrCreditError: false, isNetworkError: false }
          );
        }

        const entry: CacheEntry = {
          mode,
          blob: audioBlob,
          voiceId: referenceId,
          model: effectiveModel,
          text: ttsDirectedText,
          speaker,
          fingerprint,
          resolution,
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

    if (!signal) {
      try {
        const entry = await shared.promise;
        this.messageIdToFingerprint.set(messageId, fingerprint);
        return entry;
      } finally {
        shared.refCount = Math.max(0, shared.refCount - 1);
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
          this.messageIdToFingerprint.set(messageId, fingerprint);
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
  }

  private async synthesizeAndPlayClip(params: {
    mode: FishAudioSegmentMode;
    messageId: string;
    speaker?: string;
    ttsDirectedText: string;
    referenceId: string;
    effectiveModel: FishAudioModel;
    resolution: TtsToneResolution;
    apiKey?: string;
    cancelSequence?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<{
    action: 'playing' | 'stopped';
    fromCache: boolean;
    appliedTone?: TtsToneResolution;
    completionPromise?: Promise<ClipCompletionOutcome>;
  }> {
    const {
      mode,
      messageId,
      speaker,
      ttsDirectedText,
      referenceId,
      effectiveModel,
      resolution,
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

    const fingerprint = buildAudioClipFingerprint({
      mode,
      model: effectiveModel,
      voiceId: referenceId,
      ttsDirectedText,
    });

    // Check in-memory Blob cache first (validating mode, text, voiceId, AND model via fingerprint)
    const cached = this.getCachedEntry(fingerprint);
    if (cached) {
      this.messageIdToFingerprint.set(messageId, fingerprint);
      const { completionPromise } = await this.playBlob(
        messageId,
        cached.blob,
        requestToken,
        mode
      );
      return {
        action: 'playing',
        fromCache: true,
        appliedTone: cached.resolution || resolution,
        completionPromise,
      };
    }

    this.updateState({
      loadingMessageId: messageId,
      playingMessageId: null,
      pausedMessageId: null,
      activeMode: mode,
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
        ttsDirectedText,
        referenceId,
        effectiveModel,
        resolution,
        apiKey,
        signal: playbackAbortController.signal,
        timeoutMs,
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
          });
        }
        return { action: 'stopped', fromCache: false };
      }
      this.updateState({
        loadingMessageId: null,
        playingMessageId: null,
        pausedMessageId: null,
        activeMode: null,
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

    const { completionPromise } = await this.playBlob(
      messageId,
      entry.blob,
      requestToken,
      mode
    );
    return {
      action: 'playing',
      fromCache: false,
      appliedTone: entry.resolution || resolution,
      completionPromise,
    };
  }

  private resolveDialogueClipParams(options: PlayDialogueOptions) {
    const storedSettings = this.loadSettingsFn();
    const effectiveModel: FishAudioModel = isValidFishAudioModel(options.model)
      ? options.model
      : isValidFishAudioModel(storedSettings.model)
      ? storedSettings.model
      : DEFAULT_FISH_AUDIO_MODEL;

    const effectiveAutoTone =
      typeof options.autoToneEnabled === 'boolean'
        ? options.autoToneEnabled
        : storedSettings.autoEmotionEnabled !== false;

    const prepared = prepareFishAudioDialogue({
      dialogueText: options.text,
      speaker: options.speaker,
      narrationText: options.narrationText,
      character: options.character,
      allCharacters: options.allCharacters,
      isProtagonist: options.isProtagonist,
      aiEmotion: options.aiEmotion,
      aiExpression: options.aiExpression,
      recentHistory: options.recentHistory,
      previousTtsTone: options.previousTtsTone,
      relationshipHints: options.relationshipHints,
      model: effectiveModel,
      autoToneEnabled: effectiveAutoTone,
      manualToneOverride: options.toneOverride,
    });

    const mergedVoiceMap = {
      ...storedSettings.characterVoices,
      ...(options.customVoiceMap || {}),
    };
    const effectiveDefaultVoice =
      options.defaultVoiceIdOverride?.trim() || storedSettings.defaultVoiceId;

    const referenceId =
      options.voiceIdOverride?.trim() ||
      resolveCharacterVoiceId(
        options.speaker,
        mergedVoiceMap,
        effectiveDefaultVoice,
        storedSettings.narratorVoiceId
      );

    return {
      storedSettings,
      effectiveModel,
      prepared,
      referenceId,
    };
  }

  private resolveNarrationClipParams(options: PlayNarrationOptions) {
    const storedSettings = this.loadSettingsFn();
    const effectiveModel: FishAudioModel = isValidFishAudioModel(options.model)
      ? options.model
      : isValidFishAudioModel(storedSettings.model)
      ? storedSettings.model
      : DEFAULT_FISH_AUDIO_MODEL;

    const effectiveAutoTone =
      typeof options.autoToneEnabled === 'boolean'
        ? options.autoToneEnabled
        : storedSettings.autoEmotionEnabled !== false;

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
      prepared,
      referenceId,
    };
  }

  /**
   * Resolves a FishAudioSequenceItem into its canonical synthesis descriptor (voice, model,
   * directed text, fingerprint, enabled flag, and player-dialogue boundary check) without
   * triggering any network request or playback side effects.
   */
  resolveClipDescriptor(item: FishAudioSequenceItem): ResolvedClipDescriptor {
    if (item.mode === 'narrative') {
      const { storedSettings, effectiveModel, prepared, referenceId } =
        this.resolveNarrationClipParams(item);
      const fingerprint = buildAudioClipFingerprint({
        mode: 'narrative',
        model: effectiveModel,
        voiceId: referenceId,
        ttsDirectedText: prepared.ttsText,
      });
      return {
        messageId: item.messageId,
        mode: 'narrative',
        speaker: 'Narrator',
        voiceId: referenceId,
        model: effectiveModel,
        cleanSpokenText: prepared.cleanSpokenText,
        ttsDirectedText: prepared.ttsText,
        fingerprint,
        resolution: prepared.resolution,
        enabled: Boolean(item.forcePlay || storedSettings.narrativeTtsEnabled !== false),
        isPlayerDialogue: false,
      };
    }

    const { storedSettings, effectiveModel, prepared, referenceId } =
      this.resolveDialogueClipParams(item);
    const fingerprint = buildAudioClipFingerprint({
      mode: 'dialogue',
      model: effectiveModel,
      voiceId: referenceId,
      ttsDirectedText: prepared.ttsText,
    });
    return {
      messageId: item.messageId,
      mode: 'dialogue',
      speaker: item.speaker,
      voiceId: referenceId,
      model: effectiveModel,
      cleanSpokenText: prepared.cleanSpokenText,
      ttsDirectedText: prepared.ttsText,
      fingerprint,
      resolution: prepared.resolution,
      enabled: Boolean(item.forcePlay || storedSettings.dialogueTtsEnabled !== false),
      isPlayerDialogue: Boolean(item.isProtagonist),
    };
  }

  /**
   * Returns true if the exact clip (matching beat/text/voice/model) is already cached and ready
   * for immediate zero-delay playback.
   */
  isClipPrepared(item: FishAudioSequenceItem): boolean {
    const desc = this.resolveClipDescriptor(item);
    if (desc.isPlayerDialogue || !desc.enabled || !desc.cleanSpokenText) {
      return false;
    }
    return this.audioCache.has(desc.fingerprint);
  }

  /**
   * Prepares (synthesizes and caches) audio for an upcoming narration or NPC dialogue clip
   * WITHOUT interrupting currently playing audio.
   * Strictly refuses player dialogue (never sends player speech to Fish Audio TTS).
   */
  async prepareClip(
    item: FishAudioSequenceItem,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<PrepareClipResult> {
    const desc = this.resolveClipDescriptor(item);
    if (desc.isPlayerDialogue) {
      return { status: 'skipped_player_boundary', fromCache: false };
    }
    if (!desc.enabled) {
      return { status: 'disabled', fromCache: false };
    }
    if (!desc.cleanSpokenText) {
      return { status: 'empty', fromCache: false };
    }

    const cached = this.getCachedEntry(desc.fingerprint);
    if (cached) {
      this.messageIdToFingerprint.set(item.messageId, desc.fingerprint);
      return {
        status: 'ready',
        fromCache: true,
        fingerprint: desc.fingerprint,
        voiceId: desc.voiceId,
        model: desc.model,
        resolution: cached.resolution || desc.resolution,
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
        ttsDirectedText: desc.ttsDirectedText,
        referenceId: desc.voiceId,
        effectiveModel: desc.model,
        resolution: desc.resolution,
        apiKey: item.apiKey,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      return {
        status: 'ready',
        fromCache: false,
        fingerprint: entry.fingerprint,
        voiceId: entry.voiceId,
        model: entry.model,
        resolution: entry.resolution || desc.resolution,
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
   * completionPromise that settles when playback ends, is cancelled, or errors.
   * Strictly refuses player dialogue (never triggers a TTS request for the player).
   */
  async playPreparedOrSynthesizeClip(
    item: FishAudioSequenceItem,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<PlayPreparedClipResult> {
    const desc = this.resolveClipDescriptor(item);
    if (desc.isPlayerDialogue) {
      return { action: 'skipped_player_boundary', fromCache: false };
    }
    if (!desc.enabled || !desc.cleanSpokenText) {
      return { action: 'disabled', fromCache: false };
    }

    const res = await this.synthesizeAndPlayClip({
      mode: desc.mode,
      messageId: item.messageId,
      speaker: desc.speaker,
      ttsDirectedText: desc.ttsDirectedText,
      referenceId: desc.voiceId,
      effectiveModel: desc.model,
      resolution: desc.resolution,
      apiKey: item.apiKey,
      cancelSequence: true,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });

    return {
      action: res.action,
      fromCache: res.fromCache,
      appliedTone: res.appliedTone,
      completionPromise: res.completionPromise,
    };
  }

  /**
   * Plays or stops dialogue audio for `messageId`.
   * - Reads saved character voice mappings, fallback ID, and model dynamically from localStorage.
   * - Clicking while `messageId` is playing stops it immediately.
   * - Clicking while `messageId` is paused resumes it seamlessly.
   * - Clicking on a different line immediately stops the previous line.
   * - Reuses cached MP3 Blob on repeated clicks for the same messageId + text + voice + model.
   * - Never triggers TTS for player/protagonist dialogue.
   */
  async togglePlayDialogue(
    options: PlayDialogueOptions
  ): Promise<{ action: 'playing' | 'stopped' | 'disabled'; appliedTone?: TtsToneResolution }> {
    const { messageId } = options;

    if (options.isProtagonist) {
      return { action: 'disabled' };
    }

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

    const { storedSettings, effectiveModel, prepared, referenceId } =
      this.resolveDialogueClipParams(options);

    if (!options.forcePlay && storedSettings.dialogueTtsEnabled === false) {
      return { action: 'disabled' };
    }

    if (!prepared.cleanSpokenText) {
      throw new FishAudioTtsError('No spoken dialogue text found in this beat.', {
        isAuthOrCreditError: false,
        isNetworkError: false,
      });
    }

    const res = await this.synthesizeAndPlayClip({
      mode: 'dialogue',
      messageId,
      speaker: options.speaker,
      ttsDirectedText: prepared.ttsText,
      referenceId,
      effectiveModel,
      resolution: prepared.resolution,
      apiKey: options.apiKey,
      cancelSequence: true,
    });

    return { action: res.action, appliedTone: res.appliedTone };
  }

  /**
   * Starts or resumes dialogue playback for `messageId` (does not toggle-stop when already playing).
   * Never triggers TTS for player/protagonist dialogue.
   */
  async playDialogue(
    options: PlayDialogueOptions
  ): Promise<{ action: 'playing' | 'stopped' | 'disabled'; appliedTone?: TtsToneResolution }> {
    if (options.isProtagonist) {
      return { action: 'disabled' };
    }
    if (this.state.pausedMessageId === options.messageId) {
      await this.resume();
      return { action: 'playing' };
    }
    const { storedSettings, effectiveModel, prepared, referenceId } =
      this.resolveDialogueClipParams(options);

    if (!options.forcePlay && storedSettings.dialogueTtsEnabled === false) {
      return { action: 'disabled' };
    }

    if (!prepared.cleanSpokenText) {
      throw new FishAudioTtsError('No spoken dialogue text found in this beat.', {
        isAuthOrCreditError: false,
        isNetworkError: false,
      });
    }

    const res = await this.synthesizeAndPlayClip({
      mode: 'dialogue',
      messageId: options.messageId,
      speaker: options.speaker,
      ttsDirectedText: prepared.ttsText,
      referenceId,
      effectiveModel,
      resolution: prepared.resolution,
      apiKey: options.apiKey,
      cancelSequence: true,
    });

    return { action: res.action, appliedTone: res.appliedTone };
  }

  /**
   * Plays narrative prose using the dedicated Narrator voice configuration.
   * Never uses a previous character's voice or emotional tone.
   */
  async playNarration(
    options: PlayNarrationOptions
  ): Promise<{ action: 'playing' | 'stopped' | 'disabled'; appliedTone?: TtsToneResolution }> {
    if (this.state.pausedMessageId === options.messageId) {
      await this.resume();
      return { action: 'playing' };
    }

    const { storedSettings, effectiveModel, prepared, referenceId } =
      this.resolveNarrationClipParams(options);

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
      ttsDirectedText: prepared.ttsText,
      referenceId,
      effectiveModel,
      resolution: prepared.resolution,
      apiKey: options.apiKey,
      cancelSequence: true,
    });

    return { action: res.action, appliedTone: res.appliedTone };
  }

  async togglePlayNarration(
    options: PlayNarrationOptions
  ): Promise<{ action: 'playing' | 'stopped' | 'disabled'; appliedTone?: TtsToneResolution }> {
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
   * Automatically skips player dialogue items so player lines never trigger TTS.
   */
  async playSequence(
    items: FishAudioSequenceItem[]
  ): Promise<{ action: 'completed' | 'cancelled' | 'disabled'; playedCount: number }> {
    this.stop();
    const mySeqToken = ++this.sequenceToken;

    const storedSettings = this.loadSettingsFn();
    const playable = items.filter((item) => {
      if (item.mode === 'narrative') {
        if (!item.forcePlay && storedSettings.narrativeTtsEnabled === false) return false;
        return Boolean(stripMarkdownForNarrationTts(item.narrationText).trim());
      }
      if (item.isProtagonist) return false;
      if (!item.forcePlay && storedSettings.dialogueTtsEnabled === false) return false;
      return Boolean(stripStageDirectionsForTts(item.text).trim());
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
          const { effectiveModel, prepared, referenceId } =
            this.resolveNarrationClipParams(item);
          playResult = await this.synthesizeAndPlayClip({
            mode: 'narrative',
            messageId: item.messageId,
            speaker: 'Narrator',
            ttsDirectedText: prepared.ttsText,
            referenceId,
            effectiveModel,
            resolution: prepared.resolution,
            apiKey: item.apiKey,
            cancelSequence: false,
          });
        } else {
          const { effectiveModel, prepared, referenceId } =
            this.resolveDialogueClipParams(item);
          playResult = await this.synthesizeAndPlayClip({
            mode: 'dialogue',
            messageId: item.messageId,
            speaker: item.speaker,
            ttsDirectedText: prepared.ttsText,
            referenceId,
            effectiveModel,
            resolution: prepared.resolution,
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
