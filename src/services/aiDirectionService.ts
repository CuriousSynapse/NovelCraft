import {
  AiDirectionConfig,
  AiDirectionPreset,
  AiDirectionScope,
  BookRecord,
} from '../types/vn';

export const AI_DIRECTION_STORAGE_PREFIX = 'novelcraft_ai_direction_book_';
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

export function createEmptyAiDirection(
  scope: AiDirectionScope = 'this_turn'
): AiDirectionConfig {
  return {
    scope,
    selectedPresetIds: [],
    customInstruction: '',
  };
}

export function sanitizeAiDirectionConfig(
  raw?: Partial<AiDirectionConfig> | null
): AiDirectionConfig {
  if (!raw || typeof raw !== 'object') {
    return createEmptyAiDirection('this_turn');
  }
  const scope: AiDirectionScope =
    raw.scope === 'until_disabled' ? 'until_disabled' : 'this_turn';
  const rawPresets = Array.isArray(raw.selectedPresetIds) ? raw.selectedPresetIds : [];
  const validPresetIds: string[] = [];
  const seen = new Set<string>();
  for (const id of rawPresets) {
    if (typeof id === 'string' && PRESET_MAP.has(id) && !seen.has(id)) {
      seen.add(id);
      validPresetIds.push(id);
    }
  }
  const customInstruction =
    typeof raw.customInstruction === 'string'
      ? raw.customInstruction.slice(0, MAX_CUSTOM_AI_DIRECTION_CHARS)
      : '';

  return {
    scope,
    selectedPresetIds: validPresetIds,
    customInstruction,
    ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function hasActiveAiDirection(config?: AiDirectionConfig | null): boolean {
  if (!config) return false;
  const sanitized = sanitizeAiDirectionConfig(config);
  return (
    sanitized.selectedPresetIds.length > 0 ||
    sanitized.customInstruction.trim().length > 0
  );
}

export function countActiveAiDirectionItems(config?: AiDirectionConfig | null): number {
  if (!config) return 0;
  const sanitized = sanitizeAiDirectionConfig(config);
  return (
    sanitized.selectedPresetIds.length +
    (sanitized.customInstruction.trim().length > 0 ? 1 : 0)
  );
}

/**
 * Compiles selected presets and optional custom instruction into an ordered, deduplicated list.
 */
export function compileAiDirectionItems(config?: AiDirectionConfig | null): string[] {
  if (!config) return [];
  const sanitized = sanitizeAiDirectionConfig(config);
  const items: string[] = [];
  const seenNormalized = new Set<string>();

  for (const presetId of sanitized.selectedPresetIds) {
    const preset = PRESET_MAP.get(presetId);
    if (!preset) continue;
    const norm = preset.instruction.trim().toLowerCase();
    if (!seenNormalized.has(norm)) {
      seenNormalized.add(norm);
      items.push(preset.instruction.trim());
    }
  }

  const trimmedCustom = sanitized.customInstruction.trim();
  if (trimmedCustom) {
    const normCustom = trimmedCustom.toLowerCase();
    if (!seenNormalized.has(normCustom)) {
      seenNormalized.add(normCustom);
      items.push(trimmedCustom);
    }
  }

  return items;
}

/**
 * Formats active AI Direction into a dedicated, strictly hierarchical prompt section.
 * Returns an empty string when no AI Direction is active so prompts remain unchanged.
 */
export function formatAiDirectionPromptSection(
  config?: AiDirectionConfig | null
): string {
  const items = compileAiDirectionItems(config);
  if (items.length === 0) {
    return '';
  }

  const bulletLines = items.map((item) => `- ${item}`).join('\n');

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
${bulletLines}`;
}

export function getAiDirectionStorageKey(bookId: string): string {
  return `${AI_DIRECTION_STORAGE_PREFIX}${bookId}`;
}

/**
 * Loads persisted ongoing ('until_disabled') AI Direction strictly for the given book.
 * Never loads or leaks instructions across different books, and never restores one-turn instructions.
 */
export function loadPersistedAiDirectionForBook(
  book?: Pick<BookRecord, 'id' | 'aiDirection'> | null,
  storage?: Pick<Storage, 'getItem'> | null
): AiDirectionConfig {
  if (!book?.id) {
    return createEmptyAiDirection('this_turn');
  }

  // Prefer book record's persisted 'until_disabled' preference if present
  if (book.aiDirection && book.aiDirection.scope === 'until_disabled') {
    const fromBook = sanitizeAiDirectionConfig(book.aiDirection);
    if (hasActiveAiDirection(fromBook)) {
      return fromBook;
    }
  }

  // Fallback to book-scoped Local Storage entry (e.g. if saved right before browser refresh)
  const effectiveStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
      ? window.localStorage
      : null;

  if (effectiveStorage) {
    try {
      const raw = effectiveStorage.getItem(getAiDirectionStorageKey(book.id));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.scope === 'until_disabled') {
          const sanitized = sanitizeAiDirectionConfig(parsed);
          if (hasActiveAiDirection(sanitized)) {
            return sanitized;
          }
        }
      }
    } catch {
      // Ignore malformed local storage entry without breaking gameplay
    }
  }

  return createEmptyAiDirection('this_turn');
}

/**
 * Persists ongoing ('until_disabled') AI Direction strictly per book in Local Storage.
 * Explicitly clears Local Storage if the scope is 'this_turn' or if no instructions remain,
 * guaranteeing one-turn instructions are NEVER saved as permanent context.
 */
export function savePersistedAiDirectionForBook(
  bookId: string | undefined,
  config: AiDirectionConfig,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  if (!bookId) return;

  const effectiveStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
      ? window.localStorage
      : null;

  if (!effectiveStorage) return;

  const sanitized = sanitizeAiDirectionConfig(config);
  const key = getAiDirectionStorageKey(bookId);

  try {
    if (sanitized.scope === 'until_disabled' && hasActiveAiDirection(sanitized)) {
      effectiveStorage.setItem(
        key,
        JSON.stringify({
          ...sanitized,
          updatedAt: sanitized.updatedAt || Date.now(),
        })
      );
    } else {
      effectiveStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota / private mode errors safely
  }
}

/**
 * Computes the sanitized BookRecord.aiDirection value to persist in IndexedDB.
 * Returns undefined when scope is 'this_turn' or empty so one-turn instructions are never stored on the book.
 */
export function getPersistedBookAiDirectionField(
  config: AiDirectionConfig
): AiDirectionConfig | undefined {
  const sanitized = sanitizeAiDirectionConfig(config);
  if (sanitized.scope === 'until_disabled' && hasActiveAiDirection(sanitized)) {
    return {
      ...sanitized,
      updatedAt: sanitized.updatedAt || Date.now(),
    };
  }
  return undefined;
}

/**
 * Resolves the UI AI Direction state AFTER a generation has been successfully submitted,
 * parsed, and committed.
 * - One-turn ('this_turn') instructions are cleared automatically so they are not reused on later turns.
 * - Ongoing ('until_disabled') instructions remain active until the player edits or disables them.
 * - If a generation fails, DO NOT call this function so the player can retry without losing their instruction.
 */
export function resolveNextAiDirectionAfterCommit(
  currentConfig: AiDirectionConfig,
  submittedConfig?: AiDirectionConfig | null
): AiDirectionConfig {
  const current = sanitizeAiDirectionConfig(currentConfig);
  if (!submittedConfig) {
    return current;
  }
  const submitted = sanitizeAiDirectionConfig(submittedConfig);
  if (submitted.scope === 'this_turn' && current.scope === 'this_turn') {
    return createEmptyAiDirection('this_turn');
  }
  return current;
}
