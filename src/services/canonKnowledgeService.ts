import { HARRY_POTTER_DEFAULT_COLLECTION } from '../data/harryPotterCanonSeed';
import {
  BookCanonConfig,
  BookCanonDeviation,
  BookRecord,
  CanonAdherenceMode,
  CanonCollection,
  CanonEntityCategory,
  CanonEntityEntry,
  CanonImportBatchSummary,
  CanonImportRollbackBackup,
  CanonImportValidationResult,
  ImportedStoryRecord,
  SceneConfig,
  StoryMemoryState,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';

export const CANON_COLLECTIONS_SETTING_KEY = 'canon_knowledge_collections_v1';
export const CANON_IMPORT_ROLLBACK_BACKUP_KEY = 'canon_import_rollback_backup_v1';
export const LARGE_CANON_IMPORT_CONFIRMATION_THRESHOLD = 10;

const VALID_CANON_CATEGORIES: ReadonlySet<CanonEntityCategory> = new Set([
  'character',
  'house',
  'family',
  'location',
  'object_spell',
  'historical_event',
  'timeline',
]);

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

export interface CanonImportValidationOptions {
  fileName?: string;
  mimeType?: string;
  sourceLabel?: string;
  largeImportThreshold?: number;
}

const ALLOWED_CANON_IMPORT_EXTENSIONS = new Set(['.json', '.txt', '.notes']);

function getFileExtension(fileName?: string): string {
  const clean = (fileName || '').trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  return dotIdx >= 0 ? clean.slice(dotIdx) : '';
}

function hasBinaryControlBytes(text: string): boolean {
  if (!text) return false;
  if (text.includes('\u0000')) return true;
  let weird = 0;
  const sample = text.slice(0, 2000);
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 65533) {
      weird++;
    }
  }
  return weird > Math.max(4, sample.length * 0.05);
}

/**
 * Validates file extension, content structure, and every record atomically BEFORE creating any entries.
 * Never falls back from broken JSON to line parsing, and rejects unformatted prose files.
 */
export function validateAndParseCanonImport(
  collection: CanonCollection,
  rawText: string,
  options: CanonImportValidationOptions = {}
): CanonImportValidationResult {
  const sourceLabel = (options.sourceLabel || 'User Imported Reference').trim() || 'User Imported Reference';
  const threshold = options.largeImportThreshold ?? LARGE_CANON_IMPORT_CONFIRMATION_THRESHOLD;
  const trimmed = (rawText || '').trim();

  if (options.fileName) {
    const ext = getFileExtension(options.fileName);
    if (!ext || !ALLOWED_CANON_IMPORT_EXTENSIONS.has(ext)) {
      const msg = `Unsupported file "${options.fileName}". Only structured .json or formatted .txt/.notes ("Name | category | attr: value | Description") files are accepted.`;
      return {
        ok: false,
        sourceLabel,
        entries: [],
        errors: [msg],
        error: msg,
        requiresConfirmation: false,
        totalLinesChecked: 0,
      };
    }
  }

  if (!trimmed) {
    const msg = 'Import content is empty. Provide valid JSON or formatted "Name | category | attr: value | Description" lines.';
    return {
      ok: false,
      sourceLabel,
      entries: [],
      errors: [msg],
      error: msg,
      requiresConfirmation: false,
      totalLinesChecked: 0,
    };
  }

  if (hasBinaryControlBytes(rawText)) {
    const msg = 'Import content appears to be binary or corrupted data rather than UTF-8 text or JSON.';
    return {
      ok: false,
      sourceLabel,
      entries: [],
      errors: [msg],
      error: msg,
      requiresConfirmation: false,
      totalLinesChecked: 0,
    };
  }

  const now = Date.now();
  const batchId = `batch_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const ext = getFileExtension(options.fileName);
  const looksLikeJson = ext === '.json' || trimmed.startsWith('{') || trimmed.startsWith('[');

  if (looksLikeJson) {
    let parsed: any;
    try {
      parsed = JSON.parse(trimmed);
    } catch (jsonErr: any) {
      const msg = `Invalid JSON format (${jsonErr?.message || 'syntax error'}). No records were created.`;
      return {
        ok: false,
        format: 'json',
        sourceLabel,
        entries: [],
        errors: [msg],
        error: msg,
        requiresConfirmation: false,
        totalLinesChecked: trimmed.split(/\r?\n/).length,
      };
    }

    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.entries)
      ? parsed.entries
      : null;

    if (!arr || arr.length === 0) {
      const msg =
        'JSON must be a non-empty array of canon entries or an object with a non-empty "entries" array. No records were created.';
      return {
        ok: false,
        format: 'json',
        sourceLabel,
        entries: [],
        errors: [msg],
        error: msg,
        requiresConfirmation: false,
        totalLinesChecked: 1,
      };
    }

    const errors: string[] = [];
    const entries: CanonEntityEntry[] = [];

    arr.forEach((item: any, idx: number) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push(`Item #${idx + 1}: Expected a JSON object.`);
        return;
      }
      const name = String(item.canonicalName || item.name || '').trim();
      if (!name) {
        errors.push(`Item #${idx + 1}: Missing required "canonicalName" or "name".`);
        return;
      }
      if (name.length > 160) {
        errors.push(`Item #${idx + 1}: Name exceeds 160 characters.`);
        return;
      }
      const rawCat = item.category !== undefined ? String(item.category).trim().toLowerCase() : 'character';
      if (!VALID_CANON_CATEGORIES.has(rawCat as CanonEntityCategory)) {
        errors.push(
          `Item #${idx + 1} ("${name}"): Invalid category "${rawCat}". Valid categories: ${Array.from(VALID_CANON_CATEGORIES).join(', ')}.`
        );
        return;
      }
      if (
        item.attributes !== undefined &&
        (typeof item.attributes !== 'object' || item.attributes === null || Array.isArray(item.attributes))
      ) {
        errors.push(`Item #${idx + 1} ("${name}"): "attributes" must be a key/value object.`);
        return;
      }

      const cat = rawCat as CanonEntityCategory;
      entries.push({
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `${collection.universeSlug}_${cat}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${now.toString(36)}_${entries.length}`,
        universeId: collection.id,
        category: cat,
        canonicalName: name,
        aliases: Array.isArray(item.aliases) ? item.aliases.map(String) : [],
        attributes:
          item.attributes && typeof item.attributes === 'object'
            ? Object.fromEntries(
                Object.entries(item.attributes).map(([k, v]) => [String(k), String(v ?? '')])
              )
            : {},
        description: String(item.description || '').trim(),
        keyTraits: Array.isArray(item.keyTraits) ? item.keyTraits.map(String) : undefined,
        sourceReferences:
          Array.isArray(item.sourceReferences) && item.sourceReferences.length > 0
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
        importBatchId: batchId,
        importSourceLabel: sourceLabel,
        createdAt: now,
        updatedAt: now,
      });
    });

    if (errors.length > 0) {
      const capped = errors.slice(0, 10);
      if (errors.length > 10) {
        capped.push(`...and ${errors.length - 10} additional validation error(s).`);
      }
      return {
        ok: false,
        format: 'json',
        sourceLabel,
        entries: [],
        errors: capped,
        error: `JSON validation failed (${errors.length} error${errors.length === 1 ? '' : 's'}). No records were created. First error: ${errors[0]}`,
        requiresConfirmation: false,
        totalLinesChecked: arr.length,
      };
    }

    return {
      ok: true,
      format: 'json',
      batchId,
      sourceLabel,
      entries,
      errors: [],
      requiresConfirmation: entries.length >= threshold,
      totalLinesChecked: arr.length,
    };
  }

  // Strict line-based notes parser: every non-comment line MUST use `Name | category | attr: value | Description`
  const rawLines = trimmed.split(/\r?\n/);
  const errors: string[] = [];
  const entries: CanonEntityEntry[] = [];
  let nonEmptyLines = 0;

  rawLines.forEach((rawLine, lineIdx) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;
    nonEmptyLines++;
    const lineNum = lineIdx + 1;

    if (!line.includes('|')) {
      errors.push(
        `Line ${lineNum}: Missing "|" delimiter. Expected "Name | category | attr: value | Description".`
      );
      return;
    }

    const parts = line.split('|').map((p) => p.trim());
    const name = parts[0];
    if (!name) {
      errors.push(`Line ${lineNum}: Missing entry Name before first "|".`);
      return;
    }
    if (name.length > 140) {
      errors.push(`Line ${lineNum}: Name "${name.slice(0, 40)}..." exceeds 140 characters.`);
      return;
    }

    const rawCat = (parts[1] || '').toLowerCase();
    if (!rawCat || !VALID_CANON_CATEGORIES.has(rawCat as CanonEntityCategory)) {
      errors.push(
        `Line ${lineNum} ("${name}"): Invalid or missing category "${parts[1] || ''}". Must be one of: ${Array.from(VALID_CANON_CATEGORIES).join(', ')}.`
      );
      return;
    }
    const cat = rawCat as CanonEntityCategory;

    const attributes: Record<string, string> = {};
    if (parts[2] && parts[2] !== '-' && parts[2].toLowerCase() !== 'none') {
      const segments = parts[2].split(';').map((s) => s.trim()).filter(Boolean);
      for (const kv of segments) {
        const colonIdx = kv.indexOf(':');
        if (colonIdx <= 0 || colonIdx === kv.length - 1) {
          errors.push(
            `Line ${lineNum} ("${name}"): Malformed attribute "${kv}". Use "key: value" (or leave column blank).`
          );
          return;
        }
        const k = kv.slice(0, colonIdx).trim();
        const v = kv.slice(colonIdx + 1).trim();
        if (!k || !v) {
          errors.push(`Line ${lineNum} ("${name}"): Empty attribute key or value in "${kv}".`);
          return;
        }
        attributes[k] = v;
      }
    }

    const description = (parts[3] || '').trim();
    if (!description && Object.keys(attributes).length === 0) {
      errors.push(
        `Line ${lineNum} ("${name}"): Provide attributes (column 3) and/or a factual description (column 4).`
      );
      return;
    }

    entries.push({
      id: `${collection.universeSlug}_${cat}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${now.toString(36)}_${entries.length}`,
      universeId: collection.id,
      category: cat,
      canonicalName: name,
      aliases: [],
      attributes,
      description: description || `Canon reference for ${name}.`,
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
      importBatchId: batchId,
      importSourceLabel: sourceLabel,
      createdAt: now,
      updatedAt: now,
    });
  });

  if (nonEmptyLines === 0) {
    const msg = 'No non-empty entries found to import.';
    return {
      ok: false,
      format: 'line_notes',
      sourceLabel,
      entries: [],
      errors: [msg],
      error: msg,
      requiresConfirmation: false,
      totalLinesChecked: rawLines.length,
    };
  }

  if (errors.length > 0) {
    const capped = errors.slice(0, 10);
    if (errors.length > 10) {
      capped.push(`...and ${errors.length - 10} additional invalid line(s).`);
    }
    return {
      ok: false,
      format: 'line_notes',
      sourceLabel,
      entries: [],
      errors: capped,
      error: `Import rejected (${errors.length} of ${nonEmptyLines} lines failed format validation). Expected JSON or "Name | category | attr: value | Description". No records were created.`,
      requiresConfirmation: false,
      totalLinesChecked: nonEmptyLines,
    };
  }

  return {
    ok: true,
    format: 'line_notes',
    batchId,
    sourceLabel,
    entries,
    errors: [],
    requiresConfirmation: entries.length >= threshold,
    totalLinesChecked: nonEmptyLines,
  };
}

export function applyValidatedCanonImportEntries(
  collection: CanonCollection,
  entries: CanonEntityEntry[]
): CanonCollection {
  let nextCol = collection;
  for (const item of entries) {
    nextCol = upsertCanonEntryInCollection(nextCol, item);
  }
  return nextCol;
}

/**
 * Atomically validates and imports entries from JSON or strictly formatted pipe-delimited notes.
 * If any line/item is invalid, returns importedCount: 0 and leaves `collection` untouched.
 */
export function importCanonEntriesFromText(
  collection: CanonCollection,
  rawText: string,
  sourceLabel: string = 'User Imported Reference',
  options: Omit<CanonImportValidationOptions, 'sourceLabel'> = {}
): {
  updatedCollection: CanonCollection;
  importedCount: number;
  batchId?: string;
  error?: string;
  errors?: string[];
} {
  const validation = validateAndParseCanonImport(collection, rawText, {
    ...options,
    sourceLabel,
  });
  if (!validation.ok) {
    return {
      updatedCollection: collection,
      importedCount: 0,
      error: validation.error,
      errors: validation.errors,
    };
  }

  const updatedCollection = applyValidatedCanonImportEntries(collection, validation.entries);
  return {
    updatedCollection,
    importedCount: validation.entries.length,
    batchId: validation.batchId,
    errors: [],
  };
}

function extractLegacyImportTokenFromId(id: string): string | null {
  const match = (id || '').match(/_([0-9a-z]{6,10})_\d+$/i);
  if (!match) return null;
  const ts = parseInt(match[1], 36);
  // Plausible epoch milliseconds between year 2020 and 2100
  if (!Number.isFinite(ts) || ts < 1_577_836_800_000 || ts > 4_102_444_800_000) {
    return null;
  }
  return match[1];
}

function isPlainTextMisparseEntry(entry: CanonEntityEntry): boolean {
  const desc = (entry.description || '').trim();
  const hasPlaceholderDesc = desc.startsWith('Imported canon note for ');
  const noAttrs = !entry.attributes || Object.keys(entry.attributes).length === 0;
  const wordCount = (entry.canonicalName || '').trim().split(/\s+/).filter(Boolean).length;
  const hasProsePunctuation = /[,.;:!?—–"“”]/.test(entry.canonicalName || '');
  return (hasPlaceholderDesc && noAttrs) || (noAttrs && wordCount >= 6 && hasProsePunctuation);
}

/**
 * Forensically inspects all canon collections to locate multi-entry import batches
 * without mutating any data or touching pre-existing verified/manual records.
 */
export function detectCanonImportBatches(
  collections: CanonCollection[]
): CanonImportBatchSummary[] {
  const summaries: CanonImportBatchSummary[] = [];

  for (const col of collections || []) {
    const groups = new Map<
      string,
      {
        createdAt: number;
        sourceLabel: string;
        entries: CanonEntityEntry[];
      }
    >();

    for (const entry of col.entries || []) {
      const hasUserImportedRef = (entry.sourceReferences || []).some(
        (r) => r.sourceType === 'user_imported'
      );
      if (entry.verificationStatus === 'verified_canon' && !entry.importBatchId && !hasUserImportedRef) {
        continue;
      }
      if (entry.verificationStatus === 'external_cached' && !entry.importBatchId) {
        continue;
      }

      const idToken = extractLegacyImportTokenFromId(entry.id);
      let groupKey: string | null = null;
      if (entry.importBatchId) {
        groupKey = `${col.id}::batch::${entry.importBatchId}`;
      } else if (idToken && (hasUserImportedRef || entry.verificationStatus === 'user_custom')) {
        groupKey = `${col.id}::idtoken::${idToken}`;
      } else if (hasUserImportedRef && entry.verificationStatus === 'user_custom' && entry.createdAt) {
        groupKey = `${col.id}::ts::${entry.createdAt}`;
      }

      if (!groupKey) continue;

      const label =
        entry.importSourceLabel ||
        entry.sourceReferences?.find((r) => r.sourceType === 'user_imported')?.title ||
        'User Imported Reference';

      const existing = groups.get(groupKey);
      if (existing) {
        existing.entries.push(entry);
        if (entry.createdAt && entry.createdAt < existing.createdAt) {
          existing.createdAt = entry.createdAt;
        }
      } else {
        groups.set(groupKey, {
          createdAt: entry.createdAt || entry.updatedAt || Date.now(),
          sourceLabel: label,
          entries: [entry],
        });
      }
    }

    for (const [batchKey, group] of groups.entries()) {
      const isExplicitBatch = batchKey.includes('::batch::');
      const isLegacyIndexedBatch = batchKey.includes('::idtoken::');
      // Single manually-added custom entries do not carry _idx suffixes and have count === 1;
      // require >= 2 entries (or explicit importBatchId / >=2 indexed items) to distinguish from manual entries.
      if (group.entries.length < 2 && !isExplicitBatch) {
        continue;
      }
      if (!isExplicitBatch && !isLegacyIndexedBatch && group.entries.length < 2) {
        continue;
      }

      const plainTextPlaceholderCount = group.entries.filter(isPlainTextMisparseEntry).length;
      const looksLikePlainTextMisparse =
        plainTextPlaceholderCount >= 3 ||
        (group.entries.length >= 10 && plainTextPlaceholderCount / group.entries.length >= 0.35);

      const entryIds = group.entries.map((e) => e.id);
      const previewHead = group.entries.slice(0, 12);
      const previewTail =
        group.entries.length > 15 ? group.entries.slice(-4) : [];
      const combinedSample = [...previewHead, ...previewTail];

      summaries.push({
        batchKey,
        collectionId: col.id,
        collectionName: col.name,
        createdAt: group.createdAt,
        sourceLabel: group.sourceLabel,
        entryCount: group.entries.length,
        preExistingCount: Math.max(0, col.entries.length - group.entries.length),
        plainTextPlaceholderCount,
        looksLikePlainTextMisparse,
        entryIds,
        sampleEntries: combinedSample.map((e) => ({
          id: e.id,
          canonicalName: e.canonicalName,
          category: e.category,
          description: e.description,
          hasAttributes: Boolean(e.attributes && Object.keys(e.attributes).length > 0),
        })),
        allEntriesPreview: group.entries.map((e) => ({
          id: e.id,
          canonicalName: e.canonicalName,
          category: e.category,
          description: e.description,
        })),
      });
    }
  }

  return summaries.sort((a, b) => {
    if (a.looksLikePlainTextMisparse !== b.looksLikePlainTextMisparse) {
      return a.looksLikePlainTextMisparse ? -1 : 1;
    }
    if (b.entryCount !== a.entryCount) return b.entryCount - a.entryCount;
    return b.createdAt - a.createdAt;
  });
}

export async function loadCanonRollbackBackups(
  repository: Pick<IAssetRepository, 'getSetting'> = assetRepository
): Promise<CanonImportRollbackBackup[]> {
  try {
    const stored = await repository.getSetting<CanonImportRollbackBackup[]>(
      CANON_IMPORT_ROLLBACK_BACKUP_KEY
    );
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

export async function saveCanonRollbackBackups(
  backups: CanonImportRollbackBackup[],
  repository: Pick<IAssetRepository, 'saveSetting'> = assetRepository
): Promise<void> {
  await repository.saveSetting(CANON_IMPORT_ROLLBACK_BACKUP_KEY, backups.slice(0, 8));
}

/**
 * Safely rolls back ONLY the entries created by the specified import batch.
 * Requires explicit `confirmed: true`, writes a recoverable backup BEFORE deletion,
 * and leaves all pre-existing entries, books, stories, assets, and caches untouched.
 */
export async function rollbackCanonImportBatch(params: {
  collections: CanonCollection[];
  batchKey: string;
  confirmed: boolean;
  repository?: Pick<IAssetRepository, 'getSetting' | 'saveSetting'>;
}): Promise<{
  updatedCollections: CanonCollection[];
  backup: CanonImportRollbackBackup;
  removedCount: number;
  preservedCount: number;
}> {
  if (!params.confirmed) {
    throw new Error('Explicit user confirmation is required before rolling back an import batch.');
  }

  const repo = params.repository || assetRepository;
  const batches = detectCanonImportBatches(params.collections);
  const targetBatch = batches.find((b) => b.batchKey === params.batchKey);
  if (!targetBatch) {
    throw new Error(`Import batch "${params.batchKey}" was not found or has already been removed.`);
  }

  const targetCol = params.collections.find((c) => c.id === targetBatch.collectionId);
  if (!targetCol) {
    throw new Error(`Target collection "${targetBatch.collectionId}" no longer exists.`);
  }

  const idSet = new Set(targetBatch.entryIds);
  const entriesToDelete: CanonEntityEntry[] = [];
  const remainingEntries: CanonEntityEntry[] = [];

  for (const entry of targetCol.entries) {
    if (idSet.has(entry.id)) {
      entriesToDelete.push(entry);
    } else {
      remainingEntries.push(entry);
    }
  }

  if (entriesToDelete.length === 0) {
    throw new Error('No matching entries remained for rollback.');
  }

  // Step 1: Create and persist a recoverable backup BEFORE removing any entry
  const backup: CanonImportRollbackBackup = {
    backupId: `rollback_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    collectionId: targetCol.id,
    collectionName: targetCol.name,
    batchKey: targetBatch.batchKey,
    sourceLabel: targetBatch.sourceLabel,
    deletedCount: entriesToDelete.length,
    deletedEntries: entriesToDelete,
  };
  const existingBackups = await loadCanonRollbackBackups(repo);
  await saveCanonRollbackBackups([backup, ...existingBackups], repo);

  // Step 2: Update ONLY the affected collection's entries list
  const updatedCollections = params.collections.map((c) =>
    c.id === targetCol.id
      ? {
          ...c,
          entries: remainingEntries,
          updatedAt: Date.now(),
        }
      : c
  );
  await saveCanonCollections(updatedCollections, repo);

  return {
    updatedCollections,
    backup,
    removedCount: entriesToDelete.length,
    preservedCount: remainingEntries.length,
  };
}

/**
 * Restores a previously rolled-back import batch from its saved backup without overwriting other records.
 */
export async function restoreCanonRollbackBackup(params: {
  collections: CanonCollection[];
  backupId: string;
  repository?: Pick<IAssetRepository, 'getSetting' | 'saveSetting'>;
}): Promise<{
  updatedCollections: CanonCollection[];
  restoredCount: number;
}> {
  const repo = params.repository || assetRepository;
  const backups = await loadCanonRollbackBackups(repo);
  const targetBackup = backups.find((b) => b.backupId === params.backupId);
  if (!targetBackup) {
    throw new Error(`Rollback backup "${params.backupId}" was not found.`);
  }

  const updatedCollections = params.collections.map((col) => {
    if (col.id !== targetBackup.collectionId) return col;
    let nextCol = col;
    for (const entry of targetBackup.deletedEntries) {
      nextCol = upsertCanonEntryInCollection(nextCol, entry);
    }
    return nextCol;
  });

  await saveCanonCollections(updatedCollections, repo);
  return {
    updatedCollections,
    restoredCount: targetBackup.deletedEntries.length,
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
