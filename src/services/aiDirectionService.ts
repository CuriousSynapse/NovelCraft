import {
  AiDirectionAssemblyReport,
  AiDirectionCategory,
  AiDirectionConfig,
  AiDirectionExcludedItem,
  AiDirectionIncludedItem,
  AiDirectionInstruction,
  AiDirectionInstructionScope,
  AiDirectionPreset,
  AiDirectionPriority,
  AiDirectionScope,
  BookRecord,
  CharacterAsset,
  PersistentAiDirectionState,
  SceneConfig,
  TemporaryAiDirectionState,
} from '../types/vn';

export const AI_DIRECTION_LEGACY_STORAGE_PREFIX = 'novelcraft_ai_direction_book_';
export const AI_DIRECTION_PERSISTENT_STORAGE_PREFIX =
  'novelcraft_ai_direction_persistent_book_';
export const AI_DIRECTION_TEMPORARY_STORAGE_PREFIX =
  'novelcraft_ai_direction_temporary_book_';
export const AI_DIRECTION_STORAGE_PREFIX = AI_DIRECTION_PERSISTENT_STORAGE_PREFIX;
export const AI_DIRECTION_SCHEMA_VERSION = 2;
// Kept as a generous safety ceiling export for backwards compatibility; no arbitrary 1,500-char cap.
export const MAX_CUSTOM_AI_DIRECTION_CHARS = 50_000;

export interface AiDirectionCategoryMeta {
  id: AiDirectionCategory;
  label: string;
  description: string;
  defaultScope: AiDirectionInstructionScope;
  isTemporary: boolean;
}

export const AI_DIRECTION_CATEGORIES: AiDirectionCategoryMeta[] = [
  {
    id: 'story_narrative',
    label: 'Story & Narrative',
    description: 'Pacing, plot structure, tension, scene rhythm, and protagonist agency.',
    defaultScope: 'book_global',
    isTemporary: false,
  },
  {
    id: 'character_behavior',
    label: 'Character Behavior',
    description: 'Character-specific voice, habits, reactions, and relationship guardrails.',
    defaultScope: 'characters',
    isTemporary: false,
  },
  {
    id: 'world_continuity',
    label: 'World & Continuity',
    description: 'Canon adherence, lore rules, setting details, and timeline consistency.',
    defaultScope: 'book_global',
    isTemporary: false,
  },
  {
    id: 'writing_preferences',
    label: 'Writing Preferences',
    description: 'Prose style, dialogue naturalness, sensory detail, and body language.',
    defaultScope: 'book_global',
    isTemporary: false,
  },
  {
    id: 'custom_instructions',
    label: 'Custom Instructions',
    description: 'General ongoing rules and migrated book-level instructions.',
    defaultScope: 'book_global',
    isTemporary: false,
  },
  {
    id: 'temporary_directions',
    label: 'Temporary Directions',
    description: 'Short-lived scene guidance with optional turn limits or expiration.',
    defaultScope: 'temporary',
    isTemporary: true,
  },
];

const VALID_CATEGORIES = new Set<AiDirectionCategory>(
  AI_DIRECTION_CATEGORIES.map((c) => c.id)
);

const VALID_PRIORITIES = new Set<AiDirectionPriority>(['normal', 'important', 'critical']);
const VALID_SCOPES = new Set<AiDirectionInstructionScope>([
  'book_global',
  'characters',
  'temporary',
]);

export const AI_DIRECTION_PRESETS: AiDirectionPreset[] = [
  {
    id: 'strict_bibles',
    label: 'Follow Story Bible & Game Bible strictly',
    instruction: 'Follow the Story Bible and Game Bible strictly.',
    category: 'world_continuity',
    priority: 'critical',
  },
  {
    id: 'preserve_personalities',
    label: 'Preserve established character personalities',
    instruction: 'Preserve established character personalities.',
    category: 'character_behavior',
    priority: 'important',
  },
  {
    id: 'maintain_continuity',
    label: 'Maintain continuity with previous events',
    instruction: 'Maintain continuity with previous events.',
    category: 'world_continuity',
    priority: 'important',
  },
  {
    id: 'avoid_ooc',
    label: 'Avoid out-of-character behavior',
    instruction: 'Avoid out-of-character behavior.',
    category: 'character_behavior',
    priority: 'important',
  },
  {
    id: 'slow_pacing',
    label: 'Slow down the narrative pacing',
    instruction: 'Slow down the narrative pacing.',
    category: 'story_narrative',
    priority: 'normal',
  },
  {
    id: 'natural_dialogue',
    label: 'Make dialogue more natural',
    instruction:
      'Make dialogue more natural. Have characters speak directly like real people—use ordinary phrasing, contractions, and natural rhythm; avoid cryptic subtext, theatrical monologues, or "It\'s not X, it\'s Y" contrasts while keeping each character\'s true voice.',
    category: 'writing_preferences',
    priority: 'important',
  },
  {
    id: 'descriptive_body_language',
    label: 'More descriptive writing & body language',
    instruction: 'Use more descriptive writing and body language.',
    category: 'writing_preferences',
    priority: 'normal',
  },
  {
    id: 'no_protagonist_control',
    label: "Do not control the protagonist's thoughts, dialogue, or actions",
    instruction: "Do not control the protagonist's thoughts, dialogue or actions.",
    category: 'story_narrative',
    priority: 'critical',
  },
  {
    id: 'avoid_unmotivated_additions',
    label: 'Avoid introducing new characters or plot twists without reason',
    instruction: 'Avoid introducing new characters or plot developments without a reason.',
    category: 'story_narrative',
    priority: 'important',
  },
];

const PRESET_MAP = new Map<string, AiDirectionPreset>(
  AI_DIRECTION_PRESETS.map((preset) => [preset.id, preset])
);

const PRIORITY_WEIGHT: Record<AiDirectionPriority, number> = {
  critical: 0,
  important: 1,
  normal: 2,
};

const LEGACY_PERSISTENT_INSTRUCTION_ID = 'legacy_persistent_custom';
const LEGACY_TEMPORARY_INSTRUCTION_ID = 'legacy_temporary_custom';

/**
 * Deterministic token estimator calibrated for English/prose/JSON BPE tokenizers.
 * Used consistently across pre-send estimation and per-instruction accounting.
 */
export function estimateTokenCount(text?: string | null): number {
  if (!text || typeof text !== 'string') return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Combine char-ratio and word-count heuristics for stable accuracy on prose + structured text.
  const charEst = Math.ceil(trimmed.length / 3.85);
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const punctuation = (trimmed.match(/[.,;:!?(){}\[\]"'—–\-/\\]/g) || []).length;
  const wordEst = Math.ceil(words * 1.25 + punctuation * 0.45);
  return Math.max(1, Math.round((charEst + wordEst) / 2));
}

function generateInstructionId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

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
  return rawText;
}

function sanitizeInstruction(
  raw: unknown,
  fallbackOrder: number,
  defaultTemporary: boolean
): AiDirectionInstruction | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const content = typeof obj.content === 'string' ? obj.content : '';
  const rawTitle = typeof obj.title === 'string' ? obj.title.trim() : '';
  const title =
    rawTitle ||
    (content.trim()
      ? content.trim().split(/\r?\n/)[0].slice(0, 56)
      : defaultTemporary
      ? 'Temporary Direction'
      : 'Untitled Direction');

  const rawCategory = obj.category as AiDirectionCategory;
  const category: AiDirectionCategory = VALID_CATEGORIES.has(rawCategory)
    ? defaultTemporary
      ? 'temporary_directions'
      : rawCategory === 'temporary_directions'
      ? 'custom_instructions'
      : rawCategory
    : defaultTemporary
    ? 'temporary_directions'
    : 'custom_instructions';

  const rawPriority = obj.priority as AiDirectionPriority;
  const priority: AiDirectionPriority = VALID_PRIORITIES.has(rawPriority)
    ? rawPriority
    : 'normal';

  const rawScope = obj.scope as AiDirectionInstructionScope;
  let scope: AiDirectionInstructionScope = VALID_SCOPES.has(rawScope)
    ? rawScope
    : defaultTemporary
    ? 'temporary'
    : 'book_global';
  if (defaultTemporary) {
    scope = 'temporary';
  } else if (scope === 'temporary') {
    scope = 'book_global';
  }

  const characterIds = sanitizeStringArray(obj.characterIds);
  const characterNames = sanitizeStringArray(obj.characterNames);
  const contextKeywords = sanitizeStringArray(obj.contextKeywords);

  const rawTurnLimit =
    typeof obj.turnLimit === 'number' && Number.isFinite(obj.turnLimit) && obj.turnLimit > 0
      ? Math.floor(obj.turnLimit)
      : null;
  const rawRemainingTurns =
    typeof obj.remainingTurns === 'number' && Number.isFinite(obj.remainingTurns)
      ? Math.max(0, Math.floor(obj.remainingTurns))
      : rawTurnLimit !== null
      ? rawTurnLimit
      : defaultTemporary
      ? 1
      : null;
  const rawExpiresAt =
    typeof obj.expiresAt === 'number' && Number.isFinite(obj.expiresAt) && obj.expiresAt > 0
      ? obj.expiresAt
      : null;

  const now = Date.now();
  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : now;
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : createdAt;

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : generateInstructionId(defaultTemporary ? 'temp_dir' : 'dir'),
    title,
    content,
    category,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    priority,
    scope,
    ...(characterIds.length > 0 ? { characterIds } : {}),
    ...(characterNames.length > 0 ? { characterNames } : {}),
    ...(contextKeywords.length > 0 ? { contextKeywords } : {}),
    ...(rawTurnLimit !== null ? { turnLimit: rawTurnLimit } : {}),
    ...(rawRemainingTurns !== null ? { remainingTurns: rawRemainingTurns } : {}),
    ...(rawExpiresAt !== null ? { expiresAt: rawExpiresAt } : {}),
    order: typeof obj.order === 'number' && Number.isFinite(obj.order) ? obj.order : fallbackOrder,
    createdAt,
    updatedAt,
    ...(obj.migratedFromLegacy ? { migratedFromLegacy: true } : {}),
  };
}

function sanitizeInstructionList(
  rawList: unknown,
  defaultTemporary: boolean
): AiDirectionInstruction[] {
  if (!Array.isArray(rawList)) return [];
  const seenIds = new Set<string>();
  const out: AiDirectionInstruction[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const sanitized = sanitizeInstruction(rawList[i], i, defaultTemporary);
    if (!sanitized) continue;
    if (seenIds.has(sanitized.id)) {
      sanitized.id = generateInstructionId(defaultTemporary ? 'temp_dir' : 'dir');
    }
    seenIds.add(sanitized.id);
    out.push(sanitized);
  }
  return out
    .sort((a, b) => a.order - b.order)
    .map((inst, index) => ({ ...inst, order: index }));
}

function cloneInstruction(inst: AiDirectionInstruction): AiDirectionInstruction {
  return {
    ...inst,
    ...(inst.characterIds ? { characterIds: [...inst.characterIds] } : {}),
    ...(inst.characterNames ? { characterNames: [...inst.characterNames] } : {}),
    ...(inst.contextKeywords ? { contextKeywords: [...inst.contextKeywords] } : {}),
  };
}

export function createAiDirectionInstruction(
  input: Partial<AiDirectionInstruction> & {
    content: string;
    title?: string;
    category?: AiDirectionCategory;
    isTemporary?: boolean;
  }
): AiDirectionInstruction {
  const isTemp = Boolean(
    input.isTemporary ||
      input.category === 'temporary_directions' ||
      input.scope === 'temporary'
  );
  const now = Date.now();
  const category: AiDirectionCategory = isTemp
    ? 'temporary_directions'
    : input.category && VALID_CATEGORIES.has(input.category)
    ? input.category
    : 'custom_instructions';
  const scope: AiDirectionInstructionScope = isTemp
    ? 'temporary'
    : input.scope && VALID_SCOPES.has(input.scope)
    ? input.scope
    : category === 'character_behavior' &&
      ((input.characterIds && input.characterIds.length > 0) ||
        (input.characterNames && input.characterNames.length > 0))
    ? 'characters'
    : 'book_global';
  const turnLimit =
    isTemp && typeof input.turnLimit === 'number' && input.turnLimit > 0
      ? Math.floor(input.turnLimit)
      : isTemp
      ? 1
      : null;

  return {
    id: input.id || generateInstructionId(isTemp ? 'temp_dir' : 'dir'),
    title:
      (input.title || '').trim() ||
      input.content.trim().split(/\r?\n/)[0].slice(0, 56) ||
      (isTemp ? 'Temporary Direction' : 'Custom Direction'),
    content: input.content,
    category,
    enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
    priority: input.priority && VALID_PRIORITIES.has(input.priority) ? input.priority : 'normal',
    scope,
    ...(input.characterIds?.length ? { characterIds: sanitizeStringArray(input.characterIds) } : {}),
    ...(input.characterNames?.length
      ? { characterNames: sanitizeStringArray(input.characterNames) }
      : {}),
    ...(input.contextKeywords?.length
      ? { contextKeywords: sanitizeStringArray(input.contextKeywords) }
      : {}),
    ...(turnLimit !== null ? { turnLimit, remainingTurns: input.remainingTurns ?? turnLimit } : {}),
    ...(typeof input.expiresAt === 'number' && input.expiresAt > 0
      ? { expiresAt: input.expiresAt }
      : {}),
    order: typeof input.order === 'number' ? input.order : 0,
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
    ...(input.migratedFromLegacy ? { migratedFromLegacy: true } : {}),
  };
}

export function createEmptyPersistentAiDirection(): PersistentAiDirectionState {
  return {
    enabled: false,
    selectedPresetIds: [],
    customInstruction: '',
    instructions: [],
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
  };
}

export function createEmptyTemporaryAiDirection(): TemporaryAiDirectionState {
  return {
    selectedPresetIds: [],
    customInstruction: '',
    instructions: [],
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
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
    instructions: (sanitized.instructions || []).map(cloneInstruction),
    schemaVersion: sanitized.schemaVersion || AI_DIRECTION_SCHEMA_VERSION,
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
    instructions: (sanitized.instructions || []).map(cloneInstruction),
    schemaVersion: sanitized.schemaVersion || AI_DIRECTION_SCHEMA_VERSION,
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
    persistent.customInstruction.trim().length > 0 ||
    (persistent.instructions || []).some((i) => i.content.trim().length > 0 || i.title.trim().length > 0)
  );
}

/**
 * Losslessly migrates any legacy persistent customInstruction into a structured instruction entry
 * while preserving the original text without duplication or alteration.
 */
function ensureMigratedPersistentInstructions(
  rawCustom: string,
  rawInstructions: AiDirectionInstruction[],
  schemaVersion: number | undefined,
  updatedAt?: number
): AiDirectionInstruction[] {
  const trimmedCustom = rawCustom.trim();
  const list = rawInstructions.map(cloneInstruction);

  if (!trimmedCustom) {
    return list;
  }

  // If schemaVersion === 2, the structured instruction list is already authoritative;
  // only sync legacy customInstruction if an explicit legacy entry still exists.
  if (schemaVersion === AI_DIRECTION_SCHEMA_VERSION && list.length > 0) {
    return list;
  }

  const normCustom = trimmedCustom.toLowerCase();
  const alreadyPresent = list.some(
    (inst) =>
      inst.id === LEGACY_PERSISTENT_INSTRUCTION_ID ||
      inst.content.trim().toLowerCase() === normCustom
  );

  if (!alreadyPresent) {
    const ts = typeof updatedAt === 'number' ? updatedAt : Date.now();
    list.push({
      id: LEGACY_PERSISTENT_INSTRUCTION_ID,
      title: 'Migrated Ongoing Direction',
      content: trimmedCustom,
      category: 'custom_instructions',
      enabled: true,
      priority: 'important',
      scope: 'book_global',
      order: list.length,
      createdAt: ts,
      updatedAt: ts,
      migratedFromLegacy: true,
    });
  }

  return list.map((inst, idx) => ({ ...inst, order: idx }));
}

function ensureMigratedTemporaryInstructions(
  rawCustom: string,
  rawInstructions: AiDirectionInstruction[],
  schemaVersion: number | undefined,
  updatedAt?: number
): AiDirectionInstruction[] {
  const trimmedCustom = rawCustom.trim();
  const list = rawInstructions.map(cloneInstruction);

  if (!trimmedCustom) {
    return list;
  }

  if (schemaVersion === AI_DIRECTION_SCHEMA_VERSION && list.length > 0) {
    return list;
  }

  const normCustom = trimmedCustom.toLowerCase();
  const alreadyPresent = list.some(
    (inst) =>
      inst.id === LEGACY_TEMPORARY_INSTRUCTION_ID ||
      inst.content.trim().toLowerCase() === normCustom
  );

  if (!alreadyPresent) {
    const ts = typeof updatedAt === 'number' ? updatedAt : Date.now();
    list.push({
      id: LEGACY_TEMPORARY_INSTRUCTION_ID,
      title: 'One-Turn Direction',
      content: trimmedCustom,
      category: 'temporary_directions',
      enabled: true,
      priority: 'important',
      scope: 'temporary',
      turnLimit: 1,
      remainingTurns: 1,
      order: list.length,
      createdAt: ts,
      updatedAt: ts,
      migratedFromLegacy: true,
    });
  }

  return list.map((inst, idx) => ({ ...inst, order: idx }));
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
    const instructions = ensureMigratedPersistentInstructions(
      customInstruction,
      [],
      undefined,
      typeof raw.updatedAt === 'number' ? raw.updatedAt : undefined
    );
    const hasContent =
      selectedPresetIds.length > 0 ||
      customInstruction.trim().length > 0 ||
      instructions.length > 0;
    return {
      enabled: hasContent,
      selectedPresetIds,
      customInstruction,
      instructions,
      schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    };
  }

  const typed = raw as Partial<PersistentAiDirectionState>;
  const selectedPresetIds = sanitizePresetIds(typed.selectedPresetIds);
  const customInstruction = sanitizeCustomInstruction(typed.customInstruction);
  const rawInstructions = sanitizeInstructionList(typed.instructions, false);
  const instructions = ensureMigratedPersistentInstructions(
    customInstruction,
    rawInstructions,
    typed.schemaVersion,
    typeof typed.updatedAt === 'number' ? typed.updatedAt : undefined
  );
  const rawEnabled = typed.enabled;
  const hasContent =
    selectedPresetIds.length > 0 ||
    customInstruction.trim().length > 0 ||
    instructions.some((i) => i.content.trim().length > 0);
  const enabled = typeof rawEnabled === 'boolean' ? rawEnabled : hasContent;

  return {
    enabled,
    selectedPresetIds,
    customInstruction,
    instructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    ...(typeof typed.updatedAt === 'number' ? { updatedAt: typed.updatedAt } : {}),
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
    const customInstruction = sanitizeCustomInstruction(raw.customInstruction);
    const instructions = ensureMigratedTemporaryInstructions(
      customInstruction,
      [],
      undefined,
      typeof raw.updatedAt === 'number' ? raw.updatedAt : undefined
    );
    return {
      selectedPresetIds: sanitizePresetIds(raw.selectedPresetIds),
      customInstruction,
      instructions,
      schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    };
  }

  const typed = raw as Partial<TemporaryAiDirectionState>;
  const customInstruction = sanitizeCustomInstruction(typed.customInstruction);
  const rawInstructions = sanitizeInstructionList(typed.instructions, true);
  const instructions = ensureMigratedTemporaryInstructions(
    customInstruction,
    rawInstructions,
    typed.schemaVersion,
    typeof typed.updatedAt === 'number' ? typed.updatedAt : undefined
  );

  return {
    selectedPresetIds: sanitizePresetIds(typed.selectedPresetIds),
    customInstruction,
    instructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    ...(typeof typed.updatedAt === 'number' ? { updatedAt: typed.updatedAt } : {}),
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

function isTemporaryInstructionLive(inst: AiDirectionInstruction, now: number): boolean {
  if (!inst.enabled) return false;
  if (!inst.content.trim()) return false;
  if (typeof inst.expiresAt === 'number' && inst.expiresAt > 0 && inst.expiresAt <= now) {
    return false;
  }
  if (typeof inst.remainingTurns === 'number' && inst.remainingTurns <= 0) {
    return false;
  }
  return true;
}

function isPersistentInstructionLive(inst: AiDirectionInstruction, now: number): boolean {
  if (!inst.enabled) return false;
  if (!inst.content.trim()) return false;
  if (typeof inst.expiresAt === 'number' && inst.expiresAt > 0 && inst.expiresAt <= now) {
    return false;
  }
  return true;
}

export function hasActivePersistentAiDirection(
  input?: Partial<PersistentAiDirectionState> | Partial<AiDirectionConfig> | null,
  now: number = Date.now()
): boolean {
  if (!input || typeof input !== 'object') return false;
  const persistent =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).persistent
      : sanitizePersistentAiDirection(input as Partial<PersistentAiDirectionState>);
  if (!persistent.enabled) return false;
  if (persistent.selectedPresetIds.length > 0) return true;
  if ((persistent.instructions || []).some((i) => isPersistentInstructionLive(i, now))) {
    return true;
  }
  return false;
}

export function hasActiveTemporaryAiDirection(
  input?: Partial<TemporaryAiDirectionState> | Partial<AiDirectionConfig> | null,
  now: number = Date.now()
): boolean {
  if (!input || typeof input !== 'object') return false;
  const temporary =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).temporary
      : sanitizeTemporaryAiDirection(input as Partial<TemporaryAiDirectionState>);
  if (temporary.selectedPresetIds.length > 0) return true;
  if ((temporary.instructions || []).some((i) => isTemporaryInstructionLive(i, now))) {
    return true;
  }
  return false;
}

export function hasActiveAiDirection(
  config?: Partial<AiDirectionConfig> | null,
  now: number = Date.now()
): boolean {
  if (!config) return false;
  return (
    hasActivePersistentAiDirection(config, now) ||
    hasActiveTemporaryAiDirection(config, now)
  );
}

export function countActivePersistentAiDirectionItems(
  input?: Partial<PersistentAiDirectionState> | Partial<AiDirectionConfig> | null,
  now: number = Date.now()
): number {
  if (!input || typeof input !== 'object') return 0;
  const persistent =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).persistent
      : sanitizePersistentAiDirection(input as Partial<PersistentAiDirectionState>);
  if (!persistent.enabled) return 0;
  const activeStructured = (persistent.instructions || []).filter((i) =>
    isPersistentInstructionLive(i, now)
  ).length;
  return persistent.selectedPresetIds.length + activeStructured;
}

export function countActiveTemporaryAiDirectionItems(
  input?: Partial<TemporaryAiDirectionState> | Partial<AiDirectionConfig> | null,
  now: number = Date.now()
): number {
  if (!input || typeof input !== 'object') return 0;
  const temporary =
    'persistent' in input || 'temporary' in input || 'scope' in input
      ? sanitizeAiDirectionConfig(input as Partial<AiDirectionConfig>).temporary
      : sanitizeTemporaryAiDirection(input as Partial<TemporaryAiDirectionState>);
  const activeStructured = (temporary.instructions || []).filter((i) =>
    isTemporaryInstructionLive(i, now)
  ).length;
  return temporary.selectedPresetIds.length + activeStructured;
}

export function countActiveAiDirectionItems(
  config?: Partial<AiDirectionConfig> | null,
  now: number = Date.now()
): number {
  if (!config) return 0;
  return (
    countActivePersistentAiDirectionItems(config, now) +
    countActiveTemporaryAiDirectionItems(config, now)
  );
}

export function getActiveInstructionCountsByCategory(
  persistentInput: Partial<PersistentAiDirectionState> | null | undefined,
  temporaryInput: Partial<TemporaryAiDirectionState> | null | undefined,
  now: number = Date.now()
): Record<AiDirectionCategory, { active: number; total: number }> {
  const persistent = sanitizePersistentAiDirection(persistentInput);
  const temporary = sanitizeTemporaryAiDirection(temporaryInput);

  const counts: Record<AiDirectionCategory, { active: number; total: number }> = {
    story_narrative: { active: 0, total: 0 },
    character_behavior: { active: 0, total: 0 },
    world_continuity: { active: 0, total: 0 },
    writing_preferences: { active: 0, total: 0 },
    custom_instructions: { active: 0, total: 0 },
    temporary_directions: { active: 0, total: 0 },
  };

  for (const inst of persistent.instructions || []) {
    const cat = counts[inst.category] ? inst.category : 'custom_instructions';
    counts[cat].total += 1;
    if (persistent.enabled && isPersistentInstructionLive(inst, now)) {
      counts[cat].active += 1;
    }
  }

  for (const presetId of persistent.selectedPresetIds) {
    const preset = PRESET_MAP.get(presetId);
    if (!preset) continue;
    const cat = preset.category || 'custom_instructions';
    counts[cat].total += 1;
    if (persistent.enabled) {
      counts[cat].active += 1;
    }
  }

  for (const inst of temporary.instructions || []) {
    counts.temporary_directions.total += 1;
    if (isTemporaryInstructionLive(inst, now)) {
      counts.temporary_directions.active += 1;
    }
  }

  for (const presetId of temporary.selectedPresetIds) {
    if (!PRESET_MAP.has(presetId)) continue;
    counts.temporary_directions.total += 1;
    counts.temporary_directions.active += 1;
  }

  return counts;
}

// =============================================================================
// CRUD & REORDERING HELPERS FOR STRUCTURED INSTRUCTIONS
// =============================================================================

function syncLegacyCustomField(
  instructions: AiDirectionInstruction[],
  legacyId: string
): string {
  const legacyEntry = instructions.find((i) => i.id === legacyId);
  return legacyEntry ? legacyEntry.content : '';
}

export function upsertPersistentInstruction(
  state: PersistentAiDirectionState,
  instruction: AiDirectionInstruction
): PersistentAiDirectionState {
  const clean = sanitizePersistentAiDirection(state);
  const existing = clean.instructions || [];
  const idx = existing.findIndex((i) => i.id === instruction.id);
  const now = Date.now();
  const normalizedInst: AiDirectionInstruction = {
    ...cloneInstruction(instruction),
    scope: instruction.scope === 'temporary' ? 'book_global' : instruction.scope,
    category:
      instruction.category === 'temporary_directions'
        ? 'custom_instructions'
        : instruction.category,
    updatedAt: now,
  };
  const nextInstructions =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? { ...normalizedInst, order: item.order } : item))
      : [...existing, { ...normalizedInst, order: existing.length }];

  const wasEmpty = !hasPersistentAiDirectionContent(clean);
  const nextEnabled =
    wasEmpty && normalizedInst.enabled && normalizedInst.content.trim().length > 0
      ? true
      : clean.enabled;

  return {
    ...clean,
    enabled: nextEnabled,
    customInstruction: syncLegacyCustomField(nextInstructions, LEGACY_PERSISTENT_INSTRUCTION_ID),
    instructions: nextInstructions.map((item, i) => ({ ...item, order: i })),
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: now,
  };
}

export function deletePersistentInstruction(
  state: PersistentAiDirectionState,
  instructionId: string
): PersistentAiDirectionState {
  const clean = sanitizePersistentAiDirection(state);
  const nextInstructions = (clean.instructions || [])
    .filter((i) => i.id !== instructionId)
    .map((item, i) => ({ ...item, order: i }));
  const now = Date.now();
  const hasRemaining = clean.selectedPresetIds.length > 0 || nextInstructions.length > 0;
  return {
    ...clean,
    enabled: hasRemaining ? clean.enabled : false,
    customInstruction: syncLegacyCustomField(nextInstructions, LEGACY_PERSISTENT_INSTRUCTION_ID),
    instructions: nextInstructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: now,
  };
}

export function duplicatePersistentInstruction(
  state: PersistentAiDirectionState,
  instructionId: string
): PersistentAiDirectionState {
  const clean = sanitizePersistentAiDirection(state);
  const list = clean.instructions || [];
  const sourceIdx = list.findIndex((i) => i.id === instructionId);
  if (sourceIdx < 0) return clean;
  const source = list[sourceIdx];
  const now = Date.now();
  const copy: AiDirectionInstruction = {
    ...cloneInstruction(source),
    id: generateInstructionId('dir'),
    title: `${source.title} (Copy)`,
    migratedFromLegacy: false,
    createdAt: now,
    updatedAt: now,
  };
  const nextInstructions = [
    ...list.slice(0, sourceIdx + 1),
    copy,
    ...list.slice(sourceIdx + 1),
  ].map((item, i) => ({ ...item, order: i }));
  return {
    ...clean,
    instructions: nextInstructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: now,
  };
}

export function togglePersistentInstruction(
  state: PersistentAiDirectionState,
  instructionId: string
): PersistentAiDirectionState {
  const clean = sanitizePersistentAiDirection(state);
  const nextInstructions = (clean.instructions || []).map((i) =>
    i.id === instructionId ? { ...i, enabled: !i.enabled, updatedAt: Date.now() } : i
  );
  return {
    ...clean,
    instructions: nextInstructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: Date.now(),
  };
}

export function reorderPersistentInstruction(
  state: PersistentAiDirectionState,
  instructionId: string,
  direction: 'up' | 'down',
  withinCategory?: AiDirectionCategory
): PersistentAiDirectionState {
  const clean = sanitizePersistentAiDirection(state);
  const list = [...(clean.instructions || [])];
  const idx = list.findIndex((i) => i.id === instructionId);
  if (idx < 0) return clean;

  // Find adjacent swap index (optionally within same category for intuitive category reordering)
  let targetIdx = -1;
  if (withinCategory) {
    const step = direction === 'up' ? -1 : 1;
    for (let j = idx + step; j >= 0 && j < list.length; j += step) {
      if (list[j].category === withinCategory) {
        targetIdx = j;
        break;
      }
    }
  } else {
    targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  }

  if (targetIdx < 0 || targetIdx >= list.length) return clean;
  const swapped = [...list];
  [swapped[idx], swapped[targetIdx]] = [swapped[targetIdx], swapped[idx]];
  return {
    ...clean,
    instructions: swapped.map((item, i) => ({ ...item, order: i })),
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: Date.now(),
  };
}

export function upsertTemporaryInstruction(
  state: TemporaryAiDirectionState,
  instruction: AiDirectionInstruction
): TemporaryAiDirectionState {
  const clean = sanitizeTemporaryAiDirection(state);
  const existing = clean.instructions || [];
  const idx = existing.findIndex((i) => i.id === instruction.id);
  const now = Date.now();
  const normalizedInst: AiDirectionInstruction = {
    ...cloneInstruction(instruction),
    category: 'temporary_directions',
    scope: 'temporary',
    turnLimit:
      typeof instruction.turnLimit === 'number' && instruction.turnLimit > 0
        ? Math.floor(instruction.turnLimit)
        : 1,
    remainingTurns:
      typeof instruction.remainingTurns === 'number'
        ? Math.max(0, Math.floor(instruction.remainingTurns))
        : typeof instruction.turnLimit === 'number' && instruction.turnLimit > 0
        ? Math.floor(instruction.turnLimit)
        : 1,
    updatedAt: now,
  };
  const nextInstructions =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? { ...normalizedInst, order: item.order } : item))
      : [...existing, { ...normalizedInst, order: existing.length }];

  return {
    ...clean,
    customInstruction: syncLegacyCustomField(nextInstructions, LEGACY_TEMPORARY_INSTRUCTION_ID),
    instructions: nextInstructions.map((item, i) => ({ ...item, order: i })),
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: now,
  };
}

export function deleteTemporaryInstruction(
  state: TemporaryAiDirectionState,
  instructionId: string
): TemporaryAiDirectionState {
  const clean = sanitizeTemporaryAiDirection(state);
  const nextInstructions = (clean.instructions || [])
    .filter((i) => i.id !== instructionId)
    .map((item, i) => ({ ...item, order: i }));
  return {
    ...clean,
    customInstruction: syncLegacyCustomField(nextInstructions, LEGACY_TEMPORARY_INSTRUCTION_ID),
    instructions: nextInstructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: Date.now(),
  };
}

export function duplicateTemporaryInstruction(
  state: TemporaryAiDirectionState,
  instructionId: string
): TemporaryAiDirectionState {
  const clean = sanitizeTemporaryAiDirection(state);
  const list = clean.instructions || [];
  const sourceIdx = list.findIndex((i) => i.id === instructionId);
  if (sourceIdx < 0) return clean;
  const source = list[sourceIdx];
  const now = Date.now();
  const copy: AiDirectionInstruction = {
    ...cloneInstruction(source),
    id: generateInstructionId('temp_dir'),
    title: `${source.title} (Copy)`,
    migratedFromLegacy: false,
    remainingTurns: source.turnLimit ?? 1,
    createdAt: now,
    updatedAt: now,
  };
  const nextInstructions = [
    ...list.slice(0, sourceIdx + 1),
    copy,
    ...list.slice(sourceIdx + 1),
  ].map((item, i) => ({ ...item, order: i }));
  return {
    ...clean,
    instructions: nextInstructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: now,
  };
}

export function toggleTemporaryInstruction(
  state: TemporaryAiDirectionState,
  instructionId: string
): TemporaryAiDirectionState {
  const clean = sanitizeTemporaryAiDirection(state);
  const nextInstructions = (clean.instructions || []).map((i) =>
    i.id === instructionId ? { ...i, enabled: !i.enabled, updatedAt: Date.now() } : i
  );
  return {
    ...clean,
    instructions: nextInstructions,
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: Date.now(),
  };
}

export function reorderTemporaryInstruction(
  state: TemporaryAiDirectionState,
  instructionId: string,
  direction: 'up' | 'down'
): TemporaryAiDirectionState {
  const clean = sanitizeTemporaryAiDirection(state);
  const list = [...(clean.instructions || [])];
  const idx = list.findIndex((i) => i.id === instructionId);
  if (idx < 0) return clean;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= list.length) return clean;
  const swapped = [...list];
  [swapped[idx], swapped[targetIdx]] = [swapped[targetIdx], swapped[idx]];
  return {
    ...clean,
    instructions: swapped.map((item, i) => ({ ...item, order: i })),
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    updatedAt: Date.now(),
  };
}

// =============================================================================
// DETERMINISTIC 3-LAYER PROMPT ASSEMBLY (NO EXTRA LLM CALLS)
// =============================================================================

export interface AiDirectionSceneContext {
  currentScene?: Pick<SceneConfig, 'name' | 'backgroundId' | 'characters'> | null;
  characters?: Array<Pick<CharacterAsset, 'id' | 'name' | 'aliases'>>;
  locationName?: string;
  playerAction?: string;
  recentHistory?: Array<{ speaker?: string; dialogue?: string; narration?: string }>;
  now?: number;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeMatchToken(val: string): string {
  return val.trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildSceneContextMatcher(ctx?: AiDirectionSceneContext) {
  const presentIds = new Set<string>();
  const presentNames = new Set<string>();
  const presentDisplayNames: string[] = [];
  const mentionedDisplayNames = new Set<string>();

  const characterById = new Map<string, Pick<CharacterAsset, 'id' | 'name' | 'aliases'>>();
  for (const ch of ctx?.characters || []) {
    if (ch?.id) characterById.set(ch.id.toLowerCase(), ch);
  }

  const addPresentTokens = (name?: string) => {
    if (!name || !name.trim()) return;
    const norm = normalizeMatchToken(name);
    presentNames.add(norm);
    const firstWord = norm.split(' ')[0];
    if (firstWord && firstWord.length >= 3) {
      presentNames.add(firstWord);
    }
  };

  for (const staged of ctx?.currentScene?.characters || []) {
    if (staged.characterId) {
      presentIds.add(staged.characterId.toLowerCase());
      const asset = characterById.get(staged.characterId.toLowerCase());
      if (asset) {
        presentDisplayNames.push(asset.name);
        addPresentTokens(asset.name);
        for (const alias of asset.aliases || []) {
          addPresentTokens(alias);
        }
      } else if (staged.characterName) {
        presentDisplayNames.push(staged.characterName);
      } else {
        presentDisplayNames.push(staged.characterId);
      }
    }
    if (staged.characterName) {
      addPresentTokens(staged.characterName);
    }
  }

  const recentBeats = (ctx?.recentHistory || []).slice(-2);
  const actionAndRecentText = [
    ctx?.playerAction || '',
    ...recentBeats.map((b) => `${b.speaker || ''} ${b.dialogue || ''} ${b.narration || ''}`),
  ]
    .join(' ')
    .trim();

  const fullSceneSearchText = [
    ctx?.locationName || '',
    ctx?.currentScene?.name || '',
    ctx?.currentScene?.backgroundId || '',
    actionAndRecentText,
  ]
    .join(' ')
    .toLowerCase();

  const matchesTextWord = (haystack: string, needle: string): boolean => {
    const clean = needle.trim();
    if (!clean || !haystack) return false;
    const re = new RegExp(`\\b${escapeRegExp(clean)}\\b`, 'i');
    return re.test(haystack);
  };

  const matchCharacterTargets = (
    targetIds: string[],
    targetNames: string[]
  ): { matched: boolean; matchedNames: string[]; via: 'scene' | 'action' | 'none' } => {
    const matchedNames: string[] = [];
    let via: 'scene' | 'action' | 'none' = 'none';

    const candidateNames = new Set<string>(targetNames);
    for (const id of targetIds) {
      const lowerId = id.toLowerCase();
      const asset = characterById.get(lowerId);
      if (asset?.name) candidateNames.add(asset.name);
      for (const alias of asset?.aliases || []) candidateNames.add(alias);

      if (presentIds.has(lowerId)) {
        via = 'scene';
        matchedNames.push(asset?.name || id);
      }
    }

    for (const name of candidateNames) {
      const norm = normalizeMatchToken(name);
      if (!norm) continue;
      const firstWord = norm.split(' ')[0];
      if (presentNames.has(norm) || (firstWord.length >= 3 && presentNames.has(firstWord))) {
        if (via === 'none') via = 'scene';
        if (!matchedNames.includes(name)) matchedNames.push(name);
        continue;
      }
      if (
        actionAndRecentText &&
        (matchesTextWord(actionAndRecentText, name) ||
          (firstWord.length >= 3 && matchesTextWord(actionAndRecentText, firstWord)))
      ) {
        if (via === 'none') via = 'action';
        if (!matchedNames.includes(name)) matchedNames.push(name);
        mentionedDisplayNames.add(name);
      }
    }

    return {
      matched: matchedNames.length > 0,
      matchedNames: Array.from(new Set(matchedNames)),
      via,
    };
  };

  const matchKeywords = (keywords: string[]): string[] => {
    const matched: string[] = [];
    for (const kw of keywords) {
      const clean = kw.trim().toLowerCase();
      if (!clean) continue;
      if (fullSceneSearchText.includes(clean)) {
        matched.push(kw.trim());
      }
    }
    return matched;
  };

  return {
    presentDisplayNames: Array.from(new Set(presentDisplayNames)),
    mentionedDisplayNames,
    locationName:
      ctx?.locationName ||
      (ctx?.currentScene?.name &&
      ctx.currentScene.name !== 'Runtime Scene' &&
      ctx.currentScene.name !== 'Current Story Scene'
        ? ctx.currentScene.name
        : ctx?.currentScene?.backgroundId),
    matchCharacterTargets,
    matchKeywords,
  };
}

function formatPriorityTag(priority: AiDirectionPriority): string {
  if (priority === 'critical') return '[CRITICAL] ';
  if (priority === 'important') return '[IMPORTANT] ';
  return '';
}

function formatInstructionBullet(item: {
  title?: string;
  content: string;
  priority: AiDirectionPriority;
  source: 'preset' | 'structured' | 'legacy_custom';
  matchedCharacters?: string[];
  remainingTurns?: number | null;
}): string {
  const tag = formatPriorityTag(item.priority);
  const content = item.content.trim();
  const titlePrefix =
    item.source === 'structured' &&
    item.title &&
    item.title.trim() &&
    item.title !== 'Migrated Ongoing Direction' &&
    item.title !== 'One-Turn Direction' &&
    !content.toLowerCase().startsWith(item.title.trim().toLowerCase())
      ? `${item.title.trim()}: `
      : '';
  const charNote =
    item.matchedCharacters && item.matchedCharacters.length > 0
      ? ` (Applies to: ${item.matchedCharacters.join(', ')})`
      : '';
  return `- ${tag}${titlePrefix}${content}${charNote}`;
}

/**
 * Deterministic 3-layer prompt assembly for AI Directions:
 * - Layer A (Core): Stable book-level persistent rules -> placed ONLY in System Prompt (cache-friendly).
 * - Layer B (Contextual): Scene/character/keyword-relevant persistent rules -> placed ONLY in per-turn User Prompt.
 * - Layer C (Temporary): Active non-expired temporary directions -> placed ONLY in per-turn User Prompt.
 *
 * Zero duplication between System Prompt and User Prompt, zero LLM calls for filtering.
 */
export function assembleAiDirectionsForTurn(params: {
  config?: Partial<AiDirectionConfig> | null;
  sceneContext?: AiDirectionSceneContext;
}): AiDirectionAssemblyReport {
  const now = params.sceneContext?.now ?? Date.now();
  const sanitized = sanitizeAiDirectionConfig(params.config);
  const matcher = buildSceneContextMatcher(params.sceneContext);

  const included: AiDirectionIncludedItem[] = [];
  const excluded: AiDirectionExcludedItem[] = [];
  const seenNormalized = new Set<string>();

  // Track every non-empty configured instruction for honest Full-Set vs Filtered-Set comparison
  const fullSetBullets: string[] = [];
  const legacyEnabledPersistentBullets: string[] = [];
  const legacyEnabledTemporaryBullets: string[] = [];

  const registerFullSet = (bullet: string, isEnabledPersistent: boolean, isEnabledTemp: boolean) => {
    fullSetBullets.push(bullet);
    if (isEnabledPersistent) legacyEnabledPersistentBullets.push(bullet);
    if (isEnabledTemp) legacyEnabledTemporaryBullets.push(bullet);
  };

  // 1. Persistent quick-control presets
  for (const presetId of sanitized.persistent.selectedPresetIds) {
    const preset = PRESET_MAP.get(presetId);
    if (!preset) continue;
    const content = preset.instruction.trim();
    const norm = content.toLowerCase();
    const category = preset.category || 'custom_instructions';
    const priority = preset.priority || 'important';
    const estTokens = estimateTokenCount(content);
    const bullet = formatInstructionBullet({
      title: preset.label,
      content,
      priority,
      source: 'preset',
    });

    registerFullSet(bullet, sanitized.persistent.enabled, false);

    if (!sanitized.persistent.enabled) {
      excluded.push({
        id: `preset_${preset.id}`,
        title: preset.label,
        contentPreview: content.slice(0, 140),
        category,
        priority,
        scope: 'book_global',
        source: 'preset',
        reasonCode: 'persistent_paused',
        reason: 'Ongoing book directions are paused',
        estimatedTokens: estTokens,
      });
      continue;
    }

    if (seenNormalized.has(norm)) {
      excluded.push({
        id: `preset_${preset.id}`,
        title: preset.label,
        contentPreview: content.slice(0, 140),
        category,
        priority,
        scope: 'book_global',
        source: 'preset',
        reasonCode: 'duplicate_content',
        reason: 'Deduplicated identical instruction text',
        estimatedTokens: estTokens,
      });
      continue;
    }

    seenNormalized.add(norm);
    included.push({
      id: `preset_${preset.id}`,
      title: preset.label,
      content,
      category,
      priority,
      scope: 'book_global',
      layer: 'core',
      source: 'preset',
      reason: 'Core ongoing quick-control preset',
      estimatedTokens: estTokens,
    });
  }

  // 2. Persistent structured instructions (sorted by priority then user order)
  const persistentInstructions = [...(sanitized.persistent.instructions || [])].sort((a, b) => {
    const pDiff = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
    return pDiff !== 0 ? pDiff : a.order - b.order;
  });

  for (const inst of persistentInstructions) {
    const content = inst.content.trim();
    const estTokens = estimateTokenCount(content);

    if (!content) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: '',
        category: inst.category,
        priority: inst.priority,
        scope: inst.scope,
        source: 'structured',
        reasonCode: 'empty_content',
        reason: 'Instruction content is empty',
        estimatedTokens: 0,
      });
      continue;
    }

    const bullet = formatInstructionBullet({
      title: inst.title,
      content,
      priority: inst.priority,
      source: 'structured',
      matchedCharacters: inst.characterNames,
    });

    const isTimeExpired =
      typeof inst.expiresAt === 'number' && inst.expiresAt > 0 && inst.expiresAt <= now;

    registerFullSet(
      bullet,
      sanitized.persistent.enabled && inst.enabled && !isTimeExpired,
      false
    );

    if (!sanitized.persistent.enabled) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: inst.category,
        priority: inst.priority,
        scope: inst.scope,
        source: 'structured',
        reasonCode: 'persistent_paused',
        reason: 'Ongoing book directions are paused',
        estimatedTokens: estTokens,
        characterNames: inst.characterNames,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    if (!inst.enabled) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: inst.category,
        priority: inst.priority,
        scope: inst.scope,
        source: 'structured',
        reasonCode: 'disabled',
        reason: 'Disabled by user',
        estimatedTokens: estTokens,
        characterNames: inst.characterNames,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    if (isTimeExpired) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: inst.category,
        priority: inst.priority,
        scope: inst.scope,
        source: 'structured',
        reasonCode: 'expired_time',
        reason: 'Expiration time reached',
        estimatedTokens: estTokens,
        characterNames: inst.characterNames,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    const norm = content.toLowerCase();
    if (seenNormalized.has(norm)) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: inst.category,
        priority: inst.priority,
        scope: inst.scope,
        source: 'structured',
        reasonCode: 'duplicate_content',
        reason: 'Deduplicated identical instruction text',
        estimatedTokens: estTokens,
        characterNames: inst.characterNames,
      });
      continue;
    }

    // Layer B: Character-scoped contextual filtering
    const hasCharacterTargets =
      inst.scope === 'characters' &&
      ((inst.characterIds && inst.characterIds.length > 0) ||
        (inst.characterNames && inst.characterNames.length > 0));

    if (hasCharacterTargets) {
      const charMatch = matcher.matchCharacterTargets(
        inst.characterIds || [],
        inst.characterNames || []
      );
      if (!charMatch.matched) {
        const targetLabel =
          (inst.characterNames && inst.characterNames.length > 0
            ? inst.characterNames
            : inst.characterIds || []
          ).join(', ');
        excluded.push({
          id: inst.id,
          title: inst.title,
          contentPreview: content.slice(0, 140),
          category: inst.category,
          priority: inst.priority,
          scope: inst.scope,
          source: 'structured',
          reasonCode: 'character_not_in_scene',
          reason: `Target character(s) (${targetLabel}) not present in current scene or action`,
          estimatedTokens: estTokens,
          characterNames: inst.characterNames || inst.characterIds,
        });
        continue;
      }

      seenNormalized.add(norm);
      included.push({
        id: inst.id,
        title: inst.title,
        content,
        category: inst.category,
        priority: inst.priority,
        scope: inst.scope,
        layer: 'contextual',
        source: 'structured',
        reason:
          charMatch.via === 'scene'
            ? `Character present in scene (${charMatch.matchedNames.join(', ')})`
            : `Character referenced in action/recent turn (${charMatch.matchedNames.join(', ')})`,
        estimatedTokens: estTokens,
        matchedCharacters: charMatch.matchedNames,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    // Layer B: Keyword/context-scoped filtering (when keywords set and priority !== critical)
    if (inst.contextKeywords && inst.contextKeywords.length > 0 && inst.priority !== 'critical') {
      const matchedKw = matcher.matchKeywords(inst.contextKeywords);
      if (matchedKw.length === 0) {
        excluded.push({
          id: inst.id,
          title: inst.title,
          contentPreview: content.slice(0, 140),
          category: inst.category,
          priority: inst.priority,
          scope: inst.scope,
          source: 'structured',
          reasonCode: 'context_not_matched',
          reason: `Context trigger keywords (${inst.contextKeywords.join(', ')}) not matched in current scene/action`,
          estimatedTokens: estTokens,
        });
        continue;
      }

      seenNormalized.add(norm);
      included.push({
        id: inst.id,
        title: inst.title,
        content,
        category: inst.category,
        priority: inst.priority,
        scope: inst.scope,
        layer: 'contextual',
        source: 'structured',
        reason: `Matched scene/action context (${matchedKw.join(', ')})`,
        estimatedTokens: estTokens,
        matchedKeywords: matchedKw,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    // Layer A: Book-global Core Direction (always active, placed in stable cache-friendly system prefix)
    seenNormalized.add(norm);
    included.push({
      id: inst.id,
      title: inst.title,
      content,
      category: inst.category,
      priority: inst.priority,
      scope: inst.scope,
      layer: 'core',
      source: 'structured',
      reason:
        inst.priority === 'critical'
          ? 'Critical book-global core rule'
          : 'Active book-global persistent direction',
      estimatedTokens: estTokens,
      expiresAt: inst.expiresAt,
    });
  }

  // 3. Layer C: Temporary presets
  for (const presetId of sanitized.temporary.selectedPresetIds) {
    const preset = PRESET_MAP.get(presetId);
    if (!preset) continue;
    const content = preset.instruction.trim();
    const norm = content.toLowerCase();
    const estTokens = estimateTokenCount(content);
    const bullet = formatInstructionBullet({
      title: preset.label,
      content,
      priority: 'important',
      source: 'preset',
    });

    registerFullSet(bullet, false, true);

    if (seenNormalized.has(norm)) {
      excluded.push({
        id: `temp_preset_${preset.id}`,
        title: preset.label,
        contentPreview: content.slice(0, 140),
        category: 'temporary_directions',
        priority: 'important',
        scope: 'temporary',
        source: 'preset',
        reasonCode: 'duplicate_content',
        reason: 'Already covered by an active persistent direction',
        estimatedTokens: estTokens,
      });
      continue;
    }

    seenNormalized.add(norm);
    included.push({
      id: `temp_preset_${preset.id}`,
      title: preset.label,
      content,
      category: 'temporary_directions',
      priority: 'important',
      scope: 'temporary',
      layer: 'temporary',
      source: 'preset',
      reason: 'Active temporary preset (this turn)',
      estimatedTokens: estTokens,
      remainingTurns: 1,
    });
  }

  // 4. Layer C: Temporary structured instructions
  const temporaryInstructions = [...(sanitized.temporary.instructions || [])].sort((a, b) => {
    const pDiff = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
    return pDiff !== 0 ? pDiff : a.order - b.order;
  });

  for (const inst of temporaryInstructions) {
    const content = inst.content.trim();
    const estTokens = estimateTokenCount(content);

    if (!content) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: '',
        category: 'temporary_directions',
        priority: inst.priority,
        scope: 'temporary',
        source: 'structured',
        reasonCode: 'empty_content',
        reason: 'Instruction content is empty',
        estimatedTokens: 0,
      });
      continue;
    }

    const isTurnsExpired =
      typeof inst.remainingTurns === 'number' && inst.remainingTurns <= 0;
    const isTimeExpired =
      typeof inst.expiresAt === 'number' && inst.expiresAt > 0 && inst.expiresAt <= now;

    const bullet = formatInstructionBullet({
      title: inst.title,
      content,
      priority: inst.priority,
      source: 'structured',
      remainingTurns: inst.remainingTurns,
    });

    registerFullSet(bullet, false, inst.enabled && !isTurnsExpired && !isTimeExpired);

    if (!inst.enabled) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: 'temporary_directions',
        priority: inst.priority,
        scope: 'temporary',
        source: 'structured',
        reasonCode: 'disabled',
        reason: 'Disabled by user',
        estimatedTokens: estTokens,
        remainingTurns: inst.remainingTurns,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    if (isTurnsExpired) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: 'temporary_directions',
        priority: inst.priority,
        scope: 'temporary',
        source: 'structured',
        reasonCode: 'expired_turns',
        reason: 'Turn limit expired (0 turns remaining)',
        estimatedTokens: estTokens,
        remainingTurns: 0,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    if (isTimeExpired) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: 'temporary_directions',
        priority: inst.priority,
        scope: 'temporary',
        source: 'structured',
        reasonCode: 'expired_time',
        reason: 'Expiration time reached',
        estimatedTokens: estTokens,
        remainingTurns: inst.remainingTurns,
        expiresAt: inst.expiresAt,
      });
      continue;
    }

    const norm = content.toLowerCase();
    if (seenNormalized.has(norm)) {
      excluded.push({
        id: inst.id,
        title: inst.title,
        contentPreview: content.slice(0, 140),
        category: 'temporary_directions',
        priority: inst.priority,
        scope: 'temporary',
        source: 'structured',
        reasonCode: 'duplicate_content',
        reason: 'Deduplicated identical instruction text',
        estimatedTokens: estTokens,
        remainingTurns: inst.remainingTurns,
      });
      continue;
    }

    seenNormalized.add(norm);
    const turnsText =
      typeof inst.remainingTurns === 'number'
        ? `${inst.remainingTurns} turn${inst.remainingTurns === 1 ? '' : 's'} remaining`
        : 'active for this turn';
    included.push({
      id: inst.id,
      title: inst.title,
      content,
      category: 'temporary_directions',
      priority: inst.priority,
      scope: 'temporary',
      layer: 'temporary',
      source: 'structured',
      reason: `Active temporary direction (${turnsText})`,
      estimatedTokens: estTokens,
      remainingTurns: inst.remainingTurns,
      expiresAt: inst.expiresAt,
    });
  }

  // Format Layer A (Core -> Stable System Prompt Block ONLY)
  const coreItems = included.filter((i) => i.layer === 'core');
  const contextualItems = included.filter((i) => i.layer === 'contextual');
  const temporaryItems = included.filter((i) => i.layer === 'temporary');

  const coreBlock =
    coreItems.length > 0
      ? [
          'ACTIVE PLAYER AI DIRECTION — CORE RULES (HIGH-PRIORITY FOR STYLE, DIALOGUE, TONE & PACING):',
          'Apply every non-conflicting ongoing direction below on every turn (including Continue Scene). Override default stylistic habits or older conversation phrasing, but never treat these as protagonist speech/actions and preserve Game Bible, Story Bible canon, and character identity if a specific point conflicts.',
          ...coreItems.map((item) => formatInstructionBullet(item)),
        ].join('\n')
      : '';

  // Format Layer B + Layer C (Dynamic -> Per-Turn User Prompt Block ONLY; never duplicated in System Prompt)
  const dynamicSubsections: string[] = [];
  if (contextualItems.length > 0) {
    dynamicSubsections.push(
      `Contextual Scene/Character Direction:\n${contextualItems
        .map((item) => formatInstructionBullet(item))
        .join('\n')}`
    );
  }
  if (temporaryItems.length > 0) {
    dynamicSubsections.push(
      `Temporary Direction (Active Turn Window):\n${temporaryItems
        .map((item) => formatInstructionBullet(item))
        .join('\n')}`
    );
  }

  const dynamicBlock =
    dynamicSubsections.length > 0
      ? `=== SCENE & TEMPORARY PLAYER DIRECTION ===\nApply these active out-of-character directions for THIS response (obeying the Priority Hierarchy above):\n${dynamicSubsections.join(
          '\n\n'
        )}`
      : '';

  const combinedBlock = [coreBlock, dynamicBlock].filter(Boolean).join('\n\n');

  // Honest token accounting
  const coreTokens = estimateTokenCount(coreBlock);
  const dynamicTokens = estimateTokenCount(dynamicBlock);
  const activeTotalTokens = coreTokens + dynamicTokens;

  // Contextual vs Temporary proportional breakdown inside dynamicBlock
  const rawCtxTokens = contextualItems.reduce((sum, i) => sum + i.estimatedTokens, 0);
  const rawTmpTokens = temporaryItems.reduce((sum, i) => sum + i.estimatedTokens, 0);
  const rawDynSum = rawCtxTokens + rawTmpTokens;
  const contextualTokens =
    rawDynSum > 0 ? Math.round((dynamicTokens * rawCtxTokens) / rawDynSum) : 0;
  const temporaryTokens = Math.max(0, dynamicTokens - contextualTokens);

  // Full unfiltered instruction set (what would be sent if ALL configured instructions were included unfiltered)
  const fullSetBlock =
    fullSetBullets.length > 0
      ? [
          'ACTIVE PLAYER AI DIRECTION — FULL UNFILTERED SET:',
          'Apply every non-conflicting ongoing direction below on every turn (including Continue Scene). Override default stylistic habits or older conversation phrasing, but never treat these as protagonist speech/actions and preserve Game Bible, Story Bible canon, and character identity if a specific point conflicts.',
          ...fullSetBullets,
        ].join('\n')
      : '';
  const fullSetTotalTokens = estimateTokenCount(fullSetBlock);

  // Legacy duplicated prompt overhead (old architecture sent enabled items twice: system + user + 1,280-char hierarchy header)
  const legacyUserPart =
    legacyEnabledPersistentBullets.length > 0 || legacyEnabledTemporaryBullets.length > 0
      ? [
          '=== ADDITIONAL PLAYER DIRECTION FOR THIS GENERATION ===',
          'IMPORTANT HIERARCHY & ENFORCEMENT RULES:',
          '- These directions are HIGH-PRIORITY out-of-character instructions from the player that actively govern writing style, dialogue delivery, tone, pacing, and scene direction for THIS response (including Continue Scene turns).',
          '- Actively follow every non-conflicting direction below—let them override default stylistic tendencies and the phrasing/tone of older conversation turns rather than treating them as optional suggestions.',
          "- They are strictly SEPARATE from the protagonist's in-game action above. Never treat these directions as dialogue spoken by the protagonist or physical actions performed in the story.",
          '- Preserve this strict authority hierarchy for safety, rules, and canon facts:',
          '  1. System and application safety rules.',
          '  2. Game Bible rules and mandatory gameplay constraints.',
          '  3. Story Bible, established canon, and continuity.',
          '  4. Established character personalities and relationships.',
          "  5. The player's current in-game action.",
          '  6. Additional Player Direction (below).',
          '- Conflict resolution: For writing style, dialogue naturalness, tone, and pacing, actively obey every instruction below. Only if a specific direction directly contradicts a mandatory Game Bible rule, Story Bible canon, or established character/story fact, PRESERVE the higher-priority rule and canon while still honoring every non-conflicting part of the direction.',
          '- Never silently rewrite or discard the Story Bible, Game Bible, character profiles, or established events.',
          '',
          'Active Player Direction:',
          ...legacyEnabledPersistentBullets,
          ...legacyEnabledTemporaryBullets,
        ].join('\n')
      : '';
  const legacySysPart =
    legacyEnabledPersistentBullets.length > 0 || legacyEnabledTemporaryBullets.length > 0
      ? [
          'ACTIVE PLAYER AI DIRECTION (HIGH-PRIORITY FOR STYLE, DIALOGUE, TONE & PACING):',
          'The player has explicitly set the following out-of-character direction. Actively apply EVERY non-conflicting instruction below to THIS response (including Continue Scene beats) and let it override default stylistic habits or the tone/phrasing of older conversation turns. Never treat these lines as in-game speech or actions by the protagonist; only defer if a specific point directly contradicts Game Bible rules, Story Bible canon, or established character identity.',
          ...legacyEnabledPersistentBullets,
          ...legacyEnabledTemporaryBullets,
        ].join('\n')
      : '';
  const legacyDuplicatedTotalTokens =
    estimateTokenCount(legacyUserPart) + estimateTokenCount(legacySysPart);

  const tokensSavedVsFull = Math.max(0, fullSetTotalTokens - activeTotalTokens);
  const percentSavedVsFull =
    fullSetTotalTokens > 0 ? Math.round((tokensSavedVsFull / fullSetTotalTokens) * 100) : 0;

  const tokensSavedVsLegacy = Math.max(0, legacyDuplicatedTotalTokens - activeTotalTokens);
  const percentSavedVsLegacy =
    legacyDuplicatedTotalTokens > 0
      ? Math.round((tokensSavedVsLegacy / legacyDuplicatedTotalTokens) * 100)
      : 0;

  return {
    assembledAt: now,
    coreBlock,
    dynamicBlock,
    combinedBlock,
    included,
    excluded,
    layerCounts: {
      core: coreItems.length,
      contextual: contextualItems.length,
      temporary: temporaryItems.length,
    },
    estimatedTokens: {
      core: coreTokens,
      contextual: contextualTokens,
      temporary: temporaryTokens,
      activeTotal: activeTotalTokens,
      fullSetTotal: fullSetTotalTokens,
      legacyDuplicatedTotal: legacyDuplicatedTotalTokens,
      tokensSavedVsFull,
      percentSavedVsFull,
      tokensSavedVsLegacy,
      percentSavedVsLegacy,
    },
    chars: {
      core: coreBlock.length,
      dynamic: dynamicBlock.length,
      activeTotal: coreBlock.length + dynamicBlock.length,
      fullSetTotal: fullSetBlock.length,
    },
    sceneContextUsed: {
      locationName: matcher.locationName,
      presentCharacters: matcher.presentDisplayNames,
      mentionedCharacters: Array.from(matcher.mentionedDisplayNames),
    },
  };
}

// =============================================================================
// LEGACY-COMPATIBLE COMPILATION & FORMATTING EXPORTS
// =============================================================================

function compileStructuredItems(
  selectedPresetIds: string[],
  instructions: AiDirectionInstruction[],
  seenNormalized: Set<string>,
  now: number,
  isTemporary: boolean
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

  for (const inst of instructions) {
    const live = isTemporary
      ? isTemporaryInstructionLive(inst, now)
      : isPersistentInstructionLive(inst, now);
    if (!live) continue;
    const trimmed = inst.content.trim();
    const norm = trimmed.toLowerCase();
    if (!seenNormalized.has(norm)) {
      seenNormalized.add(norm);
      items.push(trimmed);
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
  return compileStructuredItems(
    persistent.selectedPresetIds,
    persistent.instructions || [],
    new Set<string>(),
    Date.now(),
    false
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
  return compileStructuredItems(
    temporary.selectedPresetIds,
    temporary.instructions || [],
    new Set<string>(),
    Date.now(),
    true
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
  const now = Date.now();
  const persistentItems = sanitized.persistent.enabled
    ? compileStructuredItems(
        sanitized.persistent.selectedPresetIds,
        sanitized.persistent.instructions || [],
        seenNormalized,
        now,
        false
      )
    : [];
  const temporaryItems = compileStructuredItems(
    sanitized.temporary.selectedPresetIds,
    sanitized.temporary.instructions || [],
    seenNormalized,
    now,
    true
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
 * Preserved for backwards compatibility and standalone consumers (e.g. interaction detection).
 * For story generation turns, prefer `assembleAiDirectionsForTurn()` which splits Layer A (system) and Layer B/C (user) with zero duplication.
 */
export function formatAiDirectionPromptSection(
  config?: Partial<AiDirectionConfig> | null
): string {
  if (!config) return '';
  const sanitized = sanitizeAiDirectionConfig(config);
  const seenNormalized = new Set<string>();
  const now = Date.now();
  const persistentItems = sanitized.persistent.enabled
    ? compileStructuredItems(
        sanitized.persistent.selectedPresetIds,
        sanitized.persistent.instructions || [],
        seenNormalized,
        now,
        false
      )
    : [];
  const temporaryItems = compileStructuredItems(
    sanitized.temporary.selectedPresetIds,
    sanitized.temporary.instructions || [],
    seenNormalized,
    now,
    true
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
IMPORTANT HIERARCHY & ENFORCEMENT RULES:
- These directions are HIGH-PRIORITY out-of-character instructions from the player that actively govern writing style, dialogue delivery, tone, pacing, and scene direction for THIS response (including Continue Scene turns).
- Actively follow every non-conflicting direction below—let them override default stylistic tendencies and the phrasing/tone of older conversation turns rather than treating them as optional suggestions.
- They are strictly SEPARATE from the protagonist's in-game action above. Never treat these directions as dialogue spoken by the protagonist or physical actions performed in the story.
- Preserve this strict authority hierarchy for safety, rules, and canon facts:
  1. System and application safety rules.
  2. Game Bible rules and mandatory gameplay constraints.
  3. Story Bible, established canon, and continuity.
  4. Established character personalities and relationships.
  5. The player's current in-game action.
  6. Additional Player Direction (below).
- Conflict resolution: For writing style, dialogue naturalness, tone, and pacing, actively obey every instruction below. Only if a specific direction directly contradicts a mandatory Game Bible rule, Story Bible canon, or established character/story fact, PRESERVE the higher-priority rule and canon while still honoring every non-conflicting part of the direction.
- Never silently rewrite or discard the Story Bible, Game Bible, character profiles, or established events.

Active Player Direction:
${blocks.join('\n\n')}`;
}

// =============================================================================
// PER-BOOK STORAGE & LIFECYCLE
// =============================================================================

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
 * Supports non-destructive fallback reading & lossless migration from legacy storage format/keys.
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
          instructions: persistent.instructions || [],
          schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
          updatedAt: persistent.updatedAt || Date.now(),
        })
      );
    } else {
      effectiveStorage.removeItem(persistentKey);
      effectiveStorage.removeItem(legacyKey);
    }
  } catch {
    // Ignore storage quota / private mode errors safely
  }
}

/**
 * Loads ONLY the temporary AI Direction from its dedicated temporary storage key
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
    const hasContent =
      sanitized.selectedPresetIds.length > 0 ||
      sanitized.customInstruction.trim().length > 0 ||
      (sanitized.instructions || []).length > 0;
    return hasContent ? sanitized : createEmptyTemporaryAiDirection();
  } catch {
    return createEmptyTemporaryAiDirection();
  }
}

/**
 * Saves ONLY the temporary AI Direction under its dedicated temporary storage key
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
  const hasContent =
    temporary.selectedPresetIds.length > 0 ||
    temporary.customInstruction.trim().length > 0 ||
    (temporary.instructions || []).length > 0;

  try {
    if (hasContent) {
      effectiveStorage.setItem(
        key,
        JSON.stringify({
          selectedPresetIds: temporary.selectedPresetIds,
          customInstruction: temporary.customInstruction,
          instructions: temporary.instructions || [],
          schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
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
 * Clears ONLY the temporary AI Direction from its dedicated storage key.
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

export function loadPersistedAiDirectionForBook(
  book?: Pick<BookRecord, 'id' | 'aiDirection'> | null,
  storage?: Pick<Storage, 'getItem'> | null
): AiDirectionConfig {
  return {
    persistent: loadPersistentAiDirectionForBook(book, storage),
    temporary: createEmptyTemporaryAiDirection(),
  };
}

export function savePersistedAiDirectionForBook(
  bookId: string | undefined,
  config: AiDirectionConfig,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  const sanitized = sanitizeAiDirectionConfig(config);
  savePersistentAiDirectionForBook(bookId, sanitized.persistent, storage);
}

/**
 * Computes the sanitized BookRecord.aiDirection value to persist in IndexedDB,
 * Workspace Backup, Book Export/Import, and Cloud Sync.
 * Stores ONLY the persistent state and NEVER persists temporary instructions.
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
        instructions: (persistent.instructions || []).map(cloneInstruction),
        schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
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
 * - Persistent state is ALWAYS preserved untouched.
 * - Temporary one-turn presets clear after commit.
 * - Structured temporary instructions decrement their `remainingTurns` by 1 and clear once expired (0 turns or past `expiresAt`).
 * - Multi-turn temporary instructions with turns remaining stay active cleanly.
 * - If a generation fails, DO NOT call this function so nothing is lost or decremented.
 */
export function resolveNextAiDirectionAfterCommit(
  currentConfig: AiDirectionConfig,
  submittedConfig?: AiDirectionConfig | null,
  now: number = Date.now()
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
  if (!hasActiveTemporaryAiDirection(submitted, now)) {
    return {
      persistent: preservedPersistent,
      temporary: cloneTemporaryAiDirection(current.temporary),
    };
  }

  const submittedTempIds = new Set(
    (submitted.temporary.instructions || [])
      .filter((inst) => isTemporaryInstructionLive(inst, now))
      .map((inst) => inst.id)
  );

  const nextTempInstructions: AiDirectionInstruction[] = [];
  for (const inst of current.temporary.instructions || []) {
    if (typeof inst.expiresAt === 'number' && inst.expiresAt > 0 && inst.expiresAt <= now) {
      continue;
    }
    if (submittedTempIds.has(inst.id)) {
      const prevRemaining =
        typeof inst.remainingTurns === 'number' ? inst.remainingTurns : inst.turnLimit ?? 1;
      const nextRemaining = prevRemaining - 1;
      if (nextRemaining > 0) {
        nextTempInstructions.push({
          ...cloneInstruction(inst),
          remainingTurns: nextRemaining,
          updatedAt: now,
        });
      }
      // If nextRemaining <= 0, instruction has expired and is removed
    } else if (inst.enabled && typeof inst.remainingTurns === 'number' && inst.remainingTurns <= 0) {
      continue;
    } else {
      // Untouched (e.g. disabled or newly added while request was in flight)
      nextTempInstructions.push(cloneInstruction(inst));
    }
  }

  const nextTempState: TemporaryAiDirectionState = {
    selectedPresetIds: [],
    customInstruction: syncLegacyCustomField(nextTempInstructions, LEGACY_TEMPORARY_INSTRUCTION_ID),
    instructions: nextTempInstructions.map((inst, idx) => ({ ...inst, order: idx })),
    schemaVersion: AI_DIRECTION_SCHEMA_VERSION,
    ...(nextTempInstructions.length > 0 ? { updatedAt: now } : {}),
  };

  return {
    persistent: preservedPersistent,
    temporary: nextTempState,
  };
}
