import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  CanonVerificationStatus,
  ImportedStoryRecord,
} from '../../types/vn';
import {
  applyValidatedCanonImportEntries,
  collectEffectiveBookDeviations,
  createCanonCollection,
  deleteCanonEntryFromCollection,
  detectCanonImportBatches,
  loadCanonRollbackBackups,
  restoreCanonRollbackBackup,
  rollbackCanonImportBatch,
  saveCanonCollections,
  searchCanonEntries,
  upsertCanonEntryInCollection,
  validateAndParseCanonImport,
} from '../../services/canonKnowledgeService';
import {
  ExternalCanonLookupResult,
  lookupExternalCanonReference,
} from '../../services/canonLookupService';
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  GitBranch,
  Globe,
  History,
  Library,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface CanonKnowledgeModalProps {
  collections: CanonCollection[];
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  bookConfig: BookCanonConfig;
  selectedCollection: CanonCollection | null;
  onUpdateCollections: (nextCollections: CanonCollection[]) => Promise<void> | void;
  onUpdateBookCanonConfig: (nextConfig: BookCanonConfig) => Promise<void> | void;
  onClose: () => void;
}

type CanonTab = 'browse' | 'deviations' | 'add_import' | 'lookup' | 'rollback';

const CATEGORY_LABELS: Record<CanonEntityCategory, string> = {
  character: 'Character',
  house: 'House / Faction',
  family: 'Family / Lineage',
  location: 'Location',
  object_spell: 'Object / Spell',
  historical_event: 'Historical Event',
  timeline: 'Timeline Era',
};

const VERIFICATION_META: Record<
  CanonVerificationStatus,
  { label: string; className: string }
> = {
  verified_canon: {
    label: 'Verified Canon',
    className: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
  },
  external_cached: {
    label: 'External Verified',
    className: 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300',
  },
  user_custom: {
    label: 'User Custom',
    className: 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300',
  },
  uncertain_needs_review: {
    label: 'Uncertain / Review',
    className: 'bg-amber-500/20 border-amber-500/50 text-amber-300',
  },
};

export const CanonKnowledgeModal: React.FC<CanonKnowledgeModalProps> = ({
  collections,
  activeBook,
  activeStory,
  bookConfig,
  selectedCollection,
  onUpdateCollections,
  onUpdateBookCanonConfig,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<CanonTab>('browse');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CanonEntityCategory | 'all'>('all');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  // Create new universe state
  const [showNewUniverseForm, setShowNewUniverseForm] = useState(false);
  const [newUniverseName, setNewUniverseName] = useState('');
  const [newUniverseDesc, setNewUniverseDesc] = useState('');
  const [newUniverseSources, setNewUniverseSources] = useState('');

  // Add / Edit entry state
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [entryName, setEntryName] = useState('');
  const [entryCategory, setEntryCategory] = useState<CanonEntityCategory>('character');
  const [entryAliases, setEntryAliases] = useState('');
  const [entryAttributesText, setEntryAttributesText] = useState('');
  const [entryDescription, setEntryDescription] = useState('');
  const [entrySourceTitle, setEntrySourceTitle] = useState('');
  const [entrySourceUrl, setEntrySourceUrl] = useState('');
  const [entryStatus, setEntryStatus] = useState<CanonVerificationStatus>('user_custom');

  // Batch import state
  const [importText, setImportText] = useState('');
  const [importSourceLabel, setImportSourceLabel] = useState('User Reference Notes');
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [pendingImportPreview, setPendingImportPreview] =
    useState<CanonImportValidationResult | null>(null);
  const [importValidationErrors, setImportValidationErrors] = useState<string[]>([]);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  // Import rollback & forensic audit state
  const [rollbackBackups, setRollbackBackups] = useState<CanonImportRollbackBackup[]>([]);
  const [selectedRollbackBatchKey, setSelectedRollbackBatchKey] = useState<string | null>(null);
  const [rollbackPreviewSearch, setRollbackPreviewSearch] = useState('');
  const [pendingRollbackConfirmKey, setPendingRollbackConfirmKey] = useState<string | null>(null);
  const [isRollingBack, setIsRollingBack] = useState(false);

  // Book-specific AU deviation form state
  const [devEntityName, setDevEntityName] = useState('');
  const [devAttrKey, setDevAttrKey] = useState('house');
  const [devCanonicalVal, setDevCanonicalVal] = useState('');
  const [devOverrideVal, setDevOverrideVal] = useState('');
  const [devReason, setDevReason] = useState('');

  // External lookup state
  const [lookupQuery, setLookupQuery] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupResult, setLookupResult] = useState<ExternalCanonLookupResult | null>(null);

  const activeCollection = useMemo(() => {
    if (selectedCollection) return selectedCollection;
    return collections.find((c) => c.id === bookConfig.collectionId) || collections[0] || null;
  }, [selectedCollection, collections, bookConfig.collectionId]);

  const filteredEntries = useMemo(() => {
    return searchCanonEntries(activeCollection, searchQuery, categoryFilter);
  }, [activeCollection, searchQuery, categoryFilter]);

  const detectedBatches = useMemo(
    () => detectCanonImportBatches(collections),
    [collections]
  );

  const suspiciousBatches = useMemo(
    () =>
      detectedBatches.filter(
        (b) => b.looksLikePlainTextMisparse || b.entryCount >= 10
      ),
    [detectedBatches]
  );

  const activeRollbackBatch: CanonImportBatchSummary | null = useMemo(() => {
    if (detectedBatches.length === 0) return null;
    if (selectedRollbackBatchKey) {
      const match = detectedBatches.find((b) => b.batchKey === selectedRollbackBatchKey);
      if (match) return match;
    }
    return detectedBatches[0];
  }, [detectedBatches, selectedRollbackBatchKey]);

  const filteredRollbackPreview = useMemo(() => {
    if (!activeRollbackBatch) return [];
    const q = rollbackPreviewSearch.trim().toLowerCase();
    if (!q) return activeRollbackBatch.allEntriesPreview;
    return activeRollbackBatch.allEntriesPreview.filter(
      (item) =>
        item.canonicalName.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    );
  }, [activeRollbackBatch, rollbackPreviewSearch]);

  useEffect(() => {
    let mounted = true;
    loadCanonRollbackBackups().then((items) => {
      if (mounted) setRollbackBackups(items);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const effectiveDeviations = useMemo(() => {
    return collectEffectiveBookDeviations({
      collection: activeCollection,
      bookConfig,
      storyBibleText: activeStory?.editedStoryBibleText || activeStory?.originalStoryBibleText,
      gameBibleText:
        activeStory?.gameBibleText ||
        activeStory?.originalGameBibleText ||
        activeBook?.gameBibleText,
      storyMemory: activeStory?.storyMemory,
    });
  }, [activeCollection, bookConfig, activeStory, activeBook]);

  const persistCollections = async (next: CanonCollection[], notice?: string) => {
    await saveCanonCollections(next);
    await onUpdateCollections(next);
    if (notice) {
      setErrorNotice(null);
      setStatusNotice(notice);
    }
  };

  const handleSelectCollectionForBook = async (collectionId: string) => {
    const nextConfig: BookCanonConfig = {
      ...bookConfig,
      enabled: collectionId !== '' && bookConfig.adherenceMode !== 'disabled',
      collectionId: collectionId || undefined,
      adherenceMode:
        bookConfig.adherenceMode === 'disabled' && collectionId
          ? 'strict_canon'
          : bookConfig.adherenceMode,
      updatedAt: Date.now(),
    };
    await onUpdateBookCanonConfig(nextConfig);
    setStatusNotice('Updated active Canon Universe selection for this book.');
  };

  const handleChangeAdherenceMode = async (mode: CanonAdherenceMode) => {
    const nextConfig: BookCanonConfig = {
      ...bookConfig,
      enabled: mode !== 'disabled',
      collectionId: bookConfig.collectionId || activeCollection?.id,
      adherenceMode: mode,
      updatedAt: Date.now(),
    };
    await onUpdateBookCanonConfig(nextConfig);
    setStatusNotice(
      mode === 'disabled'
        ? 'Disabled Canon Knowledge enforcement for this book.'
        : `Set Canon adherence mode to ${mode === 'strict_canon' ? 'Strict Canon' : 'Flexible Interpretation'}.`
    );
  };

  const handleToggleExternalSearch = async (checked: boolean) => {
    await onUpdateBookCanonConfig({
      ...bookConfig,
      enableExternalSearch: checked,
      updatedAt: Date.now(),
    });
  };

  const handleCreateUniverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUniverseName.trim()) return;
    const sources = newUniverseSources
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const created = createCanonCollection({
      name: newUniverseName,
      description: newUniverseDesc,
      authoritativeSources: sources,
    });
    const next = [...collections, created];
    await persistCollections(next, `Created universe collection "${created.name}".`);
    await onUpdateBookCanonConfig({
      ...bookConfig,
      enabled: true,
      collectionId: created.id,
      adherenceMode:
        bookConfig.adherenceMode === 'disabled' ? 'strict_canon' : bookConfig.adherenceMode,
      updatedAt: Date.now(),
    });
    setNewUniverseName('');
    setNewUniverseDesc('');
    setNewUniverseSources('');
    setShowNewUniverseForm(false);
  };

  const startEditingEntry = (entry: CanonEntityEntry) => {
    setEditingEntryId(entry.id);
    setEntryName(entry.canonicalName);
    setEntryCategory(entry.category);
    setEntryAliases((entry.aliases || []).join(', '));
    setEntryAttributesText(
      Object.entries(entry.attributes || {})
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n')
    );
    setEntryDescription(entry.description || '');
    setEntrySourceTitle(entry.sourceReferences?.[0]?.title || '');
    setEntrySourceUrl(entry.sourceReferences?.[0]?.url || '');
    setEntryStatus(entry.verificationStatus);
    setActiveTab('add_import');
  };

  const resetEntryForm = () => {
    setEditingEntryId(null);
    setEntryName('');
    setEntryCategory('character');
    setEntryAliases('');
    setEntryAttributesText('');
    setEntryDescription('');
    setEntrySourceTitle('');
    setEntrySourceUrl('');
    setEntryStatus('user_custom');
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCollection || !entryName.trim()) return;

    const attributes: Record<string, string> = {};
    for (const line of entryAttributesText.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = line.slice(0, idx).trim();
        const val = line.slice(idx + 1).trim();
        if (key && val) attributes[key] = val;
      }
    }

    const existing = editingEntryId
      ? activeCollection.entries.find((item) => item.id === editingEntryId)
      : undefined;

    const entryId =
      editingEntryId ||
      `${activeCollection.universeSlug}_${entryCategory}_${entryName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;

    const updatedCol = upsertCanonEntryInCollection(activeCollection, {
      id: entryId,
      category: entryCategory,
      canonicalName: entryName.trim(),
      aliases: entryAliases
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      attributes,
      description: entryDescription.trim(),
      sourceReferences: entrySourceTitle.trim()
        ? [
            {
              title: entrySourceTitle.trim(),
              ...(entrySourceUrl.trim() ? { url: entrySourceUrl.trim() } : {}),
              sourceType: 'user_imported',
              reliability: 'authoritative',
              retrievedAt: Date.now(),
            },
          ]
        : existing?.sourceReferences || [
            {
              title: 'User Custom Canon Entry',
              sourceType: 'user_imported',
              reliability: 'authoritative',
              retrievedAt: Date.now(),
            },
          ],
      verificationStatus: entryStatus,
      createdAt: existing?.createdAt,
    });

    const nextCols = collections.map((c) => (c.id === updatedCol.id ? updatedCol : c));
    await persistCollections(
      nextCols,
      `${editingEntryId ? 'Updated' : 'Added'} canonical entry "${entryName.trim()}".`
    );
    resetEntryForm();
    setActiveTab('browse');
  };

  const handleDeleteEntry = async (entry: CanonEntityEntry) => {
    if (!activeCollection) return;
    const updatedCol = deleteCanonEntryFromCollection(activeCollection, entry.id);
    const nextCols = collections.map((c) => (c.id === updatedCol.id ? updatedCol : c));
    await persistCollections(nextCols, `Removed "${entry.canonicalName}" from canon collection.`);
  };

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeCollection) return;

    setErrorNotice(null);
    setStatusNotice(null);
    setImportValidationErrors([]);
    setPendingImportPreview(null);

    const extMatch = file.name.toLowerCase().match(/(\.[a-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : '';
    if (ext !== '.json' && ext !== '.txt' && ext !== '.notes') {
      const msg = `Unsupported file "${file.name}". Only structured .json or formatted .txt/.notes ("Name | category | attr: value | Description") files are allowed.`;
      setErrorNotice(msg);
      setImportValidationErrors([msg]);
      return;
    }

    try {
      const text = await file.text();
      setImportFileName(file.name);
      setImportText(text);
      if (
        !importSourceLabel.trim() ||
        importSourceLabel === 'User Reference Notes'
      ) {
        setImportSourceLabel(file.name);
      }

      const validation = validateAndParseCanonImport(activeCollection, text, {
        fileName: file.name,
        sourceLabel: file.name,
      });
      if (!validation.ok) {
        setErrorNotice(validation.error || 'Import file failed validation. No records were created.');
        setImportValidationErrors(validation.errors);
        return;
      }
      setPendingImportPreview(validation);
    } catch (err: any) {
      setErrorNotice(err?.message || `Failed to read "${file.name}". No records were created.`);
    }
  };

  const commitValidatedImport = async (validation: CanonImportValidationResult) => {
    if (!activeCollection || !validation.ok || validation.entries.length === 0) return;
    const updatedCollection = applyValidatedCanonImportEntries(
      activeCollection,
      validation.entries
    );
    const nextCols = collections.map((c) =>
      c.id === updatedCollection.id ? updatedCollection : c
    );
    await persistCollections(
      nextCols,
      `Imported ${validation.entries.length} validated canon entries into "${activeCollection.name}" (Batch: ${validation.batchId}).`
    );
    setImportText('');
    setImportFileName(null);
    setPendingImportPreview(null);
    setImportValidationErrors([]);
    setActiveTab('browse');
  };

  const handleBatchImport = async (forcePreviewOnly: boolean = false) => {
    if (!activeCollection) return;
    setErrorNotice(null);
    setStatusNotice(null);
    setImportValidationErrors([]);

    const validation = validateAndParseCanonImport(activeCollection, importText, {
      fileName: importFileName || undefined,
      sourceLabel: importSourceLabel.trim() || importFileName || 'User Imported Reference',
    });

    if (!validation.ok) {
      setPendingImportPreview(null);
      setErrorNotice(validation.error || 'Import rejected. No records were created.');
      setImportValidationErrors(validation.errors);
      return;
    }

    if (forcePreviewOnly || validation.requiresConfirmation || Boolean(importFileName)) {
      setPendingImportPreview(validation);
      return;
    }

    await commitValidatedImport(validation);
  };

  const downloadJsonBackup = (fileName: string, payload: unknown) => {
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setErrorNotice('Failed to export JSON backup file.');
    }
  };

  const handleConfirmRollbackBatch = async (batch: CanonImportBatchSummary) => {
    if (pendingRollbackConfirmKey !== batch.batchKey) return;
    setIsRollingBack(true);
    setErrorNotice(null);
    setStatusNotice(null);
    try {
      const result = await rollbackCanonImportBatch({
        collections,
        batchKey: batch.batchKey,
        confirmed: true,
      });
      await onUpdateCollections(result.updatedCollections);
      const refreshedBackups = await loadCanonRollbackBackups();
      setRollbackBackups(refreshedBackups);
      setPendingRollbackConfirmKey(null);
      setSelectedRollbackBatchKey(null);
      setRollbackPreviewSearch('');
      setStatusNotice(
        `Safely removed ${result.removedCount} imported records from "${batch.collectionName}" and saved a recoverable backup (${result.backup.backupId}). ${result.preservedCount} pre-existing records were preserved.`
      );
    } catch (err: any) {
      setErrorNotice(err?.message || 'Failed to roll back import batch.');
    } finally {
      setIsRollingBack(false);
    }
  };

  const handleRestoreBackup = async (backup: CanonImportRollbackBackup) => {
    setIsRollingBack(true);
    setErrorNotice(null);
    setStatusNotice(null);
    try {
      const result = await restoreCanonRollbackBackup({
        collections,
        backupId: backup.backupId,
      });
      await onUpdateCollections(result.updatedCollections);
      setStatusNotice(
        `Restored ${result.restoredCount} records into "${backup.collectionName}" from backup ${backup.backupId}.`
      );
    } catch (err: any) {
      setErrorNotice(err?.message || 'Failed to restore rollback backup.');
    } finally {
      setIsRollingBack(false);
    }
  };

  const handleAddDeviation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devEntityName.trim() || !devOverrideVal.trim()) return;

    const newDev: BookCanonDeviation = {
      id: `dev_${Date.now().toString(36)}`,
      entityName: devEntityName.trim(),
      attributeKey: devAttrKey.trim() || 'house',
      canonicalValue: devCanonicalVal.trim() || undefined,
      bookOverrideValue: devOverrideVal.trim(),
      reason: devReason.trim() || undefined,
      createdAt: Date.now(),
    };

    const nextDevs = [
      ...(bookConfig.deviations || []).filter(
        (d) =>
          !(
            d.entityName.toLowerCase() === newDev.entityName.toLowerCase() &&
            d.attributeKey.toLowerCase() === newDev.attributeKey.toLowerCase()
          )
      ),
      newDev,
    ];

    await onUpdateBookCanonConfig({
      ...bookConfig,
      deviations: nextDevs,
      updatedAt: Date.now(),
    });
    setDevEntityName('');
    setDevCanonicalVal('');
    setDevOverrideVal('');
    setDevReason('');
    setStatusNotice(
      `Saved Book AU override: ${newDev.entityName} (${newDev.attributeKey} = ${newDev.bookOverrideValue}).`
    );
  };

  const handleRemoveDeviation = async (devId: string) => {
    const nextDevs = (bookConfig.deviations || []).filter((d) => d.id !== devId);
    await onUpdateBookCanonConfig({
      ...bookConfig,
      deviations: nextDevs,
      updatedAt: Date.now(),
    });
    setStatusNotice('Removed book-specific AU deviation.');
  };

  const handleRunLookup = async (forceRefresh: boolean = false) => {
    if (!activeCollection || !lookupQuery.trim()) return;
    setIsLookingUp(true);
    setErrorNotice(null);
    setStatusNotice(null);
    try {
      const result = await lookupExternalCanonReference({
        query: lookupQuery,
        collection: activeCollection,
        forceRefresh,
      });
      setLookupResult(result);
    } catch (err: any) {
      setErrorNotice(err?.message || 'External canon lookup failed.');
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleSaveLookupResult = async () => {
    if (!activeCollection || !lookupResult) return;
    const updatedCol = upsertCanonEntryInCollection(activeCollection, {
      ...lookupResult.entry,
      isCustomOrEdited: true,
    });
    const nextCols = collections.map((c) => (c.id === updatedCol.id ? updatedCol : c));
    await persistCollections(
      nextCols,
      `Saved "${lookupResult.entry.canonicalName}" into ${activeCollection.name}.`
    );
    setActiveTab('browse');
    setSearchQuery(lookupResult.entry.canonicalName);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="canon-knowledge-modal-title"
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-5xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Library className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2
                id="canon-knowledge-modal-title"
                className="text-base font-bold text-slate-100 flex items-center gap-2"
              >
                Canon Knowledge Base
                {activeCollection && (
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-500/15 border border-amber-500/40 text-amber-300">
                    {activeCollection.name} ({activeCollection.entries.length} entries)
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-400">
                Reference facts from established fictional universes — strictly separated from Book-Specific Story Memory &amp; AU Overrides.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            aria-label="Close Canon Knowledge modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Universe & Per-Book Adherence Controls */}
        <div className="px-6 py-3.5 bg-slate-950/40 border-b border-slate-800 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                Active Universe Collection
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={activeCollection?.id || ''}
                  onChange={(e) => handleSelectCollectionForBook(e.target.value)}
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                >
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.entries.length})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowNewUniverseForm(!showNewUniverseForm)}
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0"
                  title="Create a new fictional universe canon collection"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                Book Adherence Mode ({activeBook?.title || 'Active Book'})
              </label>
              <select
                value={bookConfig.adherenceMode}
                onChange={(e) => handleChangeAdherenceMode(e.target.value as CanonAdherenceMode)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="strict_canon">Strict Canon (Auto-correct unambiguous errors)</option>
                <option value="flexible_canon">Flexible Interpretation (Pause &amp; ask on conflict)</option>
                <option value="disabled">Disabled for This Book</option>
              </select>
            </div>

            <div className="flex items-center justify-between md:justify-end gap-3 pb-1">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bookConfig.enableExternalSearch)}
                  onChange={(e) => handleToggleExternalSearch(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500"
                />
                <span>Allow external web lookup</span>
              </label>
            </div>
          </div>

          {showNewUniverseForm && (
            <form
              onSubmit={handleCreateUniverse}
              className="p-3.5 rounded-xl bg-slate-900 border border-amber-500/40 grid grid-cols-1 md:grid-cols-3 gap-2.5"
            >
              <input
                type="text"
                value={newUniverseName}
                onChange={(e) => setNewUniverseName(e.target.value)}
                placeholder="Universe name (e.g. Mistborn, Percy Jackson)"
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                required
              />
              <input
                type="text"
                value={newUniverseDesc}
                onChange={(e) => setNewUniverseDesc(e.target.value)}
                placeholder="Short description..."
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
              />
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newUniverseSources}
                  onChange={(e) => setNewUniverseSources(e.target.value)}
                  placeholder="Authoritative domains (comma-sep)"
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg cursor-pointer"
                >
                  Create
                </button>
              </div>
            </form>
          )}

          {/* Tab Navigation */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {[
              { id: 'browse', label: 'Browse & Search', icon: Search },
              {
                id: 'deviations',
                label: `Book AU Overrides (${effectiveDeviations.length})`,
                icon: GitBranch,
              },
              { id: 'add_import', label: editingEntryId ? 'Edit Entry' : 'Add / Import Facts', icon: Upload },
              { id: 'lookup', label: 'External Reference Lookup', icon: Globe },
              {
                id: 'rollback',
                label: `Import Rollback & Audit${detectedBatches.length > 0 ? ` (${detectedBatches.length})` : ''}`,
                icon: History,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              const isAlertRollback =
                tab.id === 'rollback' && suspiciousBatches.length > 0 && !isActive;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as CanonTab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                      : isAlertRollback
                      ? 'bg-red-500/15 hover:bg-red-500/25 text-red-200 border border-red-500/40'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Non-destructive suspicious batch alert banner */}
        {suspiciousBatches.length > 0 && activeTab !== 'rollback' && (
          <div className="px-6 pt-3">
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-amber-100">
                    Detected {suspiciousBatches[0].entryCount} batch-imported records in "{suspiciousBatches[0].collectionName}"
                    {suspiciousBatches[0].looksLikePlainTextMisparse
                      ? ' (looks like a misparsed plain-text .txt import)'
                      : ''}
                  </p>
                  <p className="text-[11px] text-amber-200/80">
                    No records have been modified. Inspect the affected records and confirm a safe rollback (saving a backup first) while keeping all {suspiciousBatches[0].preExistingCount} pre-existing records intact.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedRollbackBatchKey(suspiciousBatches[0].batchKey);
                  setPendingRollbackConfirmKey(null);
                  setActiveTab('rollback');
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs shrink-0 cursor-pointer"
              >
                Inspect &amp; Roll Back Batch
              </button>
            </div>
          </div>
        )}

        {/* Notices */}
        {(statusNotice || errorNotice) && (
          <div className="px-6 pt-3">
            {statusNotice && (
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {statusNotice}
                </span>
                <button
                  type="button"
                  onClick={() => setStatusNotice(null)}
                  className="text-emerald-300/70 hover:text-emerald-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {errorNotice && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1.5 min-w-0">
                    <p className="leading-relaxed break-words">{errorNotice}</p>
                    {(errorNotice.includes('402') ||
                      errorNotice.toLowerCase().includes('prepayment credits') ||
                      errorNotice.toLowerCase().includes('quota')) && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-amber-200/90">
                        <span>
                          Local canon entries and manual/batch imports continue working without API credits.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (lookupQuery.trim() && !entryName.trim()) {
                              setEntryName(lookupQuery.trim());
                            }
                            setErrorNotice(null);
                            setActiveTab('add_import');
                          }}
                          className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 hover:bg-amber-500/30 font-medium cursor-pointer"
                        >
                          Add "{lookupQuery.trim() || 'Entry'}" Manually
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorNotice(null)}
                  className="text-red-300/70 hover:text-red-200 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {activeTab === 'browse' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search characters, Hogwarts houses, families, locations, spells, events..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as CanonEntityCategory | 'all')}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100"
                >
                  <option value="all">All Categories ({activeCollection?.entries.length || 0})</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              {filteredEntries.length === 0 ? (
                <div className="p-8 text-center border border-dashed border-slate-800 rounded-xl text-xs text-slate-400 space-y-2">
                  <p>No canon entries match "{searchQuery}".</p>
                  {searchQuery.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setLookupQuery(searchQuery);
                        setActiveTab('lookup');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 font-medium cursor-pointer"
                    >
                      Look up "{searchQuery}" externally
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredEntries.map((entry) => {
                    const verMeta = VERIFICATION_META[entry.verificationStatus];
                    const hasAuOverride = effectiveDeviations.find(
                      (d) => d.entityName.toLowerCase() === entry.canonicalName.toLowerCase()
                    );
                    return (
                      <div
                        key={entry.id}
                        className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-slate-700 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-sm font-bold text-slate-100">
                                {entry.canonicalName}
                              </h3>
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                                {CATEGORY_LABELS[entry.category]}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] border ${verMeta.className}`}
                              >
                                {verMeta.label}
                              </span>
                              {hasAuOverride && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] bg-purple-500/20 border border-purple-500/40 text-purple-200 font-semibold">
                                  Book AU: {hasAuOverride.bookOverrideValue}
                                </span>
                              )}
                            </div>
                            {entry.aliases && entry.aliases.length > 0 && (
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                Aliases: {entry.aliases.join(', ')}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setDevEntityName(entry.canonicalName);
                                setDevAttrKey(entry.attributes?.house ? 'house' : 'status');
                                setDevCanonicalVal(entry.attributes?.house || '');
                                setActiveTab('deviations');
                              }}
                              className="p-1.5 text-slate-400 hover:text-purple-300 rounded-lg hover:bg-slate-800 cursor-pointer"
                              title="Create Book-Specific AU Deviation for this entity"
                            >
                              <GitBranch className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditingEntry(entry)}
                              className="p-1.5 text-slate-400 hover:text-amber-300 rounded-lg hover:bg-slate-800 cursor-pointer"
                              title="Edit canon entry"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(entry)}
                              className="p-1.5 text-slate-400 hover:text-red-400 rounded-lg hover:bg-slate-800 cursor-pointer"
                              title="Delete canon entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {Object.keys(entry.attributes || {}).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {Object.entries(entry.attributes).map(([k, v]) => (
                              <span
                                key={k}
                                className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-200 font-mono"
                              >
                                <span className="text-slate-400">{k}:</span> {v}
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="text-xs text-slate-300 leading-relaxed">{entry.description}</p>

                        {entry.sourceReferences && entry.sourceReferences.length > 0 && (
                          <div className="pt-1 border-t border-slate-900 flex flex-wrap gap-2">
                            {entry.sourceReferences.map((src, idx) =>
                              src.url ? (
                                <a
                                  key={idx}
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 hover:underline"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  {src.title}
                                </a>
                              ) : (
                                <span key={idx} className="text-[11px] text-slate-400">
                                  Source: {src.title}
                                </span>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'deviations' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-purple-950/30 border border-purple-500/30 text-xs text-purple-200">
                <strong>Book-Specific Alternate-Universe (AU) Overrides:</strong> Facts here apply{' '}
                <em>only to the current book</em> and override default universe canon cleanly without altering the shared universe canon database or Story Memory.
              </div>

              <form
                onSubmit={handleAddDeviation}
                className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
              >
                <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  Add Book-Specific AU Deviation
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={devEntityName}
                    onChange={(e) => setDevEntityName(e.target.value)}
                    placeholder="Entity name (e.g. Hermione Granger)"
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    required
                  />
                  <input
                    type="text"
                    value={devAttrKey}
                    onChange={(e) => setDevAttrKey(e.target.value)}
                    placeholder="Attribute (e.g. house)"
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    required
                  />
                  <input
                    type="text"
                    value={devCanonicalVal}
                    onChange={(e) => setDevCanonicalVal(e.target.value)}
                    placeholder="Default canon (optional, e.g. Gryffindor)"
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <input
                    type="text"
                    value={devOverrideVal}
                    onChange={(e) => setDevOverrideVal(e.target.value)}
                    placeholder="Book AU value (e.g. Slytherin)"
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    required
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={devReason}
                    onChange={(e) => setDevReason(e.target.value)}
                    placeholder="Reason / premise note (optional)"
                    className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    className="px-4 py-1.5 bg-purple-500 hover:bg-purple-400 text-slate-950 font-semibold text-xs rounded-lg cursor-pointer"
                  >
                    Save AU Override
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {effectiveDeviations.length === 0 ? (
                  <p className="text-xs text-slate-400 italic p-4 text-center border border-dashed border-slate-800 rounded-xl">
                    No book-specific AU deviations active. Default canon facts apply cleanly.
                  </p>
                ) : (
                  effectiveDeviations.map((dev) => {
                    const isImplicit = dev.id.startsWith('implicit_au_');
                    return (
                      <div
                        key={dev.id}
                        className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-100">{dev.entityName}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                              {dev.attributeKey}
                            </span>
                            {isImplicit && (
                              <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-[10px] text-cyan-300">
                                Auto-detected from Bible/Memory
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-purple-300">
                            Book AU: <strong>{dev.bookOverrideValue}</strong>
                            {dev.canonicalValue ? (
                              <span className="text-slate-400">
                                {' '}
                                (overrides default canon "{dev.canonicalValue}")
                              </span>
                            ) : null}
                          </p>
                          {dev.reason && <p className="text-[11px] text-slate-400">{dev.reason}</p>}
                        </div>
                        {!isImplicit && (
                          <button
                            type="button"
                            onClick={() => handleRemoveDeviation(dev.id)}
                            className="p-1.5 text-slate-400 hover:text-red-400 rounded-lg hover:bg-slate-800 cursor-pointer"
                            title="Delete AU deviation"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {activeTab === 'add_import' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form
                onSubmit={handleSaveEntry}
                className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
                    <BookMarked className="w-4 h-4 text-amber-400" />
                    {editingEntryId ? 'Edit Canon Entry' : 'Add Custom Fact / Correction'}
                  </h3>
                  {editingEntryId && (
                    <button
                      type="button"
                      onClick={resetEntryForm}
                      className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Canonical Name</label>
                    <input
                      type="text"
                      value={entryName}
                      onChange={(e) => setEntryName(e.target.value)}
                      placeholder="e.g. Minerva McGonagall"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Category</label>
                    <select
                      value={entryCategory}
                      onChange={(e) => setEntryCategory(e.target.value as CanonEntityCategory)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    >
                      {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Aliases (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={entryAliases}
                      onChange={(e) => setEntryAliases(e.target.value)}
                      placeholder="e.g. Professor McGonagall, Minnie"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Verification</label>
                    <select
                      value={entryStatus}
                      onChange={(e) => setEntryStatus(e.target.value as CanonVerificationStatus)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    >
                      <option value="user_custom">User Custom</option>
                      <option value="verified_canon">Verified Canon</option>
                      <option value="uncertain_needs_review">Uncertain / Needs Review</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Structured Attributes (one per line: key: value)
                  </label>
                  <textarea
                    rows={3}
                    value={entryAttributesText}
                    onChange={(e) => setEntryAttributesText(e.target.value)}
                    placeholder={'house: Gryffindor\nrole: Transfiguration Professor'}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Factual Description</label>
                  <textarea
                    rows={3}
                    value={entryDescription}
                    onChange={(e) => setEntryDescription(e.target.value)}
                    placeholder="Concise established canon summary without speculation..."
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={entrySourceTitle}
                    onChange={(e) => setEntrySourceTitle(e.target.value)}
                    placeholder="Source title (e.g. Wizarding World)"
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <input
                    type="url"
                    value={entrySourceUrl}
                    onChange={(e) => setEntrySourceUrl(e.target.value)}
                    placeholder="Source URL (optional)"
                    className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-xl cursor-pointer"
                >
                  {editingEntryId ? 'Update Canon Entry' : 'Save Entry to Universe'}
                </button>
              </form>

              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
                    <Upload className="w-4 h-4 text-cyan-400" />
                    Import Reference JSON or Notes
                  </h3>
                  <div className="flex items-center gap-2">
                    <input
                      ref={importFileInputRef}
                      type="file"
                      accept=".json,.txt,.notes"
                      onChange={handleImportFileSelected}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => importFileInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-cyan-300 flex items-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Upload .json / .txt / .notes
                    </button>
                    {importFileName && (
                      <button
                        type="button"
                        onClick={() => {
                          setImportFileName(null);
                          setPendingImportPreview(null);
                          setImportValidationErrors([]);
                        }}
                        className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        Clear File
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Paste valid JSON (<code className="text-cyan-300">[{'{'} "canonicalName", "category", "attributes", "description" {'}'}]</code>) or strictly pipe-delimited notes formatted as:{' '}
                  <code className="text-cyan-300">
                    Name | category | attr: value; attr2: value2 | Description
                  </code>
                  . Plain prose files are rejected atomically before any records are created.
                </p>

                {importFileName && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-[11px] text-cyan-200 flex items-center justify-between">
                    <span>Selected file: <strong>{importFileName}</strong></span>
                    <span>{importText.split(/\r?\n/).length} lines</span>
                  </div>
                )}

                <input
                  type="text"
                  value={importSourceLabel}
                  onChange={(e) => setImportSourceLabel(e.target.value)}
                  placeholder="Reference source label..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <textarea
                  rows={8}
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    setPendingImportPreview(null);
                    setImportValidationErrors([]);
                  }}
                  placeholder={
                    'Vin | character | metal: Allomancer (Mistborn) | Street urchin turned Mistborn in Luthadel.\nLuthadel | location | empire: Final Empire | Capital city of the Final Empire.'
                  }
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
                />

                {importValidationErrors.length > 0 && (
                  <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 space-y-1.5 text-[11px] text-red-200">
                    <p className="font-semibold text-red-100">
                      Validation Failed — 0 records created:
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5 max-h-32 overflow-y-auto font-mono">
                      {importValidationErrors.map((errMsg, idx) => (
                        <li key={idx}>{errMsg}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {pendingImportPreview && pendingImportPreview.ok && (
                  <div className="p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/40 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-cyan-100">
                          Import Preview Ready: {pendingImportPreview.entries.length} Valid{' '}
                          {pendingImportPreview.format === 'json' ? 'JSON' : 'Line-Note'} Entries
                        </p>
                        <p className="text-[11px] text-cyan-200/80">
                          Target: {activeCollection?.name} • Batch ID: {pendingImportPreview.batchId} •{' '}
                          {pendingImportPreview.requiresConfirmation
                            ? 'Large import confirmation required before saving.'
                            : 'Review entries below and confirm.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingImportPreview(null)}
                        className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                      {pendingImportPreview.entries.slice(0, 15).map((entry, idx) => (
                        <div
                          key={entry.id}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="truncate">
                            <span className="text-slate-500 mr-1.5">#{idx + 1}</span>
                            <span className="font-semibold text-slate-100">
                              {entry.canonicalName}
                            </span>
                            <span className="text-slate-400 ml-2 truncate">
                              — {entry.description}
                            </span>
                          </div>
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 text-[10px] shrink-0">
                            {entry.category}
                          </span>
                        </div>
                      ))}
                      {pendingImportPreview.entries.length > 15 && (
                        <p className="text-[11px] text-cyan-300/80 italic px-1">
                          ...and {pendingImportPreview.entries.length - 15} more validated entries.
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => commitValidatedImport(pendingImportPreview)}
                        className="flex-1 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded-xl cursor-pointer"
                      >
                        Confirm Import ({pendingImportPreview.entries.length} Entries)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingImportPreview(null)}
                        className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-xl cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleBatchImport(true)}
                    disabled={!importText.trim()}
                    className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 font-medium text-xs rounded-xl cursor-pointer"
                  >
                    Validate &amp; Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBatchImport(false)}
                    disabled={!importText.trim()}
                    className="flex-1 py-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-xl cursor-pointer"
                  >
                    Validate &amp; Import into {activeCollection?.name || 'Collection'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'lookup' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-cyan-950/30 border border-cyan-500/30 text-xs text-cyan-200 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-cyan-400" />
                  Source-Verified Reference Lookup &amp; Persistent Cache
                </p>
                <p className="text-[11px] text-cyan-200/80">
                  Checks local verified canon first, then cached external results, and only runs a grounded web search (prioritizing authoritative sources like Wizarding World / HP Lexicon) if missing. Unverified forum/fan theories are flagged as Uncertain.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRunLookup(false);
                  }}
                  placeholder={`Search ${activeCollection?.name || 'universe'} lore (e.g. Tonks, Felix Felicis, Room of Requirement)...`}
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                />
                <button
                  type="button"
                  disabled={isLookingUp || !lookupQuery.trim()}
                  onClick={() => handleRunLookup(false)}
                  className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isLookingUp ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Globe className="w-3.5 h-3.5" />
                  )}
                  Lookup Reference
                </button>
                <button
                  type="button"
                  disabled={isLookingUp || !lookupQuery.trim()}
                  onClick={() => handleRunLookup(true)}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 text-xs rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                  title="Force fresh web search bypassing cache"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>

              {lookupResult && (
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-700 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-100">
                        {lookupResult.entry.canonicalName}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] border ${
                          VERIFICATION_META[lookupResult.entry.verificationStatus].className
                        }`}
                      >
                        {VERIFICATION_META[lookupResult.entry.verificationStatus].label}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                        {lookupResult.hitSource === 'local_verified'
                          ? 'Hit: Local Verified DB (No web call)'
                          : lookupResult.hitSource === 'cache'
                          ? 'Hit: Persistent Cache (No web call)'
                          : 'Hit: Live Grounded Web Search'}
                      </span>
                    </div>

                    {lookupResult.hitSource !== 'local_verified' && (
                      <button
                        type="button"
                        onClick={handleSaveLookupResult}
                        className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded-lg flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Save to Collection
                      </button>
                    )}
                  </div>

                  {Object.keys(lookupResult.entry.attributes || {}).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(lookupResult.entry.attributes).map(([k, v]) => (
                        <span
                          key={k}
                          className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-200"
                        >
                          <span className="text-slate-400">{k}:</span> {v}
                        </span>
                      ))}
                    </div>
                  )}

                  <p className="text-xs text-slate-200 leading-relaxed">
                    {lookupResult.entry.description}
                  </p>

                  {lookupResult.uncertainNotes && (
                    <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px]">
                      <strong>Uncertainty / Verification Note:</strong> {lookupResult.uncertainNotes}
                    </div>
                  )}

                  {lookupResult.entry.sourceReferences &&
                    lookupResult.entry.sourceReferences.length > 0 && (
                      <div className="pt-2 border-t border-slate-800 space-y-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                          Source Citations
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {lookupResult.entry.sourceReferences.map((src, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-900 border border-slate-800 text-[11px]"
                            >
                              {src.url ? (
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-cyan-400 hover:underline flex items-center gap-1"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  {src.title}
                                </a>
                              ) : (
                                <span className="text-slate-300">{src.title}</span>
                              )}
                              <span
                                className={`text-[9px] px-1 rounded ${
                                  src.reliability === 'authoritative'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : src.reliability === 'secondary'
                                    ? 'bg-cyan-500/20 text-cyan-300'
                                    : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {src.reliability}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'rollback' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-100 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <History className="w-4 h-4 text-amber-400" />
                  Forensic Import Inspection &amp; Safe Batch Rollback
                </p>
                <p className="text-[11px] text-amber-200/80">
                  Identifies records created by a specific batch import (via batch ID, import timestamp, and indexed ID token) without touching pre-existing verified canon, manual custom entries, books, story progress, characters, or assets. A recoverable JSON backup is automatically saved before any deletion.
                </p>
              </div>

              {detectedBatches.length === 0 ? (
                <div className="p-8 text-center border border-dashed border-slate-800 rounded-xl text-xs text-slate-400 space-y-1.5">
                  <p className="font-medium text-slate-300">No batch-imported canon records detected.</p>
                  <p className="text-[11px]">
                    All existing entries appear to be curated canon seeds, cached external lookups, or individual manual entries.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Detected Batch Selector */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {detectedBatches.map((batch) => {
                      const isSelected = activeRollbackBatch?.batchKey === batch.batchKey;
                      return (
                        <button
                          key={batch.batchKey}
                          type="button"
                          onClick={() => {
                            setSelectedRollbackBatchKey(batch.batchKey);
                            setPendingRollbackConfirmKey(null);
                          }}
                          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                            isSelected
                              ? 'bg-slate-900 border-amber-500/60'
                              : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-100 truncate">
                              {batch.collectionName} — {batch.sourceLabel}
                            </span>
                            {batch.looksLikePlainTextMisparse && (
                              <span className="px-1.5 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-[10px] font-semibold text-red-200 shrink-0">
                                Likely .txt Misparse
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="text-red-300 font-semibold">
                              {batch.entryCount} records to remove
                            </span>
                            <span className="text-slate-500">•</span>
                            <span className="text-emerald-300">
                              {batch.preExistingCount} pre-existing preserved
                            </span>
                            <span className="text-slate-500">•</span>
                            <span className="text-slate-400">
                              {new Date(batch.createdAt).toLocaleString()}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Active Batch Inspection & Explicit Confirmation */}
                  {activeRollbackBatch && (
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div>
                          <h3 className="text-sm font-bold text-slate-100">
                            Selected Batch: {activeRollbackBatch.entryCount} Records in "{activeRollbackBatch.collectionName}"
                          </h3>
                          <p className="text-[11px] text-slate-400">
                            Source: {activeRollbackBatch.sourceLabel} • Imported:{' '}
                            {new Date(activeRollbackBatch.createdAt).toLocaleString()} • Pre-existing untouched:{' '}
                            <strong className="text-emerald-300">
                              {activeRollbackBatch.preExistingCount}
                            </strong>
                            {activeRollbackBatch.plainTextPlaceholderCount > 0 && (
                              <>
                                {' '}
                                • Plain-text placeholder/prose matches:{' '}
                                <strong className="text-amber-300">
                                  {activeRollbackBatch.plainTextPlaceholderCount}
                                </strong>
                              </>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              downloadJsonBackup(
                                `canon-batch-preview-${activeRollbackBatch.collectionId}.json`,
                                {
                                  exportedAt: new Date().toISOString(),
                                  batch: activeRollbackBatch,
                                }
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Export Preview JSON
                          </button>
                          {pendingRollbackConfirmKey !== activeRollbackBatch.batchKey && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingRollbackConfirmKey(activeRollbackBatch.batchKey)
                              }
                              className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Prepare Safe Rollback...
                            </button>
                          )}
                        </div>
                      </div>

                      {pendingRollbackConfirmKey === activeRollbackBatch.batchKey && (
                        <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-500/50 space-y-2.5">
                          <p className="text-xs text-red-100 font-semibold">
                            Confirm Removal of {activeRollbackBatch.entryCount} Batch-Imported Records
                          </p>
                          <p className="text-[11px] text-red-200/90 leading-relaxed">
                            Only the <strong>{activeRollbackBatch.entryCount}</strong> records listed below will be deleted from{' '}
                            <strong>{activeRollbackBatch.collectionName}</strong>. A recoverable backup will be saved automatically before deletion. All{' '}
                            <strong>{activeRollbackBatch.preExistingCount}</strong> pre-existing canon records, plus all books, story progress, characters, assets, and settings, remain completely untouched.
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isRollingBack}
                              onClick={() => handleConfirmRollbackBatch(activeRollbackBatch)}
                              className="px-4 py-2 rounded-lg bg-red-500 hover:bg-red-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                            >
                              {isRollingBack ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              Confirm Rollback &amp; Save Backup (Remove {activeRollbackBatch.entryCount} Records)
                            </button>
                            <button
                              type="button"
                              disabled={isRollingBack}
                              onClick={() => setPendingRollbackConfirmKey(null)}
                              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={rollbackPreviewSearch}
                          onChange={(e) => setRollbackPreviewSearch(e.target.value)}
                          placeholder={`Filter all ${activeRollbackBatch.entryCount} records selected for deletion...`}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100"
                        />
                      </div>

                      <div className="max-h-64 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800/80 bg-slate-900/50">
                        {filteredRollbackPreview.map((item, idx) => (
                          <div
                            key={item.id}
                            className="px-3 py-2 text-[11px] flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-slate-500 font-mono">#{idx + 1}</span>
                                <span className="font-semibold text-slate-100 truncate">
                                  {item.canonicalName}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] shrink-0">
                                  {item.category}
                                </span>
                              </div>
                              <p className="text-slate-400 truncate">{item.description}</p>
                            </div>
                            <span className="text-[10px] font-mono text-slate-500 shrink-0">
                              {item.id.slice(-14)}
                            </span>
                          </div>
                        ))}
                        {filteredRollbackPreview.length === 0 && (
                          <p className="p-4 text-center text-xs text-slate-400">
                            No records in this batch match "{rollbackPreviewSearch}".
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Saved Recoverable Backups */}
              {rollbackBackups.length > 0 && (
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                  <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                    <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
                    Recoverable Rollback Backups ({rollbackBackups.length})
                  </h3>
                  <div className="space-y-2">
                    {rollbackBackups.map((backup) => (
                      <div
                        key={backup.backupId}
                        className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-100">
                            {backup.collectionName} — {backup.deletedCount} records backed up
                          </p>
                          <p className="text-[11px] text-slate-400">
                            Source: {backup.sourceLabel} • Backed up:{' '}
                            {new Date(backup.createdAt).toLocaleString()} • ID: {backup.backupId}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              downloadJsonBackup(
                                `canon-rollback-backup-${backup.backupId}.json`,
                                backup
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            JSON
                          </button>
                          <button
                            type="button"
                            disabled={isRollingBack}
                            onClick={() => handleRestoreBackup(backup)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore Backup
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
