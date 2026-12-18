import type {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  CharacterSeasonalOutfitConfig,
  CustomFontAsset,
  InteractionAsset,
} from '../types/vn';

const WORKSPACE_BACKUP_META_STORAGE_KEY_LOCAL = 'novelcraft_workspace_backup_meta_v1';
const SUPABASE_AUTH_STORAGE_KEY_LOCAL = 'novelcraft_supabase_auth_v1';

/**
 * Exact sensitive credential field names that MUST NEVER be stored in plaintext
 * in cloud database tables or exported book packages.
 */
export const SENSITIVE_SECRET_FIELD_NAMES = new Set<string>([
  'deepseekApiKey',
  'fishAudioApiKey',
  'geminiApiKey',
  'apiKey',
  'openaiApiKey',
  'anthropicApiKey',
  'secretKey',
  'serviceRoleKey',
  'supabaseServiceRoleKey',
  'accessToken',
  'refreshToken',
  'clientSecret',
]);

/**
 * IndexedDB `settings` keys that are strictly device-local and NEVER synced to cloud.
 * Keeping `active_book_id` and `active_story_id` local guarantees each browser/device
 * maintains its own currently-open book independently.
 */
export const DEVICE_LOCAL_SETTING_KEYS = new Set<string>([
  'active_book_id',
  'active_story_id',
  'starter_pack_seeded_v1',
  'book_migration_v1_complete',
  'unified_sources_migration_v1_complete',
  'backup_pre_book_migration',
  'canon_import_rollback_backup_v1',
  'app_imported_sources_fallback',
  'diary_entries_fallback',
  'custom_fonts_fallback',
  'interaction_assets_fallback',
]);

/**
 * IndexedDB `settings` keys explicitly eligible for cloud sync (after secret stripping).
 */
export const SYNCABLE_SETTING_KEYS = new Set<string>([
  'ai_config',
  'canon_knowledge_collections_v1',
  'canon_external_cache_v1',
]);

/**
 * Exact `localStorage` key prefixes/names that are strictly device-local.
 */
export const DEVICE_LOCAL_STORAGE_KEYS = new Set<string>([
  WORKSPACE_BACKUP_META_STORAGE_KEY_LOCAL,
  SUPABASE_AUTH_STORAGE_KEY_LOCAL,
]);

export const SYNCABLE_LOCAL_STORAGE_KEYS = new Set<string>([
  'novelcraft_fish_audio_tts_settings_v1',
  'novelcraft_custom_scene_categories_v1',
  'novelcraft_interaction_manual_overrides_v1',
  'novelcraft_storyplay_visual_settings_v1',
  'novelcraft_voice_dictation_prefs_v1',
]);

export const SYNCABLE_LOCAL_STORAGE_PREFIXES = [
  'novelcraft_player_character_profile_v1_',
  'novelcraft_ai_direction_persistent_book_',
  'novelcraft_ai_direction_book_',
] as const;

export function isSettingKeySyncable(key: string): boolean {
  if (!key || typeof key !== 'string') return false;
  if (DEVICE_LOCAL_SETTING_KEYS.has(key)) return false;
  if (key.startsWith('workspace_safety_backup_')) return false;
  if (key.startsWith('backup_')) return false;
  return SYNCABLE_SETTING_KEYS.has(key);
}

export function isLocalStorageKeySyncable(key: string): boolean {
  if (!key || typeof key !== 'string') return false;
  if (DEVICE_LOCAL_STORAGE_KEYS.has(key)) return false;
  if (key.startsWith('novelcraft_ai_direction_temporary_book_')) return false;
  if (key.startsWith('novelcraft_sync_')) return false;
  if (SYNCABLE_LOCAL_STORAGE_KEYS.has(key)) return true;
  return SYNCABLE_LOCAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Strips all plaintext API keys & secret credentials from an AiProviderConfig
 * while preserving non-secret model, timeout, and narrative preferences.
 */
export function stripSecretsFromAiConfig(
  config?: AiProviderConfig | null
): AiProviderConfig | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const clone: Record<string, unknown> = { ...config };
  for (const field of SENSITIVE_SECRET_FIELD_NAMES) {
    if (field in clone) {
      delete clone[field];
    }
  }
  return clone as unknown as AiProviderConfig;
}

/**
 * Merges a remote (secret-free) AiProviderConfig onto this device while preserving
 * any device-local API keys the user configured on this machine.
 */
export function mergeRemoteAiConfigPreservingLocalSecrets(
  remoteConfig?: AiProviderConfig | null,
  localConfig?: AiProviderConfig | null
): AiProviderConfig | undefined {
  if (!remoteConfig && !localConfig) return undefined;
  const cleanRemote = stripSecretsFromAiConfig(remoteConfig) || ({} as AiProviderConfig);
  const merged: AiProviderConfig = { ...cleanRemote };
  if (localConfig?.deepseekApiKey) {
    merged.deepseekApiKey = localConfig.deepseekApiKey;
  }
  if (localConfig?.fishAudioApiKey) {
    merged.fishAudioApiKey = localConfig.fishAudioApiKey;
  }
  return merged;
}

/**
 * Prepares a BookRecord for cloud persistence or `.novelcraft` export by stripping
 * plaintext API keys from `book.aiConfiguration`.
 */
export function sanitizeBookForCloud(book: BookRecord): BookRecord {
  if (!book.aiConfiguration) return book;
  return {
    ...book,
    aiConfiguration: stripSecretsFromAiConfig(book.aiConfiguration),
  };
}

/**
 * Merges a remote BookRecord onto this device while preserving any device-local
 * `book.aiConfiguration` API keys.
 */
export function mergeRemoteBookPreservingLocalSecrets(
  remoteBook: BookRecord,
  localBook?: BookRecord | null
): BookRecord {
  if (!remoteBook.aiConfiguration && !localBook?.aiConfiguration) {
    return remoteBook;
  }
  return {
    ...remoteBook,
    aiConfiguration: mergeRemoteAiConfigPreservingLocalSecrets(
      remoteBook.aiConfiguration,
      localBook?.aiConfiguration
    ),
  };
}

/**
 * Strips secrets from any syncable IndexedDB setting before cloud upload.
 */
export function sanitizeSettingForCloud(key: string, value: unknown): unknown {
  if (key === 'ai_config' && value && typeof value === 'object') {
    return stripSecretsFromAiConfig(value as AiProviderConfig);
  }
  return value;
}

/**
 * Merges a remote IndexedDB setting onto this device while preserving local API keys.
 */
export function mergeRemoteSettingPreservingLocalSecrets(
  key: string,
  remoteValue: unknown,
  localValue: unknown
): unknown {
  if (key === 'ai_config') {
    return mergeRemoteAiConfigPreservingLocalSecrets(
      remoteValue as AiProviderConfig | undefined,
      localValue as AiProviderConfig | undefined
    );
  }
  return remoteValue;
}

export const STRICT_CREDENTIAL_FIELD_NAMES = new Set<string>([
  'deepseekApiKey',
  'fishAudioApiKey',
  'geminiApiKey',
  'apiKey',
  'openaiApiKey',
  'anthropicApiKey',
  'serviceRoleKey',
  'supabaseServiceRoleKey',
  'clientSecret',
]);

export const CONTEXT_SENSITIVE_CREDENTIAL_FIELD_NAMES = new Set<string>([
  'secretKey',
  'accessToken',
  'refreshToken',
]);

const STORY_NARRATIVE_SUBTREE_PREFIXES = [
  'parsedMessages',
  'playerCharacterProfile.attributes',
  'storyMemory',
  'gameBibleConfig',
  'continuationPoint',
  'extractedCharacterProfiles',
  'pendingAssets',
] as const;

const REDACTED_PLACEHOLDER_PATTERN = /^(\[?redacted\]?|\*{3,}|•{3,}|<redacted>)$/i;
const KNOWN_CREDENTIAL_VALUE_PATTERNS: readonly RegExp[] = [
  /^sk-[A-Za-z0-9_-]{12,}$/,
  /^(pk|rk)_(live|test)_[A-Za-z0-9_-]{12,}$/,
  /^AIza[0-9A-Za-z_-]{20,}$/,
  /^(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}$/,
  /^github_pat_[A-Za-z0-9_]{20,}$/,
  /^xox[baprs]-[A-Za-z0-9-]{16,}$/,
  /^sbp_[A-Za-z0-9]{20,}$/,
  /^sb_(secret|publishable)_[A-Za-z0-9_-]{16,}$/,
  /^Bearer\s+\S{16,}$/i,
  /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/,
];

function isInsideStoryNarrativeSubtree(path: string): boolean {
  return STORY_NARRATIVE_SUBTREE_PREFIXES.some(
    (prefix) =>
      path === prefix ||
      path.startsWith(`${prefix}.`) ||
      path.startsWith(`${prefix}[`)
  );
}

/**
 * Determines whether a string looks like an actual plaintext credential/token
 * rather than ordinary story prose or RPG item metadata (e.g. "Silver Key of the Chamber").
 */
export function isLikelyPlaintextCredentialValue(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (REDACTED_PLACEHOLDER_PATTERN.test(value)) return false;

  if (KNOWN_CREDENTIAL_VALUE_PATTERNS.some((re) => re.test(value))) {
    return true;
  }

  // Single whitespace-free high-entropy token (24+ chars with mixed character classes)
  if (!/\s/.test(value) && value.length >= 24 && /^[A-Za-z0-9_\-./+=:]+$/.test(value)) {
    const hasLetter = /[A-Za-z]/.test(value);
    const hasDigitOrSymbol = /[0-9_\-./+=:]/.test(value);
    if (hasLetter && hasDigitOrSymbol) {
      return true;
    }
  }

  return false;
}

/**
 * Recursively scans a payload to detect any leaked plaintext API key / secret field
 * with a non-empty string value. Returns offending key paths.
 *
 * Strict provider/API key field names are always blocked everywhere.
 * Generic field names (`secretKey`, `accessToken`, `refreshToken`) are always blocked
 * outside story narrative subtrees, and inside narrative/RPG subtrees are blocked
 * whenever their value resembles an actual credential/token.
 */
export function findLeakedSecretPaths(value: unknown, prefix = ''): string[] {
  const leaks: string[] = [];
  if (!value || typeof value !== 'object') return leaks;

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      leaks.push(...findLeakedSecretPaths(value[i], `${prefix}[${i}]`));
    }
    return leaks;
  }

  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (SENSITIVE_SECRET_FIELD_NAMES.has(k)) {
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (trimmed.length > 0 && !REDACTED_PLACEHOLDER_PATTERN.test(trimmed)) {
          const isStrictKey = STRICT_CREDENTIAL_FIELD_NAMES.has(k);
          const isNarrative = isInsideStoryNarrativeSubtree(path);
          if (isStrictKey || !isNarrative || isLikelyPlaintextCredentialValue(trimmed)) {
            leaks.push(path);
          }
        }
      }
      continue;
    }
    if (v && typeof v === 'object') {
      leaks.push(...findLeakedSecretPaths(v, path));
    }
  }
  return leaks;
}

/**
 * Runtime security guard called prior to every cloud write to guarantee
 * plaintext API keys are never persisted to PostgreSQL.
 */
export function assertNoPlaintextSecrets(payload: unknown, contextLabel = 'cloud payload'): void {
  const leaks = findLeakedSecretPaths(payload);
  if (leaks.length > 0) {
    throw new Error(
      `Security block: Refused to upload ${contextLabel} containing plaintext credential fields (${leaks.join(', ')}).`
    );
  }
}

function collectSeasonalOuterwearBlobIds(
  cfg: CharacterSeasonalOutfitConfig | undefined,
  target: Set<string>
): void {
  if (!cfg?.winterOuterwear) return;
  if (cfg.winterOuterwear.jacket?.blobId) target.add(cfg.winterOuterwear.jacket.blobId);
  if (cfg.winterOuterwear.scarf?.blobId) target.add(cfg.winterOuterwear.scarf.blobId);
}

/**
 * Collects every blobId referenced by a CharacterAsset across base expressions,
 * age appearances, variants, outfits, seasonal winter outerwear layers, and history snapshots.
 */
export function collectCharacterBlobIdsExhaustive(
  char: CharacterAsset,
  target: Set<string>
): void {
  collectSeasonalOuterwearBlobIds(char.seasonalOutfitConfig, target);

  for (const expr of Object.values(char.expressions || {})) {
    if (expr?.blobId) target.add(expr.blobId);
  }
  for (const entry of Object.values(char.ageAppearances || {})) {
    collectSeasonalOuterwearBlobIds(entry.seasonalOutfitConfig, target);
    for (const expr of Object.values(entry.expressions || {})) {
      if (expr?.blobId) target.add(expr.blobId);
    }
    for (const outfit of Object.values(entry.outfits || {})) {
      for (const expr of Object.values(outfit.expressions || {})) {
        if (expr?.blobId) target.add(expr.blobId);
      }
    }
    for (const variant of Object.values(entry.variants || {})) {
      collectSeasonalOuterwearBlobIds(variant.seasonalOutfitConfig, target);
      for (const expr of Object.values(variant.expressions || {})) {
        if (expr?.blobId) target.add(expr.blobId);
      }
      for (const outfit of Object.values(variant.outfits || {})) {
        for (const expr of Object.values(outfit.expressions || {})) {
          if (expr?.blobId) target.add(expr.blobId);
        }
      }
    }
  }
  for (const hist of char.appearanceHistory || []) {
    for (const expr of Object.values(hist.expressionsSnapshot || {})) {
      if (expr?.blobId) target.add(expr.blobId);
    }
    for (const outfit of Object.values(hist.outfitsSnapshot || {})) {
      for (const expr of Object.values(outfit.expressions || {})) {
        if (expr?.blobId) target.add(expr.blobId);
      }
    }
  }
}

/**
 * Collects every referenced binary blobId across the entire workspace.
 */
export function collectAllWorkspaceBlobIds(params: {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  interactions: InteractionAsset[];
  customFonts: CustomFontAsset[];
  books: BookRecord[];
  worldMaps?: Array<{ blobId?: string }>;
  extraBlobIds?: string[];
}): string[] {
  const ids = new Set<string>();
  for (const id of params.extraBlobIds || []) {
    if (id) ids.add(id);
  }
  for (const bg of params.backgrounds) {
    if (bg.blobId) ids.add(bg.blobId);
  }
  for (const char of params.characters) {
    collectCharacterBlobIdsExhaustive(char, ids);
  }
  for (const font of params.customFonts) {
    if (font.blobId) ids.add(font.blobId);
  }
  for (const item of params.interactions || []) {
    if (item?.blobId) ids.add(item.blobId);
  }
  for (const wm of params.worldMaps || []) {
    if (wm?.blobId) ids.add(wm.blobId);
  }
  for (const bk of params.books) {
    if (bk.diarySettings?.backgroundBlobId) {
      ids.add(bk.diarySettings.backgroundBlobId);
    }
  }
  return Array.from(ids).sort();
}
