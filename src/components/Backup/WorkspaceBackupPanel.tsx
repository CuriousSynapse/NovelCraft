import React, { useState, useRef, useEffect } from 'react';
import {
  BookExportPackage,
  BookRecord,
  WorkspaceBackupMetadata,
  WorkspaceBackupPreview,
  WorkspaceBackupProgress,
  WorkspaceRestoreResult,
} from '../../types/vn';
import {
  exportFullWorkspaceBackup,
  formatWorkspaceFileSize,
  getLastWorkspaceBackupMetadata,
  restoreFullWorkspaceBackup,
  validateAndPreviewWorkspaceBackup,
} from '../../services/workspaceBackupService';
import { assetRepository } from '../../services/storage/assetRepository';
import { BookManagerService } from '../../services/bookManager';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  FileArchive,
  GitMerge,
  HardDrive,
  Info,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';

interface WorkspaceBackupPanelProps {
  books: BookRecord[];
  onRefresh: () => Promise<void>;
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const WorkspaceBackupPanel: React.FC<WorkspaceBackupPanelProps> = ({
  books,
  onRefresh,
}) => {
  const [lastBackupMeta, setLastBackupMeta] = useState<WorkspaceBackupMetadata | null>(() =>
    getLastWorkspaceBackupMetadata()
  );
  const [selectedBookId, setSelectedBookId] = useState<string>(books[0]?.id || '');

  useEffect(() => {
    if (!selectedBookId && books[0]?.id) {
      setSelectedBookId(books[0].id);
    } else if (selectedBookId && books.length > 0 && !books.some((b) => b.id === selectedBookId)) {
      setSelectedBookId(books[0].id);
    }
  }, [books, selectedBookId]);

  // Optional encrypted credential export
  const [encryptCredentials, setEncryptCredentials] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');

  // Progress & status
  const [isBusy, setIsBusy] = useState(false);
  const [progress, setProgress] = useState<WorkspaceBackupProgress | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastExportSize, setLastExportSize] = useState<number | null>(
    lastBackupMeta?.fileSize ?? null
  );

  // Full Workspace Restore state
  const workspaceInputRef = useRef<HTMLInputElement>(null);
  const bookImportInputRef = useRef<HTMLInputElement>(null);
  const [pendingBackupFile, setPendingBackupFile] = useState<File | null>(null);
  const [backupPreview, setBackupPreview] = useState<WorkspaceBackupPreview | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [skipEncryptedCredentials, setSkipEncryptedCredentials] = useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [restoreResult, setRestoreResult] = useState<WorkspaceRestoreResult | null>(null);

  const clearNotices = () => {
    setStatusMessage(null);
    setErrorMessage(null);
  };

  // --- Backup Actions ---
  const handleExportFullWorkspace = async () => {
    clearNotices();
    setRestoreResult(null);
    if (encryptCredentials && exportPassphrase.length < 8) {
      setErrorMessage(
        'Passphrase must be at least 8 characters to encrypt API credentials.'
      );
      return;
    }

    setIsBusy(true);
    try {
      const result = await exportFullWorkspaceBackup({
        includeEncryptedCredentials: encryptCredentials,
        passphrase: encryptCredentials ? exportPassphrase : undefined,
        onProgress: setProgress,
      });
      triggerBlobDownload(result.blob, result.fileName);
      setLastExportSize(result.fileSize);
      setLastBackupMeta(getLastWorkspaceBackupMetadata());
      setExportPassphrase('');
      setStatusMessage(
        `Full workspace backup "${result.fileName}" (${formatWorkspaceFileSize(
          result.fileSize
        )}) downloaded with ${result.counts.books} books, ${result.counts.stories} stories, ${
          result.counts.characters
        } characters, ${result.counts.backgrounds} backgrounds, and ${
          result.counts.scenes
        } scenes.${
          encryptCredentials
            ? ' Encrypted API keys were included.'
            : ' API keys were excluded for security.'
        }`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to export full workspace backup.');
    } finally {
      setIsBusy(false);
      setTimeout(() => setProgress(null), 1200);
    }
  };

  const handleExportIndividualBook = async () => {
    clearNotices();
    if (!selectedBookId) {
      setErrorMessage('Select a book to export.');
      return;
    }
    setIsBusy(true);
    try {
      setProgress({
        phase: 'preparing',
        percent: 35,
        message: 'Packaging selected book and linked artwork...',
      });
      const pkg = await BookManagerService.exportBookPackage(selectedBookId);
      const jsonStr = JSON.stringify(pkg, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const cleanTitle = pkg.book.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const fileName = `${cleanTitle}_book_package.novelcraft`;
      triggerBlobDownload(blob, fileName);
      setProgress({
        phase: 'complete',
        percent: 100,
        message: 'Individual book exported.',
      });
      setStatusMessage(
        `Exported book "${pkg.book.title}" as "${fileName}" (${formatWorkspaceFileSize(
          blob.size
        )}). Note: Individual book packages contain only that book and its linked assets.`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to export individual book.');
    } finally {
      setIsBusy(false);
      setTimeout(() => setProgress(null), 1200);
    }
  };

  const handleExportAssetsOnly = async () => {
    clearNotices();
    setIsBusy(true);
    try {
      setProgress({
        phase: 'preparing',
        percent: 35,
        message: 'Packaging backgrounds, character sprites, and scenes...',
      });
      const pkg = await assetRepository.exportPackage();
      const jsonStr = JSON.stringify(pkg, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const fileName = `novelcraft_assets_${new Date().toISOString().slice(0, 10)}.novelcraft`;
      triggerBlobDownload(blob, fileName);
      setProgress({
        phase: 'complete',
        percent: 100,
        message: 'Asset pack exported.',
      });
      setStatusMessage(
        `Exported assets-only archive "${fileName}" (${formatWorkspaceFileSize(
          blob.size
        )}). Stories, books, and settings are not included in asset-only packs.`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to export assets-only package.');
    } finally {
      setIsBusy(false);
      setTimeout(() => setProgress(null), 1200);
    }
  };

  // --- Restore Actions ---
  const handleSelectWorkspaceFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (workspaceInputRef.current) workspaceInputRef.current.value = '';

    clearNotices();
    setRestoreResult(null);
    setConfirmReplaceOpen(false);
    setBackupPreview(null);
    setPendingBackupFile(null);
    setRestorePassphrase('');
    setSkipEncryptedCredentials(false);
    setIsBusy(true);

    try {
      const preview = await validateAndPreviewWorkspaceBackup(file, {
        fileName: file.name,
        onProgress: setProgress,
        verifyBlobHashes: true,
      });
      setPendingBackupFile(file);
      setBackupPreview(preview);
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'The selected file is not a valid NovelCraft workspace backup.'
      );
    } finally {
      setIsBusy(false);
      setTimeout(() => setProgress(null), 900);
    }
  };

  const executeRestore = async (mode: 'merge' | 'replace') => {
    if (!pendingBackupFile || !backupPreview) return;
    clearNotices();

    if (
      backupPreview.hasEncryptedCredentials &&
      !skipEncryptedCredentials &&
      !restorePassphrase
    ) {
      setErrorMessage(
        'This backup contains encrypted API keys. Enter the passphrase or check "Skip encrypted API keys" to restore without them.'
      );
      return;
    }

    setIsBusy(true);
    try {
      const res = await restoreFullWorkspaceBackup(pendingBackupFile, {
        mode,
        passphrase:
          backupPreview.hasEncryptedCredentials && !skipEncryptedCredentials
            ? restorePassphrase
            : undefined,
        skipEncryptedCredentials,
        onProgress: setProgress,
      });
      setRestoreResult(res);
      setConfirmReplaceOpen(false);
      setPendingBackupFile(null);
      setBackupPreview(null);
      setRestorePassphrase('');
      await onRefresh();

      const totalTouched =
        res.imported.books +
        res.duplicated.books +
        res.merged.books +
        res.imported.backgrounds +
        res.imported.characters +
        res.imported.scenes;
      setStatusMessage(
        `${
          mode === 'replace' ? 'Workspace replaced' : 'Workspace merged'
        } successfully (${totalTouched} primary items processed).${
          res.credentialsRestored
            ? ' Encrypted API keys were restored.'
            : ' Remember to re-enter your API keys in AI Settings (and .env for Gemini) if needed.'
        }`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Workspace restore failed.');
    } finally {
      setIsBusy(false);
      setTimeout(() => setProgress(null), 1200);
    }
  };

  const handleImportIndividualBook = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (bookImportInputRef.current) bookImportInputRef.current.value = '';

    clearNotices();
    setIsBusy(true);
    try {
      setProgress({
        phase: 'reading',
        percent: 30,
        message: `Reading book package "${file.name}"...`,
      });
      const text = await file.text();
      let parsed: any;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error(
          'Invalid book package: if this is a Full Workspace Backup, use "Restore Full Workspace" instead.'
        );
      }
      if (parsed?.type !== 'novelcraft_book_package' || !parsed?.book || !parsed?.story) {
        throw new Error(
          'Invalid individual book package (.novelcraft). For full workspace archives, use "Restore Full Workspace".'
        );
      }
      setProgress({
        phase: 'restoring_records',
        percent: 70,
        message: `Importing "${parsed.book.title}" as a safe copy...`,
      });
      const result = await BookManagerService.importBookPackage(
        parsed as BookExportPackage,
        true
      );
      await onRefresh();
      setProgress({
        phase: 'complete',
        percent: 100,
        message: 'Book imported.',
      });
      setStatusMessage(
        `Imported book "${result.book.title}" (${
          result.story.parsedMessages?.length || 0
        } story turns) into My Library.`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to import individual book package.');
    } finally {
      setIsBusy(false);
      setTimeout(() => setProgress(null), 1200);
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary Bar: Last Export & File Size */}
      <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 shrink-0">
            <FileArchive className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-100">
              Full Workspace Backup &amp; Portable Restore
            </h4>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 mt-1">
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                Last full backup:{' '}
                <strong className="text-slate-200 font-medium">
                  {lastBackupMeta?.lastExportedAt
                    ? new Date(lastBackupMeta.lastExportedAt).toLocaleString()
                    : 'Never recorded'}
                </strong>
              </span>
              {lastExportSize !== null && (
                <span>
                  • Last size:{' '}
                  <strong className="text-amber-300 font-mono">
                    {formatWorkspaceFileSize(lastExportSize)}
                  </strong>
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-800/40 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 shrink-0">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>SHA-256 Verified Format v1</span>
        </div>
      </div>

      {/* Progress Bar */}
      {progress && (
        <div className="p-3.5 rounded-xl bg-slate-900 border border-cyan-800/50 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-cyan-300 font-medium flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              {progress.message}
            </span>
            <span className="font-mono text-amber-300">{progress.percent}%</span>
          </div>
          <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
            <div
              className="h-full bg-gradient-to-r from-cyan-500 to-amber-400 transition-all duration-200"
              style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
            />
          </div>
        </div>
      )}

      {/* Status & Error Alerts */}
      {statusMessage && (
        <div className="p-3.5 bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 text-xs rounded-xl flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-400 hover:text-emerald-200 font-bold px-1 cursor-pointer"
          >
            &times;
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-3.5 bg-red-950/60 border border-red-700/60 text-red-200 text-xs rounded-xl flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-400 hover:text-red-200 font-bold px-1 cursor-pointer"
          >
            &times;
          </button>
        </div>
      )}

      {/* Restore Detailed Summary */}
      {restoreResult && (
        <div className="p-4 rounded-xl bg-slate-900/90 border border-emerald-800/50 text-xs space-y-2">
          <p className="font-semibold text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            Restore Summary ({restoreResult.mode === 'replace' ? 'Replace Mode' : 'Merge Mode'})
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-slate-400 block">Imported New</span>
              <strong className="text-slate-100">
                {restoreResult.imported.books} books, {restoreResult.imported.stories} stories,{' '}
                {restoreResult.imported.blobs} images
              </strong>
            </div>
            <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-slate-400 block">Merged Shared</span>
              <strong className="text-cyan-300">
                {restoreResult.merged.backgrounds} BGs, {restoreResult.merged.characters} chars,{' '}
                {restoreResult.merged.localStorageKeys} prefs
              </strong>
            </div>
            <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-slate-400 block">Remapped (No Overwrite)</span>
              <strong className="text-amber-300">
                {restoreResult.duplicated.books} books, {restoreResult.duplicated.scenes} scenes
              </strong>
            </div>
            <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-slate-400 block">Skipped Existing</span>
              <strong className="text-slate-300">
                {restoreResult.skipped.backgrounds + restoreResult.skipped.characters} shared
                assets, {restoreResult.skipped.settingsKeys} settings
              </strong>
            </div>
          </div>
          {restoreResult.warnings.length > 0 && (
            <ul className="text-[11px] text-amber-300/90 list-disc pl-4 space-y-0.5">
              {restoreResult.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Two-Column Backup & Restore Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* LEFT COLUMN: BACKUP */}
        <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Download className="w-4 h-4 text-amber-400" />
                Backup
              </h4>
              <span className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold">
                Portable .novelcraft
              </span>
            </div>

            {/* Primary: Export Full Workspace */}
            <div className="p-4 rounded-xl bg-slate-950/70 border border-amber-500/30 space-y-3">
              <div>
                <p className="text-xs font-bold text-amber-300">Export Full Workspace</p>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Exports all books, complete story histories, Story/Game Bibles, characters,
                  expressions, age appearances, outfits, backgrounds, scenes, global preferences,
                  and Fish Audio voice mappings into one verified file.
                </p>
              </div>

              {/* Opt-in Encrypted Credentials Option */}
              <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-2">
                <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={encryptCredentials}
                    onChange={(e) => setEncryptCredentials(e.target.checked)}
                    disabled={isBusy}
                    className="mt-0.5 rounded border-slate-700 text-amber-500"
                  />
                  <span>
                    <strong className="text-slate-200">
                      Optional: Encrypt &amp; include API keys (AES-256-GCM)
                    </strong>
                    <span className="block text-slate-400">
                      Off by default. API keys are excluded unless encrypted with your passphrase.
                    </span>
                  </span>
                </label>

                {encryptCredentials && (
                  <div className="flex items-center gap-2 pt-1">
                    <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <input
                      type="password"
                      value={exportPassphrase}
                      onChange={(e) => setExportPassphrase(e.target.value)}
                      placeholder="Passphrase (min 8 chars, never logged)..."
                      autoComplete="new-password"
                      className="flex-1 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleExportFullWorkspace}
                disabled={isBusy}
                className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 shadow-md cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Export Full Workspace Backup</span>
              </button>
            </div>

            {/* Secondary: Export Individual Book */}
            <div className="p-3.5 rounded-xl bg-slate-950/40 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
                  Export Individual Book
                </span>
                <span className="text-[10px] text-slate-500">Single book + linked assets</span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={selectedBookId}
                  onChange={(e) => setSelectedBookId(e.target.value)}
                  disabled={isBusy || books.length === 0}
                  aria-label="Select book to export"
                  className="flex-1 px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                >
                  {books.length === 0 ? (
                    <option value="">No books available</option>
                  ) : (
                    books.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  onClick={handleExportIndividualBook}
                  disabled={isBusy || !selectedBookId}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 cursor-pointer shrink-0"
                >
                  Export Book
                </button>
              </div>
            </div>

            {/* Secondary: Export Assets Only */}
            <div className="p-3.5 rounded-xl bg-slate-950/40 border border-slate-800 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-cyan-400" />
                  Export Assets Only
                </p>
                <p className="text-[11px] text-slate-400">
                  Backgrounds, character sprites &amp; scenes only (no stories/books).
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportAssetsOnly}
                disabled={isBusy}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 cursor-pointer shrink-0"
              >
                Export Assets
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: RESTORE */}
        <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Upload className="w-4 h-4 text-cyan-400" />
                Restore
              </h4>
              <span className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">
                Merge or Replace
              </span>
            </div>

            {/* Primary: Restore Full Workspace */}
            <div className="p-4 rounded-xl bg-slate-950/70 border border-cyan-500/30 space-y-3">
              <div>
                <p className="text-xs font-bold text-cyan-300">Restore Full Workspace</p>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Select a <code className="text-amber-300">novelcraft_workspace_backup_*.novelcraft</code>{' '}
                  file. The archive is checksum-verified and previewed before any data changes.
                </p>
              </div>

              <input
                ref={workspaceInputRef}
                type="file"
                accept=".novelcraft,.json"
                onChange={(e) => handleSelectWorkspaceFile(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => workspaceInputRef.current?.click()}
                disabled={isBusy}
                className="w-full py-2.5 px-4 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 font-semibold text-xs rounded-xl border border-slate-700 transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Upload className="w-4 h-4 text-cyan-400" />
                <span>Select Workspace Backup (.novelcraft)</span>
              </button>

              {/* Backup Preview & Mode Choice */}
              {backupPreview && (
                <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-700 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2">
                    <div>
                      <p className="font-semibold text-slate-100 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span>{backupPreview.fileName || 'Workspace Backup'}</span>
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Exported {new Date(backupPreview.exportedAt).toLocaleString()} •{' '}
                        <span className="font-mono text-amber-300">
                          {formatWorkspaceFileSize(backupPreview.fileSize)}
                        </span>{' '}
                        • Format v{backupPreview.formatVersion} (App {backupPreview.appVersion})
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/60 text-emerald-300 text-[10px] font-semibold shrink-0">
                      SHA-256 Valid
                    </span>
                  </div>

                  {/* Preview Counts */}
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-center text-[11px]">
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
                      <span className="text-slate-400 block">Books</span>
                      <strong className="text-amber-300 text-sm">{backupPreview.counts.books}</strong>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
                      <span className="text-slate-400 block">Stories</span>
                      <strong className="text-slate-100 text-sm">
                        {backupPreview.counts.stories}
                      </strong>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
                      <span className="text-slate-400 block">Characters</span>
                      <strong className="text-slate-100 text-sm">
                        {backupPreview.counts.characters}
                      </strong>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
                      <span className="text-slate-400 block">Backgrounds</span>
                      <strong className="text-slate-100 text-sm">
                        {backupPreview.counts.backgrounds}
                      </strong>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800">
                      <span className="text-slate-400 block">Scenes</span>
                      <strong className="text-slate-100 text-sm">
                        {backupPreview.counts.scenes}
                      </strong>
                    </div>
                  </div>

                  {backupPreview.bookTitles.length > 0 && (
                    <p className="text-[11px] text-slate-400">
                      Books:{' '}
                      <span className="text-slate-200">
                        {backupPreview.bookTitles.join(', ')}
                      </span>
                    </p>
                  )}

                  {/* Credentials Notice / Passphrase */}
                  {backupPreview.hasEncryptedCredentials ? (
                    <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-800/50 space-y-2">
                      <p className="text-[11px] text-amber-200 flex items-center gap-1.5 font-medium">
                        <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                        This backup includes encrypted API keys (AES-256-GCM).
                      </p>
                      {!skipEncryptedCredentials && (
                        <input
                          type="password"
                          value={restorePassphrase}
                          onChange={(e) => setRestorePassphrase(e.target.value)}
                          placeholder="Enter backup passphrase to restore API keys..."
                          autoComplete="off"
                          className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 placeholder:text-slate-500"
                        />
                      )}
                      <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={skipEncryptedCredentials}
                          onChange={(e) => setSkipEncryptedCredentials(e.target.checked)}
                          className="rounded border-slate-700"
                        />
                        <span>Skip encrypted API keys (re-enter keys manually later)</span>
                      </label>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>
                        API keys are excluded from this backup and will need to be re-entered in AI
                        Settings after restore.
                      </span>
                    </p>
                  )}

                  {/* Restore Mode Buttons */}
                  {!confirmReplaceOpen ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => executeRestore('merge')}
                        disabled={isBusy}
                        className="py-2.5 px-3 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <GitMerge className="w-4 h-4" />
                        <span>Merge into Existing</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReplaceOpen(true)}
                        disabled={isBusy}
                        className="py-2.5 px-3 bg-red-950/60 hover:bg-red-900/70 disabled:opacity-50 text-red-200 font-semibold text-xs rounded-xl border border-red-800/60 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Replace Entire Workspace</span>
                      </button>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-red-950/50 border border-red-700/70 space-y-2.5">
                      <p className="text-xs font-bold text-red-200 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                        Confirm Replace Entire Workspace
                      </p>
                      <p className="text-[11px] text-red-200/90 leading-relaxed">
                        This will replace all existing books, story histories, assets, scenes, and
                        settings in this browser with the backup contents. An automatic safety
                        snapshot is captured before replacement so any failure rolls back cleanly.
                      </p>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={handleExportFullWorkspace}
                          disabled={isBusy}
                          className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] rounded-lg border border-slate-700 cursor-pointer"
                        >
                          Download Current Backup First
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmReplaceOpen(false)}
                          disabled={isBusy}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => executeRestore('replace')}
                          disabled={isBusy}
                          className="px-3.5 py-1.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-lg cursor-pointer"
                        >
                          Confirm &amp; Replace
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Secondary: Import Individual Book */}
            <div className="p-3.5 rounded-xl bg-slate-950/40 border border-slate-800 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Archive className="w-3.5 h-3.5 text-amber-400" />
                  Import Individual Book
                </p>
                <p className="text-[11px] text-slate-400">
                  Adds a single-book <code>.novelcraft</code> package safely as a new copy.
                </p>
              </div>
              <input
                ref={bookImportInputRef}
                type="file"
                accept=".novelcraft,.json"
                onChange={(e) => handleImportIndividualBook(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => bookImportInputRef.current?.click()}
                disabled={isBusy}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 cursor-pointer shrink-0"
              >
                Import Book
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Included vs Excluded Transparency Box */}
      <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-[11px] text-slate-300 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1">
          <p className="font-semibold text-emerald-300 flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5" />
            Included in Full Workspace Backup
          </p>
          <p className="text-slate-400 leading-relaxed">
            All BookRecords, AI configs (sanitized), player profiles, timelines, staging defaults,
            conversation transcripts &amp; choices, Story Bibles, continuity rules, Game Bibles,
            uploaded sources, background &amp; character image blobs (expressions, ages, outfits,
            history), scenes, global settings, and Fish Audio voice mappings.
          </p>
        </div>
        <div className="space-y-1">
          <p className="font-semibold text-amber-300 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5" />
            Excluded by Default (Security &amp; Ephemeral Caches)
          </p>
          <p className="text-slate-400 leading-relaxed">
            Gemini, DeepSeek, and Fish Audio API keys are excluded unless you opt into passphrase
            encryption — re-enter credentials in AI Settings (and <code>.env</code> for Gemini)
            after restoring on a new browser or PC. Temporary <code>blob:</code> URLs, in-memory
            TTS audio cache, and legacy migration snapshots are also omitted.
          </p>
        </div>
      </div>
    </div>
  );
};
