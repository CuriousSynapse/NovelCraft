import {
  BookCanonCodex,
  BookCanonConfig,
  CanonCollection,
  CanonContradictionItem,
  CanonEntityEntry,
  CanonFactAuditItem,
  CharacterAsset,
  CharacterDynamicStateRecord,
  CharacterFact,
  CharacterKnowledgeState,
  CodexCharacterNarrativeRole,
  CodexCharacterRecord,
  CodexGeneralFactRecord,
  CodexGeneralFactScope,
  CodexMigrationAuditRecord,
  CodexRecordProvenance,
  CodexRelationshipRecord,
  CodexTimelineEventRecord,
  CodexWorldLoreCategory,
  CodexWorldLoreRecord,
  ImportedStoryRecord,
  RelationshipDevelopmentMemory,
  SceneConfig,
  StoryMemoryState,
  StoryTurn,
} from '../types/vn';

const CODEX_SCHEMA_VERSION = 1;

const NON_CHARACTER_NAMES = new Set([
  '',
  'narrator',
  'narrative',
  'narration',
  'assistant',
  'system',
  'model',
  'user',
  'speaker',
  'unspecified',
  'unknown',
  'everyone',
  'everybody',
  'someone',
  'nobody',
  'player',
  'protagonist',
]);

export const CODEX_NARRATIVE_ROLES: Array<{ value: CodexCharacterNarrativeRole; label: string }> = [
  { value: 'protagonist', label: 'Protagonist' },
  { value: 'deuteragonist', label: 'Deuteragonist' },
  { value: 'antagonist', label: 'Antagonist' },
  { value: 'mentor', label: 'Mentor' },
  { value: 'ally', label: 'Ally' },
  { value: 'rival', label: 'Rival' },
  { value: 'supporting', label: 'Supporting' },
  { value: 'recurring', label: 'Recurring' },
  { value: 'minor', label: 'Minor' },
  { value: 'other', label: 'Other' },
];

export const CODEX_WORLD_LORE_CATEGORIES: Array<{ value: CodexWorldLoreCategory; label: string }> = [
  { value: 'world', label: 'World' },
  { value: 'setting', label: 'Setting' },
  { value: 'faction', label: 'Faction / Group' },
  { value: 'location', label: 'Location' },
  { value: 'magic_system', label: 'Magic / System' },
  { value: 'object', label: 'Object / Artifact' },
  { value: 'culture', label: 'Culture / Society' },
  { value: 'rule', label: 'World Rule' },
  { value: 'other', label: 'Other' },
];

export const CODEX_GENERAL_FACT_SCOPES: Array<{ value: CodexGeneralFactScope; label: string }> = [
  { value: 'world', label: 'World' },
  { value: 'character', label: 'Character' },
  { value: 'relationship', label: 'Relationship' },
  { value: 'plot', label: 'Plot / Premise' },
  { value: 'rule', label: 'Continuity Rule' },
];

export const COMMON_RELATIONSHIP_TYPE_SUGGESTIONS: string[] = [
  'Sibling',
  'Parent / Child',
  'Family',
  'Best Friend',
  'Friend',
  'Confidant',
  'Mentor / Protégé',
  'Ally',
  'Reluctant Ally',
  'Rival',
  'Academic Rival',
  'Enemy',
  'Romantic Interest',
  'Unrequited Crush',
  'Partner / Spouse',
  'Ex-Partner',
  'Classmate',
  'Housemate',
  'Colleague',
  'Superior / Subordinate',
  'Protector',
  'Strangers',
  'Acquaintance',
];

function normalizeKey(value: string | undefined | null): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createStableId(prefix: string, seedText?: string): string {
  const slug = (seedText || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  const rand = Math.random().toString(36).slice(2, 7);
  const ts = Date.now().toString(36);
  return slug ? `${prefix}_${slug}_${ts}_${rand}` : `${prefix}_${ts}_${rand}`;
}

function cleanStringList(items?: string[] | null): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function cleanStringMap(map?: Record<string, string> | null): Record<string, string> {
  if (!map || typeof map !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    const ck = (k || '').trim();
    const cv = typeof v === 'string' ? v.trim() : '';
    if (ck && cv) {
      out[ck] = cv;
    }
  }
  return out;
}

function mapRoleToCodexRole(rawRole?: string): CodexCharacterNarrativeRole {
  const lower = (rawRole || '').toLowerCase().trim();
  if (!lower) return 'supporting';
  if (lower.includes('protagonist') || lower === 'player' || lower === 'mc') return 'protagonist';
  if (lower.includes('deuteragonist') || lower.includes('co-lead')) return 'deuteragonist';
  if (lower.includes('antagonist') || lower.includes('villain')) return 'antagonist';
  if (lower.includes('mentor') || lower.includes('professor') || lower.includes('teacher') || lower.includes('headmaster')) {
    return 'mentor';
  }
  if (lower.includes('rival')) return 'rival';
  if (lower.includes('ally') || lower.includes('friend') || lower.includes('companion')) return 'ally';
  if (lower.includes('recurring')) return 'recurring';
  if (lower.includes('minor') || lower.includes('background')) return 'minor';
  if (lower.includes('support')) return 'supporting';
  return 'supporting';
}

export function createEmptyBookCanonCodex(now: number = Date.now()): BookCanonCodex {
  return {
    version: CODEX_SCHEMA_VERSION,
    characters: [],
    relationships: [],
    worldLore: [],
    timelineEvents: [],
    generalFacts: [],
    migrationHistory: [],
    updatedAt: now,
  };
}

export function ensureBookCanonCodex(codex?: BookCanonCodex | null): BookCanonCodex {
  if (!codex) return createEmptyBookCanonCodex();
  return {
    version: codex.version || CODEX_SCHEMA_VERSION,
    characters: Array.isArray(codex.characters) ? codex.characters : [],
    relationships: Array.isArray(codex.relationships) ? codex.relationships : [],
    worldLore: Array.isArray(codex.worldLore) ? codex.worldLore : [],
    timelineEvents: Array.isArray(codex.timelineEvents) ? codex.timelineEvents : [],
    generalFacts: Array.isArray(codex.generalFacts) ? codex.generalFacts : [],
    migrationHistory: Array.isArray(codex.migrationHistory) ? codex.migrationHistory : [],
    updatedAt: codex.updatedAt || Date.now(),
  };
}

export function hasCodexContent(codex?: BookCanonCodex | null): boolean {
  if (!codex) return false;
  return (
    (codex.characters?.length || 0) > 0 ||
    (codex.relationships?.length || 0) > 0 ||
    (codex.worldLore?.length || 0) > 0 ||
    (codex.timelineEvents?.length || 0) > 0 ||
    (codex.generalFacts?.length || 0) > 0
  );
}

export function cloneBookCanonCodex(codex?: BookCanonCodex | null): BookCanonCodex | undefined {
  if (!codex) return undefined;
  return JSON.parse(JSON.stringify(ensureBookCanonCodex(codex))) as BookCanonCodex;
}

/**
 * Remaps linked CharacterAsset IDs when duplicating, importing, or merging a book across workspaces
 * while preserving all internal Codex character/relationship/lore/timeline/fact IDs cleanly.
 */
export function remapBookCanonCodex(
  codex: BookCanonCodex | undefined,
  charIdMap?: Record<string, string> | Map<string, string>
): BookCanonCodex | undefined {
  if (!codex) return undefined;
  const cloned = cloneBookCanonCodex(codex)!;
  if (!charIdMap) return cloned;
  const resolveCharId = (oldId: string): string => {
    if (charIdMap instanceof Map) {
      return charIdMap.get(oldId) || oldId;
    }
    return charIdMap[oldId] || oldId;
  };
  cloned.characters = cloned.characters.map((ch) => ({
    ...ch,
    ...(ch.linkedAssetId ? { linkedAssetId: resolveCharId(ch.linkedAssetId) } : {}),
  }));
  return cloned;
}

// =========================================================================
// CRUD Operations with Referential Integrity
// =========================================================================

export type CodexCharacterInput = Omit<
  CodexCharacterRecord,
  'id' | 'createdAt' | 'updatedAt'
> & {
  id?: string;
  createdAt?: number;
};

export function upsertCodexCharacter(
  codex: BookCanonCodex | undefined | null,
  input: CodexCharacterInput,
  now: number = Date.now()
): { codex: BookCanonCodex; character: CodexCharacterRecord } {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  const name = (input.name || '').trim();
  if (!name) {
    throw new Error('Character name is required.');
  }

  const existingIdx = input.id
    ? base.characters.findIndex((c) => c.id === input.id)
    : -1;
  const existing = existingIdx >= 0 ? base.characters[existingIdx] : undefined;

  const record: CodexCharacterRecord = {
    id: existing?.id || input.id || createStableId('codex_char', name),
    name,
    aliases: cleanStringList(input.aliases),
    ...(input.linkedAssetId?.trim() ? { linkedAssetId: input.linkedAssetId.trim() } : {}),
    ...(input.age?.trim() ? { age: input.age.trim() } : {}),
    ...(input.demographicDetails?.trim() ? { demographicDetails: input.demographicDetails.trim() } : {}),
    narrativeRole: input.narrativeRole || 'supporting',
    affiliations: cleanStringList(input.affiliations),
    ...(input.backgroundHistory?.trim() ? { backgroundHistory: input.backgroundHistory.trim() } : {}),
    ...(input.corePersonality?.trim() ? { corePersonality: input.corePersonality.trim() } : {}),
    ...(input.valuesAndBeliefs?.trim() ? { valuesAndBeliefs: input.valuesAndBeliefs.trim() } : {}),
    ...(input.motivationsAndAmbitions?.trim()
      ? { motivationsAndAmbitions: input.motivationsAndAmbitions.trim() }
      : {}),
    strengths: cleanStringList(input.strengths),
    weaknesses: cleanStringList(input.weaknesses),
    fearsAndInsecurities: cleanStringList(input.fearsAndInsecurities),
    ...(input.speechPatternsAndVocabulary?.trim()
      ? { speechPatternsAndVocabulary: input.speechPatternsAndVocabulary.trim() }
      : {}),
    ...(input.behaviouralTendencies?.trim()
      ? { behaviouralTendencies: input.behaviouralTendencies.trim() }
      : {}),
    boundariesAndConstraints: cleanStringList(input.boundariesAndConstraints),
    customAttributes: cleanStringMap(input.customAttributes),
    tags: cleanStringList(input.tags),
    ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    provenance: input.provenance || existing?.provenance || 'manual',
    createdAt: existing?.createdAt || input.createdAt || now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    base.characters[existingIdx] = record;
  } else {
    base.characters.push(record);
  }
  base.updatedAt = now;

  return { codex: base, character: record };
}

export interface CharacterDeletionImpact {
  characterId: string;
  characterName: string;
  affectedRelationshipIds: string[];
  affectedWorldLoreCount: number;
  affectedTimelineEventCount: number;
  affectedGeneralFactCount: number;
}

export function getCharacterDeletionImpact(
  codex: BookCanonCodex | undefined | null,
  characterId: string
): CharacterDeletionImpact {
  const safe = ensureBookCanonCodex(codex);
  const target = safe.characters.find((c) => c.id === characterId);
  const affectedRelationshipIds = safe.relationships
    .filter((r) => r.characterAId === characterId || r.characterBId === characterId)
    .map((r) => r.id);
  const relSet = new Set(affectedRelationshipIds);
  const affectedWorldLoreCount = safe.worldLore.filter((w) =>
    (w.relatedCharacterIds || []).includes(characterId)
  ).length;
  const affectedTimelineEventCount = safe.timelineEvents.filter((t) =>
    (t.participantCharacterIds || []).includes(characterId)
  ).length;
  const affectedGeneralFactCount = safe.generalFacts.filter(
    (f) =>
      (f.relatedCharacterIds || []).includes(characterId) ||
      (f.relatedRelationshipIds || []).some((rid) => relSet.has(rid))
  ).length;

  return {
    characterId,
    characterName: target?.name || characterId,
    affectedRelationshipIds,
    affectedWorldLoreCount,
    affectedTimelineEventCount,
    affectedGeneralFactCount,
  };
}

/**
 * Deletes a character safely from the Codex, removing relationships referencing them
 * and stripping dangling character/relationship IDs from World & Lore, Timeline, and General Facts.
 */
export function deleteCodexCharacter(
  codex: BookCanonCodex | undefined | null,
  characterId: string,
  now: number = Date.now()
): { codex: BookCanonCodex; impact: CharacterDeletionImpact } {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  const impact = getCharacterDeletionImpact(base, characterId);
  const removedRelSet = new Set(impact.affectedRelationshipIds);

  base.characters = base.characters.filter((c) => c.id !== characterId);
  base.relationships = base.relationships.filter((r) => !removedRelSet.has(r.id));
  base.worldLore = base.worldLore.map((w) => ({
    ...w,
    relatedCharacterIds: (w.relatedCharacterIds || []).filter((id) => id !== characterId),
  }));
  base.timelineEvents = base.timelineEvents.map((t) => ({
    ...t,
    participantCharacterIds: (t.participantCharacterIds || []).filter((id) => id !== characterId),
  }));
  base.generalFacts = base.generalFacts.map((f) => ({
    ...f,
    relatedCharacterIds: (f.relatedCharacterIds || []).filter((id) => id !== characterId),
    relatedRelationshipIds: (f.relatedRelationshipIds || []).filter((id) => !removedRelSet.has(id)),
  }));
  base.updatedAt = now;

  return { codex: base, impact };
}

export type CodexRelationshipInput = Omit<
  CodexRelationshipRecord,
  'id' | 'createdAt' | 'updatedAt'
> & {
  id?: string;
  createdAt?: number;
};

export function upsertCodexRelationship(
  codex: BookCanonCodex | undefined | null,
  input: CodexRelationshipInput,
  now: number = Date.now()
): { codex: BookCanonCodex; relationship: CodexRelationshipRecord } {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  const charA = base.characters.find((c) => c.id === input.characterAId);
  const charB = base.characters.find((c) => c.id === input.characterBId);
  if (!charA || !charB) {
    throw new Error('Both Character A and Character B must exist in the Character Registry.');
  }
  if (charA.id === charB.id) {
    throw new Error('A relationship must connect two distinct characters.');
  }

  const existingIdx = input.id
    ? base.relationships.findIndex((r) => r.id === input.id)
    : -1;
  const existing = existingIdx >= 0 ? base.relationships[existingIdx] : undefined;

  const types = cleanStringList(input.relationshipTypes);
  const record: CodexRelationshipRecord = {
    id: existing?.id || input.id || createStableId('codex_rel', `${charA.name}_${charB.name}`),
    characterAId: charA.id,
    characterBId: charB.id,
    relationshipTypes: types.length > 0 ? types : ['Acquaintance'],
    description: (input.description || '').trim(),
    ...(input.perspectiveAtoB?.trim() ? { perspectiveAtoB: input.perspectiveAtoB.trim() } : {}),
    ...(input.perspectiveBtoA?.trim() ? { perspectiveBtoA: input.perspectiveBtoA.trim() } : {}),
    ...(input.sharedHistory?.trim() ? { sharedHistory: input.sharedHistory.trim() } : {}),
    ...(input.establishedDynamics?.trim()
      ? { establishedDynamics: input.establishedDynamics.trim() }
      : {}),
    ...(input.boundariesAndTensions?.trim()
      ? { boundariesAndTensions: input.boundariesAndTensions.trim() }
      : {}),
    tags: cleanStringList(input.tags),
    ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    provenance: input.provenance || existing?.provenance || 'manual',
    createdAt: existing?.createdAt || input.createdAt || now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    base.relationships[existingIdx] = record;
  } else {
    base.relationships.push(record);
  }
  base.updatedAt = now;

  return { codex: base, relationship: record };
}

export function deleteCodexRelationship(
  codex: BookCanonCodex | undefined | null,
  relationshipId: string,
  now: number = Date.now()
): BookCanonCodex {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  base.relationships = base.relationships.filter((r) => r.id !== relationshipId);
  base.generalFacts = base.generalFacts.map((f) => ({
    ...f,
    relatedRelationshipIds: (f.relatedRelationshipIds || []).filter((id) => id !== relationshipId),
  }));
  base.updatedAt = now;
  return base;
}

export type CodexWorldLoreInput = Omit<CodexWorldLoreRecord, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string;
  createdAt?: number;
};

export function upsertCodexWorldLore(
  codex: BookCanonCodex | undefined | null,
  input: CodexWorldLoreInput,
  now: number = Date.now()
): { codex: BookCanonCodex; entry: CodexWorldLoreRecord } {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  const title = (input.title || '').trim();
  if (!title) throw new Error('World & Lore entry title is required.');
  const validCharIds = new Set(base.characters.map((c) => c.id));
  const existingIdx = input.id ? base.worldLore.findIndex((w) => w.id === input.id) : -1;
  const existing = existingIdx >= 0 ? base.worldLore[existingIdx] : undefined;

  const entry: CodexWorldLoreRecord = {
    id: existing?.id || input.id || createStableId('codex_lore', title),
    title,
    category: input.category || 'world',
    summary: (input.summary || '').trim(),
    ...(input.details?.trim() ? { details: input.details.trim() } : {}),
    relatedCharacterIds: Array.from(
      new Set((input.relatedCharacterIds || []).filter((id) => validCharIds.has(id)))
    ),
    customAttributes: cleanStringMap(input.customAttributes),
    tags: cleanStringList(input.tags),
    provenance: input.provenance || existing?.provenance || 'manual',
    createdAt: existing?.createdAt || input.createdAt || now,
    updatedAt: now,
  };

  if (existingIdx >= 0) base.worldLore[existingIdx] = entry;
  else base.worldLore.push(entry);
  base.updatedAt = now;
  return { codex: base, entry };
}

export function deleteCodexWorldLore(
  codex: BookCanonCodex | undefined | null,
  id: string,
  now: number = Date.now()
): BookCanonCodex {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  base.worldLore = base.worldLore.filter((w) => w.id !== id);
  base.updatedAt = now;
  return base;
}

export type CodexTimelineEventInput = Omit<
  CodexTimelineEventRecord,
  'id' | 'createdAt' | 'updatedAt'
> & {
  id?: string;
  createdAt?: number;
};

export function upsertCodexTimelineEvent(
  codex: BookCanonCodex | undefined | null,
  input: CodexTimelineEventInput,
  now: number = Date.now()
): { codex: BookCanonCodex; event: CodexTimelineEventRecord } {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  const title = (input.title || '').trim();
  if (!title) throw new Error('Timeline event title is required.');
  const validCharIds = new Set(base.characters.map((c) => c.id));
  const existingIdx = input.id ? base.timelineEvents.findIndex((t) => t.id === input.id) : -1;
  const existing = existingIdx >= 0 ? base.timelineEvents[existingIdx] : undefined;

  const event: CodexTimelineEventRecord = {
    id: existing?.id || input.id || createStableId('codex_evt', title),
    title,
    ...(input.eraOrDate?.trim() ? { eraOrDate: input.eraOrDate.trim() } : {}),
    ...(typeof input.chronologicalOrder === 'number' && Number.isFinite(input.chronologicalOrder)
      ? { chronologicalOrder: input.chronologicalOrder }
      : {}),
    summary: (input.summary || '').trim(),
    ...(input.details?.trim() ? { details: input.details.trim() } : {}),
    participantCharacterIds: Array.from(
      new Set((input.participantCharacterIds || []).filter((id) => validCharIds.has(id)))
    ),
    ...(input.locationName?.trim() ? { locationName: input.locationName.trim() } : {}),
    ...(input.consequences?.trim() ? { consequences: input.consequences.trim() } : {}),
    tags: cleanStringList(input.tags),
    provenance: input.provenance || existing?.provenance || 'manual',
    createdAt: existing?.createdAt || input.createdAt || now,
    updatedAt: now,
  };

  if (existingIdx >= 0) base.timelineEvents[existingIdx] = event;
  else base.timelineEvents.push(event);
  base.updatedAt = now;
  return { codex: base, event };
}

export function deleteCodexTimelineEvent(
  codex: BookCanonCodex | undefined | null,
  id: string,
  now: number = Date.now()
): BookCanonCodex {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  base.timelineEvents = base.timelineEvents.filter((t) => t.id !== id);
  base.updatedAt = now;
  return base;
}

export type CodexGeneralFactInput = Omit<
  CodexGeneralFactRecord,
  'id' | 'createdAt' | 'updatedAt'
> & {
  id?: string;
  createdAt?: number;
};

export function upsertCodexGeneralFact(
  codex: BookCanonCodex | undefined | null,
  input: CodexGeneralFactInput,
  now: number = Date.now()
): { codex: BookCanonCodex; fact: CodexGeneralFactRecord } {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  const statement = (input.statement || '').trim();
  if (!statement) throw new Error('Canon fact statement is required.');
  const validCharIds = new Set(base.characters.map((c) => c.id));
  const validRelIds = new Set(base.relationships.map((r) => r.id));
  const existingIdx = input.id ? base.generalFacts.findIndex((f) => f.id === input.id) : -1;
  const existing = existingIdx >= 0 ? base.generalFacts[existingIdx] : undefined;

  const fact: CodexGeneralFactRecord = {
    id: existing?.id || input.id || createStableId('codex_fact', statement),
    statement,
    scope: input.scope || 'world',
    priority: input.priority || 'authoritative',
    relatedCharacterIds: Array.from(
      new Set((input.relatedCharacterIds || []).filter((id) => validCharIds.has(id)))
    ),
    relatedRelationshipIds: Array.from(
      new Set((input.relatedRelationshipIds || []).filter((id) => validRelIds.has(id)))
    ),
    ...(input.sourceLabel?.trim() ? { sourceLabel: input.sourceLabel.trim() } : {}),
    tags: cleanStringList(input.tags),
    provenance: input.provenance || existing?.provenance || 'manual',
    createdAt: existing?.createdAt || input.createdAt || now,
    updatedAt: now,
  };

  if (existingIdx >= 0) base.generalFacts[existingIdx] = fact;
  else base.generalFacts.push(fact);
  base.updatedAt = now;
  return { codex: base, fact };
}

export function deleteCodexGeneralFact(
  codex: BookCanonCodex | undefined | null,
  id: string,
  now: number = Date.now()
): BookCanonCodex {
  const base = cloneBookCanonCodex(codex) || createEmptyBookCanonCodex(now);
  base.generalFacts = base.generalFacts.filter((f) => f.id !== id);
  base.updatedAt = now;
  return base;
}

// =========================================================================
// Lookup, Search, Filtering & Cross-Navigation Helpers
// =========================================================================

export function findCodexCharacterByNameOrAlias(
  codex: BookCanonCodex | undefined | null,
  rawName: string | undefined | null
): CodexCharacterRecord | undefined {
  const safe = ensureBookCanonCodex(codex);
  const norm = normalizeKey(rawName);
  if (!norm) return undefined;

  // 1. Exact canonical name match
  const exact = safe.characters.find((c) => normalizeKey(c.name) === norm);
  if (exact) return exact;

  // 2. Exact alias match
  const aliasMatch = safe.characters.find((c) =>
    (c.aliases || []).some((a) => normalizeKey(a) === norm)
  );
  if (aliasMatch) return aliasMatch;

  // 3. Unique single-token first-name match (min 3 chars)
  if (!norm.includes(' ') && norm.length >= 3) {
    const tokenMatches = safe.characters.filter((c) => {
      const nameParts = normalizeKey(c.name).split(' ');
      const aliasParts = (c.aliases || []).flatMap((a) => normalizeKey(a).split(' '));
      return nameParts.includes(norm) || aliasParts.includes(norm);
    });
    if (tokenMatches.length === 1) return tokenMatches[0];
  }

  return undefined;
}

export interface CharacterRelationshipConnectionView {
  relationship: CodexRelationshipRecord;
  otherCharacter: CodexCharacterRecord;
  isCharacterA: boolean;
  perspectiveFromThis?: string;
  perspectiveFromOther?: string;
}

export function getRelationshipsForCharacter(
  codex: BookCanonCodex | undefined | null,
  characterId: string
): CharacterRelationshipConnectionView[] {
  const safe = ensureBookCanonCodex(codex);
  const charById = new Map(safe.characters.map((c) => [c.id, c]));
  const out: CharacterRelationshipConnectionView[] = [];

  for (const rel of safe.relationships) {
    if (rel.characterAId === characterId) {
      const other = charById.get(rel.characterBId);
      if (!other) continue;
      out.push({
        relationship: rel,
        otherCharacter: other,
        isCharacterA: true,
        perspectiveFromThis: rel.perspectiveAtoB,
        perspectiveFromOther: rel.perspectiveBtoA,
      });
    } else if (rel.characterBId === characterId) {
      const other = charById.get(rel.characterAId);
      if (!other) continue;
      out.push({
        relationship: rel,
        otherCharacter: other,
        isCharacterA: false,
        perspectiveFromThis: rel.perspectiveBtoA,
        perspectiveFromOther: rel.perspectiveAtoB,
      });
    }
  }
  return out;
}

export function filterCodexCharacters(
  codex: BookCanonCodex | undefined | null,
  filters: {
    query?: string;
    role?: CodexCharacterNarrativeRole | 'all';
    affiliation?: string;
    tag?: string;
  }
): CodexCharacterRecord[] {
  const safe = ensureBookCanonCodex(codex);
  const q = (filters.query || '').trim().toLowerCase();
  const aff = (filters.affiliation || '').trim().toLowerCase();
  const tag = (filters.tag || '').trim().toLowerCase();

  return safe.characters.filter((c) => {
    if (filters.role && filters.role !== 'all' && c.narrativeRole !== filters.role) {
      return false;
    }
    if (aff && aff !== 'all' && !(c.affiliations || []).some((a) => a.toLowerCase() === aff)) {
      return false;
    }
    if (tag && tag !== 'all' && !(c.tags || []).some((t) => t.toLowerCase() === tag)) {
      return false;
    }
    if (q) {
      const haystack = [
        c.name,
        ...(c.aliases || []),
        c.narrativeRole,
        ...(c.affiliations || []),
        c.backgroundHistory || '',
        c.corePersonality || '',
        c.valuesAndBeliefs || '',
        c.motivationsAndAmbitions || '',
        ...(c.tags || []),
        ...Object.entries(c.customAttributes || {}).flat(),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function filterCodexRelationships(
  codex: BookCanonCodex | undefined | null,
  filters: {
    query?: string;
    relationshipType?: string;
    characterId?: string;
    tag?: string;
  }
): CodexRelationshipRecord[] {
  const safe = ensureBookCanonCodex(codex);
  const charById = new Map(safe.characters.map((c) => [c.id, c]));
  const q = (filters.query || '').trim().toLowerCase();
  const relType = (filters.relationshipType || '').trim().toLowerCase();
  const tag = (filters.tag || '').trim().toLowerCase();

  return safe.relationships.filter((rel) => {
    if (
      filters.characterId &&
      filters.characterId !== 'all' &&
      rel.characterAId !== filters.characterId &&
      rel.characterBId !== filters.characterId
    ) {
      return false;
    }
    if (
      relType &&
      relType !== 'all' &&
      !(rel.relationshipTypes || []).some((t) => t.toLowerCase() === relType)
    ) {
      return false;
    }
    if (tag && tag !== 'all' && !(rel.tags || []).some((t) => t.toLowerCase() === tag)) {
      return false;
    }
    if (q) {
      const charA = charById.get(rel.characterAId);
      const charB = charById.get(rel.characterBId);
      const haystack = [
        charA?.name || '',
        ...(charA?.aliases || []),
        charB?.name || '',
        ...(charB?.aliases || []),
        ...(rel.relationshipTypes || []),
        rel.description || '',
        rel.perspectiveAtoB || '',
        rel.perspectiveBtoA || '',
        rel.sharedHistory || '',
        rel.establishedDynamics || '',
        rel.boundariesAndTensions || '',
        ...(rel.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function getCodexFacets(codex: BookCanonCodex | undefined | null): {
  affiliations: string[];
  characterTags: string[];
  relationshipTypes: string[];
  relationshipTags: string[];
} {
  const safe = ensureBookCanonCodex(codex);
  const affiliations = new Set<string>();
  const characterTags = new Set<string>();
  const relationshipTypes = new Set<string>();
  const relationshipTags = new Set<string>();

  for (const c of safe.characters) {
    for (const a of c.affiliations || []) affiliations.add(a);
    for (const t of c.tags || []) characterTags.add(t);
  }
  for (const r of safe.relationships) {
    for (const t of r.relationshipTypes || []) relationshipTypes.add(t);
    for (const t of r.tags || []) relationshipTags.add(t);
  }

  return {
    affiliations: Array.from(affiliations).sort((a, b) => a.localeCompare(b)),
    characterTags: Array.from(characterTags).sort((a, b) => a.localeCompare(b)),
    relationshipTypes: Array.from(relationshipTypes).sort((a, b) => a.localeCompare(b)),
    relationshipTags: Array.from(relationshipTags).sort((a, b) => a.localeCompare(b)),
  };
}

// =========================================================================
// Canon vs Dynamic StoryMemoryState Linkage (Zero Static Duplication)
// =========================================================================

/**
 * Non-destructively attaches stable `canonCharacterId` and `canonRelationshipId` references
 * onto existing `StoryMemoryState` entries so dynamic memory references Canon rather than duplicating it.
 */
export function linkStoryMemoryToCodex(
  storyMemory: StoryMemoryState | undefined | null,
  codex: BookCanonCodex | undefined | null
): { nextMemory: StoryMemoryState | null; linkedCount: number } {
  if (!storyMemory) return { nextMemory: null, linkedCount: 0 };
  const safeCodex = ensureBookCanonCodex(codex);
  if (safeCodex.characters.length === 0) {
    return { nextMemory: storyMemory, linkedCount: 0 };
  }

  const nextMemory: StoryMemoryState = JSON.parse(JSON.stringify(storyMemory)) as StoryMemoryState;
  let linkedCount = 0;

  // 1. Link CharacterKnowledgeState entries -> canonCharacterId
  for (const ck of Object.values(nextMemory.characterKnowledge || {})) {
    if (ck.canonCharacterId) {
      const stillValid = safeCodex.characters.some((c) => c.id === ck.canonCharacterId);
      if (stillValid) continue;
    }
    const matched =
      (ck.characterId
        ? safeCodex.characters.find((c) => c.linkedAssetId === ck.characterId)
        : undefined) || findCodexCharacterByNameOrAlias(safeCodex, ck.characterName);
    if (matched && ck.canonCharacterId !== matched.id) {
      ck.canonCharacterId = matched.id;
      linkedCount++;
    }
  }

  // 2. Link RelationshipDevelopmentMemory entries -> characterAId, characterBId, canonRelationshipId
  for (const relMem of nextMemory.relationships || []) {
    const [pA, pB] = relMem.participants || [];
    const charA = pA ? findCodexCharacterByNameOrAlias(safeCodex, pA) : undefined;
    const charB = pB ? findCodexCharacterByNameOrAlias(safeCodex, pB) : undefined;
    let changed = false;
    if (charA && relMem.characterAId !== charA.id) {
      relMem.characterAId = charA.id;
      changed = true;
    }
    if (charB && relMem.characterBId !== charB.id) {
      relMem.characterBId = charB.id;
      changed = true;
    }
    if (charA && charB) {
      const matchedCodexRel = safeCodex.relationships.find(
        (r) =>
          (r.characterAId === charA.id && r.characterBId === charB.id) ||
          (r.characterAId === charB.id && r.characterBId === charA.id)
      );
      if (matchedCodexRel && relMem.canonRelationshipId !== matchedCodexRel.id) {
        relMem.canonRelationshipId = matchedCodexRel.id;
        changed = true;
      }
    }
    if (changed) linkedCount++;
  }

  return { nextMemory, linkedCount };
}

export interface CharacterDynamicOverlay {
  dynamicState?: CharacterDynamicStateRecord;
  knowledgeState?: CharacterKnowledgeState;
  recentRelationshipDevelopments: RelationshipDevelopmentMemory[];
}

export function getDynamicOverlayForCodexCharacter(
  character: CodexCharacterRecord,
  storyMemory?: StoryMemoryState | null
): CharacterDynamicOverlay {
  if (!storyMemory) {
    return { recentRelationshipDevelopments: [] };
  }
  const dynamicState = storyMemory.characterDynamicStates?.[character.id];
  const charNormNames = new Set(
    [character.name, ...(character.aliases || [])].map((n) => normalizeKey(n)).filter(Boolean)
  );

  const knowledgeState = Object.values(storyMemory.characterKnowledge || {}).find((ck) => {
    if (ck.canonCharacterId && ck.canonCharacterId === character.id) return true;
    if (character.linkedAssetId && ck.characterId && ck.characterId === character.linkedAssetId) {
      return true;
    }
    return charNormNames.has(normalizeKey(ck.characterName));
  });

  const recentRelationshipDevelopments = (storyMemory.relationships || []).filter((r) => {
    if (r.characterAId === character.id || r.characterBId === character.id) return true;
    return (r.participants || []).some((p) => charNormNames.has(normalizeKey(p)));
  });

  return {
    dynamicState,
    knowledgeState,
    recentRelationshipDevelopments: recentRelationshipDevelopments.slice(-6),
  };
}

// =========================================================================
// Non-Destructive Idempotent Data Migration
// =========================================================================

function findMatchingRelationship(
  relationships: CodexRelationshipRecord[],
  charAId: string,
  charBId: string
): CodexRelationshipRecord | undefined {
  return relationships.find(
    (r) =>
      (r.characterAId === charAId && r.characterBId === charBId) ||
      (r.characterAId === charBId && r.characterBId === charAId)
  );
}

function parseRelationshipStringTarget(
  rawLine: string,
  allCharacters: CodexCharacterRecord[],
  selfCharId: string
): { target: CodexCharacterRecord; relationText: string } | null {
  const clean = (rawLine || '').trim();
  if (!clean) return null;
  for (const candidate of allCharacters) {
    if (candidate.id === selfCharId) continue;
    const names = [candidate.name, ...(candidate.aliases || [])].filter((n) => n.trim().length >= 3);
    for (const n of names) {
      const rx = new RegExp(`\\b${escapeRegExp(n.trim())}\\b`, 'i');
      if (rx.test(clean)) {
        return { target: candidate, relationText: clean };
      }
    }
  }
  return null;
}

function inferRelationshipTypesFromText(text: string): string[] {
  const lower = (text || '').toLowerCase();
  const types: string[] = [];
  const rules: Array<[RegExp, string]> = [
    [/\b(?:brother|sister|sibling|twin)\b/, 'Sibling'],
    [/\b(?:mother|father|parent|son|daughter)\b/, 'Parent / Child'],
    [/\b(?:cousin|uncle|aunt|family|kin|relative)\b/, 'Family'],
    [/\b(?:best friend)\b/, 'Best Friend'],
    [/\b(?:friend|close friend)\b/, 'Friend'],
    [/\b(?:mentor|teacher|professor|headmaster|student|apprentice)\b/, 'Mentor / Protégé'],
    [/\b(?:reluctant ally)\b/, 'Reluctant Ally'],
    [/\b(?:ally|allies|alliance)\b/, 'Ally'],
    [/\b(?:rival|rivalry|competitor)\b/, 'Rival'],
    [/\b(?:enemy|enemies|nemesis|foe|hostile)\b/, 'Enemy'],
    [/\b(?:unrequited|one-sided|secretly loves|in love with|crush|infatuated)\b/, 'Unrequited Crush'],
    [/\b(?:romantic|romance|love|lover|dating|affection)\b/, 'Romantic Interest'],
    [/\b(?:spouse|husband|wife|fianc[eé]e?|partner)\b/, 'Partner / Spouse'],
    [/\b(?:housemate|slytherin|gryffindor|ravenclaw|hufflepuff)\b/, 'Housemate'],
    [/\b(?:classmate|fellow student|schoolmate)\b/, 'Classmate'],
    [/\b(?:stranger|never met)\b/, 'Strangers'],
  ];
  for (const [rx, label] of rules) {
    if (rx.test(lower) && !types.includes(label)) {
      types.push(label);
    }
  }
  return types.length > 0 ? types : ['Acquaintance'];
}

function mapCanonCategoryToLoreCategory(category: CanonEntityEntry['category']): CodexWorldLoreCategory {
  switch (category) {
    case 'house':
    case 'family':
      return 'faction';
    case 'location':
      return 'location';
    case 'object_spell':
      return 'object';
    default:
      return 'world';
  }
}

export interface CodexMigrationParams {
  existingCodex?: BookCanonCodex | null;
  characterAssets?: CharacterAsset[];
  activeStory?: ImportedStoryRecord | null;
  collection?: CanonCollection | null;
  storyMemory?: StoryMemoryState | null;
  includeUniverseCollection?: boolean;
  now?: number;
}

export interface CodexMigrationResult {
  codex: BookCanonCodex;
  nextStoryMemory: StoryMemoryState | null;
  audit: CodexMigrationAuditRecord;
  changed: boolean;
}

/**
 * Non-destructively and idempotently migrates existing book data (CharacterAssets,
 * Story Bible extractedCharacterProfiles, extractedContinuityRules, optional Universe CanonCollection,
 * and StoryMemoryState links) into the structured 5-section BookCanonCodex.
 * - NEVER deletes or overwrites existing user-entered Canon fields or legacy arrays.
 * - NEVER duplicates dynamic StoryMemoryState events into static Canon.
 */
export function migrateExistingDataIntoCodex(params: CodexMigrationParams): CodexMigrationResult {
  const now = params.now ?? Date.now();
  const base = cloneBookCanonCodex(params.existingCodex) || createEmptyBookCanonCodex(now);
  const sources: string[] = [];
  let addedCharacters = 0;
  let addedRelationships = 0;
  let addedWorldLore = 0;
  let addedTimelineEvents = 0;
  let addedGeneralFacts = 0;

  const findOrCreateCharacter = (seed: {
    name: string;
    aliases?: string[];
    linkedAssetId?: string;
    role?: string;
    affiliations?: string[];
    backgroundHistory?: string;
    corePersonality?: string;
    customAttributes?: Record<string, string>;
    tags?: string[];
    provenance: CodexRecordProvenance;
  }): CodexCharacterRecord | null => {
    const cleanName = (seed.name || '').trim();
    if (!cleanName || NON_CHARACTER_NAMES.has(cleanName.toLowerCase())) return null;

    const existing =
      (seed.linkedAssetId
        ? base.characters.find((c) => c.linkedAssetId === seed.linkedAssetId)
        : undefined) || findCodexCharacterByNameOrAlias(base, cleanName);

    if (existing) {
      // Non-destructive enrichment: only fill missing fields, never overwrite manual edits
      if (!existing.linkedAssetId && seed.linkedAssetId) {
        existing.linkedAssetId = seed.linkedAssetId;
      }
      if (seed.aliases?.length) {
        existing.aliases = cleanStringList([...existing.aliases, ...seed.aliases]).filter(
          (a) => normalizeKey(a) !== normalizeKey(existing.name)
        );
      }
      if (seed.affiliations?.length) {
        existing.affiliations = cleanStringList([...existing.affiliations, ...seed.affiliations]);
      }
      if (!existing.backgroundHistory && seed.backgroundHistory?.trim()) {
        existing.backgroundHistory = seed.backgroundHistory.trim();
      }
      if (!existing.corePersonality && seed.corePersonality?.trim()) {
        existing.corePersonality = seed.corePersonality.trim();
      }
      if (seed.customAttributes) {
        for (const [k, v] of Object.entries(seed.customAttributes)) {
          if (k.trim() && v.trim() && !existing.customAttributes[k.trim()]) {
            existing.customAttributes[k.trim()] = v.trim();
          }
        }
      }
      if (seed.tags?.length) {
        existing.tags = cleanStringList([...existing.tags, ...seed.tags]);
      }
      return existing;
    }

    const created: CodexCharacterRecord = {
      id: createStableId('codex_char', cleanName),
      name: cleanName,
      aliases: cleanStringList(seed.aliases).filter(
        (a) => normalizeKey(a) !== normalizeKey(cleanName)
      ),
      ...(seed.linkedAssetId ? { linkedAssetId: seed.linkedAssetId } : {}),
      narrativeRole: mapRoleToCodexRole(seed.role),
      affiliations: cleanStringList(seed.affiliations),
      ...(seed.backgroundHistory?.trim() ? { backgroundHistory: seed.backgroundHistory.trim() } : {}),
      ...(seed.corePersonality?.trim() ? { corePersonality: seed.corePersonality.trim() } : {}),
      strengths: [],
      weaknesses: [],
      fearsAndInsecurities: [],
      boundariesAndConstraints: [],
      customAttributes: cleanStringMap(seed.customAttributes),
      tags: cleanStringList(seed.tags),
      provenance: seed.provenance,
      createdAt: now,
      updatedAt: now,
    };
    base.characters.push(created);
    addedCharacters++;
    return created;
  };

  // 1. Migrate book-scoped CharacterAssets
  if (params.characterAssets && params.characterAssets.length > 0) {
    sources.push('Character Assets');
    for (const asset of params.characterAssets) {
      findOrCreateCharacter({
        name: asset.name,
        aliases: asset.aliases,
        linkedAssetId: asset.id,
        role: asset.role,
        backgroundHistory: asset.description,
        tags: asset.role ? [asset.role] : [],
        provenance: 'migrated_asset',
      });
    }
  }

  // 2. Migrate Story Bible extractedCharacterProfiles (CharacterFact[])
  const profiles: CharacterFact[] = params.activeStory?.extractedCharacterProfiles || [];
  if (profiles.length > 0) {
    sources.push('Story Bible Character Profiles');
    for (const prof of profiles) {
      const factsJoined = (prof.facts || []).map((f) => f.trim()).filter(Boolean).join(' ');
      const houseMatch = factsJoined.match(
        /\b(Slytherin|Gryffindor|Ravenclaw|Hufflepuff)\b/i
      );
      findOrCreateCharacter({
        name: prof.name,
        role: prof.role,
        corePersonality: prof.personality,
        backgroundHistory: factsJoined || undefined,
        affiliations: houseMatch ? [houseMatch[1]] : [],
        customAttributes: houseMatch ? { House: houseMatch[1] } : {},
        provenance: 'migrated_story_bible',
      });
    }

    // Second pass: migrate relationship strings from CharacterFact.relationships into CodexRelationshipRecord
    for (const prof of profiles) {
      const charA = findCodexCharacterByNameOrAlias(base, prof.name);
      if (!charA || !prof.relationships?.length) continue;
      for (const relLine of prof.relationships) {
        const parsed = parseRelationshipStringTarget(relLine, base.characters, charA.id);
        if (!parsed) continue;
        const existingRel = findMatchingRelationship(base.relationships, charA.id, parsed.target.id);
        if (existingRel) {
          if (existingRel.characterAId === charA.id && !existingRel.perspectiveAtoB) {
            existingRel.perspectiveAtoB = parsed.relationText;
          } else if (existingRel.characterBId === charA.id && !existingRel.perspectiveBtoA) {
            existingRel.perspectiveBtoA = parsed.relationText;
          }
          continue;
        }
        base.relationships.push({
          id: createStableId('codex_rel', `${charA.name}_${parsed.target.name}`),
          characterAId: charA.id,
          characterBId: parsed.target.id,
          relationshipTypes: inferRelationshipTypesFromText(parsed.relationText),
          description: parsed.relationText,
          perspectiveAtoB: parsed.relationText,
          tags: ['migrated'],
          provenance: 'migrated_story_bible',
          createdAt: now,
          updatedAt: now,
        });
        addedRelationships++;
      }
    }
  }

  // 3. Migrate Universe CanonCollection entries (optional, enabled by default when collection is linked)
  const shouldImportCollection =
    Boolean(params.collection) && (params.includeUniverseCollection ?? true);
  if (shouldImportCollection && params.collection) {
    sources.push(`Universe Canon (${params.collection.name})`);
    const charEntries = params.collection.entries.filter((e) => e.category === 'character');
    for (const entry of charEntries) {
      const affiliations: string[] = [];
      if (entry.attributes?.house) affiliations.push(entry.attributes.house);
      if (entry.attributes?.affiliation) affiliations.push(entry.attributes.affiliation);
      if (entry.attributes?.family) affiliations.push(entry.attributes.family);
      findOrCreateCharacter({
        name: entry.canonicalName,
        aliases: entry.aliases,
        affiliations,
        backgroundHistory: entry.description,
        corePersonality: entry.keyTraits?.join(', '),
        customAttributes: entry.attributes,
        tags: [params.collection.name],
        provenance: 'migrated_canon_collection',
      });
    }

    // Migrate structured entry.relationships between characters
    for (const entry of charEntries) {
      const charA = findCodexCharacterByNameOrAlias(base, entry.canonicalName);
      if (!charA || !entry.relationships?.length) continue;
      for (const rel of entry.relationships) {
        const charB = findCodexCharacterByNameOrAlias(base, rel.targetName);
        if (!charB || charB.id === charA.id) continue;
        const existingRel = findMatchingRelationship(base.relationships, charA.id, charB.id);
        if (existingRel) {
          if (existingRel.characterAId === charA.id && !existingRel.perspectiveAtoB) {
            existingRel.perspectiveAtoB = `${charA.name}'s canonical tie to ${charB.name}: ${rel.relation}`;
          } else if (existingRel.characterBId === charA.id && !existingRel.perspectiveBtoA) {
            existingRel.perspectiveBtoA = `${charA.name}'s canonical tie to ${charB.name}: ${rel.relation}`;
          }
          continue;
        }
        base.relationships.push({
          id: createStableId('codex_rel', `${charA.name}_${charB.name}`),
          characterAId: charA.id,
          characterBId: charB.id,
          relationshipTypes: inferRelationshipTypesFromText(rel.relation),
          description: `${charA.name} and ${charB.name}: ${rel.relation}.`,
          perspectiveAtoB: rel.relation,
          tags: [params.collection.name],
          provenance: 'migrated_canon_collection',
          createdAt: now,
          updatedAt: now,
        });
        addedRelationships++;
      }
    }

    // Migrate World & Lore entries
    const loreEntries = params.collection.entries.filter(
      (e) =>
        e.category === 'house' ||
        e.category === 'family' ||
        e.category === 'location' ||
        e.category === 'object_spell'
    );
    for (const entry of loreEntries) {
      const exists = base.worldLore.some(
        (w) => normalizeKey(w.title) === normalizeKey(entry.canonicalName)
      );
      if (exists) continue;
      const relatedIds = base.characters
        .filter((c) => {
          const corpus = `${entry.description} ${Object.values(entry.attributes || {}).join(' ')}`;
          return new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i').test(corpus);
        })
        .map((c) => c.id);
      base.worldLore.push({
        id: createStableId('codex_lore', entry.canonicalName),
        title: entry.canonicalName,
        category: mapCanonCategoryToLoreCategory(entry.category),
        summary: entry.description || entry.canonicalName,
        relatedCharacterIds: relatedIds,
        customAttributes: cleanStringMap(entry.attributes),
        tags: [params.collection.name, entry.category],
        provenance: 'migrated_canon_collection',
        createdAt: now,
        updatedAt: now,
      });
      addedWorldLore++;
    }

    // Migrate Timeline & Historical Events
    const timelineEntries = params.collection.entries.filter(
      (e) => e.category === 'historical_event' || e.category === 'timeline'
    );
    for (const entry of timelineEntries) {
      const exists = base.timelineEvents.some(
        (t) => normalizeKey(t.title) === normalizeKey(entry.canonicalName)
      );
      if (exists) continue;
      const participantIds = base.characters
        .filter((c) => new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i').test(entry.description || ''))
        .map((c) => c.id);
      base.timelineEvents.push({
        id: createStableId('codex_evt', entry.canonicalName),
        title: entry.canonicalName,
        ...(entry.timePeriod ? { eraOrDate: entry.timePeriod } : {}),
        summary: entry.description || entry.canonicalName,
        participantCharacterIds: participantIds,
        tags: [params.collection.name],
        provenance: 'migrated_canon_collection',
        createdAt: now,
        updatedAt: now,
      });
      addedTimelineEvents++;
    }
  }

  // 4. Migrate legacy extractedContinuityRules into General Canon Facts (non-destructively!)
  const continuityRules = params.activeStory?.extractedContinuityRules || [];
  if (continuityRules.length > 0) {
    sources.push('Book Continuity Rules');
    for (const rawRule of continuityRules) {
      const statement = (rawRule || '').trim();
      if (!statement) continue;
      const normStmt = normalizeKey(statement);
      const exists = base.generalFacts.some((f) => normalizeKey(f.statement) === normStmt);
      if (exists) continue;

      const matchedChars = base.characters.filter((c) =>
        [c.name, ...(c.aliases || [])].some(
          (n) => n.trim().length >= 3 && new RegExp(`\\b${escapeRegExp(n.trim())}\\b`, 'i').test(statement)
        )
      );
      const matchedCharIds = matchedChars.map((c) => c.id);
      const matchedRelIds = base.relationships
        .filter(
          (r) =>
            matchedCharIds.includes(r.characterAId) && matchedCharIds.includes(r.characterBId)
        )
        .map((r) => r.id);

      const scope: CodexGeneralFactScope =
        matchedRelIds.length > 0 || matchedCharIds.length >= 2
          ? 'relationship'
          : matchedCharIds.length === 1
          ? 'character'
          : 'rule';

      base.generalFacts.push({
        id: createStableId('codex_fact', statement),
        statement,
        scope,
        priority: 'authoritative',
        relatedCharacterIds: matchedCharIds,
        relatedRelationshipIds: matchedRelIds,
        sourceLabel: 'Migrated Book Canon Rule',
        tags: ['migrated'],
        provenance: 'migrated_continuity_rule',
        createdAt: now,
        updatedAt: now,
      });
      addedGeneralFacts++;
    }
  }

  // 5. Link StoryMemoryState references -> Codex IDs (without duplicating dynamic state into static Canon)
  const linkRes = linkStoryMemoryToCodex(params.storyMemory, base);
  if (linkRes.linkedCount > 0) {
    sources.push('Story Memory Links');
  }

  const audit: CodexMigrationAuditRecord = {
    migratedAt: now,
    sources,
    addedCharacters,
    addedRelationships,
    addedWorldLore,
    addedTimelineEvents,
    addedGeneralFacts,
    linkedMemoryRecords: linkRes.linkedCount,
  };

  const changed =
    addedCharacters > 0 ||
    addedRelationships > 0 ||
    addedWorldLore > 0 ||
    addedTimelineEvents > 0 ||
    addedGeneralFacts > 0 ||
    linkRes.linkedCount > 0;

  if (changed) {
    base.migrationHistory = [...(base.migrationHistory || []), audit].slice(-12);
    base.updatedAt = now;
  }

  return {
    codex: base,
    nextStoryMemory: linkRes.nextMemory,
    audit,
    changed,
  };
}

// =========================================================================
// Relevance-Aware AI Context Assembly (Zero Blind Dumping)
// =========================================================================

function scoreCharacterMention(
  char: CodexCharacterRecord,
  corpusLower: string
): number {
  if (!corpusLower) return 0;
  let score = 0;
  const fullNameLower = char.name.toLowerCase().trim();
  if (fullNameLower && new RegExp(`\\b${escapeRegExp(fullNameLower)}\\b`, 'i').test(corpusLower)) {
    score = Math.max(score, 100);
  }
  const firstToken = fullNameLower.split(/\s+/)[0];
  if (firstToken && firstToken.length >= 4 && !NON_CHARACTER_NAMES.has(firstToken)) {
    if (new RegExp(`\\b${escapeRegExp(firstToken)}\\b`, 'i').test(corpusLower)) {
      score = Math.max(score, 65);
    }
  }
  for (const alias of char.aliases || []) {
    const clean = alias.toLowerCase().trim();
    if (clean.length < 3) continue;
    if (new RegExp(`\\b${escapeRegExp(clean)}\\b`, 'i').test(corpusLower)) {
      score = Math.max(score, clean.includes(' ') ? 88 : 68);
    }
  }
  return score;
}

function formatCharacterCodexLine(
  char: CodexCharacterRecord,
  overlay: CharacterDynamicOverlay
): string {
  const parts: string[] = [];
  const headerTags = [
    char.narrativeRole,
    char.age ? `Age: ${char.age}` : '',
    char.demographicDetails || '',
    char.affiliations.length > 0 ? `Affiliations: ${char.affiliations.join(', ')}` : '',
  ].filter(Boolean);
  parts.push(`• ${char.name}${char.aliases.length > 0 ? ` (aka ${char.aliases.join(', ')})` : ''} [${headerTags.join(' · ')}]`);

  if (char.corePersonality) parts.push(`  - Core Personality: ${char.corePersonality}`);
  if (char.valuesAndBeliefs) parts.push(`  - Values & Beliefs: ${char.valuesAndBeliefs}`);
  if (char.motivationsAndAmbitions) parts.push(`  - Motivations: ${char.motivationsAndAmbitions}`);
  if (char.backgroundHistory) parts.push(`  - Established Background: ${char.backgroundHistory.slice(0, 360)}`);
  if (char.strengths.length > 0) parts.push(`  - Strengths: ${char.strengths.join(', ')}`);
  if (char.weaknesses.length > 0) parts.push(`  - Weaknesses: ${char.weaknesses.join(', ')}`);
  if (char.fearsAndInsecurities.length > 0) {
    parts.push(`  - Fears & Insecurities: ${char.fearsAndInsecurities.join(', ')}`);
  }
  if (char.speechPatternsAndVocabulary) {
    parts.push(`  - Speech Patterns & Vocabulary: ${char.speechPatternsAndVocabulary}`);
  }
  if (char.behaviouralTendencies) {
    parts.push(`  - Behavioural Tendencies: ${char.behaviouralTendencies}`);
  }
  if (char.boundariesAndConstraints.length > 0) {
    parts.push(`  - HARD CHARACTER BOUNDARIES/CONSTRAINTS: ${char.boundariesAndConstraints.join(' | ')}`);
  }
  const attrEntries = Object.entries(char.customAttributes || {});
  if (attrEntries.length > 0) {
    parts.push(`  - Key Attributes: ${attrEntries.map(([k, v]) => `${k}: ${v}`).join('; ')}`);
  }

  // Dynamic runtime state from StoryMemoryState (referenced, not duplicated into static Canon)
  const dynamicBits: string[] = [];
  if (overlay.dynamicState?.currentEmotionalState) {
    dynamicBits.push(`Current Mood/State: ${overlay.dynamicState.currentEmotionalState}`);
  }
  if (overlay.dynamicState?.psychologicalShift) {
    dynamicBits.push(`Recent Shift: ${overlay.dynamicState.psychologicalShift}`);
  }
  if (overlay.dynamicState?.activeGoals?.length) {
    dynamicBits.push(`Active Goals: ${overlay.dynamicState.activeGoals.join('; ')}`);
  }
  if (overlay.knowledgeState?.knownFacts?.length) {
    const recentKnown = overlay.knowledgeState.knownFacts
      .slice(-4)
      .map((kf) => kf.summary)
      .join(' | ');
    dynamicBits.push(`Known Facts: ${recentKnown}`);
  }
  if (overlay.knowledgeState?.unawareOf?.length) {
    dynamicBits.push(
      `UNAWARE OF (DO NOT LEAK): ${overlay.knowledgeState.unawareOf.slice(-4).join(' | ')}`
    );
  }
  if (overlay.knowledgeState?.obligations?.length) {
    dynamicBits.push(`Active Obligations: ${overlay.knowledgeState.obligations.slice(-3).join('; ')}`);
  }
  if (dynamicBits.length > 0) {
    parts.push(`  - [DYNAMIC STORY STATE]: ${dynamicBits.join(' || ')}`);
  }

  return parts.join('\n');
}

function formatRelationshipCodexLine(
  rel: CodexRelationshipRecord,
  charA: CodexCharacterRecord,
  charB: CodexCharacterRecord,
  dynamicDevs: RelationshipDevelopmentMemory[]
): string {
  const parts: string[] = [];
  parts.push(
    `• ${charA.name} ↔ ${charB.name} [Types: ${rel.relationshipTypes.join(', ')}]`
  );
  if (rel.description) {
    parts.push(`  - Established Canon Relationship: ${rel.description}`);
  }
  if (rel.perspectiveAtoB) {
    parts.push(`  - ${charA.name} → ${charB.name} Perspective (Asymmetric): ${rel.perspectiveAtoB}`);
  }
  if (rel.perspectiveBtoA) {
    parts.push(`  - ${charB.name} → ${charA.name} Perspective (Asymmetric): ${rel.perspectiveBtoA}`);
  }
  if (rel.sharedHistory) {
    parts.push(`  - Shared History: ${rel.sharedHistory}`);
  }
  if (rel.establishedDynamics) {
    parts.push(`  - Established Dynamics: ${rel.establishedDynamics}`);
  }
  if (rel.boundariesAndTensions) {
    parts.push(`  - Boundaries & Tensions: ${rel.boundariesAndTensions}`);
  }
  if (dynamicDevs.length > 0) {
    const recentStr = dynamicDevs
      .slice(-3)
      .map((d) => `${d.type}: ${d.summary}`)
      .join(' | ');
    parts.push(`  - [DYNAMIC STORY DEVELOPMENTS]: ${recentStr}`);
  }
  return parts.join('\n');
}

export interface CodexPromptRetrievalResult {
  promptSection: string;
  matchedCharacterIds: string[];
  matchedRelationshipIds: string[];
  matchedWorldLoreIds: string[];
  matchedTimelineEventIds: string[];
  matchedGeneralFactIds: string[];
  includedAudit: CanonFactAuditItem[];
  excludedAudit: CanonFactAuditItem[];
  summaryParts: string[];
}

/**
 * Relevance-aware retrieval from BookCanonCodex for AI prompt injection.
 * - Retrieves ONLY characters participating in the scene, referenced in playerAction,
 *   or mentioned in recent conversation (plus 1-hop relationship partners where directly relevant).
 * - Preserves asymmetric A→B and B→A perspectives explicitly.
 * - Merges dynamic StoryMemoryState overlays without duplicating static profiles.
 */
export function buildCodexPromptContext(params: {
  codex?: BookCanonCodex | null;
  currentScene?: SceneConfig | null;
  playerAction?: string;
  history?: Array<{ id?: string; speaker?: string; dialogue?: string; narration?: string }>;
  storyMemory?: StoryMemoryState | null;
  maxCharacters?: number;
  maxRelationships?: number;
  maxWorldLore?: number;
  maxTimelineEvents?: number;
  maxGeneralFacts?: number;
}): CodexPromptRetrievalResult {
  const safe = ensureBookCanonCodex(params.codex);
  if (!hasCodexContent(safe)) {
    return {
      promptSection: '',
      matchedCharacterIds: [],
      matchedRelationshipIds: [],
      matchedWorldLoreIds: [],
      matchedTimelineEventIds: [],
      matchedGeneralFactIds: [],
      includedAudit: [],
      excludedAudit: [],
      summaryParts: [],
    };
  }

  const maxCharacters = params.maxCharacters ?? 6;
  const maxRelationships = params.maxRelationships ?? 8;
  const maxWorldLore = params.maxWorldLore ?? 5;
  const maxTimelineEvents = params.maxTimelineEvents ?? 4;
  const maxGeneralFacts = params.maxGeneralFacts ?? 12;

  const sceneCharIds = new Set(
    (params.currentScene?.characters || [])
      .map((c) => c.characterId)
      .filter((id): id is string => Boolean(id))
  );
  const sceneCharNames = (params.currentScene?.characters || [])
    .map((c) => c.characterName || c.characterId || '')
    .filter(Boolean)
    .join(' ');
  const sceneLocation = [
    params.currentScene?.name,
    params.currentScene?.backgroundId?.replace(/_/g, ' '),
  ]
    .filter(Boolean)
    .join(' ');
  const recentHistoryText = (params.history || [])
    .slice(-8)
    .map((h) => [h.speaker, h.narration, h.dialogue].filter(Boolean).join(' '))
    .join(' ');
  const playerActionText = params.playerAction || '';

  const sceneCorpusLower = `${sceneCharNames} ${sceneLocation}`.toLowerCase();
  const actionCorpusLower = playerActionText.toLowerCase();
  const recentCorpusLower = recentHistoryText.toLowerCase();
  const fullContextLower = `${sceneCorpusLower} ${actionCorpusLower} ${recentCorpusLower}`;

  const charById = new Map(safe.characters.map((c) => [c.id, c]));

  // 1. Score Characters by scene presence, player action mention, and recent history mention
  const scoredChars = new Map<string, { char: CodexCharacterRecord; score: number; reason: string }>();
  for (const char of safe.characters) {
    let score = 0;
    const reasons: string[] = [];

    if (char.linkedAssetId && sceneCharIds.has(char.linkedAssetId)) {
      score += 150;
      reasons.push('Staged in current scene');
    }
    const sceneMatch = scoreCharacterMention(char, sceneCorpusLower);
    const actionMatch = scoreCharacterMention(char, actionCorpusLower);
    const recentMatch = scoreCharacterMention(char, recentCorpusLower);

    if (sceneMatch > 0) {
      score += sceneMatch + 40;
      reasons.push('Present in current scene');
    }
    if (actionMatch > 0) {
      score += actionMatch + 30;
      reasons.push('Referenced in player action');
    }
    if (recentMatch > 0) {
      score += Math.round(recentMatch * 0.65);
      reasons.push('Mentioned in recent turns');
    }

    if (score > 0) {
      scoredChars.set(char.id, { char, score, reason: reasons.join(' · ') });
    }
  }

  const primaryCharIds = new Set(scoredChars.keys());

  // 2. Score Relationships connecting active/mentioned characters
  const scoredRels = new Map<string, { rel: CodexRelationshipRecord; score: number; reason: string }>();
  for (const rel of safe.relationships) {
    const hasA = primaryCharIds.has(rel.characterAId);
    const hasB = primaryCharIds.has(rel.characterBId);
    const charA = charById.get(rel.characterAId);
    const charB = charById.get(rel.characterBId);
    if (!charA || !charB) continue;

    if (hasA && hasB) {
      scoredRels.set(rel.id, {
        rel,
        score: 200,
        reason: `Active relationship between ${charA.name} and ${charB.name}`,
      });
    } else if (hasA || hasB) {
      const presentChar = hasA ? charA : charB;
      const otherChar = hasA ? charB : charA;
      // Include 1-hop relationship if asymmetric/tension/high-relevance or if other character is protagonist
      const isAsymmetric = Boolean(
        rel.perspectiveAtoB &&
          rel.perspectiveBtoA &&
          normalizeKey(rel.perspectiveAtoB) !== normalizeKey(rel.perspectiveBtoA)
      );
      const isHighSalience =
        isAsymmetric ||
        Boolean(rel.boundariesAndTensions) ||
        otherChar.narrativeRole === 'protagonist';
      if (isHighSalience) {
        scoredRels.set(rel.id, {
          rel,
          score: otherChar.narrativeRole === 'protagonist' ? 140 : 95,
          reason: `Established canonical tie for active character ${presentChar.name} (↔ ${otherChar.name})`,
        });
      }
    }
  }

  const selectedChars = Array.from(scoredChars.values())
    .sort((a, b) => b.score - a.score || a.char.name.localeCompare(b.char.name))
    .slice(0, maxCharacters);
  const selectedCharIdSet = new Set(selectedChars.map((c) => c.char.id));

  const selectedRels = Array.from(scoredRels.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, maxRelationships);
  const selectedRelIdSet = new Set(selectedRels.map((r) => r.rel.id));

  // 3. Score World & Lore by keyword/location/character overlap
  const scoredLore: Array<{ entry: CodexWorldLoreRecord; score: number; reason: string }> = [];
  for (const lore of safe.worldLore) {
    let score = 0;
    const reasons: string[] = [];
    const titleLower = lore.title.toLowerCase();
    if (titleLower.length >= 3 && new RegExp(`\\b${escapeRegExp(titleLower)}\\b`, 'i').test(fullContextLower)) {
      score += 120;
      reasons.push('Referenced in scene/action/recent turns');
    }
    const charOverlap = (lore.relatedCharacterIds || []).filter((id) => selectedCharIdSet.has(id));
    if (charOverlap.length > 0) {
      score += 65 + charOverlap.length * 15;
      reasons.push('Linked to active character');
    }
    const tagMatch = (lore.tags || []).some(
      (t) => t.length >= 3 && new RegExp(`\\b${escapeRegExp(t.toLowerCase())}\\b`, 'i').test(fullContextLower)
    );
    if (tagMatch) {
      score += 40;
      reasons.push('Tag matched scene context');
    }
    if (score > 0) {
      scoredLore.push({ entry: lore, score, reason: reasons.join(' · ') });
    }
  }
  const selectedLore = scoredLore
    .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title))
    .slice(0, maxWorldLore);
  const selectedLoreIdSet = new Set(selectedLore.map((l) => l.entry.id));

  // 4. Score Timeline & Events by participant overlap, title, or location
  const scoredTimeline: Array<{ event: CodexTimelineEventRecord; score: number; reason: string }> = [];
  for (const evt of safe.timelineEvents) {
    let score = 0;
    const reasons: string[] = [];
    if (
      evt.title.length >= 3 &&
      new RegExp(`\\b${escapeRegExp(evt.title.toLowerCase())}\\b`, 'i').test(fullContextLower)
    ) {
      score += 110;
      reasons.push('Referenced in scene/action/recent turns');
    }
    const partOverlap = (evt.participantCharacterIds || []).filter((id) => selectedCharIdSet.has(id));
    if (partOverlap.length > 0) {
      score += 70 + partOverlap.length * 15;
      reasons.push('Involves active character');
    }
    if (
      evt.locationName &&
      evt.locationName.length >= 3 &&
      sceneLocation.toLowerCase().includes(evt.locationName.toLowerCase())
    ) {
      score += 55;
      reasons.push('Occurred at current scene location');
    }
    if (score > 0) {
      scoredTimeline.push({ event: evt, score, reason: reasons.join(' · ') });
    }
  }
  const selectedTimeline = scoredTimeline
    .sort((a, b) => b.score - a.score)
    .slice(0, maxTimelineEvents);
  const selectedTimelineIdSet = new Set(selectedTimeline.map((t) => t.event.id));

  // 5. Score General Canon Facts (authoritative facts always prioritized; standard facts relevance-filtered)
  const scoredFacts: Array<{ fact: CodexGeneralFactRecord; score: number; reason: string }> = [];
  for (const fact of safe.generalFacts) {
    let score = 0;
    const reasons: string[] = [];
    const charOverlap = (fact.relatedCharacterIds || []).filter((id) => selectedCharIdSet.has(id));
    const relOverlap = (fact.relatedRelationshipIds || []).filter((id) => selectedRelIdSet.has(id));
    if (fact.priority === 'authoritative') {
      // Authoritative facts linked to inactive characters only include if no character link OR active character linked
      if (fact.relatedCharacterIds.length === 0 && fact.relatedRelationshipIds.length === 0) {
        score += 100;
        reasons.push('Authoritative book-wide canon fact');
      } else if (charOverlap.length > 0 || relOverlap.length > 0) {
        score += 150;
        reasons.push('Authoritative canon fact for active character/relationship');
      }
    } else if (charOverlap.length > 0 || relOverlap.length > 0) {
      score += 80;
      reasons.push('Linked to active character/relationship');
    }
    // Also check direct keyword mention of fact tags
    if (
      score === 0 &&
      (fact.tags || []).some(
        (t) => t.length >= 3 && new RegExp(`\\b${escapeRegExp(t.toLowerCase())}\\b`, 'i').test(fullContextLower)
      )
    ) {
      score += 50;
      reasons.push('Tag matched current scene');
    }
    if (score > 0) {
      scoredFacts.push({ fact, score, reason: reasons.join(' · ') });
    }
  }
  const selectedFacts = scoredFacts
    .sort((a, b) => b.score - a.score)
    .slice(0, maxGeneralFacts);
  const selectedFactIdSet = new Set(selectedFacts.map((f) => f.fact.id));

  const includedAudit: CanonFactAuditItem[] = [];
  const excludedAudit: CanonFactAuditItem[] = [];
  const blocks: string[] = [];

  if (selectedChars.length > 0) {
    const charLines = selectedChars.map(({ char, reason }) => {
      const overlay = getDynamicOverlayForCodexCharacter(char, params.storyMemory);
      const formatted = formatCharacterCodexLine(char, overlay);
      includedAudit.push({
        id: char.id,
        label: `Character: ${char.name}`,
        factText: formatted,
        sourceKind: 'codex_character',
        authorityTier: 1,
        included: true,
        inclusionReason: reason,
        matchedEntities: [char.name],
      });
      return formatted;
    });
    blocks.push(
      `[BOOK CANON CODEX — RELEVANT CHARACTER PROFILES & PERSISTENT IDENTITY]:\n${charLines.join('\n')}`
    );
  }

  for (const char of safe.characters) {
    if (!selectedCharIdSet.has(char.id)) {
      excludedAudit.push({
        id: char.id,
        label: `Character: ${char.name}`,
        factText: `${char.name} (${char.narrativeRole})`,
        sourceKind: 'codex_character',
        authorityTier: 1,
        included: false,
        exclusionReason: 'Character is not active in current scene, player action, or recent turns',
      });
    }
  }

  if (selectedRels.length > 0) {
    const relLines = selectedRels.map(({ rel, reason }) => {
      const charA = charById.get(rel.characterAId)!;
      const charB = charById.get(rel.characterBId)!;
      const dynamicDevs = (params.storyMemory?.relationships || []).filter((rm) => {
        if (rm.canonRelationshipId === rel.id) return true;
        if (
          (rm.characterAId === charA.id && rm.characterBId === charB.id) ||
          (rm.characterAId === charB.id && rm.characterBId === charA.id)
        ) {
          return true;
        }
        const pNorm = (rm.participants || []).map((p) => normalizeKey(p));
        return (
          pNorm.includes(normalizeKey(charA.name)) && pNorm.includes(normalizeKey(charB.name))
        );
      });
      const formatted = formatRelationshipCodexLine(rel, charA, charB, dynamicDevs);
      includedAudit.push({
        id: rel.id,
        label: `Relationship: ${charA.name} ↔ ${charB.name}`,
        factText: formatted,
        sourceKind: 'codex_relationship',
        authorityTier: 1,
        included: true,
        inclusionReason: reason,
        matchedEntities: [charA.name, charB.name],
      });
      return formatted;
    });
    blocks.push(
      `[BOOK CANON CODEX — RELEVANT RELATIONSHIPS & ASYMMETRIC PERSPECTIVES]:\n${relLines.join('\n')}`
    );
  }

  for (const rel of safe.relationships) {
    if (!selectedRelIdSet.has(rel.id)) {
      const charA = charById.get(rel.characterAId);
      const charB = charById.get(rel.characterBId);
      excludedAudit.push({
        id: rel.id,
        label: `Relationship: ${charA?.name || rel.characterAId} ↔ ${charB?.name || rel.characterBId}`,
        factText: rel.description || rel.relationshipTypes.join(', '),
        sourceKind: 'codex_relationship',
        authorityTier: 1,
        included: false,
        exclusionReason: 'Neither participant is relevant to current scene or recent turns',
      });
    }
  }

  if (selectedLore.length > 0) {
    const loreLines = selectedLore.map(({ entry, reason }) => {
      const attrStr = Object.entries(entry.customAttributes || {})
        .map(([k, v]) => `${k}: ${v}`)
        .join('; ');
      const line = `• ${entry.title} (${entry.category}): ${entry.summary}${
        attrStr ? ` [${attrStr}]` : ''
      }${entry.details ? ` — ${entry.details.slice(0, 220)}` : ''}`;
      includedAudit.push({
        id: entry.id,
        label: `World & Lore: ${entry.title}`,
        factText: line,
        sourceKind: 'codex_world_lore',
        authorityTier: 1,
        included: true,
        inclusionReason: reason,
      });
      return line;
    });
    blocks.push(`[BOOK CANON CODEX — RELEVANT WORLD & LORE]:\n${loreLines.join('\n')}`);
  }

  for (const lore of safe.worldLore) {
    if (!selectedLoreIdSet.has(lore.id)) {
      excludedAudit.push({
        id: lore.id,
        label: `World & Lore: ${lore.title}`,
        factText: lore.summary,
        sourceKind: 'codex_world_lore',
        authorityTier: 1,
        included: false,
        exclusionReason: 'Not referenced by current scene, location, or active characters',
      });
    }
  }

  if (selectedTimeline.length > 0) {
    const evtLines = selectedTimeline.map(({ event, reason }) => {
      const partNames = (event.participantCharacterIds || [])
        .map((id) => charById.get(id)?.name)
        .filter(Boolean)
        .join(', ');
      const line = `• ${event.eraOrDate ? `[${event.eraOrDate}] ` : ''}${event.title}: ${event.summary}${
        partNames ? ` (Participants: ${partNames})` : ''
      }${event.consequences ? ` | Consequences: ${event.consequences}` : ''}`;
      includedAudit.push({
        id: event.id,
        label: `Timeline: ${event.title}`,
        factText: line,
        sourceKind: 'codex_timeline_event',
        authorityTier: 1,
        included: true,
        inclusionReason: reason,
      });
      return line;
    });
    blocks.push(`[BOOK CANON CODEX — RELEVANT TIMELINE & CANONICAL EVENTS]:\n${evtLines.join('\n')}`);
  }

  for (const evt of safe.timelineEvents) {
    if (!selectedTimelineIdSet.has(evt.id)) {
      excludedAudit.push({
        id: evt.id,
        label: `Timeline: ${evt.title}`,
        factText: evt.summary,
        sourceKind: 'codex_timeline_event',
        authorityTier: 1,
        included: false,
        exclusionReason: 'Not relevant to current scene or active characters',
      });
    }
  }

  if (selectedFacts.length > 0) {
    const factLines = selectedFacts.map(({ fact, reason }) => {
      const line = `- [${fact.scope.toUpperCase()}${fact.priority === 'authoritative' ? ' · AUTHORITATIVE' : ''}] ${fact.statement}`;
      includedAudit.push({
        id: fact.id,
        label: `Canon Fact (${fact.scope})`,
        factText: fact.statement,
        sourceKind: 'codex_general_fact',
        authorityTier: 1,
        included: true,
        inclusionReason: reason,
      });
      return line;
    });
    blocks.push(`[BOOK CANON CODEX — GENERAL CANON FACTS]:\n${factLines.join('\n')}`);
  }

  for (const fact of safe.generalFacts) {
    if (!selectedFactIdSet.has(fact.id)) {
      excludedAudit.push({
        id: fact.id,
        label: `Canon Fact (${fact.scope})`,
        factText: fact.statement,
        sourceKind: 'codex_general_fact',
        authorityTier: 1,
        included: false,
        exclusionReason: 'Scoped to inactive characters/relationships not present in this scene',
      });
    }
  }

  if (blocks.length === 0) {
    return {
      promptSection: '',
      matchedCharacterIds: [],
      matchedRelationshipIds: [],
      matchedWorldLoreIds: [],
      matchedTimelineEventIds: [],
      matchedGeneralFactIds: [],
      includedAudit,
      excludedAudit,
      summaryParts: [],
    };
  }

  blocks.push(
    `[CODEX CHARACTER & RELATIONSHIP CONSISTENCY RULES]:\n` +
      `- Maintain each character's established core personality, values, motivations, speech patterns, behavioural tendencies, and hard boundaries/constraints unless an explicit in-story event justifies change.\n` +
      `- NEVER permanently overwrite a character's core personality because of a temporary emotional mood or vocal direction.\n` +
      `- NEVER invent unestablished relationship history between characters.\n` +
      `- NEVER assume feelings or perspectives are mutual: strictly honor asymmetric A → B and B → A perspectives.\n` +
      `- Strictly respect each character's established knowledge boundaries (known facts vs. UNAWARE OF secrets).`
  );

  const summaryParts: string[] = [];
  if (selectedChars.length > 0) summaryParts.push(`${selectedChars.length} codex characters`);
  if (selectedRels.length > 0) summaryParts.push(`${selectedRels.length} codex relationships`);
  if (selectedLore.length > 0) summaryParts.push(`${selectedLore.length} lore entries`);
  if (selectedTimeline.length > 0) summaryParts.push(`${selectedTimeline.length} timeline events`);
  if (selectedFacts.length > 0) summaryParts.push(`${selectedFacts.length} general facts`);

  return {
    promptSection: blocks.join('\n\n'),
    matchedCharacterIds: selectedChars.map((c) => c.char.id),
    matchedRelationshipIds: selectedRels.map((r) => r.rel.id),
    matchedWorldLoreIds: selectedLore.map((l) => l.entry.id),
    matchedTimelineEventIds: selectedTimeline.map((t) => t.event.id),
    matchedGeneralFactIds: selectedFacts.map((f) => f.fact.id),
    includedAudit,
    excludedAudit,
    summaryParts,
  };
}

// =========================================================================
// Character & Relationship Consistency Validator (Zero Extra LLM Calls)
// =========================================================================

function collectTurnText(turn: StoryTurn): string {
  const parts: string[] = [];
  if (turn.narration) parts.push(turn.narration);
  if (turn.dialogue) parts.push(`${turn.speaker ? `${turn.speaker}: ` : ''}${turn.dialogue}`);
  for (const seg of turn.segments || []) {
    if (seg.narration) parts.push(seg.narration);
    if (seg.text) parts.push(`${seg.speaker ? `${seg.speaker}: ` : ''}${seg.text}`);
  }
  return parts.join('\n').trim();
}

function splitSentences(text: string): string[] {
  return (text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

function textMentionsCodexCharacter(text: string, char: CodexCharacterRecord): boolean {
  const names = [char.name, ...(char.aliases || [])]
    .map((n) => n.trim())
    .filter((n) => n.length >= 3);
  for (const name of names) {
    if (new RegExp(`\\b${escapeRegExp(name)}\\b`, 'i').test(text)) return true;
  }
  const firstWord = char.name.trim().split(/\s+/)[0];
  if (firstWord && firstWord.length >= 4 && !NON_CHARACTER_NAMES.has(firstWord.toLowerCase())) {
    if (new RegExp(`\\b${escapeRegExp(firstWord)}\\b`, 'i').test(text)) return true;
  }
  return false;
}

const POSITIVE_ROMANTIC_CUE =
  /\b(?:loves?|in\s+love|romantic(?:ally)?|crush|infatuat(?:ed|ion)|ador(?:es?|ing)|yearns?\s+for|secretly\s+(?:cares|loves|wants)|deeply\s+devoted)\b/i;
const COLD_OR_UNRECIPROCATED_CUE =
  /\b(?:indifferent|unaware|does\s+not\s+reciprocate|doesn['’]t\s+reciprocate|unrequited|platonic|sees?\s+(?:him|her|them)\s+(?:only\s+)?as\s+a\s+(?:friend|rival|tool|pawn|nuisance)|cold|hostile|resents?|distrusts?|dislikes?|no\s+romantic\s+(?:interest|feelings?)|does\s+not\s+love|doesn['’]t\s+love)\b/i;
const MUTUAL_FEELING_CLAIM_RX =
  /\b(?:mutually\s+in\s+love|mutual\s+(?:love|affection|feelings?|romance)|both\s+(?:secretly\s+)?love(?:d)?\s+each\s+other|reciprocated\s+(?:his|her|their)\s+(?:love|feelings?|affection)|shared\s+the\s+same\s+romantic\s+feelings?|equally\s+in\s+love)\b/i;
const STRANGER_HISTORY_CUE =
  /\b(?:strangers?|never\s+met|no\s+prior\s+history|just\s+met|first\s+meeting|barely\s+know(?:s|n)?)\b/i;
const INVENTED_DEEP_HISTORY_RX =
  /\b(?:childhood\s+friends?|known\s+each\s+other\s+for\s+years|grew\s+up\s+together|lifelong\s+(?:friends?|companions?|rivals?)|years\s+of\s+shared\s+history|longtime\s+(?:friends?|lovers?|allies))\b/i;
const HOGWARTS_HOUSES = ['Gryffindor', 'Slytherin', 'Ravenclaw', 'Hufflepuff'];

export interface CodexValidationResult {
  contradictions: CanonContradictionItem[];
  correctionFeedback?: string;
}

/**
 * Validates a generated StoryTurn against the BookCanonCodex and StoryMemoryState:
 * 1. Asymmetric relationship protection (never assume mutual feelings when A→B ≠ B→A).
 * 2. Invented relationship history guard (e.g. claiming strangers are lifelong/childhood friends).
 * 3. Established character attribute & hard boundary/constraint checks.
 * 4. Character knowledge / secret boundary checks (preventing unaware characters from speaking secrets).
 */
export function validateTurnAgainstCodex(params: {
  turn: StoryTurn;
  bookConfig: BookCanonConfig;
  storyMemory?: StoryMemoryState | null;
  playerAction?: string;
}): CodexValidationResult {
  const codex = ensureBookCanonCodex(params.bookConfig.codex);
  if (!hasCodexContent(codex)) {
    return { contradictions: [] };
  }

  const combinedText = collectTurnText(params.turn);
  if (!combinedText) return { contradictions: [] };

  const sentences = splitSentences(combinedText);
  const charById = new Map(codex.characters.map((c) => [c.id, c]));
  const contradictions: CanonContradictionItem[] = [];
  const feedbackLines: string[] = [];

  // 1. Relationship Checks (Asymmetry + Invented History)
  for (const rel of codex.relationships) {
    const charA = charById.get(rel.characterAId);
    const charB = charById.get(rel.characterBId);
    if (!charA || !charB) continue;

    const mentionsA = textMentionsCodexCharacter(combinedText, charA);
    const mentionsB = textMentionsCodexCharacter(combinedText, charB);
    if (!mentionsA || !mentionsB) continue;

    const aToB = rel.perspectiveAtoB || '';
    const bToA = rel.perspectiveBtoA || '';

    // 1a. Asymmetric romantic/emotional perspective check:
    // If one side has positive romantic feelings and the other side is cold/indifferent/platonic/unreciprocated,
    // reject any claim that feelings are mutual or reciprocated without explicit narrative progression.
    const isAsymmetricRomantic =
      (POSITIVE_ROMANTIC_CUE.test(aToB) && COLD_OR_UNRECIPROCATED_CUE.test(bToA)) ||
      (POSITIVE_ROMANTIC_CUE.test(bToA) && COLD_OR_UNRECIPROCATED_CUE.test(aToB)) ||
      rel.relationshipTypes.some((t) => /unrequited/i.test(t));

    if (isAsymmetricRomantic) {
      const offendingSentence = sentences.find(
        (s) =>
          MUTUAL_FEELING_CLAIM_RX.test(s) &&
          (textMentionsCodexCharacter(s, charA) || textMentionsCodexCharacter(s, charB))
      );
      if (offendingSentence) {
        const canonicalSummary = `${charA.name} → ${charB.name}: "${aToB || 'not specified'}" | ${charB.name} → ${charA.name}: "${bToA || 'not specified'}"`;
        contradictions.push({
          id: `codex_asym_${rel.id}`,
          entityId: rel.id,
          entityName: `${charA.name} ↔ ${charB.name}`,
          category: 'character',
          attributeKey: 'asymmetric_relationship_perspective',
          canonicalValue: canonicalSummary,
          detectedValue: offendingSentence.slice(0, 180),
          detectedExcerpt: offendingSentence.slice(0, 220),
          severity: 'unambiguous_error',
          isIntentionalAuOverride: false,
          autoCorrected: false,
          reason: `Turn falsely assumed mutual feelings between ${charA.name} and ${charB.name}, contradicting their asymmetric Codex perspectives.`,
          sourceReference: 'Book Canon Codex (Relationships)',
        });
        feedbackLines.push(
          `CODEX RELATIONSHIP ASYMMETRY VIOLATION (${charA.name} ↔ ${charB.name}): Do NOT portray their feelings as mutual or reciprocated. Established Canon — ${canonicalSummary}.`
        );
      }
    }

    // 1b. Invented Relationship History Guard (strangers / no prior history vs "childhood friends" / "known each other for years")
    const isStrangersCanon =
      rel.relationshipTypes.some((t) => /\bstranger/i.test(t)) ||
      STRANGER_HISTORY_CUE.test(rel.sharedHistory || '') ||
      STRANGER_HISTORY_CUE.test(rel.description || '');
    if (isStrangersCanon) {
      const offendingHistory = sentences.find(
        (s) =>
          INVENTED_DEEP_HISTORY_RX.test(s) &&
          (textMentionsCodexCharacter(s, charA) || textMentionsCodexCharacter(s, charB))
      );
      if (offendingHistory) {
        contradictions.push({
          id: `codex_hist_${rel.id}`,
          entityId: rel.id,
          entityName: `${charA.name} ↔ ${charB.name}`,
          category: 'character',
          attributeKey: 'shared_history',
          canonicalValue: rel.sharedHistory || rel.description || rel.relationshipTypes.join(', '),
          detectedValue: offendingHistory.slice(0, 180),
          detectedExcerpt: offendingHistory.slice(0, 220),
          severity: 'unambiguous_error',
          isIntentionalAuOverride: false,
          autoCorrected: false,
          reason: `Turn invented long shared history between ${charA.name} and ${charB.name} despite Codex establishing them as having no prior history.`,
          sourceReference: 'Book Canon Codex (Relationships)',
        });
        feedbackLines.push(
          `CODEX INVENTED HISTORY VIOLATION (${charA.name} ↔ ${charB.name}): Do NOT invent a childhood or long-standing shared history. Established Canon: "${rel.sharedHistory || rel.description || rel.relationshipTypes.join(', ')}".`
        );
      }
    }
  }

  // 2. Character Identity Attribute Check (e.g., Codex customAttributes.House / affiliations vs wrong house)
  for (const char of codex.characters) {
    if (!textMentionsCodexCharacter(combinedText, char)) continue;
    const codexHouse =
      char.customAttributes?.House ||
      char.customAttributes?.house ||
      char.affiliations.find((a) =>
        HOGWARTS_HOUSES.some((h) => h.toLowerCase() === a.toLowerCase())
      );

    if (codexHouse) {
      const canonicalHouse = HOGWARTS_HOUSES.find(
        (h) => h.toLowerCase() === codexHouse.toLowerCase()
      );
      if (canonicalHouse) {
        for (const wrongHouse of HOGWARTS_HOUSES) {
          if (wrongHouse === canonicalHouse) continue;
          const charNameEsc = escapeRegExp(char.name);
          const wrongRx = new RegExp(
            `(?:${charNameEsc}\\s+(?:is|was)\\s+(?:a\\s+|in\\s+)?${wrongHouse}|${wrongHouse}\\s+(?:student|prefect|heir)\\s+${charNameEsc})`,
            'i'
          );
          const match = combinedText.match(wrongRx);
          if (match) {
            contradictions.push({
              id: `codex_attr_${char.id}_house`,
              entityId: char.id,
              entityName: char.name,
              category: 'character',
              attributeKey: 'house',
              canonicalValue: canonicalHouse,
              detectedValue: wrongHouse,
              detectedExcerpt: match[0].slice(0, 200),
              severity: 'unambiguous_error',
              isIntentionalAuOverride: false,
              autoCorrected: false,
              reason: `Turn attributed ${char.name} to ${wrongHouse}, contradicting Book Canon Codex (${canonicalHouse}).`,
              sourceReference: 'Book Canon Codex (Characters)',
            });
            feedbackLines.push(
              `CODEX IDENTITY VIOLATION (${char.name}): ${char.name}'s established House in the Character Codex is ${canonicalHouse}, NOT ${wrongHouse}.`
            );
            break;
          }
        }
      }
    }
  }

  // 3. Character Knowledge / Secret Boundary Guard (linked via canonCharacterId in StoryMemoryState)
  if (params.storyMemory?.characterKnowledge) {
    const speakerLines: Array<{ speaker: string; text: string }> = [];
    if (params.turn.speaker && params.turn.dialogue) {
      speakerLines.push({ speaker: params.turn.speaker, text: params.turn.dialogue });
    }
    for (const seg of params.turn.segments || []) {
      if (seg.speaker && seg.text) {
        speakerLines.push({ speaker: seg.speaker, text: seg.text });
      }
    }

    const playerActionLower = (params.playerAction || '').toLowerCase();

    for (const line of speakerLines) {
      const codexChar = findCodexCharacterByNameOrAlias(codex, line.speaker);
      if (!codexChar) continue;
      const overlay = getDynamicOverlayForCodexCharacter(codexChar, params.storyMemory);
      const unawareList = overlay.knowledgeState?.unawareOf || [];
      if (unawareList.length === 0) continue;

      const lineLower = line.text.toLowerCase();
      for (const secret of unawareList) {
        const keyTerms = normalizeKey(secret)
          .split(' ')
          .filter((w) => w.length >= 5);
        if (keyTerms.length < 2) continue;
        // Skip if player just explicitly revealed this secret in playerAction
        const playerMentioned =
          keyTerms.filter((t) => playerActionLower.includes(t)).length >= Math.min(2, keyTerms.length);
        if (playerMentioned) continue;

        const hits = keyTerms.filter((t) => lineLower.includes(t));
        const ratio = hits.length / keyTerms.length;
        if (hits.length >= 3 && ratio >= 0.65) {
          contradictions.push({
            id: `codex_know_${codexChar.id}_${hits.slice(0, 2).join('_')}`,
            entityId: codexChar.id,
            entityName: codexChar.name,
            category: 'character',
            attributeKey: 'knowledge_boundary',
            canonicalValue: `${codexChar.name} is unaware of: ${secret}`,
            detectedValue: line.text.slice(0, 180),
            detectedExcerpt: `${codexChar.name}: "${line.text.slice(0, 200)}"`,
            severity: 'ambiguous_review',
            isIntentionalAuOverride: false,
            autoCorrected: false,
            reason: `${codexChar.name}'s dialogue appears to reference information they are currently unaware of in Story Memory ("${secret}").`,
            sourceReference: 'Book Canon Codex + Story Memory Knowledge State',
          });
          feedbackLines.push(
            `CHARACTER KNOWLEDGE VIOLATION (${codexChar.name}): ${codexChar.name} does NOT know "${secret}" yet. Do not have them reference or act on it.`
          );
          break;
        }
      }
    }
  }

  return {
    contradictions,
    ...(feedbackLines.length > 0 ? { correctionFeedback: feedbackLines.join('\n') } : {}),
  };
}
