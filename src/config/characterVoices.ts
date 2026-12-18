/**
 * Centralized Fish Audio TTS Character Voice Mapping, Per-Book Selective Model Routing,
 * and LocalStorage Persistence.
 *
 * - Voice identity (`reference_id`) is stored independently from per-character model selection.
 * - Selective routing lets users reserve Fish Audio Drama 3 (`drama-3`) strictly for explicitly
 *   chosen characters per book, while all other characters use the economical Standard TTS model
 *   (`s2-pro`, `s3-pro`, or `s2.1-pro-free`) and opted-out characters / player use `none` (No Voice).
 */

import type {
  BookVoiceRoutingConfig,
  CharacterVoiceModelTier,
  CharacterVoicePerformanceMode,
} from '../types/vn';

export const STANDARD_FISH_AUDIO_MODELS = ['s2-pro', 's3-pro', 's2.1-pro-free'] as const;
export type FishAudioStandardModel = (typeof STANDARD_FISH_AUDIO_MODELS)[number];

export const S3_PRO_FISH_AUDIO_MODEL = 's3-pro' as const;
export const DRAMA_3_FISH_AUDIO_MODEL = 'drama-3' as const;
export const RECOMMENDED_NEW_CHARACTER_VOICE_TIER: CharacterVoiceModelTier = 's3_pro';
export const DEFAULT_S3_PRO_PERFORMANCE_MODE: CharacterVoicePerformanceMode = 'natural';
export const DEFAULT_LEGACY_PERFORMANCE_MODE: CharacterVoicePerformanceMode = 'minimal_direction';

export const FISH_AUDIO_MODELS = ['s2-pro', 's3-pro', 's2.1-pro-free', 'drama-3'] as const;
export type FishAudioModel = (typeof FISH_AUDIO_MODELS)[number];

export const DEFAULT_FISH_AUDIO_MODEL: FishAudioStandardModel = 's2-pro';
export const FISH_AUDIO_SETTINGS_STORAGE_KEY = 'novelcraft_fish_audio_tts_settings_v1';

export const DEFAULT_FISH_AUDIO_VOICE_ID =
  'placeholder_default_narrator_voice_id'; // Paste your default / fallback Fish Audio reference_id here

export const CHARACTER_VOICES: Record<string, string> = {
  // Narrator / Unassigned Speaker (character voices are configured per user in AI Settings)
  Narrator: DEFAULT_FISH_AUDIO_VOICE_ID,
};

export interface FishAudioStoredSettings {
  /** Legacy / active standard model selector */
  model: FishAudioModel;
  /** Explicit economical Standard TTS model used for Standard-tier characters and Narrator */
  standardModel?: FishAudioStandardModel;
  defaultVoiceId: string;
  narratorVoiceId?: string;
  narrativeTtsEnabled?: boolean;
  dialogueTtsEnabled?: boolean;
  autoPlayNarrative?: boolean;
  characterVoices: Record<string, string>;
  autoEmotionEnabled?: boolean;
  inlineVocalCuesEnabled?: boolean;
  /** Explicit opt-in fallback to Standard TTS when Drama 3 fails (defaults strictly to false) */
  allowDrama3FallbackToStandard?: boolean;
  /** Book-isolated selective voice model routing keyed by bookId */
  bookVoiceRouting?: Record<string, BookVoiceRoutingConfig>;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

export function isStandardFishAudioModel(value: unknown): value is FishAudioStandardModel {
  return value === 's2-pro' || value === 's3-pro' || value === 's2.1-pro-free';
}

export function isValidFishAudioModel(value: unknown): value is FishAudioModel {
  return isStandardFishAudioModel(value) || value === DRAMA_3_FISH_AUDIO_MODEL;
}

export function isValidCharacterVoiceModelTier(value: unknown): value is CharacterVoiceModelTier {
  return value === 's3_pro' || value === 'standard' || value === 'drama_3' || value === 'none';
}

export function isValidCharacterVoicePerformanceMode(
  value: unknown
): value is CharacterVoicePerformanceMode {
  return value === 'natural' || value === 'minimal_direction';
}

export function resolveDefaultPerformanceModeForTier(
  tier: CharacterVoiceModelTier
): CharacterVoicePerformanceMode {
  return tier === 's3_pro' ? DEFAULT_S3_PRO_PERFORMANCE_MODE : DEFAULT_LEGACY_PERFORMANCE_MODE;
}

export function sanitizeBookVoiceRoutingConfig(
  raw: unknown
): BookVoiceRoutingConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const cleanTiers: Record<string, CharacterVoiceModelTier> = {};
  if (obj.characterModelTiers && typeof obj.characterModelTiers === 'object') {
    for (const [k, v] of Object.entries(obj.characterModelTiers as Record<string, unknown>)) {
      const cleanKey = typeof k === 'string' ? k.trim() : '';
      if (cleanKey && isValidCharacterVoiceModelTier(v)) {
        cleanTiers[cleanKey] = v;
      }
    }
  }
  const cleanPerfModes: Record<string, CharacterVoicePerformanceMode> = {};
  if (obj.characterPerformanceModes && typeof obj.characterPerformanceModes === 'object') {
    for (const [k, v] of Object.entries(
      obj.characterPerformanceModes as Record<string, unknown>
    )) {
      const cleanKey = typeof k === 'string' ? k.trim() : '';
      if (cleanKey && isValidCharacterVoicePerformanceMode(v)) {
        cleanPerfModes[cleanKey] = v;
      }
    }
  }
  return {
    characterModelTiers: cleanTiers,
    ...(Object.keys(cleanPerfModes).length > 0
      ? { characterPerformanceModes: cleanPerfModes }
      : {}),
    allowDrama3FallbackToStandard:
      typeof obj.allowDrama3FallbackToStandard === 'boolean'
        ? obj.allowDrama3FallbackToStandard
        : false,
    playerVoiceTier: isValidCharacterVoiceModelTier(obj.playerVoiceTier)
      ? obj.playerVoiceTier
      : 'none',
    ...(isValidCharacterVoicePerformanceMode(obj.playerPerformanceMode)
      ? { playerPerformanceMode: obj.playerPerformanceMode }
      : {}),
    ...(typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
      ? { updatedAt: obj.updatedAt }
      : {}),
  };
}

function sanitizeBookVoiceRoutingMap(
  raw: unknown
): Record<string, BookVoiceRoutingConfig> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const result: Record<string, BookVoiceRoutingConfig> = {};
  for (const [bookId, config] of Object.entries(raw as Record<string, unknown>)) {
    const cleanBookId = typeof bookId === 'string' ? bookId.trim() : '';
    if (!cleanBookId) continue;
    const sanitized = sanitizeBookVoiceRoutingConfig(config);
    if (sanitized) {
      result[cleanBookId] = sanitized;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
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

export function resolveStandardFishAudioModel(
  settings?: Partial<FishAudioStoredSettings> | null
): FishAudioStandardModel {
  if (settings && isStandardFishAudioModel(settings.standardModel)) {
    return settings.standardModel;
  }
  if (settings && isStandardFishAudioModel(settings.model)) {
    return settings.model;
  }
  return DEFAULT_FISH_AUDIO_MODEL;
}

export function loadFishAudioSettings(storage?: StorageLike | null): FishAudioStoredSettings {
  const defaults: FishAudioStoredSettings = {
    model: DEFAULT_FISH_AUDIO_MODEL,
    standardModel: DEFAULT_FISH_AUDIO_MODEL,
    defaultVoiceId: '',
    narratorVoiceId: '',
    narrativeTtsEnabled: true,
    dialogueTtsEnabled: true,
    autoPlayNarrative: true,
    characterVoices: {},
    allowDrama3FallbackToStandard: false,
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

    const parsedModel: FishAudioModel = isValidFishAudioModel(parsed.model)
      ? parsed.model
      : DEFAULT_FISH_AUDIO_MODEL;
    const parsedStandardModel: FishAudioStandardModel = isStandardFishAudioModel(
      parsed.standardModel
    )
      ? parsed.standardModel
      : isStandardFishAudioModel(parsedModel)
      ? parsedModel
      : DEFAULT_FISH_AUDIO_MODEL;
    const cleanRoutingMap = sanitizeBookVoiceRoutingMap(parsed.bookVoiceRouting);

    return {
      model: parsedModel,
      standardModel: parsedStandardModel,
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
      allowDrama3FallbackToStandard:
        typeof parsed.allowDrama3FallbackToStandard === 'boolean'
          ? parsed.allowDrama3FallbackToStandard
          : false,
      ...(cleanRoutingMap ? { bookVoiceRouting: cleanRoutingMap } : {}),
      ...(typeof parsed.autoEmotionEnabled === 'boolean'
        ? { autoEmotionEnabled: parsed.autoEmotionEnabled }
        : {}),
      ...(typeof parsed.inlineVocalCuesEnabled === 'boolean'
        ? { inlineVocalCuesEnabled: parsed.inlineVocalCuesEnabled }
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
  const existing = loadFishAudioSettings(storage);
  const cleanVoices: Record<string, string> = {};
  for (const [k, v] of Object.entries(settings.characterVoices || {})) {
    const cleanKey = k.trim();
    const cleanVal = typeof v === 'string' ? v.trim() : '';
    if (cleanKey && cleanVal) {
      cleanVoices[cleanKey] = cleanVal;
    }
  }

  const nextModel: FishAudioModel = isValidFishAudioModel(settings.model)
    ? settings.model
    : isStandardFishAudioModel(settings.standardModel)
    ? settings.standardModel
    : DEFAULT_FISH_AUDIO_MODEL;
  const nextStandardModel: FishAudioStandardModel = isStandardFishAudioModel(settings.standardModel)
    ? settings.standardModel
    : isStandardFishAudioModel(nextModel)
    ? nextModel
    : existing.standardModel || DEFAULT_FISH_AUDIO_MODEL;

  const nextRoutingMap =
    settings.bookVoiceRouting !== undefined
      ? sanitizeBookVoiceRoutingMap(settings.bookVoiceRouting)
      : existing.bookVoiceRouting;

  const normalized: FishAudioStoredSettings = {
    model: nextModel,
    standardModel: nextStandardModel,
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
    allowDrama3FallbackToStandard:
      typeof settings.allowDrama3FallbackToStandard === 'boolean'
        ? settings.allowDrama3FallbackToStandard
        : Boolean(existing.allowDrama3FallbackToStandard),
    ...(nextRoutingMap ? { bookVoiceRouting: nextRoutingMap } : {}),
    ...(typeof settings.autoEmotionEnabled === 'boolean'
      ? { autoEmotionEnabled: settings.autoEmotionEnabled }
      : {}),
    ...(typeof settings.inlineVocalCuesEnabled === 'boolean'
      ? { inlineVocalCuesEnabled: settings.inlineVocalCuesEnabled }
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
 * existing character voice mappings, narrator voice ID, model, book routing, or default fallback.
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
      bookVoiceRouting:
        partial.bookVoiceRouting !== undefined
          ? partial.bookVoiceRouting
          : current.bookVoiceRouting,
    },
    storage
  );
}

/**
 * Persists a single book's selective voice model routing config in Fish Audio settings
 * without affecting any other book's routing configuration.
 */
export function saveBookVoiceRoutingSettings(
  bookId: string,
  routing: BookVoiceRoutingConfig,
  storage?: StorageLike | null
): FishAudioStoredSettings {
  const cleanBookId = bookId.trim();
  const current = loadFishAudioSettings(storage);
  if (!cleanBookId) return current;
  const sanitized = sanitizeBookVoiceRoutingConfig(routing) || {
    characterModelTiers: {},
    allowDrama3FallbackToStandard: false,
    playerVoiceTier: 'none',
  };
  return updateFishAudioSettings(
    {
      bookVoiceRouting: {
        ...(current.bookVoiceRouting || {}),
        [cleanBookId]: {
          ...sanitized,
          updatedAt: Date.now(),
        },
      },
    },
    storage
  );
}

export function getBookVoiceRoutingConfig(params: {
  bookId?: string | null;
  explicitBookRouting?: BookVoiceRoutingConfig | null;
  settings?: FishAudioStoredSettings | null;
}): BookVoiceRoutingConfig | null {
  if (params.explicitBookRouting) {
    return sanitizeBookVoiceRoutingConfig(params.explicitBookRouting) || null;
  }
  const cleanBookId = params.bookId?.trim();
  if (!cleanBookId) return null;
  const fromSettings = params.settings?.bookVoiceRouting?.[cleanBookId];
  return fromSettings ? sanitizeBookVoiceRoutingConfig(fromSettings) || null : null;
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
            standardModel: DEFAULT_FISH_AUDIO_MODEL,
            defaultVoiceId: '',
            narratorVoiceId: '',
            narrativeTtsEnabled: true,
            dialogueTtsEnabled: true,
            autoPlayNarrative: true,
            characterVoices: {},
            allowDrama3FallbackToStandard: false,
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

/**
 * Canonical routing key for a character: prefers stable `characterId` when available,
 * falling back to `speaker:<normalized_name>` only for unregistered custom speakers.
 */
export function buildCharacterVoiceRoutingKey(
  characterId?: string | null,
  speakerName?: string | null
): string {
  const cleanId = characterId?.trim();
  if (cleanId) return cleanId;
  const normName = speakerName ? normalizeSpeakerKey(speakerName) : '';
  return normName ? `speaker:${normName}` : '';
}

/**
 * Remaps character IDs inside a book's `voiceRouting.characterModelTiers` and
 * `voiceRouting.characterPerformanceModes` maps during `.novelcraft` book import
 * or workspace backup merge restore while keeping `speaker:` keys and player/fallback
 * preferences intact.
 */
export function remapBookVoiceRouting(
  voiceRouting: BookVoiceRoutingConfig | undefined | null,
  charIdMap: Record<string, string> | Map<string, string>
): BookVoiceRoutingConfig | undefined {
  if (!voiceRouting) return undefined;
  const sanitized = sanitizeBookVoiceRoutingConfig(voiceRouting);
  if (!sanitized) return undefined;
  const remappedTiers: Record<string, CharacterVoiceModelTier> = {};
  for (const [key, tier] of Object.entries(sanitized.characterModelTiers || {})) {
    if (!key) continue;
    if (key.startsWith('speaker:')) {
      remappedTiers[key] = tier;
      continue;
    }
    const mapped =
      charIdMap instanceof Map ? charIdMap.get(key) : charIdMap[key];
    remappedTiers[mapped || key] = tier;
  }
  const remappedPerfModes: Record<string, CharacterVoicePerformanceMode> = {};
  for (const [key, mode] of Object.entries(sanitized.characterPerformanceModes || {})) {
    if (!key) continue;
    if (key.startsWith('speaker:')) {
      remappedPerfModes[key] = mode;
      continue;
    }
    const mapped =
      charIdMap instanceof Map ? charIdMap.get(key) : charIdMap[key];
    remappedPerfModes[mapped || key] = mode;
  }
  return {
    ...sanitized,
    characterModelTiers: remappedTiers,
    ...(Object.keys(remappedPerfModes).length > 0
      ? { characterPerformanceModes: remappedPerfModes }
      : {}),
  };
}

export interface ResolvedCharacterTtsRouting {
  /** Resolved per-character voice model tier ('s3_pro' | 'standard' | 'drama_3' | 'none') */
  tier: CharacterVoiceModelTier;
  /** Concrete Fish Audio API model header to send, or null when tier === 'none' */
  model: FishAudioModel | null;
  /** Resolved performance mode ('natural' | 'minimal_direction'); defaults to 'natural' for S3 Pro */
  performanceMode: CharacterVoicePerformanceMode;
  /** Configured economical Standard TTS model (for fallback or standard tier) */
  standardModel: FishAudioStandardModel;
  /** True when the speaking character is configured as 'none' (No Voice) */
  voiceDisabled: boolean;
  /** True ONLY when the user explicitly opted into Drama 3 -> Standard fallback (always false for S3 Pro) */
  allowFallbackToStandard: boolean;
  /** Stable character identifier or fallback key used for routing lookup */
  routingKey: string;
  /** Source of the decision for diagnostics & tests */
  routingSource:
    | 'explicit_model_override'
    | 'player_default_none'
    | 'player_book_override'
    | 'character_id_tier'
    | 'speaker_name_tier'
    | 'default_standard'
    | 'legacy_global_model';
}

function resolveModelForTier(
  tier: CharacterVoiceModelTier,
  standardModel: FishAudioStandardModel
): FishAudioModel | null {
  if (tier === 'none') return null;
  if (tier === 's3_pro') return S3_PRO_FISH_AUDIO_MODEL;
  if (tier === 'drama_3') return DRAMA_3_FISH_AUDIO_MODEL;
  return standardModel;
}

function lookupSavedPerformanceMode(
  bookRouting: BookVoiceRoutingConfig | null,
  characterId?: string | null,
  speakerName?: string | null
): CharacterVoicePerformanceMode | undefined {
  const modes = bookRouting?.characterPerformanceModes;
  if (!modes) return undefined;
  const cleanCharId = characterId?.trim();
  if (cleanCharId && isValidCharacterVoicePerformanceMode(modes[cleanCharId])) {
    return modes[cleanCharId];
  }
  const normSpeaker = speakerName ? normalizeSpeakerKey(speakerName) : '';
  if (normSpeaker) {
    const speakerKey = `speaker:${normSpeaker}`;
    const matched =
      modes[speakerKey] ??
      (speakerName ? modes[speakerName.trim()] : undefined) ??
      Object.entries(modes).find(
        ([k]) => normalizeSpeakerKey(k.replace(/^speaker:/, '')) === normSpeaker
      )?.[1];
    if (isValidCharacterVoicePerformanceMode(matched)) {
      return matched;
    }
  }
  return undefined;
}

/**
 * Resolves the exact Fish Audio TTS model and performance mode for the actual speaking character ONLY.
 *
 * Guarantees:
 * - Looks up ONLY the speaking character (never scene participants, mentions, or narration).
 * - Prefers the character's stable `characterId` over display names.
 * - Keeps existing saved character assignments (`drama_3`, `standard`, `none`) intact without auto-migration.
 * - Supports `s3_pro` (`s3-pro`) as a first-class per-character choice defaulting to `'natural'` performance mode.
 * - Never allows silent fallback to another model for S3 Pro (and defaults Drama 3 strictly to no fallback).
 * - Defaults player/protagonist strictly to `none` (No Voice) unless explicitly configured.
 */
export function resolveCharacterTtsRouting(params: {
  characterId?: string | null;
  speakerName?: string | null;
  isProtagonist?: boolean;
  bookId?: string | null;
  bookVoiceRouting?: BookVoiceRoutingConfig | null;
  explicitModelOverride?: FishAudioModel;
  explicitTierOverride?: CharacterVoiceModelTier;
  explicitPerformanceModeOverride?: CharacterVoicePerformanceMode;
  settings?: FishAudioStoredSettings | null;
}): ResolvedCharacterTtsRouting {
  const settings = params.settings || loadFishAudioSettings();
  const standardModel = resolveStandardFishAudioModel(settings);
  const bookRouting = getBookVoiceRoutingConfig({
    bookId: params.bookId,
    explicitBookRouting: params.bookVoiceRouting,
    settings,
  });

  const drama3FallbackOptIn = Boolean(
    bookRouting?.allowDrama3FallbackToStandard ?? settings.allowDrama3FallbackToStandard ?? false
  );

  const routingKey = buildCharacterVoiceRoutingKey(params.characterId, params.speakerName);
  const savedCharPerfMode = lookupSavedPerformanceMode(
    bookRouting,
    params.characterId,
    params.speakerName
  );

  const buildResult = (
    tier: CharacterVoiceModelTier,
    model: FishAudioModel | null,
    routingSource: ResolvedCharacterTtsRouting['routingSource'],
    effectiveRoutingKey: string,
    savedPerfMode?: CharacterVoicePerformanceMode
  ): ResolvedCharacterTtsRouting => {
    const performanceMode: CharacterVoicePerformanceMode =
      params.explicitPerformanceModeOverride &&
      isValidCharacterVoicePerformanceMode(params.explicitPerformanceModeOverride)
        ? params.explicitPerformanceModeOverride
        : savedPerfMode || resolveDefaultPerformanceModeForTier(tier);
    return {
      tier,
      model,
      performanceMode,
      standardModel,
      voiceDisabled: tier === 'none' || model === null,
      allowFallbackToStandard: model === DRAMA_3_FISH_AUDIO_MODEL ? drama3FallbackOptIn : false,
      routingKey: effectiveRoutingKey,
      routingSource,
    };
  };

  // Explicit tier override (e.g., Settings Voice Preview / Comparison Lab testing a draft tier)
  if (params.explicitTierOverride && isValidCharacterVoiceModelTier(params.explicitTierOverride)) {
    const tier = params.explicitTierOverride;
    return buildResult(
      tier,
      resolveModelForTier(tier, standardModel),
      'character_id_tier',
      routingKey,
      savedCharPerfMode
    );
  }

  // Player / protagonist character defaults strictly to 'none' (No Voice)
  if (params.isProtagonist) {
    const playerTier: CharacterVoiceModelTier =
      bookRouting?.playerVoiceTier && isValidCharacterVoiceModelTier(bookRouting.playerVoiceTier)
        ? bookRouting.playerVoiceTier
        : 'none';
    if (playerTier === 'none') {
      return buildResult(
        'none',
        null,
        'player_default_none',
        routingKey || 'player_character',
        bookRouting?.playerPerformanceMode
      );
    }
    return buildResult(
      playerTier,
      resolveModelForTier(playerTier, standardModel),
      'player_book_override',
      routingKey || 'player_character',
      bookRouting?.playerPerformanceMode
    );
  }

  // Explicit model override passed directly by caller (preserves direct preview & legacy callers)
  if (params.explicitModelOverride && isValidFishAudioModel(params.explicitModelOverride)) {
    const m = params.explicitModelOverride;
    const tier: CharacterVoiceModelTier =
      m === DRAMA_3_FISH_AUDIO_MODEL
        ? 'drama_3'
        : m === S3_PRO_FISH_AUDIO_MODEL
        ? 's3_pro'
        : 'standard';
    return buildResult(tier, m, 'explicit_model_override', routingKey, savedCharPerfMode);
  }

  // Book-scoped selective character tier lookup (strictly by stable characterId first!)
  if (bookRouting) {
    const tiers = bookRouting.characterModelTiers || {};
    const cleanCharId = params.characterId?.trim();
    if (cleanCharId && isValidCharacterVoiceModelTier(tiers[cleanCharId])) {
      const tier = tiers[cleanCharId];
      return buildResult(
        tier,
        resolveModelForTier(tier, standardModel),
        'character_id_tier',
        cleanCharId,
        savedCharPerfMode
      );
    }

    // Fallback for custom / unregistered speakers configured by speaker key
    const normSpeaker = params.speakerName ? normalizeSpeakerKey(params.speakerName) : '';
    if (normSpeaker) {
      const speakerKey = `speaker:${normSpeaker}`;
      const matchedTier =
        tiers[speakerKey] ??
        (params.speakerName && tiers[params.speakerName.trim()]) ??
        Object.entries(tiers).find(
          ([k]) =>
            normalizeSpeakerKey(k.replace(/^speaker:/, '')) === normSpeaker
        )?.[1];
      if (isValidCharacterVoiceModelTier(matchedTier)) {
        return buildResult(
          matchedTier,
          resolveModelForTier(matchedTier, standardModel),
          'speaker_name_tier',
          routingKey || speakerKey,
          savedCharPerfMode
        );
      }
    }

    // Book routing exists, but this character has no explicit override -> economical Standard TTS
    return buildResult(
      'standard',
      standardModel,
      'default_standard',
      routingKey,
      savedCharPerfMode
    );
  }

  // No book routing configured: if legacy global settings.model was set directly, honor it for
  // backward compatibility; otherwise use economical standardModel.
  const hasBookContext = Boolean(params.bookId?.trim());
  const legacyModel: FishAudioModel =
    !hasBookContext && isValidFishAudioModel(settings.model)
      ? settings.model
      : standardModel;

  const legacyTier: CharacterVoiceModelTier =
    legacyModel === DRAMA_3_FISH_AUDIO_MODEL
      ? 'drama_3'
      : legacyModel === S3_PRO_FISH_AUDIO_MODEL && !hasBookContext
      ? 's3_pro'
      : 'standard';

  return buildResult(
    legacyTier,
    legacyModel,
    hasBookContext ? 'default_standard' : 'legacy_global_model',
    routingKey,
    savedCharPerfMode
  );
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
 * Returns true if `voiceId` is empty or is an unconfigured placeholder voice ID
 * (such as `DEFAULT_FISH_AUDIO_VOICE_ID`), meaning no real Fish Audio voice is registered.
 */
export function isPlaceholderVoiceId(voiceId?: string | null): boolean {
  const trimmed = (voiceId || '').trim();
  if (!trimmed) return true;
  if (trimmed === DEFAULT_FISH_AUDIO_VOICE_ID) return true;
  if (/^placeholder_/i.test(trimmed)) return true;
  return false;
}

export interface CharacterVoiceRegistrationLookup {
  hasRegisteredVoice: boolean;
  voiceId: string | null;
  source:
    | 'explicit_override'
    | 'custom_character_map'
    | 'static_character_map'
    | 'unregistered';
}

/**
 * Checks whether a specific speaking character actually has a registered Fish Audio voice.
 * Unlike `resolveCharacterVoiceId`, this NEVER silently falls back to `defaultVoiceId` or
 * `DEFAULT_FISH_AUDIO_VOICE_ID`, so Automatic Story Playback can reliably treat unvoiced
 * characters as a manual progression boundary instead of playing a placeholder or narrator voice.
 */
export function lookupRegisteredCharacterVoice(params: {
  speakerName?: string | null;
  character?: { name?: string; aliases?: string[] } | null;
  customVoiceMap?: Record<string, string>;
  voiceIdOverride?: string | null;
}): CharacterVoiceRegistrationLookup {
  const explicit = params.voiceIdOverride?.trim();
  if (explicit && !isPlaceholderVoiceId(explicit)) {
    return {
      hasRegisteredVoice: true,
      voiceId: explicit,
      source: 'explicit_override',
    };
  }

  const candidates: string[] = [];
  const pushCandidate = (val?: string | null) => {
    const clean = (val || '').trim();
    if (!clean) return;
    if (!candidates.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      candidates.push(clean);
    }
  };

  pushCandidate(params.speakerName);
  pushCandidate(params.character?.name);
  if (Array.isArray(params.character?.aliases)) {
    for (const alias of params.character.aliases) {
      pushCandidate(alias);
    }
  }

  for (const candidate of candidates) {
    const norm = normalizeSpeakerKey(candidate);
    if (!norm || norm === 'narrator') continue;

    const customMatch = matchVoiceFromMap(params.customVoiceMap, candidate, norm);
    if (customMatch && !isPlaceholderVoiceId(customMatch)) {
      return {
        hasRegisteredVoice: true,
        voiceId: customMatch,
        source: 'custom_character_map',
      };
    }

    const staticMatch = matchVoiceFromMap(CHARACTER_VOICES, candidate, norm);
    if (staticMatch && !isPlaceholderVoiceId(staticMatch)) {
      return {
        hasRegisteredVoice: true,
        voiceId: staticMatch,
        source: 'static_character_map',
      };
    }
  }

  return {
    hasRegisteredVoice: false,
    voiceId: null,
    source: 'unregistered',
  };
}

/**
 * Checks whether the Narrator channel has a real (non-placeholder) registered Fish Audio voice.
 */
export function lookupRegisteredNarratorVoice(params: {
  customVoiceMap?: Record<string, string>;
  narratorVoiceOverride?: string;
  defaultVoiceOverride?: string;
}): { hasRegisteredVoice: boolean; voiceId: string | null } {
  const resolved = resolveNarratorVoiceId(
    params.customVoiceMap,
    params.narratorVoiceOverride,
    params.defaultVoiceOverride
  );
  if (isPlaceholderVoiceId(resolved)) {
    return { hasRegisteredVoice: false, voiceId: null };
  }
  return { hasRegisteredVoice: true, voiceId: resolved };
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
