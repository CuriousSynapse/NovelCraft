import {
  DEFAULT_FISH_AUDIO_MODEL,
  FishAudioModel,
  FishAudioStoredSettings,
  StorageLike,
  isValidFishAudioModel,
  loadFishAudioSettings,
  resolveCharacterVoiceId,
} from '../config/characterVoices';
import { CharacterAsset } from '../types/vn';
import {
  PreviousTtsToneContext,
  RecentDialogueTurnContext,
  TtsManualToneSelection,
  TtsToneResolution,
  prepareFishAudioDialogue,
  stripStageDirectionsForTts,
} from './ttsEmotionService';

export { stripStageDirectionsForTts };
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

export interface FishAudioPlaybackState {
  loadingMessageId: string | null;
  playingMessageId: string | null;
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
  onended: ((...args: any[]) => any) | null;
  onerror: ((...args: any[]) => any) | null;
}

interface CacheEntry {
  blob: Blob;
  voiceId: string;
  model: FishAudioModel;
  text: string;
  resolution?: TtsToneResolution;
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
}

export class FishAudioService {
  private audioCache = new Map<string, CacheEntry>();
  private activeAudio: AudioPlayerLike | null = null;
  private activeObjectUrl: string | null = null;
  private state: FishAudioPlaybackState = {
    loadingMessageId: null,
    playingMessageId: null,
  };
  private listeners = new Set<(state: FishAudioPlaybackState) => void>();
  private muted = false;
  private muteListeners = new Set<(muted: boolean) => void>();
  private requestCounter = 0;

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

  private cleanupActiveAudioOnly() {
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
   * Immediately stops any active TTS playback or pending load.
   */
  stop() {
    this.requestCounter++;
    this.cleanupActiveAudioOnly();
    if (this.state.playingMessageId !== null || this.state.loadingMessageId !== null) {
      this.updateState({ loadingMessageId: null, playingMessageId: null });
    }
  }

  clearCache() {
    this.audioCache.clear();
  }

  hasCachedAudio(messageId: string): boolean {
    return this.audioCache.has(messageId);
  }

  private async playBlob(messageId: string, blob: Blob, requestToken: number): Promise<void> {
    if (requestToken !== this.requestCounter) {
      return;
    }

    this.cleanupActiveAudioOnly();
    const objectUrl = this.createObjectURL(blob);
    this.activeObjectUrl = objectUrl;

    const audio = this.createAudio(objectUrl);
    this.activeAudio = audio;

    audio.onended = () => {
      if (this.activeAudio === audio) {
        this.cleanupActiveAudioOnly();
        this.updateState({ loadingMessageId: null, playingMessageId: null });
      }
    };

    audio.onerror = () => {
      if (this.activeAudio === audio) {
        this.cleanupActiveAudioOnly();
        this.updateState({ loadingMessageId: null, playingMessageId: null });
      }
    };

    this.updateState({ loadingMessageId: null, playingMessageId: messageId });

    try {
      await audio.play();
    } catch (err: any) {
      if (this.activeAudio === audio) {
        this.cleanupActiveAudioOnly();
        this.updateState({ loadingMessageId: null, playingMessageId: null });
      }
      throw new FishAudioTtsError(
        err?.message || 'Unable to start audio playback in this browser.',
        { isAuthOrCreditError: false, isNetworkError: false }
      );
    }
  }

  /**
   * Plays or stops dialogue audio for `messageId`.
   * - Reads saved character voice mappings, fallback ID, and model dynamically from localStorage.
   * - Clicking while `messageId` is playing stops it immediately.
   * - Clicking on a different line immediately stops the previous line.
   * - Reuses cached MP3 Blob on repeated clicks for the same messageId + text + voice + model.
   */
  async togglePlayDialogue(
    options: PlayDialogueOptions
  ): Promise<{ action: 'playing' | 'stopped'; appliedTone?: TtsToneResolution }> {
    const {
      messageId,
      speaker,
      text,
      apiKey,
      model,
      voiceIdOverride,
      defaultVoiceIdOverride,
      customVoiceMap,
      narrationText,
      character,
      allCharacters,
      isProtagonist,
      aiEmotion,
      aiExpression,
      recentHistory,
      previousTtsTone,
      relationshipHints,
      autoToneEnabled,
      toneOverride,
    } = options;

    // Toggle off if already playing or loading this exact message
    if (
      this.state.playingMessageId === messageId ||
      this.state.loadingMessageId === messageId
    ) {
      this.stop();
      return { action: 'stopped' };
    }

    // Explicit click on Play unmutes audio so dialogue plays as requested
    if (this.muted) {
      this.setMuted(false);
    }

    const storedSettings = this.loadSettingsFn();
    const effectiveModel: FishAudioModel = isValidFishAudioModel(model)
      ? model
      : isValidFishAudioModel(storedSettings.model)
      ? storedSettings.model
      : DEFAULT_FISH_AUDIO_MODEL;

    const effectiveAutoTone =
      typeof autoToneEnabled === 'boolean'
        ? autoToneEnabled
        : storedSettings.autoEmotionEnabled !== false;

    const prepared = prepareFishAudioDialogue({
      dialogueText: text,
      speaker,
      narrationText,
      character,
      allCharacters,
      isProtagonist,
      aiEmotion,
      aiExpression,
      recentHistory,
      previousTtsTone,
      relationshipHints,
      model: effectiveModel,
      autoToneEnabled: effectiveAutoTone,
      manualToneOverride: toneOverride,
    });

    if (!prepared.cleanSpokenText) {
      throw new FishAudioTtsError('No spoken dialogue text found in this beat.', {
        isAuthOrCreditError: false,
        isNetworkError: false,
      });
    }

    const ttsDirectedText = prepared.ttsText;

    const mergedVoiceMap = {
      ...storedSettings.characterVoices,
      ...(customVoiceMap || {}),
    };
    const effectiveDefaultVoice =
      defaultVoiceIdOverride?.trim() || storedSettings.defaultVoiceId;

    const referenceId =
      voiceIdOverride?.trim() ||
      resolveCharacterVoiceId(speaker, mergedVoiceMap, effectiveDefaultVoice);

    // Stop any previous audio before starting/loading new clip
    this.cleanupActiveAudioOnly();
    const requestToken = ++this.requestCounter;

    // Check in-memory Blob cache first (validating TTS-directed text, voiceId, AND model)
    const cached = this.audioCache.get(messageId);
    if (
      cached &&
      cached.text === ttsDirectedText &&
      cached.voiceId === referenceId &&
      cached.model === effectiveModel
    ) {
      await this.playBlob(messageId, cached.blob, requestToken);
      return { action: 'playing', appliedTone: cached.resolution || prepared.resolution };
    }

    this.updateState({ loadingMessageId: messageId, playingMessageId: null });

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
      });
    } catch {
      if (requestToken === this.requestCounter) {
        this.updateState({ loadingMessageId: null, playingMessageId: null });
      }
      throw new FishAudioTtsError(FISH_AUDIO_NETWORK_ERROR, {
        isAuthOrCreditError: false,
        isNetworkError: true,
      });
    }

    // Check if user cancelled/switched lines while fetch was in flight
    if (requestToken !== this.requestCounter) {
      return { action: 'stopped' };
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

      this.updateState({ loadingMessageId: null, playingMessageId: null });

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
      if (requestToken === this.requestCounter) {
        this.updateState({ loadingMessageId: null, playingMessageId: null });
      }
      throw new FishAudioTtsError(
        blobErr?.message || 'Failed to decode Fish Audio audio stream.',
        { isAuthOrCreditError: false, isNetworkError: false }
      );
    }

    this.audioCache.set(messageId, {
      blob: audioBlob,
      voiceId: referenceId,
      model: effectiveModel,
      text: ttsDirectedText,
      resolution: prepared.resolution,
    });

    await this.playBlob(messageId, audioBlob, requestToken);
    return { action: 'playing', appliedTone: prepared.resolution };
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
