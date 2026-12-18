import {
  BookCanonConfig,
  BookCanonDeviation,
  BookRecord,
  CanonAdherenceMode,
  CanonAuSuggestion,
  CanonCollection,
  CanonDeviationProvenance,
  CanonEntityCategory,
  CanonEntityEntry,
  CanonEvidenceClassification,
  CanonEvidenceSourceType,
  CanonFactAuditItem,
  CanonFactsAssemblyReport,
  CanonImportBatchSummary,
  CanonImportRollbackBackup,
  CanonImportValidationResult,
  CharacterFact,
  ImportedStoryRecord,
  RejectedAuSuggestionRecord,
  SceneConfig,
  StoryMemoryState,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import {
  buildCheckableCanonFacts,
  computeParitySignature,
  detectCanonFactsConflicts,
  textMentionsEntityName,
} from './canonFactsAuthority';
import {
  buildCodexPromptContext,
  hasCodexContent,
} from './bookCanonCodexService';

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

/**
 * New workspaces start without bundled third-party franchise canon databases.
 * Users create or import canon collections for their own original or authorized worlds.
 */
export function getDefaultCanonCollections(): CanonCollection[] {
  return [];
}

/**
 * Loads canon collections cleanly from repository settings without altering any story/book data.
 * Preserves all existing user-saved collections and custom entries untouched.
 */
export async function loadCanonCollections(
  repository: Pick<IAssetRepository, 'getSetting'> = assetRepository
): Promise<CanonCollection[]> {
  try {
    const stored = await repository.getSetting<CanonCollection[]>(CANON_COLLECTIONS_SETTING_KEY);
    if (!Array.isArray(stored) || stored.length === 0) {
      return [];
    }
    return stored;
  } catch {
    return [];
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
 * Resolves the active canon configuration for a book by explicit `canonConfig`
 * or by matching the book's universe name against user-created collections.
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
        ...(Array.isArray(explicit.rejectedAuSuggestions) &&
        explicit.rejectedAuSuggestions.length > 0
          ? { rejectedAuSuggestions: explicit.rejectedAuSuggestions }
          : {}),
        ...(explicit.codex ? { codex: explicit.codex } : {}),
        updatedAt: explicit.updatedAt,
      },
      collection: matchedCol,
    };
  }

  const normalizedUniverse = normalizeKey(params.book?.universe || '');
  if (normalizedUniverse && params.collections.length > 0) {
    const matchedCol =
      params.collections.find(
        (c) =>
          normalizeKey(c.name) === normalizedUniverse ||
          normalizeKey(c.universeSlug) === normalizedUniverse
      ) || null;
    if (matchedCol) {
      return {
        config: {
          enabled: true,
          collectionId: matchedCol.id,
          adherenceMode: 'strict_canon',
          enableExternalSearch: false,
          deviations: [],
        },
        collection: matchedCol,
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

export interface PersistedDeviationAuditItem {
  deviation: BookCanonDeviation;
  auditStatus:
    | 'verified_player'
    | 'verified_source'
    | 'imported'
    | 'suspicious_unsupported';
  auditSummary: string;
}

export interface BookAuAnalysisResult {
  /** Authorized active AU overrides ONLY (persisted player/imported overrides + strictly explicit authorial Bible instructions) */
  effectiveDeviations: BookCanonDeviation[];
  /** Unconfirmed ambiguous or Story Memory suggestions — NEVER auto-applied until player confirms */
  pendingSuggestions: CanonAuSuggestion[];
  /** Read-only forensic trace of text snippets the legacy regex would have falsely treated as explicit AU overrides */
  legacyFalsePositives: CanonAuSuggestion[];
  /** Audit of persisted bookConfig.deviations distinguishing verified overrides vs suspicious/unverified entries */
  persistedAudit: PersistedDeviationAuditItem[];
}

interface AttributedSourceSnippet {
  sourceType: CanonEvidenceSourceType;
  sourceLabel: string;
  sourceRecordId?: string;
  text: string;
  isAuthorialBible: boolean;
}

const HYPOTHETICAL_OR_SPECULATIVE_RE =
  /\b(?:what\s+if|if\s+(?:he|she|they|[A-Z][a-z]+)\s+(?:had|were|was|joined|belonged)|would\s+have\s+(?:been|done|belonged|sorted)|could\s+have\s+(?:been|belonged|sorted)|should\s+have\s+been|might\s+(?:be|have\s+been)|maybe|perhaps|possibly|allegedly|rumou?red|rumou?r|imagined|imagining|pretend(?:ed|ing)?|disguised|disguise|as\s+if|like\s+a|resembles?|personality|traits?|almost\s+(?:sorted|put|placed)|hat\s+(?:considered|nearly|almost)|nearly\s+(?:sorted|put|placed)|suppose|hypothetically|wonder(?:ed|ing)?\s+if|joked?\s+about|teased?\s+about)\b/i;

const NON_MEMBERSHIP_LOCATION_OR_INTERACTION_RE =
  /\b(?:common\s+room|table|tower|dungeon|dungeons|basement|corridor|hallway|dorm|dormitory|dormitories|sleeping\s+quarters|quidditch|team|pitch|stand|stands|banner|crest|colors|colours|students?|boys?|girls?|members?|friends?|friend|classmates?|prefects?|group|crowd|rival|rivals|opponent|opponents|teammates?|captain|chaser|seeker|keeper|beater|tablemates?|head\s+of\s+house)\b/i;

const INTERACTION_OR_MOVEMENT_VERB_RE =
  /\b(?:talk(?:ed|ing|s)?\s+to|spoke\s+(?:to|with)|speak(?:ing|s)?\s+(?:to|with)|chatt(?:ed|ing)\s+with|argu(?:ed|ing|es)?\s+with|met\s+(?:with)?|meeting|visit(?:ed|ing|s)?|enter(?:ed|ing|s)?|sneak(?:ing|s)?\s+into|snuck\s+into|walk(?:ed|ing|s)?\s+(?:into|through|toward|towards|past)|wait(?:ed|ing)\s+(?:in|outside|near)|sat\s+(?:at|near|by|with)|sitting\s+(?:at|near|by|with)|stood\s+(?:in|near|by|outside)|standing\s+(?:in|near|by|outside)|saw|spotted|noticed|watched|looked\s+(?:at|toward|towards)|confronted|helped|working\s+with|paired\s+with|studying\s+with|hanging\s+out\s+with|associated\s+with|friends?\s+with|outside|inside|near|beside|opposite|against|from)\b/i;

const EXPLICIT_AU_FRAME_RE =
  /\b(?:in\s+this\s+(?:alternate\s+universe|au|version(?:\s+of\s+the\s+story)?|story|book|timeline|canon|continuity|rewrite|retelling)|alternate\s+universe|au\s*[:—–-]|au\s+premise|canon\s+(?:override|deviation|change)|override\s*[:—–-]|re-?sorted|instead\s+of\s+(?:gryffindor|slytherin|ravenclaw|hufflepuff)|rather\s+than\s+(?:gryffindor|slytherin|ravenclaw|hufflepuff)|unlike\s+canon|diverges?\s+from\s+canon)\b/i;

function splitIntoAttributedSentences(
  text: string | undefined,
  sourceType: CanonEvidenceSourceType,
  sourceLabel: string,
  isAuthorialBible: boolean,
  sourceRecordId?: string
): AttributedSourceSnippet[] {
  if (!text || !text.trim()) return [];
  const rawLines = text.split(/\r?\n+/);
  const snippets: AttributedSourceSnippet[] = [];

  for (const rawLine of rawLines) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) continue;
    // Keep structured single-line bullet / character-sheet declarations intact,
    // and split multi-sentence narrative lines cleanly on sentence boundaries.
    const sentences = trimmedLine
      .split(/(?<=[.!?])\s+(?=[A-Z"'“‘(\[])/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of sentences) {
      snippets.push({
        sourceType,
        sourceLabel,
        ...(sourceRecordId ? { sourceRecordId } : {}),
        text: s,
        isAuthorialBible,
      });
    }
  }
  return snippets;
}

function isSentencePrimarilySpokenDialogue(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (
    /^["“'‘].*["”'’][,.!?]?$/.test(trimmed) ||
    /["“][^"”]{4,}["”]\s*(?:said|asked|replied|snapped|whispered|muttered|joked|teased|sneered|laughed)/i.test(
      trimmed
    ) ||
    /(?:said|asked|replied|snapped|whispered|muttered|joked|teased|sneered|laughed)[^.]{0,25}["“]/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

function isRejectedAuCandidate(
  rejectedList: RejectedAuSuggestionRecord[] | undefined,
  entityName: string,
  attributeKey: string,
  suggestedValue: string
): boolean {
  if (!Array.isArray(rejectedList) || rejectedList.length === 0) return false;
  const eNorm = normalizeKey(entityName);
  const kNorm = normalizeKey(attributeKey);
  const vNorm = normalizeKey(suggestedValue);
  return rejectedList.some(
    (r) =>
      normalizeKey(r.entityName) === eNorm &&
      normalizeKey(r.attributeKey) === kNorm &&
      normalizeKey(r.suggestedValue) === vNorm
  );
}

/**
 * Checks whether a single sentence explicitly and authorially assigns `entry` to `altHouse`.
 * Strictly requires an explicit authorial AU instruction, imperative house change directive,
 * or structured Bible character-sheet field—NEVER ordinary prose, location mentions, dialogue,
 * hypotheticals, or AI-generated Story Memory.
 */
const ALT_HOUSE_PLACE_OR_GROUP_CACHE = new Map<string, RegExp>();
function getAltHousePlaceOrGroupRegex(altHouse: string): RegExp {
  const key = altHouse.toLowerCase();
  let rx = ALT_HOUSE_PLACE_OR_GROUP_CACHE.get(key);
  if (!rx) {
    const houseRx = escapeRegex(altHouse);
    rx = new RegExp(
      `\\b${houseRx}\\s+(?:common\\s+room|table|tower|dungeon|dungeons|basement|corridor|hallway|dorm|dormitory|dormitories|quidditch|team|pitch|students?|boys?|girls?|members?|friends?|classmates?|group|crowd|robes|tie|scarf|badge|crest|banner|colors|colours)\\b`,
      'i'
    );
    ALT_HOUSE_PLACE_OR_GROUP_CACHE.set(key, rx);
  }
  return rx;
}

const CANON_WORD_BOUNDARY_REGEX_CACHE = new Map<string, RegExp>();
function getCachedWordBoundaryRegex(term: string): RegExp {
  const key = term.toLowerCase();
  let rx = CANON_WORD_BOUNDARY_REGEX_CACHE.get(key);
  if (!rx) {
    if (CANON_WORD_BOUNDARY_REGEX_CACHE.size > 1500) {
      CANON_WORD_BOUNDARY_REGEX_CACHE.clear();
    }
    rx = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i');
    CANON_WORD_BOUNDARY_REGEX_CACHE.set(key, rx);
  }
  return rx;
}

const HAS_IMPERATIVE_OR_CONTRAST_HOUSE_HINT_RE =
  /\b(?:change|set|override|assign|switch|move|make|place|sort|re-?sorted|instead\s+of|rather\s+than)\b/i;
const HAS_STRUCTURED_SHEET_HINT_RE =
  /(?:house\s*[:=]|\(\s*(?:house\s*[:=]\s*)?(?:gryffindor|slytherin|ravenclaw|hufflepuff)\s*\))/i;
const HAS_AMBIGUOUS_MEMBERSHIP_HINT_RE =
  /\b(?:is|was|sorted\s+into|belongs?\s+to|student|witch|wizard|prefect)\b/i;

const EXPLICIT_HOUSE_REGEX_CACHE = new Map<
  string,
  { imperative: RegExp[]; structured: RegExp[]; directMembership: RegExp[] }
>();
const AMBIGUOUS_HOUSE_REGEX_CACHE = new Map<string, RegExp[]>();

function getExplicitHousePatterns(name: string, altHouse: string) {
  const key = `${name.toLowerCase()}||${altHouse.toLowerCase()}`;
  let cached = EXPLICIT_HOUSE_REGEX_CACHE.get(key);
  if (!cached) {
    if (EXPLICIT_HOUSE_REGEX_CACHE.size > 1500) {
      EXPLICIT_HOUSE_REGEX_CACHE.clear();
    }
    const nameRx = escapeRegex(name);
    const houseRx = escapeRegex(altHouse);
    cached = {
      imperative: [
        new RegExp(
          `\\b(?:change|set|override|assign|switch|move|make|place|sort)\\s+${nameRx}(?:['’]s)?\\s+(?:hogwarts\\s+)?house\\s+(?:to|as|=|into)\\s+${houseRx}\\b`,
          'i'
        ),
        new RegExp(
          `\\b(?:make|assign|place|re-?sort)\\s+${nameRx}\\s+(?:a|an|into|in|to)\\s+${houseRx}\\b`,
          'i'
        ),
        new RegExp(
          `\\b${nameRx}\\b[^.;\\n]{0,30}\\b(?:was\\s+|is\\s+)?re-?sorted\\s+into\\s+${houseRx}\\b`,
          'i'
        ),
        new RegExp(
          `\\b${nameRx}\\b[^.;\\n]{0,35}\\b(?:belongs?\\s+to|is\\s+in|is\\s+a|is\\s+an|was\\s+sorted\\s+into|sorted\\s+into)\\s+${houseRx}\\s+(?:instead\\s+of|rather\\s+than)\\s+(?:gryffindor|slytherin|ravenclaw|hufflepuff)\\b`,
          'i'
        ),
      ],
      structured: [
        new RegExp(
          `^(?:[-•*#]+\\s*)?(?:\\*\\*)?${nameRx}(?:\\*\\*)?\\s*[:—–-]\\s*(?:hogwarts\\s+)?house\\s*[:=]\\s*${houseRx}\\b`,
          'i'
        ),
        new RegExp(
          `^(?:[-•*]+\\s*)?(?:\\*\\*)?${nameRx}(?:\\*\\*)?\\s*\\(\\s*(?:house\\s*[:=]\\s*)?${houseRx}\\s*\\)(?:\\s*[:—–-]|\\s*$)`,
          'i'
        ),
      ],
      directMembership: [
        new RegExp(
          `\\b${nameRx}\\b[^.,;:\\n]{0,30}\\b(?:belongs?\\s+to|is\\s+(?:a|an|in)|was\\s+(?:a|an|in|sorted\\s+into)|is\\s+sorted\\s+into|sorted\\s+into|house\\s+(?:is|changed\\s+to|set\\s+to))\\s+(?:house\\s+)?${houseRx}\\b`,
          'i'
        ),
        new RegExp(
          `\\b${houseRx}\\s+(?:student|witch|wizard|prefect|heir|member)\\s+${nameRx}\\b`,
          'i'
        ),
      ],
    };
    EXPLICIT_HOUSE_REGEX_CACHE.set(key, cached);
  }
  return cached;
}

function getAmbiguousHousePatterns(name: string, altHouse: string): RegExp[] {
  const key = `${name.toLowerCase()}||${altHouse.toLowerCase()}`;
  let cached = AMBIGUOUS_HOUSE_REGEX_CACHE.get(key);
  if (!cached) {
    if (AMBIGUOUS_HOUSE_REGEX_CACHE.size > 1500) {
      AMBIGUOUS_HOUSE_REGEX_CACHE.clear();
    }
    const nameRx = escapeRegex(name);
    const houseRx = escapeRegex(altHouse);
    cached = [
      new RegExp(
        `\\b${nameRx}\\b\\s+(?:is|was)\\s+(?:a|an|in)\\s+${houseRx}\\b(?!\\s+(?:common\\s+room|table|tower|dungeon|basement|corridor|dorm|students?|boys?|girls?|group|friends?))`,
        'i'
      ),
      new RegExp(
        `\\b${nameRx}\\b\\s+(?:was\\s+)?(?:sorted\\s+into|belongs?\\s+to)\\s+${houseRx}\\b`,
        'i'
      ),
      new RegExp(
        `\\b${houseRx}\\s+(?:student|witch|wizard|prefect)\\s+${nameRx}\\b`,
        'i'
      ),
    ];
    AMBIGUOUS_HOUSE_REGEX_CACHE.set(key, cached);
  }
  return cached;
}

function matchExplicitAuthorialHouseOverride(
  snippet: AttributedSourceSnippet,
  entry: CanonEntityEntry,
  altHouse: string,
  snippetLower?: string,
  entryNames?: Array<{ name: string; lower: string }>
): { matched: boolean; excerpt: string } {
  if (!snippet.isAuthorialBible) return { matched: false, excerpt: '' };

  const sentence = snippet.text.trim();
  if (!sentence) return { matched: false, excerpt: '' };

  const lower = snippetLower ?? sentence.toLowerCase();
  const altHouseLower = altHouse.toLowerCase();
  if (!lower.includes(altHouseLower)) return { matched: false, excerpt: '' };

  // Cheap static pre-filter: skip ordinary narrative sentences that contain none of the explicit override cues
  const hasImperativeHint = HAS_IMPERATIVE_OR_CONTRAST_HOUSE_HINT_RE.test(sentence);
  const hasStructuredHint = HAS_STRUCTURED_SHEET_HINT_RE.test(sentence);
  const hasExplicitAuFrame = EXPLICIT_AU_FRAME_RE.test(sentence);
  if (!hasImperativeHint && !hasStructuredHint && !hasExplicitAuFrame) {
    return { matched: false, excerpt: '' };
  }

  const names =
    entryNames ??
    [entry.canonicalName, ...(entry.aliases || [])]
      .map((n) => n.trim())
      .filter((n) => n.length >= 4)
      .sort((a, b) => b.length - a.length)
      .map((name) => ({ name, lower: name.toLowerCase() }));

  // Fast-exit before running word-boundary regexes if none of this character's names appear as a substring
  const matchingNames = names.filter((n) => lower.includes(n.lower));
  if (matchingNames.length === 0) return { matched: false, excerpt: '' };

  if (isSentencePrimarilySpokenDialogue(sentence)) return { matched: false, excerpt: '' };
  if (HYPOTHETICAL_OR_SPECULATIVE_RE.test(sentence)) return { matched: false, excerpt: '' };

  // Reject if altHouse is immediately acting as a modifier for a place/group/object rather than membership
  if (getAltHousePlaceOrGroupRegex(altHouse).test(sentence)) {
    return { matched: false, excerpt: '' };
  }

  for (const { name } of matchingNames) {
    if (!getCachedWordBoundaryRegex(name).test(sentence)) continue;
    const patterns = getExplicitHousePatterns(name, altHouse);

    // 1. Explicit imperative/override directive (does not even require extra "AU:" prefix because the verb itself is an explicit authorial command)
    // e.g. "Change Blaise Zabini's house to Hufflepuff.", "Set Harry Potter's house to Slytherin.", "Override Harry Potter's house to Slytherin."
    if (hasImperativeHint && patterns.imperative.some((rx) => rx.test(sentence))) {
      return { matched: true, excerpt: sentence };
    }

    // 2. Structured Bible character-sheet line anchored at start of line
    // e.g. "- Harry Potter — House: Slytherin", "Hermione Granger: House = Slytherin", "• Blaise Zabini (Hufflepuff)"
    if (hasStructuredHint && patterns.structured.some((rx) => rx.test(sentence))) {
      return { matched: true, excerpt: sentence };
    }

    // 3. Explicit AU-framed statement where the character is directly assigned to altHouse
    // e.g. "In this alternate universe, Harry belongs to Slytherin."
    // e.g. "Hermione is a Slytherin in this version of the story."
    // e.g. "AU Premise: In this story, Hermione Granger was sorted into Ravenclaw."
    if (hasExplicitAuFrame) {
      for (const rx of patterns.directMembership) {
        const m = sentence.match(rx);
        if (m && m[0] && !INTERACTION_OR_MOVEMENT_VERB_RE.test(m[0])) {
          return { matched: true, excerpt: sentence };
        }
      }
    }
  }

  return { matched: false, excerpt: '' };
}

/**
 * Checks whether a sentence contains an AMBIGUOUS house attribution that should ONLY be surfaced
 * as an unconfirmed suggestion (NEVER auto-applied!).
 * Still strictly excludes location visits, interactions with other houses, hypotheticals, and dialogue banter.
 */
function matchAmbiguousHouseSuggestion(
  snippet: AttributedSourceSnippet,
  entry: CanonEntityEntry,
  altHouse: string,
  snippetLower?: string,
  entryNames?: Array<{ name: string; lower: string }>
): { matched: boolean; classification: CanonEvidenceClassification; excerpt: string } {
  const sentence = snippet.text.trim();
  if (!sentence) {
    return { matched: false, classification: 'unsupported_inference', excerpt: '' };
  }

  const lower = snippetLower ?? sentence.toLowerCase();
  if (!lower.includes(altHouse.toLowerCase())) {
    return { matched: false, classification: 'unsupported_inference', excerpt: '' };
  }

  if (!HAS_AMBIGUOUS_MEMBERSHIP_HINT_RE.test(sentence)) {
    return { matched: false, classification: 'unsupported_inference', excerpt: '' };
  }

  const names =
    entryNames ??
    [entry.canonicalName, ...(entry.aliases || [])]
      .map((n) => n.trim())
      .filter((n) => n.length >= 4)
      .sort((a, b) => b.length - a.length)
      .map((name) => ({ name, lower: name.toLowerCase() }));

  const matchingNames = names.filter((n) => lower.includes(n.lower));
  if (matchingNames.length === 0) {
    return { matched: false, classification: 'unsupported_inference', excerpt: '' };
  }

  if (HYPOTHETICAL_OR_SPECULATIVE_RE.test(sentence)) {
    return { matched: false, classification: 'unsupported_inference', excerpt: '' };
  }
  if (isSentencePrimarilySpokenDialogue(sentence)) {
    return { matched: false, classification: 'dialogue', excerpt: '' };
  }

  if (getAltHousePlaceOrGroupRegex(altHouse).test(sentence)) {
    return { matched: false, classification: 'ordinary_narrative', excerpt: '' };
  }

  for (const { name } of matchingNames) {
    if (!getCachedWordBoundaryRegex(name).test(sentence)) continue;
    const ambiguousPatterns = getAmbiguousHousePatterns(name, altHouse);

    for (const rx of ambiguousPatterns) {
      const m = sentence.match(rx);
      if (m && m[0]) {
        if (
          INTERACTION_OR_MOVEMENT_VERB_RE.test(m[0]) ||
          NON_MEMBERSHIP_LOCATION_OR_INTERACTION_RE.test(m[0])
        ) {
          continue;
        }
        const classification: CanonEvidenceClassification =
          snippet.sourceType === 'story_memory_fact' ||
          snippet.sourceType === 'story_memory_event'
            ? 'auto_generated_memory'
            : snippet.isAuthorialBible
            ? 'character_description'
            : 'ordinary_narrative';
        return { matched: true, classification, excerpt: sentence };
      }
    }
  }

  return { matched: false, classification: 'unsupported_inference', excerpt: '' };
}

/**
 * Read-only diagnostic matching the LEGACY broken regex strictly to explain to the user
 * which exact sentence previously caused an unsupported false AU override. NEVER applies overrides.
 */
function matchLegacyBrokenDetectorForAudit(
  snippet: AttributedSourceSnippet,
  entry: CanonEntityEntry,
  altHouse: string,
  snippetLower?: string,
  entryNames?: Array<{ name: string; lower: string }>
): boolean {
  const lower = snippetLower ?? snippet.text.toLowerCase();
  if (!lower.includes(altHouse.toLowerCase())) return false;

  const names =
    entryNames ??
    [entry.canonicalName, ...(entry.aliases || [])]
      .filter((n) => n.trim().length >= 4)
      .map((name) => ({ name: name.trim(), lower: name.trim().toLowerCase() }));

  const matchingNames = names.filter((n) => lower.includes(n.lower));
  if (matchingNames.length === 0) return false;

  const houseRx = escapeRegex(altHouse);
  for (const { name } of matchingNames) {
    const nameRx = escapeRegex(name);
    const legacyPatterns = [
      new RegExp(`\\b${nameRx}\\b[^.\\n]{0,65}\\b(?:sorted into|is in|in|joins?|joined|of)\\s+${houseRx}\\b`, 'i'),
      new RegExp(`\\b${houseRx}\\s+(?:student|witch|wizard|prefect)\\s+${nameRx}\\b`, 'i'),
      new RegExp(`\\b(?:AU|alternate universe)[^.\\n]{0,80}\\b${nameRx}\\b[^.\\n]{0,50}\\b${houseRx}\\b`, 'i'),
    ];
    if (legacyPatterns.some((rx) => rx.test(snippet.text))) {
      return true;
    }
  }
  return false;
}

function classifyUnsupportedSnippet(snippet: AttributedSourceSnippet): CanonEvidenceClassification {
  if (
    snippet.sourceType === 'story_memory_fact' ||
    snippet.sourceType === 'story_memory_event'
  ) {
    return 'auto_generated_memory';
  }
  if (isSentencePrimarilySpokenDialogue(snippet.text)) return 'dialogue';
  if (HYPOTHETICAL_OR_SPECULATIVE_RE.test(snippet.text)) return 'inference';
  if (
    NON_MEMBERSHIP_LOCATION_OR_INTERACTION_RE.test(snippet.text) ||
    INTERACTION_OR_MOVEMENT_VERB_RE.test(snippet.text)
  ) {
    return 'ordinary_narrative';
  }
  return 'unsupported_inference';
}

/**
 * Performs a full, traceable AU analysis separating:
 * 1. Authorized active AU overrides (`effectiveDeviations`): player-configured, imported, or
 *    unambiguously explicit authorial instructions in Story/Game Bible.
 * 2. Pending unconfirmed suggestions (`pendingSuggestions`): ambiguous or Story Memory mentions
 *    requiring explicit player confirmation before ever becoming active.
 * 3. Forensic trace of blocked legacy false positives (`legacyFalsePositives`) & persisted override audit (`persistedAudit`).
 */
export function analyzeBookAuDeviations(params: {
  collection: CanonCollection | null;
  bookConfig: BookCanonConfig;
  storyBibleText?: string;
  gameBibleText?: string;
  storyMemory?: StoryMemoryState | null;
  includeSuggestionsAndAudit?: boolean;
}): BookAuAnalysisResult {
  const includeSuggestionsAndAudit = params.includeSuggestionsAndAudit !== false;
  const persisted = Array.isArray(params.bookConfig.deviations)
    ? params.bookConfig.deviations
    : [];
  const rejectedList = params.bookConfig.rejectedAuSuggestions || [];

  // Normalize persisted deviations with trustworthy provenance without silently deleting any record
  const effectiveDeviations: BookCanonDeviation[] = [];
  const persistedAudit: PersistedDeviationAuditItem[] = [];

  for (const dev of persisted) {
    // Filter out any legacy ghost record that somehow got persisted with 'implicit_au_' prefix from audit cleanly
    const isLegacyAutoLabel =
      dev.id.startsWith('implicit_au_') ||
      /Detected explicit AU override in Story\/Game Bible or Story Memory/i.test(dev.reason || '');

    let provenance: CanonDeviationProvenance = dev.provenance || 'player_manual';
    if (isLegacyAutoLabel && !dev.sourceExcerpt) {
      provenance = 'legacy_unverified';
    } else if (!dev.provenance) {
      if (dev.sourceType === 'imported_book_package') {
        provenance = 'imported_book';
      } else if (dev.id.startsWith('dev_') || dev.id.startsWith('au_dev_')) {
        provenance = 'player_manual';
      } else {
        provenance = 'player_manual';
      }
    }

    const normalizedDev: BookCanonDeviation = {
      ...dev,
      provenance,
      sourceType:
        dev.sourceType ||
        (provenance === 'imported_book'
          ? 'imported_book_package'
          : provenance === 'legacy_unverified'
          ? 'unknown'
          : 'manual_ui'),
      sourceLabel:
        dev.sourceLabel ||
        (provenance === 'player_manual'
          ? 'Explicitly configured by player'
          : provenance === 'imported_book'
          ? 'Imported from an existing book'
          : provenance === 'explicit_source_doc'
          ? 'Explicitly established in source document'
          : 'Legacy auto-detected entry (unverified)'),
      sourceClassification:
        dev.sourceClassification ||
        (provenance === 'player_manual'
          ? 'manual_override'
          : provenance === 'legacy_unverified'
          ? 'unsupported_inference'
          : 'explicit_instruction'),
      storageKind: dev.storageKind || 'explicitly_stored',
    };

    if (includeSuggestionsAndAudit) {
      if (provenance === 'legacy_unverified') {
        persistedAudit.push({
          deviation: normalizedDev,
          auditStatus: 'suspicious_unsupported',
          auditSummary:
            'Persisted without an exact supporting authorial instruction. Review and restore canon default unless intentional.',
        });
      } else if (provenance === 'imported_book') {
        persistedAudit.push({
          deviation: normalizedDev,
          auditStatus: 'imported',
          auditSummary: 'Imported from an existing book package.',
        });
      } else if (provenance === 'explicit_source_doc') {
        persistedAudit.push({
          deviation: normalizedDev,
          auditStatus: normalizedDev.sourceExcerpt ? 'verified_source' : 'suspicious_unsupported',
          auditSummary: normalizedDev.sourceExcerpt
            ? `Backed by explicit instruction in ${normalizedDev.sourceLabel}.`
            : 'Marked as source-document override but missing exact supporting excerpt.',
        });
      } else {
        persistedAudit.push({
          deviation: normalizedDev,
          auditStatus: 'verified_player',
          auditSummary: 'Explicitly configured or confirmed by the player.',
        });
      }
    }

    // Preserve persisted deviations (never silently delete existing stored overrides),
    // except never pass unconfirmed suggestions into effectiveDeviations.
    if (provenance !== 'ai_suggested_unconfirmed') {
      effectiveDeviations.push(normalizedDev);
    }
  }

  if (!params.collection) {
    return {
      effectiveDeviations,
      pendingSuggestions: [],
      legacyFalsePositives: [],
      persistedAudit,
    };
  }

  // Build attributed snippets keeping Story Bible, Game Bible, and Story Memory strictly separate
  const snippets: AttributedSourceSnippet[] = [
    ...splitIntoAttributedSentences(params.storyBibleText, 'story_bible', 'Story Bible', true),
    ...splitIntoAttributedSentences(params.gameBibleText, 'game_bible', 'Game Bible', true),
  ];

  // Story Memory NEVER creates active overrides (Pass 1 only uses authorial Bibles),
  // so only split Story Memory snippets when full suggestions/audit are requested.
  if (includeSuggestionsAndAudit && params.storyMemory) {
    for (const f of params.storyMemory.facts || []) {
      snippets.push(
        ...splitIntoAttributedSentences(
          f.summary,
          'story_memory_fact',
          'Story Memory (Fact)',
          false,
          f.id
        )
      );
    }
    for (const ev of params.storyMemory.events || []) {
      snippets.push(
        ...splitIntoAttributedSentences(
          ev.summary,
          'story_memory_event',
          'Story Memory (Event)',
          false,
          ev.id
        )
      );
    }
  }

  if (snippets.length === 0) {
    return {
      effectiveDeviations,
      pendingSuggestions: [],
      legacyFalsePositives: [],
      persistedAudit,
    };
  }

  // Derive known house/faction names dynamically from the active collection's own entries
  const houseSet = new Set<string>();
  for (const entry of params.collection.entries) {
    if (entry.category === 'house' && entry.canonicalName?.trim()) {
      houseSet.add(entry.canonicalName.trim());
    }
    if (entry.attributes?.house?.trim()) {
      houseSet.add(entry.attributes.house.trim());
    }
  }
  const collectionHouses = Array.from(houseSet);

  if (collectionHouses.length < 2) {
    return {
      effectiveDeviations,
      pendingSuggestions: [],
      legacyFalsePositives: [],
      persistedAudit,
    };
  }

  // Pre-compute lowercase text once and bucket snippets by house/faction substring
  // so characters only scan snippets that actually mention the target house/faction.
  type IndexedSnippet = { snippet: AttributedSourceSnippet; lower: string };
  const authorialSnippetsByHouse = new Map<string, IndexedSnippet[]>();
  const allSnippetsByHouse = new Map<string, IndexedSnippet[]>();
  for (const h of collectionHouses) {
    const key = h.toLowerCase();
    authorialSnippetsByHouse.set(key, []);
    allSnippetsByHouse.set(key, []);
  }
  for (const snippet of snippets) {
    const lower = snippet.text.toLowerCase();
    for (const h of collectionHouses) {
      const key = h.toLowerCase();
      if (lower.includes(key)) {
        const indexed = { snippet, lower };
        allSnippetsByHouse.get(key)!.push(indexed);
        if (snippet.isAuthorialBible) {
          authorialSnippetsByHouse.get(key)!.push(indexed);
        }
      }
    }
  }

  const charEntries = params.collection.entries.filter(
    (e) => e.category === 'character' && e.attributes?.house
  );

  const activeHouseEntityKeys = new Set<string>();
  for (const d of effectiveDeviations) {
    if (normalizeKey(d.attributeKey) === 'house') {
      activeHouseEntityKeys.add(normalizeKey(d.entityName));
    }
  }

  const pendingSuggestions: CanonAuSuggestion[] = [];
  const legacyFalsePositives: CanonAuSuggestion[] = [];

  for (const entry of charEntries) {
    const canonicalHouse = entry.attributes.house;
    const alreadyActive = activeHouseEntityKeys.has(normalizeKey(entry.canonicalName));
    if (alreadyActive) continue;

    const entryNames = [entry.canonicalName, ...(entry.aliases || [])]
      .map((n) => n.trim())
      .filter((n) => n.length >= 4)
      .sort((a, b) => b.length - a.length)
      .map((name) => ({ name, lower: name.toLowerCase() }));

    if (entryNames.length === 0) continue;

    let matchedExplicit = false;
    let matchedSuggestionKey: string | null = null;
    let matchedLegacyKey: string | null = null;

    // Pass 1: Look ONLY for explicit authorial instructions in Story Bible or Game Bible
    for (const altHouse of collectionHouses) {
      const altHouseLower = altHouse.toLowerCase();
      if (altHouseLower === canonicalHouse.toLowerCase()) continue;
      const candidateSnippets = authorialSnippetsByHouse.get(altHouseLower);
      if (!candidateSnippets || candidateSnippets.length === 0) continue;
      if (isRejectedAuCandidate(rejectedList, entry.canonicalName, 'house', altHouse)) continue;

      for (const { snippet, lower } of candidateSnippets) {
        const explicitHit = matchExplicitAuthorialHouseOverride(
          snippet,
          entry,
          altHouse,
          lower,
          entryNames
        );
        if (explicitHit.matched) {
          effectiveDeviations.push({
            id: `explicit_doc_au_${entry.id}_house`,
            entityId: entry.id,
            entityName: entry.canonicalName,
            attributeKey: 'house',
            canonicalValue: canonicalHouse,
            bookOverrideValue: altHouse,
            reason: `Explicit authorial instruction in ${snippet.sourceLabel}`,
            provenance: 'explicit_source_doc',
            sourceType: snippet.sourceType,
            sourceLabel: snippet.sourceLabel,
            sourceExcerpt: explicitHit.excerpt,
            sourceClassification: 'explicit_instruction',
            storageKind: 'inferred_from_document',
            createdAt: 0,
          });
          matchedExplicit = true;
          break;
        }
      }
      if (matchedExplicit) break;
    }

    if (!includeSuggestionsAndAudit || matchedExplicit) continue;

    // Pass 2: If not already active or explicitly authorized, look for ambiguous / Story Memory suggestions
    // (NEVER auto-applied; strictly presented as suggestions for explicit player confirmation)
    for (const altHouse of collectionHouses) {
      const altHouseLower = altHouse.toLowerCase();
      if (altHouseLower === canonicalHouse.toLowerCase()) continue;
      const candidateSnippets = allSnippetsByHouse.get(altHouseLower);
      if (!candidateSnippets || candidateSnippets.length === 0) continue;
      if (isRejectedAuCandidate(rejectedList, entry.canonicalName, 'house', altHouse)) continue;

      for (const { snippet, lower } of candidateSnippets) {
        const ambig = matchAmbiguousHouseSuggestion(snippet, entry, altHouse, lower, entryNames);
        if (ambig.matched) {
          const key = `${entry.id}::${altHouseLower}`;
          if (matchedSuggestionKey !== key) {
            matchedSuggestionKey = key;
            pendingSuggestions.push({
              id: `suggest_au_${entry.id}_house_${altHouseLower}`,
              entityId: entry.id,
              entityName: entry.canonicalName,
              attributeKey: 'house',
              canonicalValue: canonicalHouse,
              suggestedValue: altHouse,
              sourceType: snippet.sourceType,
              sourceLabel: snippet.sourceLabel,
              ...(snippet.sourceRecordId ? { sourceRecordId: snippet.sourceRecordId } : {}),
              sourceExcerpt: ambig.excerpt,
              sourceClassification: ambig.classification,
              confidence: 'ambiguous_suggestion',
              explanation:
                snippet.sourceType === 'story_memory_fact' ||
                snippet.sourceType === 'story_memory_event'
                  ? 'Found in AI-generated Story Memory. Story Memory never creates permanent AU overrides automatically — confirm only if intentional.'
                  : `Ambiguous house/faction mention in ${snippet.sourceLabel} without an explicit AU directive. Confirm only if intentional.`,
              wouldHaveTriggeredLegacyDetector: matchLegacyBrokenDetectorForAudit(
                snippet,
                entry,
                altHouse,
                lower,
                entryNames
              ),
            });
          }
          break;
        }
      }
      if (matchedSuggestionKey) break;
    }

    // Pass 3: Read-only forensic trace of snippets that the LEGACY broken detector would have falsely
    // converted into "Auto-detected from Bible/Memory" overrides (never applied!)
    for (const altHouse of collectionHouses) {
      const altHouseLower = altHouse.toLowerCase();
      if (altHouseLower === canonicalHouse.toLowerCase()) continue;
      const candidateSnippets = allSnippetsByHouse.get(altHouseLower);
      if (!candidateSnippets || candidateSnippets.length === 0) continue;
      for (const { snippet, lower } of candidateSnippets) {
        if (!matchLegacyBrokenDetectorForAudit(snippet, entry, altHouse, lower, entryNames)) {
          continue;
        }
        const key = `${entry.id}::${altHouseLower}`;
        if (matchedLegacyKey === key) continue;
        matchedLegacyKey = key;
        const classification = classifyUnsupportedSnippet(snippet);
        legacyFalsePositives.push({
          id: `legacy_fp_${entry.id}_house_${altHouseLower}`,
          entityId: entry.id,
          entityName: entry.canonicalName,
          attributeKey: 'house',
          canonicalValue: canonicalHouse,
          suggestedValue: altHouse,
          sourceType: snippet.sourceType,
          sourceLabel: snippet.sourceLabel,
          ...(snippet.sourceRecordId ? { sourceRecordId: snippet.sourceRecordId } : {}),
          sourceExcerpt: snippet.text,
          sourceClassification: classification,
          confidence: 'unsupported_legacy_match',
          explanation:
            'Unsupported inference blocked: the legacy regex matched nearby house wording without an explicit authorial AU instruction. Default canon is preserved.',
          wouldHaveTriggeredLegacyDetector: true,
        });
        break;
      }
    }
  }

  return {
    effectiveDeviations,
    pendingSuggestions,
    legacyFalsePositives,
    persistedAudit,
  };
}

/**
 * Returns ONLY authorized active book-specific AU deviations (persisted player/imported overrides
 * plus strictly explicit authorial instructions in Story/Game Bible).
 * Unconfirmed suggestions and unsupported inferences are NEVER included.
 */
export function collectEffectiveBookDeviations(params: {
  collection: CanonCollection | null;
  bookConfig: BookCanonConfig;
  storyBibleText?: string;
  gameBibleText?: string;
  storyMemory?: StoryMemoryState | null;
}): BookCanonDeviation[] {
  return analyzeBookAuDeviations({
    ...params,
    includeSuggestionsAndAudit: false,
  }).effectiveDeviations;
}

/**
 * Promotes a player-confirmed AU suggestion into a persisted BookCanonDeviation with full provenance.
 */
export function confirmAuSuggestionOnConfig(
  bookConfig: BookCanonConfig,
  suggestion: CanonAuSuggestion,
  now: number = Date.now()
): BookCanonConfig {
  const confirmedDev: BookCanonDeviation = {
    id: `dev_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    entityId: suggestion.entityId,
    entityName: suggestion.entityName,
    attributeKey: suggestion.attributeKey,
    canonicalValue: suggestion.canonicalValue,
    bookOverrideValue: suggestion.suggestedValue,
    reason: `Confirmed by player from ${suggestion.sourceLabel}`,
    provenance: 'player_manual',
    sourceType: suggestion.sourceType,
    sourceLabel: `${suggestion.sourceLabel} (Player Confirmed)`,
    ...(suggestion.sourceRecordId ? { sourceRecordId: suggestion.sourceRecordId } : {}),
    sourceExcerpt: suggestion.sourceExcerpt,
    sourceClassification: 'manual_override',
    storageKind: 'explicitly_stored',
    createdAt: now,
  };

  const nextDevs = [
    ...(bookConfig.deviations || []).filter(
      (d) =>
        !(
          normalizeKey(d.entityName) === normalizeKey(confirmedDev.entityName) &&
          normalizeKey(d.attributeKey) === normalizeKey(confirmedDev.attributeKey)
        )
    ),
    confirmedDev,
  ];

  const nextRejected = (bookConfig.rejectedAuSuggestions || []).filter(
    (r) =>
      !(
        normalizeKey(r.entityName) === normalizeKey(suggestion.entityName) &&
        normalizeKey(r.attributeKey) === normalizeKey(suggestion.attributeKey) &&
        normalizeKey(r.suggestedValue) === normalizeKey(suggestion.suggestedValue)
      )
  );

  return {
    ...bookConfig,
    deviations: nextDevs,
    ...(nextRejected.length > 0 ? { rejectedAuSuggestions: nextRejected } : { rejectedAuSuggestions: undefined }),
    updatedAt: now,
  };
}

/**
 * Records a player rejection of an AU suggestion (or suppresses an unwanted explicit-document match)
 * so it never reappears on reload without altering the underlying Story Bible or Story Memory.
 */
export function rejectAuSuggestionOnConfig(
  bookConfig: BookCanonConfig,
  candidate: { entityName: string; attributeKey: string; suggestedValue: string },
  now: number = Date.now()
): BookCanonConfig {
  const existing = bookConfig.rejectedAuSuggestions || [];
  const already = isRejectedAuCandidate(
    existing,
    candidate.entityName,
    candidate.attributeKey,
    candidate.suggestedValue
  );
  const nextRejected = already
    ? existing
    : [
        ...existing,
        {
          entityName: candidate.entityName,
          attributeKey: candidate.attributeKey,
          suggestedValue: candidate.suggestedValue,
          rejectedAt: now,
        },
      ];

  return {
    ...bookConfig,
    rejectedAuSuggestions: nextRejected,
    updatedAt: now,
  };
}

export interface CanonRetrievalResult {
  enabled: boolean;
  collectionName?: string;
  adherenceMode: CanonAdherenceMode;
  retrievedEntries: CanonEntityEntry[];
  effectiveDeviations: BookCanonDeviation[];
  bookCanonRulesIncluded?: string[];
  promptSection: string;
  summaryPreview: string;
  canonFactsReport: CanonFactsAssemblyReport;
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

function estimateCanonTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.85);
}

/**
 * Checks whether `candidate` references `target` in its relationships, attributes, or description
 * (enabling cross-entity retrieval: e.g., when Draco Malfoy is in the scene, Pansy Parkinson's
 * canon facts about Draco Malfoy are retrieved automatically even if Pansy is not present).
 */
function entryReferencesTargetEntity(
  candidate: CanonEntityEntry,
  target: CanonEntityEntry
): boolean {
  if (candidate.id === target.id) return false;
  const searchSpace = [
    ...(candidate.relationships || []).map((r) => `${r.targetName} ${r.relation}`),
    ...Object.entries(candidate.attributes || {}).map(([k, v]) => `${k} ${v}`),
    candidate.description || '',
  ]
    .filter(Boolean)
    .join(' ');
  if (!searchSpace.trim()) return false;

  if (textMentionsEntityName(searchSpace, target.canonicalName)) {
    return true;
  }
  for (const alias of target.aliases || []) {
    const clean = alias.trim();
    if (clean.length >= 4 && new RegExp(`\\b${escapeRegex(clean)}\\b`, 'i').test(searchSpace)) {
      return true;
    }
  }
  return false;
}

/**
 * Token-efficient, authority-ordered Canon Facts retrieval:
 * - ALWAYS prioritizes Tier 1–2 explicit Book Canon Facts & Rules and Confirmed Book-Specific AU Overrides
 *   so they are NEVER silently truncated behind lower-priority universe entries.
 * - Uses cross-entity relationship expansion so facts stored under Character A that concern Character B
 *   (e.g., Pansy Parkinson's feelings for Draco Malfoy) are automatically retrieved when Character B is active.
 * - Serializes full attributes, relationships, and generous descriptions without silent truncation.
 * - Non-destructively scans Story Memory, History, Character Profiles, and Summaries for conflicts.
 * - Produces a complete CanonFactsAssemblyReport reflecting the exact outgoing prompt block.
 */
export function retrieveRelevantCanonForPrompt(params: {
  collection: CanonCollection | null;
  bookConfig: BookCanonConfig;
  currentScene?: SceneConfig | null;
  playerAction?: string;
  history?: Array<{ id?: string; speaker?: string; dialogue?: string; narration?: string }>;
  storyBibleText?: string;
  gameBibleText?: string;
  storyMemory?: StoryMemoryState | null;
  bookCanonRules?: string[];
  characterProfiles?: CharacterFact[];
  storySoFarSummary?: string;
  bookId?: string;
  maxEntries?: number;
  maxChars?: number;
}): CanonRetrievalResult {
  const maxEntries = params.maxEntries ?? 10;
  const maxChars = params.maxChars ?? 6400;
  const hasExplicitBudgetCap = typeof params.maxChars === 'number';
  const now = Date.now();

  const normalizedBookCanonRules = Array.from(
    new Set(
      (params.bookCanonRules || [])
        .map((r) => (typeof r === 'string' ? r.trim() : ''))
        .filter((r) => r.length > 0)
    )
  );

  const universeCanonActive = Boolean(
    params.collection &&
      params.bookConfig.enabled &&
      params.bookConfig.adherenceMode !== 'disabled'
  );
  const codexActive = hasCodexContent(params.bookConfig.codex);

  if (!universeCanonActive && normalizedBookCanonRules.length === 0 && !codexActive) {
    const excludedUniverse: CanonFactAuditItem[] = (params.collection?.entries || []).map(
      (entry) => ({
        id: entry.id,
        label: entry.canonicalName,
        factText: entry.description || entry.canonicalName,
        sourceKind: 'universe_canon_entry',
        authorityTier: entry.isCustomOrEdited ? 1 : 5,
        included: false,
        exclusionReason:
          params.bookConfig.adherenceMode === 'disabled'
            ? 'Universe canon adherence is disabled for this book'
            : 'No active universe canon collection linked',
      })
    );
    const emptyReport: CanonFactsAssemblyReport = {
      assembledAt: now,
      bookId: params.bookId,
      collectionName: params.collection?.name,
      adherenceMode: params.bookConfig.adherenceMode,
      totalLoadedCount: excludedUniverse.length,
      loadedCounts: {
        bookCanonRules: 0,
        bookAuOverrides: 0,
        universeEntries: excludedUniverse.length,
        codexCharacters: 0,
        codexRelationships: 0,
        codexWorldLore: 0,
        codexTimelineEvents: 0,
        codexGeneralFacts: 0,
      },
      includedCount: 0,
      excludedCount: excludedUniverse.length,
      included: [],
      excluded: excludedUniverse,
      anyTruncated: false,
      anySummarized: false,
      truncationNotes: [],
      conflicts: [],
      promptSectionChars: 0,
      estimatedTokens: 0,
      promptSectionText: '',
      authorityHierarchyApplied: false,
      providerParitySignature: 'empty',
    };
    return {
      enabled: false,
      adherenceMode: 'disabled',
      retrievedEntries: [],
      effectiveDeviations: [],
      bookCanonRulesIncluded: [],
      promptSection: '',
      summaryPreview: '',
      canonFactsReport: emptyReport,
    };
  }

  // Relevance-aware Book Canon Codex retrieval (Characters, Relationships, World & Lore, Timeline, General Facts)
  const codexRetrieval = codexActive
    ? buildCodexPromptContext({
        codex: params.bookConfig.codex,
        currentScene: params.currentScene,
        playerAction: params.playerAction,
        history: params.history,
        storyMemory: params.storyMemory,
      })
    : null;

  const effectiveDeviations = universeCanonActive
    ? collectEffectiveBookDeviations({
        collection: params.collection,
        bookConfig: params.bookConfig,
        storyBibleText: params.storyBibleText,
        gameBibleText: params.gameBibleText,
        storyMemory: params.storyMemory,
      })
    : [];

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

  const scored = new Map<
    string,
    { entry: CanonEntityEntry; score: number; reason: string; matchedEntities: string[] }
  >();

  if (universeCanonActive && params.collection) {
    for (const entry of params.collection.entries) {
      let score = 0;
      const reasons: string[] = [];
      const sceneMatch = entryMatchesCorpus(entry, sceneCorpusLower);
      const actionMatch = entryMatchesCorpus(entry, actionCorpusLower);
      const historyMatch = entryMatchesCorpus(entry, recentCorpusLower);

      if (sceneMatch > 0) {
        score += sceneMatch + 40;
        reasons.push('Present in current scene');
      }
      if (actionMatch > 0) {
        score += actionMatch + 25;
        reasons.push('Referenced in player action');
      }
      if (historyMatch > 0) {
        score += Math.round(historyMatch * 0.6);
        reasons.push('Mentioned in recent conversation');
      }

      if (score > 0) {
        if (entry.isCustomOrEdited || entry.verificationStatus === 'user_custom') score += 20;
        else if (entry.verificationStatus === 'verified_canon') score += 10;
        else if (entry.verificationStatus === 'uncertain_needs_review') score -= 15;
        scored.set(entry.id, {
          entry,
          score,
          reason: reasons.join(' · '),
          matchedEntities: [entry.canonicalName],
        });
      }
    }

    const initialMatched = Array.from(scored.values());

    // 1. Pull directly referenced Hogwarts houses for matched characters
    for (const { entry } of initialMatched) {
      const houseName = entry.attributes?.house;
      if (houseName) {
        const houseEntry = params.collection.entries.find(
          (e) =>
            e.category === 'house' &&
            normalizeKey(e.canonicalName) === normalizeKey(houseName)
        );
        if (houseEntry && !scored.has(houseEntry.id)) {
          scored.set(houseEntry.id, {
            entry: houseEntry,
            score: 65,
            reason: `Linked Hogwarts house for ${entry.canonicalName}`,
            matchedEntities: [entry.canonicalName],
          });
        }
      }
    }

    // 2. Cross-entity relationship & fact expansion:
    //    If Draco Malfoy is active/mentioned, retrieve any character/entity entry (e.g., Pansy Parkinson)
    //    that has an established relationship, custom attribute, description, or AU deviation referencing Draco!
    const activeCharMatches = initialMatched.filter((m) => m.entry.category === 'character');
    for (const candidate of params.collection.entries) {
      if (scored.has(candidate.id)) continue;
      const referencingTargets: string[] = [];
      for (const active of activeCharMatches) {
        if (entryReferencesTargetEntity(candidate, active.entry)) {
          referencingTargets.push(active.entry.canonicalName);
        }
      }
      if (referencingTargets.length > 0) {
        // User-custom / user-edited cross-links get top priority so custom facts never miss the slice,
        // while generic built-in seed cross-links stay below direct scene matches and linked houses.
        const isUserCustom = Boolean(
          candidate.isCustomOrEdited || candidate.verificationStatus === 'user_custom'
        );
        const hasStructuredRel = Boolean(
          candidate.relationships && candidate.relationships.length > 0
        );
        scored.set(candidate.id, {
          entry: candidate,
          score: isUserCustom ? 95 : hasStructuredRel ? 38 : 30,
          reason: `Cross-entity link: references ${referencingTargets.join(', ')}`,
          matchedEntities: referencingTargets,
        });
      }
    }

    // 3. Also pull any collection entry that has an active Book-Specific AU Deviation referencing
    //    an active character OR directly belonging to a matched character
    for (const dev of effectiveDeviations) {
      const devEntityEntry = params.collection.entries.find(
        (e) =>
          (dev.entityId && e.id === dev.entityId) ||
          normalizeKey(e.canonicalName) === normalizeKey(dev.entityName)
      );
      if (!devEntityEntry || scored.has(devEntityEntry.id)) continue;
      const devCorpus = `${dev.entityName} ${dev.attributeKey} ${dev.bookOverrideValue} ${dev.reason || ''}`;
      const matchedActiveNames = activeCharMatches
        .filter((a) => textMentionsEntityName(devCorpus, a.entry.canonicalName))
        .map((a) => a.entry.canonicalName);
      if (matchedActiveNames.length > 0) {
        scored.set(devEntityEntry.id, {
          entry: devEntityEntry,
          score: 110,
          reason: `Book AU Override cross-link referencing ${matchedActiveNames.join(', ')}`,
          matchedEntities: matchedActiveNames,
        });
      }
    }
  }

  const allSortedScored = Array.from(scored.values()).sort(
    (a, b) => b.score - a.score || a.entry.canonicalName.localeCompare(b.entry.canonicalName)
  );
  const rankedItems = allSortedScored.slice(0, maxEntries);
  const ranked = rankedItems.map((x) => x.entry);
  const rankedIdSet = new Set(ranked.map((e) => e.id));

  // Build checkable facts & run non-destructive cross-memory conflict detection
  const checkableFacts = buildCheckableCanonFacts({
    bookCanonRules: normalizedBookCanonRules,
    effectiveDeviations,
    entries: ranked,
    allKnownEntries: params.collection?.entries || [],
  });

  const conflicts = detectCanonFactsConflicts({
    checkableFacts,
    storyMemory: params.storyMemory,
    history: params.history,
    characterProfiles: params.characterProfiles,
    storySoFarSummary: params.storySoFarSummary,
  });

  if (
    ranked.length === 0 &&
    effectiveDeviations.length === 0 &&
    normalizedBookCanonRules.length === 0 &&
    !codexRetrieval?.promptSection
  ) {
    const excludedUniverse: CanonFactAuditItem[] = [
      ...(codexRetrieval?.excludedAudit || []),
      ...(params.collection?.entries || []).map((entry) => ({
        id: entry.id,
        label: entry.canonicalName,
        factText: entry.description || entry.canonicalName,
        sourceKind: 'universe_canon_entry' as const,
        authorityTier: (entry.isCustomOrEdited ? 1 : 5) as 1 | 5,
        included: false,
        exclusionReason: 'Not relevant to current scene, active characters, or recent conversation',
      })),
    ];
    const codexData = params.bookConfig.codex;
    const emptyReport: CanonFactsAssemblyReport = {
      assembledAt: now,
      bookId: params.bookId,
      collectionName: params.collection?.name,
      adherenceMode: params.bookConfig.adherenceMode,
      totalLoadedCount: excludedUniverse.length,
      loadedCounts: {
        bookCanonRules: 0,
        bookAuOverrides: 0,
        universeEntries: params.collection?.entries.length || 0,
        codexCharacters: codexData?.characters.length || 0,
        codexRelationships: codexData?.relationships.length || 0,
        codexWorldLore: codexData?.worldLore.length || 0,
        codexTimelineEvents: codexData?.timelineEvents.length || 0,
        codexGeneralFacts: codexData?.generalFacts.length || 0,
      },
      includedCount: 0,
      excludedCount: excludedUniverse.length,
      included: [],
      excluded: excludedUniverse,
      anyTruncated: false,
      anySummarized: false,
      truncationNotes: [],
      conflicts,
      promptSectionChars: 0,
      estimatedTokens: 0,
      promptSectionText: '',
      authorityHierarchyApplied: false,
      providerParitySignature: 'empty',
    };
    return {
      enabled: universeCanonActive || codexActive,
      collectionName: params.collection?.name,
      adherenceMode: params.bookConfig.adherenceMode,
      retrievedEntries: [],
      effectiveDeviations: [],
      bookCanonRulesIncluded: [],
      promptSection: '',
      summaryPreview: '',
      canonFactsReport: emptyReport,
    };
  }

  const deviationByEntityAndKey = new Map<string, BookCanonDeviation>();
  for (const dev of effectiveDeviations) {
    deviationByEntityAndKey.set(
      `${normalizeKey(dev.entityName)}::${normalizeKey(dev.attributeKey)}`,
      dev
    );
  }

  const includedAudit: CanonFactAuditItem[] = [];
  const excludedAudit: CanonFactAuditItem[] = [];
  const truncationNotes: string[] = [];

  // 1. Tier 1: Explicit Book-Specific Canon Facts & Rules (ALWAYS included verbatim — highest priority)
  const bookRuleLines: string[] = [];
  normalizedBookCanonRules.forEach((rule, idx) => {
    bookRuleLines.push(`- ${rule}`);
    includedAudit.push({
      id: `book_rule_${idx + 1}`,
      label: `Book Canon Fact #${idx + 1}`,
      factText: rule,
      sourceKind: 'book_canon_rule',
      authorityTier: 1,
      included: true,
      inclusionReason: 'Explicit book-specific Canon Fact & Rule (Tier 1 authoritative)',
      truncated: false,
      originalChars: rule.length,
      sentChars: rule.length,
    });
  });

  // 2. Tier 1–2: Book-Specific AU Overrides (ALWAYS placed BEFORE universe entries so never truncated)
  const devLines: string[] = [];
  effectiveDeviations.forEach((d) => {
    const line = `- ${d.entityName} (${d.attributeKey}): Book AU = "${d.bookOverrideValue}"${
      d.canonicalValue ? ` (overrides default canon "${d.canonicalValue}")` : ''
    }${d.reason ? ` — ${d.reason}` : ''} [BOOK AU OVERRIDE]`;
    devLines.push(line);
    includedAudit.push({
      id: d.id,
      label: `${d.entityName} · ${d.attributeKey}`,
      factText: `${d.entityName} (${d.attributeKey}): ${d.bookOverrideValue}${
        d.reason ? ` — ${d.reason}` : ''
      }`,
      sourceKind: 'book_au_override',
      authorityTier: d.sourceType === 'canon_review_confirmation' ? 2 : 1,
      included: true,
      inclusionReason:
        d.sourceType === 'canon_review_confirmation'
          ? 'User-approved in-story Canon update (Tier 2 authoritative)'
          : 'Confirmed book-specific AU Override / Canon Fact (Tier 1 authoritative)',
      truncated: false,
      originalChars: line.length,
      sentChars: line.length,
      attributeKey: d.attributeKey,
      provenance: d.provenance || d.sourceLabel,
    });
  });

  // 3. Conflict resolution notice block (non-destructive)
  const conflictLines = conflicts.map(
    (c) =>
      `- CONFLICT DETECTED with ${c.conflictSourceLabel} ("${c.conflictExcerpt}"): ${c.resolutionDirective}`
  );

  // 4. Format Universe Reference Entries with ALL attributes, ALL relationships, and generous description
  const formattedUniverseEntries: Array<{
    item: { entry: CanonEntityEntry; score: number; reason: string; matchedEntities: string[] };
    line: string;
    truncated: boolean;
    originalChars: number;
    sentChars: number;
  }> = [];

  for (const scoredItem of rankedItems) {
    const { entry } = scoredItem;
    const attrParts: string[] = [];
    for (const [k, v] of Object.entries(entry.attributes || {})) {
      const override = deviationByEntityAndKey.get(
        `${normalizeKey(entry.canonicalName)}::${normalizeKey(k)}`
      );
      if (override) {
        attrParts.push(`${k}: ${override.bookOverrideValue} [BOOK AU OVERRIDE; default canon=${v}]`);
      } else {
        attrParts.push(`${k}: ${v}`);
      }
    }
    const attrSummary = attrParts.join('; ');
    const relParts = (entry.relationships || []).map(
      (r) => `${r.relation} -> ${r.targetName}`
    );
    const relSummary = relParts.length > 0 ? `Relationships: ${relParts.join('; ')}. ` : '';
    const srcLabel = entry.sourceReferences?.[0]?.title || 'Reference Canon';
    const uncertainTag =
      entry.verificationStatus === 'uncertain_needs_review'
        ? ' [UNCERTAIN — DO NOT TREAT AS FIRM FACT]'
        : '';
    const descLimit = hasExplicitBudgetCap && maxChars <= 2600 ? 140 : 480;
    const rawDesc = (entry.description || '').trim();
    const descTruncated = rawDesc.length > descLimit;
    const finalDesc = descTruncated ? `${rawDesc.slice(0, descLimit - 3).trimEnd()}...` : rawDesc;
    if (descTruncated) {
      truncationNotes.push(
        `${entry.canonicalName} description trimmed from ${rawDesc.length} to ${finalDesc.length} chars`
      );
    }

    const line = `• ${entry.canonicalName} (${entry.category})${uncertainTag}: ${
      attrSummary ? `${attrSummary}. ` : ''
    }${relSummary}${finalDesc} [Source: ${srcLabel}]`;
    formattedUniverseEntries.push({
      item: scoredItem,
      line,
      truncated: descTruncated,
      originalChars: rawDesc.length,
      sentChars: finalDesc.length,
    });
  }

  const header =
    universeCanonActive && params.collection
      ? `=== ESTABLISHED UNIVERSE CANON & BOOK CANON FACTS (${params.collection.name} · Mode: ${
          params.bookConfig.adherenceMode === 'strict_canon'
            ? 'STRICT CANON'
            : 'FLEXIBLE INTERPRETATION'
        } · Scene-Relevant Slice) ===`
      : `=== BOOK-SPECIFIC CANON FACTS & AUTHORITATIVE RULES ===`;

  const isTightBudget = hasExplicitBudgetCap && maxChars <= 2600;
  const directive =
    params.bookConfig.adherenceMode === 'flexible_canon'
      ? isTightBudget
        ? `[CANON AUTHORITY RULE]: Explicit Book Canon Facts & Confirmed Overrides (Tier 1–2) are authoritative constraints — never casually contradict established relationships, feelings, or identities.`
        : `[CANON AUTHORITY RULE]: Explicit Book-Specific Canon Facts & Confirmed Overrides (Tier 1–2) are authoritative world constraints — NEVER casually contradict established relationships, romantic feelings, identities, or affiliations in dialogue, narration, or thoughts. Allow legitimate story evolution or story-supported mistaken character beliefs only when grounded in depicted events. Universe reference entries serve as default context where this book has not diverged.`
      : isTightBudget
      ? `[CANON AUTHORITY RULE]: Treat Book Canon Facts, Confirmed AU Overrides, and established canon facts (relationships, feelings, houses, identities) as authoritative constraints. Never casually contradict them.`
      : `[CANON AUTHORITY RULE]: Treat Explicit Book-Specific Canon Facts, Confirmed AU Overrides, and established canonical facts (relationships, romantic feelings, motivations, Hogwarts houses, family ties, identities, affiliations, and location rules) as authoritative world constraints. NEVER contradict them in dialogue, narration, internal thoughts, or events merely for conversational flow. A character may only express a mistaken belief if grounded in explicit story evidence — NEVER invent casual denials that contradict an established Canon Fact.`;

  // Assemble in strict Authority-First order so Tier 1–2 Book Canon Codex, Rules & AU Overrides are NEVER cut off!
  const topBlocks: string[] = [header];
  if (codexRetrieval?.promptSection) {
    topBlocks.push(codexRetrieval.promptSection);
    includedAudit.push(...codexRetrieval.includedAudit);
    excludedAudit.push(...codexRetrieval.excludedAudit);
  }
  if (bookRuleLines.length > 0) {
    topBlocks.push(
      `[BOOK-SPECIFIC CANON FACTS & RULES — TIER 1 HIGHEST AUTHORITY (NEVER CONTRADICT)]:\n${bookRuleLines.join('\n')}`
    );
  }
  if (devLines.length > 0) {
    topBlocks.push(
      `[BOOK-SPECIFIC ALTERNATE-UNIVERSE (AU) OVERRIDES — TIER 1–2 TAKE PRECEDENCE OVER DEFAULT CANON]:\n${devLines.join('\n')}`
    );
  }
  if (conflictLines.length > 0) {
    topBlocks.push(
      `[DETECTED CONFLICTS WITH LOWER-PRIORITY CONTEXT — TIER 1–2 CANON FACTS TAKE PRECEDENCE]:\n${conflictLines.join('\n')}`
    );
  }

  const reservedChars =
    topBlocks.join('\n').length +
    directive.length +
    12;

  const includedUniverseLines: string[] = [];
  const finalRetrievedEntries: CanonEntityEntry[] = [];
  let runningChars = reservedChars;

  for (const formatted of formattedUniverseEntries) {
    const entry = formatted.item.entry;
    const candidateCost = formatted.line.length + 1;
    const fitsBudget =
      !hasExplicitBudgetCap ||
      includedUniverseLines.length === 0 ||
      runningChars + candidateCost <= maxChars;

    if (fitsBudget && (runningChars + candidateCost <= maxChars || !hasExplicitBudgetCap)) {
      includedUniverseLines.push(formatted.line);
      finalRetrievedEntries.push(entry);
      runningChars += candidateCost;
      includedAudit.push({
        id: entry.id,
        label: entry.canonicalName,
        factText: formatted.line,
        sourceKind: 'universe_canon_entry',
        authorityTier:
          entry.isCustomOrEdited || entry.verificationStatus === 'user_custom' ? 1 : 5,
        included: true,
        inclusionReason: formatted.item.reason,
        truncated: formatted.truncated,
        originalChars: formatted.originalChars,
        sentChars: formatted.sentChars,
        matchedEntities: formatted.item.matchedEntities,
      });
    } else {
      excludedAudit.push({
        id: entry.id,
        label: entry.canonicalName,
        factText: formatted.line,
        sourceKind: 'universe_canon_entry',
        authorityTier:
          entry.isCustomOrEdited || entry.verificationStatus === 'user_custom' ? 1 : 5,
        included: false,
        exclusionReason: `Omitted to stay within ${maxChars}-char prompt budget while preserving Tier 1–2 Book Canon Facts`,
        matchedEntities: formatted.item.matchedEntities,
      });
    }
  }

  // Record all remaining non-included universe entries with honest exclusion reasons
  if (params.collection) {
    const includedUniverseIds = new Set(finalRetrievedEntries.map((e) => e.id));
    const alreadyExcludedIds = new Set(excludedAudit.map((e) => e.id));
    for (const entry of params.collection.entries) {
      if (includedUniverseIds.has(entry.id) || alreadyExcludedIds.has(entry.id)) continue;
      let exclusionReason = 'Not relevant to current scene, active characters, or recent conversation';
      if (!universeCanonActive) {
        exclusionReason = 'Universe canon adherence is disabled for this book';
      } else if (scored.has(entry.id) && !rankedIdSet.has(entry.id)) {
        exclusionReason = `Ranked below top-${maxEntries} scene-relevant universe entries`;
      }
      excludedAudit.push({
        id: entry.id,
        label: entry.canonicalName,
        factText: entry.description || entry.canonicalName,
        sourceKind: 'universe_canon_entry',
        authorityTier:
          entry.isCustomOrEdited || entry.verificationStatus === 'user_custom' ? 1 : 5,
        included: false,
        exclusionReason,
      });
    }
  }

  let promptBody = [
    ...topBlocks,
    includedUniverseLines.length > 0 ? includedUniverseLines.join('\n') : '',
    directive,
  ]
    .filter(Boolean)
    .join('\n');

  // If caller explicitly passed a tight maxChars (e.g., unit test maxChars: 2400) and even the
  // header+directive+entries exceeded it slightly, trim safely without losing Tier 1–2 lines when possible.
  if (hasExplicitBudgetCap && promptBody.length > maxChars) {
    const beforeLen = promptBody.length;
    promptBody = promptBody.slice(0, maxChars - 3).trimEnd() + '...';
    truncationNotes.push(
      `Prompt section clipped from ${beforeLen} to ${promptBody.length} chars to honor caller maxChars=${maxChars}`
    );
  }

  const promptSection = `${promptBody}\n\n`;
  const summaryParts: string[] = [];
  if (codexRetrieval && codexRetrieval.summaryParts.length > 0) {
    summaryParts.push(...codexRetrieval.summaryParts);
  }
  if (normalizedBookCanonRules.length > 0) {
    summaryParts.push(`${normalizedBookCanonRules.length} book rules`);
  }
  if (effectiveDeviations.length > 0) {
    summaryParts.push(`${effectiveDeviations.length} AU overrides`);
  }
  if (finalRetrievedEntries.length > 0) {
    summaryParts.push(`${finalRetrievedEntries.length} canon entries`);
  }
  const summaryPreview = summaryParts.join(', ');

  const codexData = params.bookConfig.codex;
  const totalLoadedCount =
    normalizedBookCanonRules.length +
    effectiveDeviations.length +
    (params.collection?.entries.length || 0) +
    (codexData?.characters.length || 0) +
    (codexData?.relationships.length || 0) +
    (codexData?.worldLore.length || 0) +
    (codexData?.timelineEvents.length || 0) +
    (codexData?.generalFacts.length || 0);

  const canonFactsReport: CanonFactsAssemblyReport = {
    assembledAt: now,
    bookId: params.bookId,
    collectionName: params.collection?.name,
    adherenceMode: params.bookConfig.adherenceMode,
    totalLoadedCount,
    loadedCounts: {
      bookCanonRules: normalizedBookCanonRules.length,
      bookAuOverrides: effectiveDeviations.length,
      universeEntries: params.collection?.entries.length || 0,
      codexCharacters: codexData?.characters.length || 0,
      codexRelationships: codexData?.relationships.length || 0,
      codexWorldLore: codexData?.worldLore.length || 0,
      codexTimelineEvents: codexData?.timelineEvents.length || 0,
      codexGeneralFacts: codexData?.generalFacts.length || 0,
    },
    includedCount: includedAudit.length,
    excludedCount: excludedAudit.length,
    included: includedAudit,
    excluded: excludedAudit,
    anyTruncated:
      truncationNotes.length > 0 || includedAudit.some((item) => Boolean(item.truncated)),
    anySummarized: false,
    truncationNotes,
    conflicts,
    promptSectionChars: promptSection.length,
    estimatedTokens: estimateCanonTokens(promptSection),
    promptSectionText: promptSection.trim(),
    authorityHierarchyApplied: true,
    providerParitySignature: computeParitySignature(promptSection),
  };

  return {
    enabled: true,
    collectionName: params.collection?.name,
    adherenceMode: params.bookConfig.adherenceMode,
    retrievedEntries: finalRetrievedEntries,
    effectiveDeviations,
    bookCanonRulesIncluded: normalizedBookCanonRules,
    promptSection,
    summaryPreview,
    canonFactsReport,
  };
}
