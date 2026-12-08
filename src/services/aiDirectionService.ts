import {
  AiDirectionConfig,
  AiDirectionPreset,
  AiDirectionScope,
  BookRecord,
  PersistentAiDirectionState,
  TemporaryAiDirectionState,
} from '../types/vn';

export const AI_DIRECTION_LEGACY_STORAGE_PREFIX = 'novelcraft_ai_direction_book_';
export const AI_DIRECTION_PERSISTENT_STORAGE_PREFIX =
  'novelcraft_ai_direction_persistent_book_';
export const AI_DIRECTION_TEMPORARY_STORAGE_PREFIX =
  'novelcraft_ai_direction_temporary_book_';
export const AI_DIRECTION_STORAGE_PREFIX = AI_DIRECTION_PERSISTENT_STORAGE_PREFIX;
export const MAX_CUSTOM_AI_DIRECTION_CHARS = 1500;

export const AI_DIRECTION_PRESETS: AiDirectionPreset[] = [
  {
    id: 'strict_bibles',
    label: 'Follow Story Bible & Game Bible strictly',
    instruction: 'Follow the Story Bible and Game Bible strictly.',
  },
  {
    id: 'preserve_personalities',
    label: 'Preserve established character personalities',
    instruction: 'Preserve established character personalities.',
  },
  {
    id: 'maintain_continuity',
    label: 'Maintain continuity with previous events',
    instruction: 'Maintain continuity with previous events.',
  },
  {
    id: 'avoid_ooc',
    label: 'Avoid out-of-character behavior',
    instruction: 'Avoid out-of-character behavior.',
  },
  {
    id: 'slow_pacing',
    label: 'Slow down the narrative pacing',
    instruction: 'Slow down the narrative pacing.',
  },
  {
    id: 'natural_dialogue',
    label: 'Make dialogue more natural',
    instruction: 'Make dialogue more natural.',
  },
  {
    id: 'descriptive_body_language',
    label: 'More descriptive writing & body language',
    instruction: 'Use more descriptive writing and body language.',
  },
  {
    id: 'no_protagonist_control',
    label: "Do not control the protagonist's thoughts, dialogue, or actions",
    instruction: "Do not control the protagonist's thoughts, dialogue or actions.",
  },
  {
    id: 'avoid_unmotivated_additions',
    label: 'Avoid introducing new characters or plot twists without reason',
    instruction: 'Avoid introducing new characters or plot developments without a reason.',
  },
];

const PRESET_MAP = new Map<string, AiDirectionPreset>(
  AI_DIRECTION_PRESETS.map((preset) => [preset.id, preset])
);

function sanitizePresetIds(rawPresets: unknown): string[] {
  if (!Array.isArray(rawPresets)) return [];
  const validPresetIds: string[] = [];
  const seen = new Set<string>();
  for (const id of rawPresets) {
    if (typeof id === 'string' && PRESET_MAP.has(id) && !seen.has(id)) {
      seen.add(id);
      validPresetIds.push(id);
    }
  }
  return validPresetIds;
}

function sanitizeCustomInstruction(rawText: unknown): string {
  if (typeof rawText !== 'string') return '';
  return rawText.slice(0, MAX_CUSTOM_AI_DIRECTION_CHARS);
}

export function createEmptyPersistentAiDirection(): PersistentAiDirectionState {
  return {
    enabled: false,
    selectedPresetIds: [],
    customInstruction: '',
  };
}

export function createEmptyTemporaryAiDirection(): TemporaryAiDirectionState {
  return {
    selectedPresetIds: [],
    customInstruction: '',
  };
}

export function createEmptyAiDirection(
  _legacyScope?: AiDirectionScope
): AiDirectionConfig {
  return {
    persistent: createEmptyPersistentAiDirection(),
    temporary: createEmptyTemporaryAiDirection(),
  };
}

export function clonePersistentAiDirection(
  persistent?: Partial<PersistentAiDirectionState> | null
): PersistentAiDirectionState {
  const sanitized = sanitizePersistentAiDirection(persistent);
  return {
    enabled: sanitized.enabled,
    selectedPresetIds: [...sanitized.selectedPresetIds],
    customInstruction: sanitized.customInstruction,
    ...(typeof sanitized.updatedAt === 'number' ? { updatedAt: sanitized.updatedAt } : {}),
  };
}

export function cloneTemporaryAiDirection(
  temporary?: Partial<TemporaryAiDirectionState> | null
): TemporaryAiDirectionState {
  const sanitized = sanitizeTemporaryAiDirection(temporary);
  return {
    selectedPresetIds: [...sanitized.selectedPresetIds],
    customInstruction: sanitized.customInstruction,
    ...(typeof sanitized.updatedAt === 'number' ? { updatedAt: sanitized.updatedAt } : {}),
  };
}

export function cloneAiDirectionConfig(
  config?: Partial<AiDirectionConfig> | null
): AiDirectionConfig {
  const sanitized = sanitizeAiDirectionConfig(config);
  return {
    persistent: clonePersistentAiDirection(sanitized.persistent),
    temporary: cloneTemporaryAiDirection(sanitized.temporary),
    ...(typeof sanitized.updatedAt === 'number' ? { updatedAt: sanitized.updatedAt } : {}),
  };
}

export function hasPersistentAiDirectionContent(
  input?: Partial<PersistentAiDirectionState> | Partial<AiDirectionConfig> | null
): boolean {
  if (!input || typeof input !== 'object') return false;
  const persistent =
    'persistent' in input
      ? sanitizePersistentAiDirection(input.persistent)
      : sanitizePersistentAiDirection(input as Partial<PersistentAiDirectionState>);
  return (
    persistent.selectedPresetIds.length > 0 ||
    persistent.customInstruction.trim().length > 0
  );
}

export function sanitizePersistentAiDirection(
  raw?: Partial<PersistentAiDirectionState> | Partial<AiDirectionConfig> | null
): PersistentAiDirectionState {
  if (!raw || typeof raw !== 'object') {
    return createEmptyPersistentAiDirection();
  }

  // Combined dual-mode object -> read strictly from `.persistent`
  if ('persistent' in raw && raw.persistent && typeof raw.persistent === 'object') {
    return sanitizePersistentAiDirection(raw.persistent);
  }

  // Legacy flat AiDirectionConfig migration: ONLY migrate if scope === 'until_disabled'
  if ('scope' in raw && raw.scope !== undefined) {
    if (raw.scope !== 'until_disabled') {
      return createEmptyPersistentAiDirection();
    }
    const selectedPresetIds = sanitizePresetIds(raw.selectedPresetIds);
    const customInstruction = sanitizeCustomInstruction(raw.customInstruction);
    const hasContent =
      selectedPresetIds.length > 0 || customInstruction.trim().length > 0;
    return {
      enabled: hasContent,
      selectedPresetIds,
      customInstruction,
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    };
  }

  const selectedPresetIds = sanitizePresetIds(
    (raw as Partial<PersistentAiDirectionState>).selectedPresetIds
  );
  const customInstruction = sanitizeCustomInstruction(
    (raw as Partial<PersistentAiDirectionState>).customInstruction
  );
  const rawEnabled = (raw as Partial<PersistentAiDirectionState>).enabled;
  const hasContent =
    selectedPresetIds.length > 0 || customInstruction.trim().length > 0;
  const enabled = typeof rawEnabled === 'boolean' ? rawEnabled : hasContent;

  return {
    enabled,
    selectedPresetIds,
    customInstruction,
    ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function sanitizeTemporaryAiDirection(
  raw?: Partial<TemporaryAiDirectionState> | Partial<AiDirectionConfig> | null
): TemporaryAiDirectionState {
  if (!raw || typeof raw !== 'object') {
    return createEmptyTemporaryAiDirection();
  }

  // Combined dual-mode object -> read strictly from `.temporary`
  if ('temporary' in raw && raw.temporary && typeof raw.temporary === 'object') {
    return sanitizeTemporaryAiDirection(raw.temporary);
  }

  // Legacy flat AiDirectionConfig migration: ONLY migrate if scope === 'this_turn'
  if ('scope' in raw && raw.scope !== undefined) {
    if (raw.scope !== 'this_turn') {
      return createEmptyTemporaryAiDirection();
    }
    return {
      selectedPresetIds: sanitizePresetIds(raw.selectedPresetIds),
      customInstruction: sanitizeCustomInstruction(raw.customInstruction),
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    };
  }

  return {
    selectedPresetIds: sanitizePresetIds(
      (raw as Partial<TemporaryAiDirectionState>).selectedPresetIds
    ),
    customInstruction: sanitizeCustomInstruction(
      (raw as Partial<TemporaryAiDirectionState>).customInstruction
    ),
    ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
  };
}

/**
 * Sanitizes a combined AiDirectionConfig while strictly isolating persistent and temporary state.
 * Also seamlessly migrates legacy single-scope records without data loss or cross-contamination.
 */
export function sanitizeAiDirectionConfig(
  raw?: Partial<AiDirectionConfig> | null
): AiDirectionConfig {
  if (!raw || typeof raw !== 'object') {
    return createEmptyAiDirection();
  }

  const hasDualShape =
    ('persistent' in raw && raw.persistent !== undefined) ||
    ('temporary' in raw && raw.temporary !== undefined);

  if (hasDualShape) {
    const persistent = sanitizePersistentAiDirection(raw.persistent);
    const temporary = sanitizeTemporaryAiDirection(raw.temporary);
    return {
      persistent,
      temporary,
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    };
  }

  // Legacy single-scope record migration
  if (raw.scope === 'until_disabled') {
    return {
      persistent: sanitizePersistentAiDirection(raw),
      temporary: createEmptyTemporaryAiDirection(),
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    };
  }

  if (
    raw.scope === 'this_turn' ||
    Array.isArray(raw.selectedPresetIds) ||
    typeof raw.customInstruction === 'string'
  ) {
    return {
      persistent: createEmptyPersistentAiDirection(),
      temporary: sanitizeTemporaryAiDirection({
        scope: 'this_turn',
        selectedPresetIds: raw.selectedPresetIds,
        customInstruction: raw.customInstruction,
        updatedAt: raw.updatedAt,
      }),
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    };
  }

  return createEmptyAiDirection();
}

export function combineAiDirectionStates(
  persistent: PersistentAiDirectionState,
  temporary: TemporaryAiDirectionState
): AiDirectionConfig {
  return {
    persistent: clonePersistentAiDirection(persistent),
    temporary: cloneTemporaryAiDirection(temporary),
  };
}

export function hasActivePersistentAiDirection(
  input?: Partial<PersistentAiDirectionState> | Partial<AiDirectionConfig> | null
): boolean {
  if (!input || typeof input !== 'object') return false;
  const persistent =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).persistent
      : sanitizePersistentAiDirection(input as Partial<PersistentAiDirectionState>);
  return (
    persistent.enabled &&
    (persistent.selectedPresetIds.length > 0 ||
      persistent.customInstruction.trim().length > 0)
  );
}

export function hasActiveTemporaryAiDirection(
  input?: Partial<TemporaryAiDirectionState> | Partial<AiDirectionConfig> | null
): boolean {
  if (!input || typeof input !== 'object') return false;
  const temporary =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).temporary
      : sanitizeTemporaryAiDirection(input as Partial<TemporaryAiDirectionState>);
  return (
    temporary.selectedPresetIds.length > 0 ||
    temporary.customInstruction.trim().length > 0
  );
}

export function hasActiveAiDirection(
  config?: Partial<AiDirectionConfig> | null
): boolean {
  if (!config) return false;
  return (
    hasActivePersistentAiDirection(config) ||
    hasActiveTemporaryAiDirection(config)
  );
}

export function countActivePersistentAiDirectionItems(
  input?: Partial<PersistentAiDirectionState> | Partial<AiDirectionConfig> | null
): number {
  if (!input || typeof input !== 'object') return 0;
  const persistent =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).persistent
      : sanitizePersistentAiDirection(input as Partial<PersistentAiDirectionState>);
  if (!persistent.enabled) return 0;
  return (
    persistent.selectedPresetIds.length +
    (persistent.customInstruction.trim().length > 0 ? 1 : 0)
  );
}

export function countActiveTemporaryAiDirectionItems(
  input?: Partial<TemporaryAiDirectionState> | Partial<AiDirectionConfig> | null
): number {
  if (!input || typeof input !== 'object') return 0;
  const temporary =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).temporary
      : sanitizeTemporaryAiDirection(input as Partial<TemporaryAiDirectionState>);
  return (
    temporary.selectedPresetIds.length +
    (temporary.customInstruction.trim().length > 0 ? 1 : 0)
  );
}

export function countActiveAiDirectionItems(
  config?: Partial<AiDirectionConfig> | null
): number {
  if (!config) return 0;
  return (
    countActivePersistentAiDirectionItems(config) +
    countActiveTemporaryAiDirectionItems(config)
  );
}

function compileEntryItems(
  selectedPresetIds: string[],
  customInstruction: string,
  seenNormalized: Set<string>
): string[] {
  const items: string[] = [];
  for (const presetId of selectedPresetIds) {
    const preset = PRESET_MAP.get(presetId);
    if (!preset) continue;
    const trimmed = preset.instruction.trim();
    const norm = trimmed.toLowerCase();
    if (!seenNormalized.has(norm)) {
      seenNormalized.add(norm);
      items.push(trimmed);
    }
  }

  const trimmedCustom = customInstruction.trim();
  if (trimmedCustom) {
    const normCustom = trimmedCustom.toLowerCase();
    if (!seenNormalized.has(normCustom)) {
      seenNormalized.add(normCustom);
      items.push(trimmedCustom);
    }
  }

  return items;
}

export function compilePersistentAiDirectionItems(
  input?: Partial<PersistentAiDirectionState> | Partial<AiDirectionConfig> | null
): string[] {
  if (!input || typeof input !== 'object') return [];
  const persistent =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).persistent
      : sanitizePersistentAiDirection(input as Partial<PersistentAiDirectionState>);
  if (!persistent.enabled) return [];
  return compileEntryItems(
    persistent.selectedPresetIds,
    persistent.customInstruction,
    new Set<string>()
  );
}

export function compileTemporaryAiDirectionItems(
  input?: Partial<TemporaryAiDirectionState> | Partial<AiDirectionConfig> | null
): string[] {
  if (!input || typeof input !== 'object') return [];
  const temporary =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).temporary
      : sanitizeTemporaryAiDirection(input as Partial<TemporaryAiDirectionState>);
  return compileEntryItems(
    temporary.selectedPresetIds,
    temporary.customInstruction,
    new Set<string>()
  );
}

/**
 * Compiles active persistent ('Until disabled', if enabled) and temporary ('This turn only')
 * instructions into a combined, deduplicated list WITHOUT modifying either stored object.
 */
export function compileAiDirectionItems(
  config?: Partial<AiDirectionConfig> | null
): string[] {
  if (!config) return [];
  const sanitized = sanitizeAiDirectionConfig(config);
  const seenNormalized = new Set<string>();
  const persistentItems = sanitized.persistent.enabled
    ? compileEntryItems(
        sanitized.persistent.selectedPresetIds,
        sanitized.persistent.customInstruction,
        seenNormalized
      )
    : [];
  const temporaryItems = compileEntryItems(
    sanitized.temporary.selectedPresetIds,
    sanitized.temporary.customInstruction,
    seenNormalized
  );
  return [...persistentItems, ...temporaryItems];
}

export function describeActiveAiDirectionScopes(
  config?: Partial<AiDirectionConfig> | null
): string {
  const hasPersistent = hasActivePersistentAiDirection(config);
  const hasTemporary = hasActiveTemporaryAiDirection(config);
  if (hasPersistent && hasTemporary) return 'Until disabled + This turn only';
  if (hasPersistent) return 'Until disabled';
  if (hasTemporary) return 'This turn only';
  return 'None';
}

/**
 * Formats active persistent and temporary AI Directions into a dedicated, strictly hierarchical prompt section.
 * Combines both modes cleanly without mutating their underlying stored states.
 * Returns an empty string when neither mode is active so prompts remain unchanged.
 */
export function formatAiDirectionPromptSection(
  config?: Partial<AiDirectionConfig> | null
): string {
  if (!config) return '';
  const sanitized = sanitizeAiDirectionConfig(config);
  const seenNormalized = new Set<string>();
  const persistentItems = sanitized.persistent.enabled
    ? compileEntryItems(
        sanitized.persistent.selectedPresetIds,
        sanitized.persistent.customInstruction,
        seenNormalized
      )
    : [];
  const temporaryItems = compileEntryItems(
    sanitized.temporary.selectedPresetIds,
    sanitized.temporary.customInstruction,
    seenNormalized
  );

  if (persistentItems.length === 0 && temporaryItems.length === 0) {
    return '';
  }

  const blocks: string[] = [];
  if (persistentItems.length > 0) {
    blocks.push(
      `Ongoing Direction (Until Disabled):\n${persistentItems
        .map((item) => `- ${item}`)
        .join('\n')}`
    );
  }
  if (temporaryItems.length > 0) {
    blocks.push(
      `This Turn Only Direction:\n${temporaryItems
        .map((item) => `- ${item}`)
        .join('\n')}`
    );
  }

  return `=== ADDITIONAL PLAYER DIRECTION FOR THIS GENERATION ===
IMPORTANT HIERARCHY & INTERPRETATION RULES:
- These directions are supplementary out-of-character guidance from the player to steer the style, pacing, tone, and interpretation of THIS response.
- They are strictly SEPARATE from the protagonist's in-game action above. Never treat these directions as dialogue spoken by the protagonist or physical actions performed in the story.
- Preserve this strict authority hierarchy at all times:
  1. System and application safety rules.
  2. Game Bible rules and mandatory gameplay constraints.
  3. Story Bible, established canon, and continuity.
  4. Established character personalities and relationships.
  5. The player's current in-game action.
  6. Additional Player Direction (below).
- Conflict resolution: If any direction below conflicts with a mandatory Game Bible rule, Story Bible canon, or established character/story fact, PRESERVE the higher-priority rule and canon, and satisfy the direction only as much as possible without contradicting them.
- Never silently rewrite or discard the Story Bible, Game Bible, character profiles, or established events.

Active Player Direction:
${blocks.join('\n\n')}`;
}

export function getLegacyAiDirectionStorageKey(bookId: string): string {
  return `${AI_DIRECTION_LEGACY_STORAGE_PREFIX}${bookId}`;
}

export function getPersistentAiDirectionStorageKey(bookId: string): string {
  return `${AI_DIRECTION_PERSISTENT_STORAGE_PREFIX}${bookId}`;
}

export function getTemporaryAiDirectionStorageKey(bookId: string): string {
  return `${AI_DIRECTION_TEMPORARY_STORAGE_PREFIX}${bookId}`;
}

export function getAiDirectionStorageKey(bookId: string): string {
  return getPersistentAiDirectionStorageKey(bookId);
}

function getDefaultPersistentStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getDefaultTemporaryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Loads ONLY the persistent ('Until disabled') AI Direction strictly for the given book.
 * Supports non-destructive fallback reading from legacy storage format/keys without losing user data.
 * Never loads temporary ('This turn only') instructions.
 */
export function loadPersistentAiDirectionForBook(
  book?: Pick<BookRecord, 'id' | 'aiDirection'> | null,
  storage?: Pick<Storage, 'getItem'> | null
): PersistentAiDirectionState {
  if (!book?.id) {
    return createEmptyPersistentAiDirection();
  }

  let fromBook: PersistentAiDirectionState | null = null;
  if (book.aiDirection) {
    const candidate = sanitizePersistentAiDirection(book.aiDirection);
    if (hasPersistentAiDirectionContent(candidate)) {
      fromBook = candidate;
    }
  }

  const effectiveStorage =
    storage !== undefined ? storage : getDefaultPersistentStorage();

  let fromStorage: PersistentAiDirectionState | null = null;
  if (effectiveStorage) {
    try {
      const rawPersistent = effectiveStorage.getItem(
        getPersistentAiDirectionStorageKey(book.id)
      );
      if (rawPersistent) {
        const parsed = JSON.parse(rawPersistent);
        const sanitized = sanitizePersistentAiDirection(parsed);
        if (hasPersistentAiDirectionContent(sanitized)) {
          fromStorage = sanitized;
        }
      } else {
        // Non-destructive backward-compatible read from legacy key
        const rawLegacy = effectiveStorage.getItem(
          getLegacyAiDirectionStorageKey(book.id)
        );
        if (rawLegacy) {
          const parsedLegacy = JSON.parse(rawLegacy);
          if (parsedLegacy && parsedLegacy.scope === 'until_disabled') {
            const sanitizedLegacy = sanitizePersistentAiDirection(parsedLegacy);
            if (hasPersistentAiDirectionContent(sanitizedLegacy)) {
              fromStorage = sanitizedLegacy;
            }
          }
        }
      }
    } catch {
      // Ignore malformed storage entries safely
    }
  }

  if (fromBook && fromStorage) {
    const bookTs = fromBook.updatedAt || 0;
    const storageTs = fromStorage.updatedAt || 0;
    return storageTs > bookTs ? fromStorage : fromBook;
  }

  return fromStorage || fromBook || createEmptyPersistentAiDirection();
}

/**
 * Persists ONLY the persistent ('Until disabled') AI Direction under its dedicated per-book key.
 * Never touches or stores temporary ('This turn only') instructions.
 */
export function savePersistentAiDirectionForBook(
  bookId: string | undefined,
  persistentOrConfig: PersistentAiDirectionState | AiDirectionConfig,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  if (!bookId) return;

  const effectiveStorage =
    storage !== undefined ? storage : getDefaultPersistentStorage();
  if (!effectiveStorage) return;

  const persistent = sanitizePersistentAiDirection(persistentOrConfig);
  const persistentKey = getPersistentAiDirectionStorageKey(bookId);
  const legacyKey = getLegacyAiDirectionStorageKey(bookId);

  try {
    if (hasPersistentAiDirectionContent(persistent)) {
      effectiveStorage.setItem(
        persistentKey,
        JSON.stringify({
          enabled: persistent.enabled,
          selectedPresetIds: persistent.selectedPresetIds,
          customInstruction: persistent.customInstruction,
          updatedAt: persistent.updatedAt || Date.now(),
        })
      );
    } else {
      effectiveStorage.removeItem(persistentKey);
      // Remove legacy key only when user explicitly clears persistent instruction so it does not resurrect
      effectiveStorage.removeItem(legacyKey);
    }
  } catch {
    // Ignore storage quota / private mode errors safely
  }
}

/**
 * Loads ONLY the temporary ('This turn only') AI Direction from its dedicated temporary storage key
 * (sessionStorage by default). Never reads persistent storage.
 */
export function loadTemporaryAiDirectionForBook(
  bookId?: string | null,
  storage?: Pick<Storage, 'getItem'> | null
): TemporaryAiDirectionState {
  if (!bookId) {
    return createEmptyTemporaryAiDirection();
  }

  const effectiveStorage =
    storage !== undefined ? storage : getDefaultTemporaryStorage();
  if (!effectiveStorage) {
    return createEmptyTemporaryAiDirection();
  }

  try {
    const raw = effectiveStorage.getItem(getTemporaryAiDirectionStorageKey(bookId));
    if (!raw) return createEmptyTemporaryAiDirection();
    const parsed = JSON.parse(raw);
    const sanitized = sanitizeTemporaryAiDirection(parsed);
    return hasActiveTemporaryAiDirection(sanitized)
      ? sanitized
      : createEmptyTemporaryAiDirection();
  } catch {
    return createEmptyTemporaryAiDirection();
  }
}

/**
 * Saves ONLY the temporary ('This turn only') AI Direction under its dedicated temporary storage key
 * (sessionStorage by default). Never touches persistent storage or BookRecord.
 */
export function saveTemporaryAiDirectionForBook(
  bookId: string | undefined,
  temporaryOrConfig: TemporaryAiDirectionState | AiDirectionConfig,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  if (!bookId) return;

  const effectiveStorage =
    storage !== undefined ? storage : getDefaultTemporaryStorage();
  if (!effectiveStorage) return;

  const temporary = sanitizeTemporaryAiDirection(temporaryOrConfig);
  const key = getTemporaryAiDirectionStorageKey(bookId);

  try {
    if (hasActiveTemporaryAiDirection(temporary)) {
      effectiveStorage.setItem(
        key,
        JSON.stringify({
          selectedPresetIds: temporary.selectedPresetIds,
          customInstruction: temporary.customInstruction,
          updatedAt: temporary.updatedAt || Date.now(),
        })
      );
    } else {
      effectiveStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors safely
  }
}

/**
 * Clears ONLY the temporary ('This turn only') AI Direction from its dedicated storage key.
 * Never touches persistent storage.
 */
export function clearTemporaryAiDirectionForBook(
  bookId: string | undefined,
  storage?: Pick<Storage, 'removeItem'> | null
): void {
  if (!bookId) return;
  const effectiveStorage =
    storage !== undefined ? storage : getDefaultTemporaryStorage();
  if (!effectiveStorage) return;

  try {
    effectiveStorage.removeItem(getTemporaryAiDirectionStorageKey(bookId));
  } catch {
    // Ignore storage errors safely
  }
}

/**
 * Loads persisted ongoing ('Until disabled') AI Direction for the given book into a dual-mode config.
 * Temporary ('This turn only') state is ALWAYS initialized empty here so one-turn instructions
 * are never restored from persistent storage.
 */
export function loadPersistedAiDirectionForBook(
  book?: Pick<BookRecord, 'id' | 'aiDirection'> | null,
  storage?: Pick<Storage, 'getItem'> | null
): AiDirectionConfig {
  return {
    persistent: loadPersistentAiDirectionForBook(book, storage),
    temporary: createEmptyTemporaryAiDirection(),
  };
}

/**
 * Persists ONLY the persistent ('Until disabled') slice of an AiDirectionConfig.
 * Temporary instructions are completely ignored by this function and NEVER saved to persistent storage.
 */
export function savePersistedAiDirectionForBook(
  bookId: string | undefined,
  config: AiDirectionConfig,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  const sanitized = sanitizeAiDirectionConfig(config);
  savePersistentAiDirectionForBook(bookId, sanitized.persistent, storage);
}

/**
 * Computes the sanitized BookRecord.aiDirection value to persist in IndexedDB.
 * Stores ONLY the persistent ('Until disabled') state and NEVER persists temporary instructions.
 */
export function getPersistedBookAiDirectionField(
  input: PersistentAiDirectionState | AiDirectionConfig
): AiDirectionConfig | undefined {
  const persistent = sanitizePersistentAiDirection(input);
  if (hasPersistentAiDirectionContent(persistent)) {
    const ts = persistent.updatedAt || Date.now();
    return {
      persistent: {
        enabled: persistent.enabled,
        selectedPresetIds: [...persistent.selectedPresetIds],
        customInstruction: persistent.customInstruction,
        updatedAt: ts,
      },
      temporary: createEmptyTemporaryAiDirection(),
      updatedAt: ts,
    };
  }
  return undefined;
}

/**
 * Atomically resolves AI Direction state AFTER a generation has been successfully submitted,
 * parsed, and committed.
 * - Persistent ('Until disabled') state is ALWAYS preserved untouched.
 * - Temporary ('This turn only') state is cleared ONLY if a temporary instruction was submitted.
 * - If a generation fails, DO NOT call this function so neither persistent nor temporary instructions are lost.
 */
export function resolveNextAiDirectionAfterCommit(
  currentConfig: AiDirectionConfig,
  submittedConfig?: AiDirectionConfig | null
): AiDirectionConfig {
  const current = sanitizeAiDirectionConfig(currentConfig);
  const preservedPersistent = clonePersistentAiDirection(current.persistent);

  if (!submittedConfig) {
    return {
      persistent: preservedPersistent,
      temporary: cloneTemporaryAiDirection(current.temporary),
    };
  }

  const submitted = sanitizeAiDirectionConfig(submittedConfig);
  const shouldClearTemporary = hasActiveTemporaryAiDirection(submitted);

  return {
    persistent: preservedPersistent,
    temporary: shouldClearTemporary
      ? createEmptyTemporaryAiDirection()
      : cloneTemporaryAiDirection(current.temporary),
  };
}
