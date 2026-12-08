/**
 * Centralized Fish Audio TTS Character Voice Mapping & LocalStorage Persistence
 *
 * Users can configure character `reference_id`s, the default fallback `reference_id`,
 * and the Fish Audio model directly in the AI Settings modal (persisted to `localStorage`).
 * Any character without a saved override falls back to the static defaults below.
 */

export const FISH_AUDIO_MODELS = ['s2-pro', 's2.1-pro-free', 'drama-3'] as const;
export type FishAudioModel = (typeof FISH_AUDIO_MODELS)[number];

export const DEFAULT_FISH_AUDIO_MODEL: FishAudioModel = 's2-pro';
export const FISH_AUDIO_SETTINGS_STORAGE_KEY = 'novelcraft_fish_audio_tts_settings_v1';

export const DEFAULT_FISH_AUDIO_VOICE_ID =
  'placeholder_default_narrator_voice_id'; // Paste your default / fallback Fish Audio reference_id here

export const CHARACTER_VOICES: Record<string, string> = {
  // Primary Cast & Harry Potter Characters (replace placeholders with real Fish Audio reference_id values)
  'Draco Malfoy': 'placeholder_voice_id_draco_malfoy', // Paste Draco Malfoy's Fish Audio reference_id here
  'Hermione Granger': 'placeholder_voice_id_hermione_granger', // Paste Hermione Granger's Fish Audio reference_id here
  'Ron Weasley': 'placeholder_voice_id_ron_weasley', // Paste Ron Weasley's Fish Audio reference_id here
  'Harry Potter': 'placeholder_voice_id_harry_potter', // Paste Harry Potter's Fish Audio reference_id here
  'Luna Lovegood': 'placeholder_voice_id_luna_lovegood', // Paste Luna Lovegood's Fish Audio reference_id here
  'Severus Snape': 'placeholder_voice_id_severus_snape', // Paste Severus Snape's Fish Audio reference_id here
  'Albus Dumbledore': 'placeholder_voice_id_albus_dumbledore', // Paste Albus Dumbledore's Fish Audio reference_id here
  'Ginny Weasley': 'placeholder_voice_id_ginny_weasley', // Paste Ginny Weasley's Fish Audio reference_id here
  'Neville Longbottom': 'placeholder_voice_id_neville_longbottom', // Paste Neville Longbottom's Fish Audio reference_id here
  'Minerva McGonagall': 'placeholder_voice_id_minerva_mcgonagall', // Paste Minerva McGonagall's Fish Audio reference_id here

  // Narrator / Unassigned Speaker
  Narrator: DEFAULT_FISH_AUDIO_VOICE_ID,
};

export interface FishAudioStoredSettings {
  model: FishAudioModel;
  defaultVoiceId: string;
  narratorVoiceId?: string;
  narrativeTtsEnabled?: boolean;
  dialogueTtsEnabled?: boolean;
  autoPlayNarrative?: boolean;
  characterVoices: Record<string, string>;
  autoEmotionEnabled?: boolean;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

export function isValidFishAudioModel(value: unknown): value is FishAudioModel {
  return value === 's2-pro' || value === 's2.1-pro-free' || value === 'drama-3';
}

function getTargetStorage(storage?: StorageLike | null): StorageLike | null {
  return storage !== undefined
    ? storage
    : typeof window !== 'undefined' && window.localStorage
    ? window.localStorage
    : typeof globalThis !== 'undefined' && (globalThis as any).localStorage
    ? ((globalThis as any).localStorage as StorageLike)
    : null;
}

function notifyFishAudioSettingsUpdated(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new Event('novelcraft:fish-audio-settings-updated'));
    } catch {
      // ignore
    }
  }
}

export function loadFishAudioSettings(storage?: StorageLike | null): FishAudioStoredSettings {
  const defaults: FishAudioStoredSettings = {
    model: DEFAULT_FISH_AUDIO_MODEL,
    defaultVoiceId: '',
    narratorVoiceId: '',
    narrativeTtsEnabled: true,
    dialogueTtsEnabled: true,
    autoPlayNarrative: true,
    characterVoices: {},
  };

  const targetStorage = getTargetStorage(storage);
  if (!targetStorage) return defaults;

  try {
    const raw = targetStorage.getItem(FISH_AUDIO_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;

    const cleanVoices: Record<string, string> = {};
    if (parsed.characterVoices && typeof parsed.characterVoices === 'object') {
      for (const [k, v] of Object.entries(parsed.characterVoices)) {
        if (typeof k === 'string' && typeof v === 'string') {
          const cleanKey = k.trim();
          const cleanVal = v.trim();
          if (cleanKey && cleanVal) {
            cleanVoices[cleanKey] = cleanVal;
          }
        }
      }
    }

    return {
      model: isValidFishAudioModel(parsed.model) ? parsed.model : DEFAULT_FISH_AUDIO_MODEL,
      defaultVoiceId:
        typeof parsed.defaultVoiceId === 'string' ? parsed.defaultVoiceId.trim() : '',
      narratorVoiceId:
        typeof parsed.narratorVoiceId === 'string' ? parsed.narratorVoiceId.trim() : '',
      narrativeTtsEnabled:
        typeof parsed.narrativeTtsEnabled === 'boolean' ? parsed.narrativeTtsEnabled : true,
      dialogueTtsEnabled:
        typeof parsed.dialogueTtsEnabled === 'boolean' ? parsed.dialogueTtsEnabled : true,
      autoPlayNarrative:
        typeof parsed.autoPlayNarrative === 'boolean' ? parsed.autoPlayNarrative : true,
      characterVoices: cleanVoices,
      ...(typeof parsed.autoEmotionEnabled === 'boolean'
        ? { autoEmotionEnabled: parsed.autoEmotionEnabled }
        : {}),
    };
  } catch {
    return defaults;
  }
}

export function saveFishAudioSettings(
  settings: Partial<FishAudioStoredSettings>,
  storage?: StorageLike | null
): FishAudioStoredSettings {
  const cleanVoices: Record<string, string> = {};
  for (const [k, v] of Object.entries(settings.characterVoices || {})) {
    const cleanKey = k.trim();
    const cleanVal = typeof v === 'string' ? v.trim() : '';
    if (cleanKey && cleanVal) {
      cleanVoices[cleanKey] = cleanVal;
    }
  }

  const normalized: FishAudioStoredSettings = {
    model: isValidFishAudioModel(settings.model) ? settings.model : DEFAULT_FISH_AUDIO_MODEL,
    defaultVoiceId:
      typeof settings.defaultVoiceId === 'string' ? settings.defaultVoiceId.trim() : '',
    narratorVoiceId:
      typeof settings.narratorVoiceId === 'string' ? settings.narratorVoiceId.trim() : '',
    narrativeTtsEnabled:
      typeof settings.narrativeTtsEnabled === 'boolean' ? settings.narrativeTtsEnabled : true,
    dialogueTtsEnabled:
      typeof settings.dialogueTtsEnabled === 'boolean' ? settings.dialogueTtsEnabled : true,
    autoPlayNarrative:
      typeof settings.autoPlayNarrative === 'boolean' ? settings.autoPlayNarrative : true,
    characterVoices: cleanVoices,
    ...(typeof settings.autoEmotionEnabled === 'boolean'
      ? { autoEmotionEnabled: settings.autoEmotionEnabled }
      : {}),
  };

  const targetStorage = getTargetStorage(storage);
  if (targetStorage) {
    try {
      targetStorage.setItem(FISH_AUDIO_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota / private-browsing errors cleanly
    }
  }

  notifyFishAudioSettingsUpdated();
  return normalized;
}

/**
 * Merges a partial Fish Audio settings update onto persisted settings without wiping
 * existing character voice mappings, narrator voice ID, model, or default fallback.
 */
export function updateFishAudioSettings(
  partial: Partial<FishAudioStoredSettings>,
  storage?: StorageLike | null
): FishAudioStoredSettings {
  const current = loadFishAudioSettings(storage);
  return saveFishAudioSettings(
    {
      ...current,
      ...partial,
      characterVoices: partial.characterVoices
        ? partial.characterVoices
        : current.characterVoices,
    },
    storage
  );
}

export function clearFishAudioSettings(storage?: StorageLike | null): void {
  const targetStorage = getTargetStorage(storage);

  if (targetStorage) {
    try {
      if (typeof targetStorage.removeItem === 'function') {
        targetStorage.removeItem(FISH_AUDIO_SETTINGS_STORAGE_KEY);
      } else {
        targetStorage.setItem(
          FISH_AUDIO_SETTINGS_STORAGE_KEY,
          JSON.stringify({
            model: DEFAULT_FISH_AUDIO_MODEL,
            defaultVoiceId: '',
            narratorVoiceId: '',
            narrativeTtsEnabled: true,
            dialogueTtsEnabled: true,
            autoPlayNarrative: true,
            characterVoices: {},
          })
        );
      }
    } catch {
      // ignore
    }
  }

  notifyFishAudioSettingsUpdated();
}

export function normalizeSpeakerKey(name: string): string {
  return name
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function matchVoiceFromMap(
  map: Record<string, string> | undefined,
  trimmedSpeaker: string,
  normalizedTarget: string
): string | undefined {
  if (!map) return undefined;

  // 1. Exact match
  if (map[trimmedSpeaker]?.trim()) {
    return map[trimmedSpeaker].trim();
  }

  // 2. Case-insensitive exact match
  for (const [key, voiceId] of Object.entries(map)) {
    if (voiceId?.trim() && normalizeSpeakerKey(key) === normalizedTarget) {
      return voiceId.trim();
    }
  }

  // 3. First-name or token match (e.g. "Draco" matches "Draco Malfoy")
  const firstToken = normalizedTarget.split(/\s+/)[0];
  if (firstToken && firstToken.length >= 2) {
    for (const [key, voiceId] of Object.entries(map)) {
      if (!voiceId?.trim()) continue;
      const keyTokens = normalizeSpeakerKey(key).split(/\s+/);
      if (keyTokens[0] === firstToken || keyTokens.includes(normalizedTarget)) {
        return voiceId.trim();
      }
    }
  }

  return undefined;
}

/**
 * Resolves the dedicated Narrator voice `reference_id` independently of any character voice.
 * Priority: explicit `narratorVoiceOverride` -> saved `Narrator` entry in `customVoiceMap` ->
 * `defaultVoiceOverride` -> `CHARACTER_VOICES.Narrator` -> `DEFAULT_FISH_AUDIO_VOICE_ID`.
 */
export function resolveNarratorVoiceId(
  customVoiceMap?: Record<string, string>,
  narratorVoiceOverride?: string,
  defaultVoiceOverride?: string
): string {
  const explicitNarrator = narratorVoiceOverride?.trim();
  if (explicitNarrator) {
    return explicitNarrator;
  }

  const legacyNarrator = matchVoiceFromMap(customVoiceMap, 'Narrator', 'narrator');
  if (legacyNarrator) {
    return legacyNarrator;
  }

  const effectiveFallback = defaultVoiceOverride?.trim();
  if (effectiveFallback) {
    return effectiveFallback;
  }

  const staticNarrator = CHARACTER_VOICES.Narrator?.trim();
  if (staticNarrator) {
    return staticNarrator;
  }

  return DEFAULT_FISH_AUDIO_VOICE_ID;
}

/**
 * Resolves a character display name (e.g. "Draco", "Draco Malfoy") to a Fish Audio
 * voice model `reference_id`. Checks custom/saved overrides first, then static
 * `CHARACTER_VOICES` defaults, and finally falls back to `defaultVoiceOverride`
 * or `DEFAULT_FISH_AUDIO_VOICE_ID`.
 */
export function resolveCharacterVoiceId(
  speakerName?: string,
  customVoiceMap?: Record<string, string>,
  defaultVoiceOverride?: string,
  narratorVoiceOverride?: string
): string {
  const effectiveFallback =
    defaultVoiceOverride?.trim() || DEFAULT_FISH_AUDIO_VOICE_ID;

  if (!speakerName || !speakerName.trim()) {
    return effectiveFallback;
  }

  const trimmed = speakerName.trim();
  const normalizedTarget = normalizeSpeakerKey(trimmed);

  if (normalizedTarget === 'narrator') {
    return resolveNarratorVoiceId(
      customVoiceMap,
      narratorVoiceOverride,
      defaultVoiceOverride
    );
  }

  const customMatch = matchVoiceFromMap(customVoiceMap, trimmed, normalizedTarget);
  if (customMatch) {
    return customMatch;
  }

  const staticMatch = matchVoiceFromMap(CHARACTER_VOICES, trimmed, normalizedTarget);
  if (staticMatch) {
    return staticMatch;
  }

  return effectiveFallback;
}
