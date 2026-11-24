import { HARRY_POTTER_DEFAULT_COLLECTION } from '../data/harryPotterCanonSeed';
import {
  BookCanonConfig,
  BookCanonDeviation,
  BookRecord,
  CanonAdherenceMode,
  CanonCollection,
  CanonEntityCategory,
  CanonEntityEntry,
  ImportedStoryRecord,
  SceneConfig,
  StoryMemoryState,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';

export const CANON_COLLECTIONS_SETTING_KEY = 'canon_knowledge_collections_v1';

const HP_UNIVERSE_DETECTOR =
  /\b(harry potter|hogwarts|wizarding world|gryffindor|slytherin|ravenclaw|hufflepuff|hermione granger|draco malfoy|luna lovegood|albus dumbledore|severus snape|blaise zabini|diagon alley|hogsmeade)\b/i;

const CANON_HOUSES = ['Gryffindor', 'Slytherin', 'Ravenclaw', 'Hufflepuff'] as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeKey(value: string): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getDefaultCanonCollections(): CanonCollection[] {
  return [JSON.parse(JSON.stringify(HARRY_POTTER_DEFAULT_COLLECTION)) as CanonCollection];
}

/**
 * Loads canon collections cleanly from repository settings without altering any story/book data.
 * Merges newly added built-in seed entries into existing built-in collections without overwriting user edits.
 */
export async function loadCanonCollections(
  repository: Pick<IAssetRepository, 'getSetting'> = assetRepository
): Promise<CanonCollection[]> {
  try {
    const stored = await repository.getSetting<CanonCollection[]>(CANON_COLLECTIONS_SETTING_KEY);
    if (!Array.isArray(stored) || stored.length === 0) {
      return getDefaultCanonCollections();
    }

    const defaults = getDefaultCanonCollections();
    const merged: CanonCollection[] = stored.map((col) => {
      const matchingSeed = defaults.find((d) => d.id === col.id);
      if (!matchingSeed) return col;
      const existingById = new Map((col.entries || []).map((e) => [e.id, e]));
      for (const seedEntry of matchingSeed.entries) {
        const existing = existingById.get(seedEntry.id);
        if (!existing) {
          existingById.set(seedEntry.id, seedEntry);
        } else if (!existing.isCustomOrEdited && existing.updatedAt < seedEntry.updatedAt) {
          existingById.set(seedEntry.id, seedEntry);
        }
      }
      return {
        ...col,
        entries: Array.from(existingById.values()),
      };
    });

    for (const def of defaults) {
      if (!merged.some((c) => c.id === def.id)) {
        merged.unshift(def);
      }
    }
    return merged;
  } catch {
    return getDefaultCanonCollections();
  }
}

export async function saveCanonCollections(
  collections: CanonCollection[],
  repository: Pick<IAssetRepository, 'saveSetting'> = assetRepository
): Promise<void> {
  await repository.saveSetting(CANON_COLLECTIONS_SETTING_KEY, collections);
}

export function createCanonCollection(params: {
  name: string;
  description?: string;
  authoritativeSources?: string[];
}): CanonCollection {
  const now = Date.now();
  const slug =
    params.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || `universe_${now}`;
  return {
    id: `canon_${slug}_${now.toString(36)}`,
    name: params.name.trim(),
    universeSlug: slug,
    description:
      params.description?.trim() || `Custom canon reference collection for ${params.name.trim()}.`,
    authoritativeSources: (params.authoritativeSources || []).filter((s) => s.trim().length > 0),
    entries: [],
    isBuiltInSeed: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function upsertCanonEntryInCollection(
  collection: CanonCollection,
  entryInput: Omit<CanonEntityEntry, 'universeId' | 'createdAt' | 'updatedAt'> & {
    createdAt?: number;
    updatedAt?: number;
  }
): CanonCollection {
  const now = Date.now();
  const nextEntry: CanonEntityEntry = {
    ...entryInput,
    universeId: collection.id,
    isCustomOrEdited: true,
    createdAt: entryInput.createdAt || now,
    updatedAt: now,
  };
  const existingIdx = collection.entries.findIndex((e) => e.id === nextEntry.id);
  const nextEntries =
    existingIdx >= 0
      ? collection.entries.map((e, idx) => (idx === existingIdx ? nextEntry : e))
      : [...collection.entries, nextEntry];

  return {
    ...collection,
    entries: nextEntries,
    updatedAt: now,
  };
}

export function deleteCanonEntryFromCollection(
  collection: CanonCollection,
  entryId: string
): CanonCollection {
  return {
    ...collection,
    entries: collection.entries.filter((e) => e.id !== entryId),
    updatedAt: Date.now(),
  };
}

/**
 * Imports entries from either JSON (array of entries or { entries: [...] }) or plain-text reference notes
 * ("Name | Category | key: value; key2: value2 | Description").
 */
export function importCanonEntriesFromText(
  collection: CanonCollection,
  rawText: string,
  sourceLabel: string = 'User Imported Reference'
): { updatedCollection: CanonCollection; importedCount: number } {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return { updatedCollection: collection, importedCount: 0 };
  }

  const now = Date.now();
  const imported: CanonEntityEntry[] = [];

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.entries)
        ? parsed.entries
        : [];
      for (const item of arr) {
        if (!item?.canonicalName && !item?.name) continue;
        const name = String(item.canonicalName || item.name).trim();
        const cat: CanonEntityCategory = (
          ['character', 'house', 'family', 'location', 'object_spell', 'historical_event', 'timeline'].includes(
            item.category
          )
            ? item.category
            : 'character'
        ) as CanonEntityCategory;
        imported.push({
          id:
            item.id ||
            `${collection.universeSlug}_${cat}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${imported.length}`,
          universeId: collection.id,
          category: cat,
          canonicalName: name,
          aliases: Array.isArray(item.aliases) ? item.aliases.map(String) : [],
          attributes:
            item.attributes && typeof item.attributes === 'object' ? item.attributes : {},
          description: String(item.description || '').trim(),
          keyTraits: Array.isArray(item.keyTraits) ? item.keyTraits.map(String) : undefined,
          sourceReferences: Array.isArray(item.sourceReferences) && item.sourceReferences.length > 0
            ? item.sourceReferences
            : [
                {
                  title: sourceLabel,
                  sourceType: 'user_imported',
                  reliability: 'authoritative',
                  retrievedAt: now,
                },
              ],
          verificationStatus: 'user_custom',
          isCustomOrEdited: true,
          createdAt: now,
          updatedAt: now,
        });
      }
    } catch {
      // Fallback to line parser below
    }
  }

  if (imported.length === 0) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    for (const line of lines) {
      const parts = line.split('|').map((p) => p.trim());
      const name = parts[0];
      if (!name) continue;
      const rawCat = (parts[1] || 'character').toLowerCase();
      const cat: CanonEntityCategory = (
        ['character', 'house', 'family', 'location', 'object_spell', 'historical_event', 'timeline'].includes(
          rawCat
        )
          ? rawCat
          : 'character'
      ) as CanonEntityCategory;
      const attributes: Record<string, string> = {};
      if (parts[2]) {
        for (const kv of parts[2].split(';')) {
          const [k, ...vParts] = kv.split(':');
          if (k && vParts.length > 0) {
            attributes[k.trim()] = vParts.join(':').trim();
          }
        }
      }
      const description = parts[3] || parts[2] || `Imported canon note for ${name}.`;
      imported.push({
        id: `${collection.universeSlug}_${cat}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${now.toString(36)}_${imported.length}`,
        universeId: collection.id,
        category: cat,
        canonicalName: name,
        aliases: [],
        attributes,
        description,
        sourceReferences: [
          {
            title: sourceLabel,
            sourceType: 'user_imported',
            reliability: 'authoritative',
            retrievedAt: now,
          },
        ],
        verificationStatus: 'user_custom',
        isCustomOrEdited: true,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  let nextCol = collection;
  for (const item of imported) {
    nextCol = upsertCanonEntryInCollection(nextCol, item);
  }
  return {
    updatedCollection: nextCol,
    importedCount: imported.length,
  };
}

export function searchCanonEntries(
  collection: CanonCollection | null | undefined,
  query: string,
  categoryFilter: CanonEntityCategory | 'all' = 'all'
): CanonEntityEntry[] {
  if (!collection) return [];
  const q = normalizeKey(query);
  return collection.entries.filter((entry) => {
    if (categoryFilter !== 'all' && entry.category !== categoryFilter) {
      return false;
    }
    if (!q) return true;
    const haystack = normalizeKey(
      [
        entry.canonicalName,
        ...(entry.aliases || []),
        entry.description,
        ...(entry.keyTraits || []),
        ...Object.entries(entry.attributes || {}).flat(),
        ...(entry.sourceReferences || []).map((s) => s.title),
      ].join(' ')
    );
    return q.split(' ').every((token) => haystack.includes(token));
  });
}

/**
 * Resolves a book's effective Canon Knowledge configuration cleanly.
 * Automatically activates Harry Potter canon for Hogwarts/Wizarding World books unless explicitly disabled.
 */
export function resolveBookCanonConfig(params: {
  book?: BookRecord | null;
  story?: ImportedStoryRecord | null;
  collections: CanonCollection[];
}): { config: BookCanonConfig; collection: CanonCollection | null } {
  const explicit = params.book?.canonSettings || params.story?.canonSettings;
  if (explicit) {
    const matchedCol = explicit.collectionId
      ? params.collections.find((c) => c.id === explicit.collectionId) || null
      : null;
    return {
      config: {
        enabled: explicit.enabled,
        collectionId: matchedCol?.id || explicit.collectionId,
        adherenceMode: explicit.adherenceMode || (explicit.enabled ? 'strict_canon' : 'disabled'),
        enableExternalSearch: explicit.enableExternalSearch ?? false,
        deviations: Array.isArray(explicit.deviations) ? explicit.deviations : [],
        updatedAt: explicit.updatedAt,
      },
      collection: matchedCol,
    };
  }

  const probeText = [
    params.book?.universe,
    params.book?.title,
    params.book?.description,
    params.story?.title,
    params.story?.editedStoryBibleText?.slice(0, 1500),
    params.story?.gameBibleText?.slice(0, 1500),
    ...(params.story?.detectedCharacters || []),
  ]
    .filter(Boolean)
    .join(' ');

  if (HP_UNIVERSE_DETECTOR.test(probeText)) {
    const hpCol =
      params.collections.find((c) => c.id === 'canon_harry_potter' || c.universeSlug === 'harry_potter') ||
      null;
    if (hpCol) {
      return {
        config: {
          enabled: true,
          collectionId: hpCol.id,
          adherenceMode: 'strict_canon',
          enableExternalSearch: false,
          deviations: [],
        },
        collection: hpCol,
      };
    }
  }

  return {
    config: {
      enabled: false,
      adherenceMode: 'disabled',
      enableExternalSearch: false,
      deviations: [],
    },
    collection: null,
  };
}

/**
 * Detects intentional book-specific Alternate-Universe (AU) overrides from explicit deviations,
 * Story Bible, Game Bible, and Story Memory so Canon Knowledge NEVER overwrites deliberate AU canon.
 */
export function collectEffectiveBookDeviations(params: {
  collection: CanonCollection | null;
  bookConfig: BookCanonConfig;
  storyBibleText?: string;
  gameBibleText?: string;
  storyMemory?: StoryMemoryState | null;
}): BookCanonDeviation[] {
  const result: BookCanonDeviation[] = [...(params.bookConfig.deviations || [])];
  if (!params.collection) return result;

  const auCorpusParts: string[] = [];
  if (params.storyBibleText) auCorpusParts.push(params.storyBibleText);
  if (params.gameBibleText) auCorpusParts.push(params.gameBibleText);
  if (params.storyMemory) {
    for (const f of params.storyMemory.facts || []) {
      auCorpusParts.push(f.summary);
    }
    for (const ev of params.storyMemory.events || []) {
      auCorpusParts.push(ev.summary);
    }
  }

  const auCorpus = auCorpusParts.join('\n');
  if (!auCorpus.trim()) return result;

  // Detect explicit house AU statements in Story/Game Bible or settled memory
  // e.g. "AU: Hermione Granger is in Slytherin" or "Hermione Granger was Sorted into Ravenclaw"
  const charEntries = params.collection.entries.filter(
    (e) => e.category === 'character' && e.attributes?.house
  );

  for (const entry of charEntries) {
    const canonicalHouse = entry.attributes.house;
    const names = [entry.canonicalName, ...(entry.aliases || [])].filter((n) => n.trim().length >= 4);
    for (const name of names) {
      for (const altHouse of CANON_HOUSES) {
        if (altHouse.toLowerCase() === canonicalHouse.toLowerCase()) continue;
        const nameRx = escapeRegex(name);
        const houseRx = escapeRegex(altHouse);
        const patterns = [
          new RegExp(`\\b${nameRx}\\b[^.\\n]{0,65}\\b(?:sorted into|is in|in|joins?|joined|of)\\s+${houseRx}\\b`, 'i'),
          new RegExp(`\\b${houseRx}\\s+(?:student|witch|wizard|prefect)\\s+${nameRx}\\b`, 'i'),
          new RegExp(`\\b(?:AU|alternate universe)[^.\\n]{0,80}\\b${nameRx}\\b[^.\\n]{0,50}\\b${houseRx}\\b`, 'i'),
        ];
        if (patterns.some((rx) => rx.test(auCorpus))) {
          const alreadyHas = result.some(
            (d) =>
              normalizeKey(d.entityName) === normalizeKey(entry.canonicalName) &&
              normalizeKey(d.attributeKey) === 'house'
          );
          if (!alreadyHas) {
            result.push({
              id: `implicit_au_${entry.id}_house`,
              entityId: entry.id,
              entityName: entry.canonicalName,
              attributeKey: 'house',
              canonicalValue: canonicalHouse,
              bookOverrideValue: altHouse,
              reason: 'Detected explicit AU override in Story/Game Bible or Story Memory',
              createdAt: 0,
            });
          }
          break;
        }
      }
    }
  }

  return result;
}

export interface CanonRetrievalResult {
  enabled: boolean;
  collectionName?: string;
  adherenceMode: CanonAdherenceMode;
  retrievedEntries: CanonEntityEntry[];
  effectiveDeviations: BookCanonDeviation[];
  promptSection: string;
  summaryPreview: string;
}

function entryMatchesCorpus(entry: CanonEntityEntry, corpusLower: string): number {
  let matchScore = 0;
  const canonicalLower = entry.canonicalName.toLowerCase();
  const fullNameRx = new RegExp(`\\b${escapeRegex(canonicalLower)}\\b`, 'i');
  if (fullNameRx.test(corpusLower)) {
    matchScore += 100;
  }

  for (const alias of entry.aliases || []) {
    const aliasClean = alias.trim().toLowerCase();
    if (aliasClean.length < 3) continue;
    const aliasRx = new RegExp(`\\b${escapeRegex(aliasClean)}\\b`, 'i');
    if (aliasRx.test(corpusLower)) {
      // Single first-name aliases get a slightly lower match weight than full canonical names
      matchScore = Math.max(matchScore, aliasClean.includes(' ') ? 85 : 65);
    }
  }
  return matchScore;
}

/**
 * Token-efficient relevance-based retrieval: selects ONLY entities relevant to the active scene,
 * recent conversation turns, or player action, separating universe canon from book-specific AU overrides.
 * NEVER sends the entire database.
 */
export function retrieveRelevantCanonForPrompt(params: {
  collection: CanonCollection | null;
  bookConfig: BookCanonConfig;
  currentScene?: SceneConfig | null;
  playerAction?: string;
  history?: Array<{ speaker?: string; dialogue?: string; narration?: string }>;
  storyBibleText?: string;
  gameBibleText?: string;
  storyMemory?: StoryMemoryState | null;
  maxEntries?: number;
  maxChars?: number;
}): CanonRetrievalResult {
  const maxEntries = params.maxEntries ?? 8;
  const maxChars = params.maxChars ?? 2600;

  if (
    !params.collection ||
    !params.bookConfig.enabled ||
    params.bookConfig.adherenceMode === 'disabled'
  ) {
    return {
      enabled: false,
      adherenceMode: 'disabled',
      retrievedEntries: [],
      effectiveDeviations: [],
      promptSection: '',
      summaryPreview: '',
    };
  }

  const effectiveDeviations = collectEffectiveBookDeviations({
    collection: params.collection,
    bookConfig: params.bookConfig,
    storyBibleText: params.storyBibleText,
    gameBibleText: params.gameBibleText,
    storyMemory: params.storyMemory,
  });

  const sceneCharNames = (params.currentScene?.characters || [])
    .map((c) => c.characterName || c.characterId || '')
    .filter(Boolean)
    .join(' ');
  const sceneLocation = [params.currentScene?.name, params.currentScene?.backgroundId?.replace(/_/g, ' ')]
    .filter(Boolean)
    .join(' ');
  const recentHistoryText = (params.history || [])
    .slice(-4)
    .map((h) => [h.speaker, h.narration, h.dialogue].filter(Boolean).join(' '))
    .join(' ');
  const playerActionText = params.playerAction || '';

  const sceneCorpusLower = `${sceneCharNames} ${sceneLocation}`.toLowerCase();
  const actionCorpusLower = playerActionText.toLowerCase();
  const recentCorpusLower = recentHistoryText.toLowerCase();

  const scored = new Map<string, { entry: CanonEntityEntry; score: number }>();

  for (const entry of params.collection.entries) {
    let score = 0;
    const sceneMatch = entryMatchesCorpus(entry, sceneCorpusLower);
    const actionMatch = entryMatchesCorpus(entry, actionCorpusLower);
    const historyMatch = entryMatchesCorpus(entry, recentCorpusLower);

    if (sceneMatch > 0) score += sceneMatch + 40;
    if (actionMatch > 0) score += actionMatch + 25;
    if (historyMatch > 0) score += Math.round(historyMatch * 0.6);

    if (score > 0) {
      if (entry.verificationStatus === 'verified_canon') score += 10;
      else if (entry.verificationStatus === 'uncertain_needs_review') score -= 15;
      scored.set(entry.id, { entry, score });
    }
  }

  // Pull directly referenced Hogwarts houses / families for matched characters (lightweight expansion)
  const initialMatched = Array.from(scored.values());
  for (const { entry } of initialMatched) {
    const houseName = entry.attributes?.house;
    if (houseName) {
      const houseEntry = params.collection.entries.find(
        (e) =>
          e.category === 'house' &&
          normalizeKey(e.canonicalName) === normalizeKey(houseName)
      );
      if (houseEntry && !scored.has(houseEntry.id)) {
        scored.set(houseEntry.id, { entry: houseEntry, score: 42 });
      }
    }
  }

  const ranked = Array.from(scored.values())
    .sort((a, b) => b.score - a.score || a.entry.canonicalName.localeCompare(b.entry.canonicalName))
    .slice(0, maxEntries)
    .map((x) => x.entry);

  if (ranked.length === 0 && effectiveDeviations.length === 0) {
    return {
      enabled: true,
      collectionName: params.collection.name,
      adherenceMode: params.bookConfig.adherenceMode,
      retrievedEntries: [],
      effectiveDeviations: [],
      promptSection: '',
      summaryPreview: '',
    };
  }

  const deviationByEntityAndKey = new Map<string, BookCanonDeviation>();
  for (const dev of effectiveDeviations) {
    deviationByEntityAndKey.set(
      `${normalizeKey(dev.entityName)}::${normalizeKey(dev.attributeKey)}`,
      dev
    );
  }

  const lines: string[] = [];
  for (const entry of ranked) {
    const attrParts: string[] = [];
    for (const [k, v] of Object.entries(entry.attributes || {})) {
      const override = deviationByEntityAndKey.get(`${normalizeKey(entry.canonicalName)}::${normalizeKey(k)}`);
      if (override) {
        attrParts.push(`${k}: ${override.bookOverrideValue} [BOOK AU OVERRIDE; default canon=${v}]`);
      } else {
        attrParts.push(`${k}: ${v}`);
      }
    }
    const attrSummary = attrParts.slice(0, 5).join('; ');
    const srcLabel = entry.sourceReferences?.[0]?.title || 'Reference Canon';
    const uncertainTag =
      entry.verificationStatus === 'uncertain_needs_review' ? ' [UNCERTAIN — DO NOT TREAT AS FIRM FACT]' : '';
    const line = `• ${entry.canonicalName} (${entry.category})${uncertainTag}: ${
      attrSummary ? `${attrSummary}. ` : ''
    }${entry.description.slice(0, 180)} [Source: ${srcLabel}]`;
    lines.push(line);
  }

  const devLines = effectiveDeviations.map(
    (d) =>
      `- ${d.entityName} (${d.attributeKey}): Book AU = "${d.bookOverrideValue}"${
        d.canonicalValue ? ` (overrides default canon "${d.canonicalValue}")` : ''
      }${d.reason ? ` — ${d.reason}` : ''}`
  );

  const header = `=== ESTABLISHED UNIVERSE CANON (${params.collection.name} · Mode: ${
    params.bookConfig.adherenceMode === 'strict_canon' ? 'STRICT CANON' : 'FLEXIBLE INTERPRETATION'
  } · Scene-Relevant Slice) ===`;

  const directive =
    params.bookConfig.adherenceMode === 'strict_canon'
      ? `[CANON RULE]: Honor established canonical attributes (such as Hogwarts houses, family ties, and location rules) unless explicitly overridden by BOOK-SPECIFIC AU OVERRIDES, Story Bible, Game Bible, or Persistent Story Memory.`
      : `[CANON GUIDANCE]: Use established canonical facts below as default reference while allowing creative flexibility where this book's narrative diverges.`;

  let promptBody = [
    header,
    lines.length > 0 ? lines.join('\n') : '',
    devLines.length > 0
      ? `[BOOK-SPECIFIC ALTERNATE-UNIVERSE (AU) OVERRIDES — TAKE PRECEDENCE OVER DEFAULT CANON]:\n${devLines.join('\n')}`
      : '',
    directive,
  ]
    .filter(Boolean)
    .join('\n');

  if (promptBody.length > maxChars) {
    promptBody = promptBody.slice(0, maxChars - 3).trimEnd() + '...';
  }

  const promptSection = `${promptBody}\n\n`;
  const summaryPreview = `${ranked.length} canon entries${
    effectiveDeviations.length > 0 ? `, ${effectiveDeviations.length} AU overrides` : ''
  }`;

  return {
    enabled: true,
    collectionName: params.collection.name,
    adherenceMode: params.bookConfig.adherenceMode,
    retrievedEntries: ranked,
    effectiveDeviations,
    promptSection,
    summaryPreview,
  };
}
