import React, { useState, useEffect, useRef } from 'react';
import { assetRepository } from '../../services/storage/assetRepository';
import { forceSeedStarterPack } from '../../services/seedData';
import { BookRecord } from '../../types/vn';
import { WorkspaceBackupPanel } from '../Backup/WorkspaceBackupPanel';
import {
  HardDrive,
  Download,
  Upload,
  RefreshCw,
  AlertTriangle,
  Database,
  Cloud,
  CheckCircle,
  FileCheck,
} from 'lucide-react';

interface StorageManagerProps {
  books?: BookRecord[];
  onRefresh: () => Promise<void>;
}

export const StorageManager: React.FC<StorageManagerProps> = ({ books = [], onRefresh }) => {
  const [stats, setStats] = useState<{ usedBytes: number; quotaBytes: number; percent: number }>({
    usedBytes: 0,
    quotaBytes: 1024 * 1024 * 500,
    percent: 0,
  });
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);

  const loadStorageStats = async () => {
    try {
      const estimate = await assetRepository.getStorageEstimate();
      setStats(estimate);
    } catch (err) {
      console.warn('Storage estimate error:', err);
    }
  };

  useEffect(() => {
    loadStorageStats();
  }, []);

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
  };

  const handleExport = async () => {
    setIsExporting(true);
    setErrorMessage(null);
    try {
      const pkg = await assetRepository.exportPackage();
      const jsonStr = JSON.stringify(pkg, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `novelcraft_assets_${new Date().toISOString().slice(0, 10)}.novelcraft`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStatusMessage('Asset library and scenes successfully exported as .novelcraft package!');
    } catch (err: any) {
      setErrorMessage(err.message || 'Export failed');
    } finally {
      setIsExporting(false);
    }
  };

  const handleImportFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setIsImporting(true);
    setErrorMessage(null);
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data.backgrounds && !data.characters) {
        throw new Error('Invalid .novelcraft format: missing backgrounds or characters manifest.');
      }
      const result = await assetRepository.importPackage(data);
      await onRefresh();
      await loadStorageStats();
      setStatusMessage(
        `Imported ${result.importedBgs} backgrounds, ${result.importedChars} characters, and ${result.importedScenes} scenes!`
      );
    } catch (err: any) {
      setErrorMessage(err.message || 'Import failed. Check that the file is a valid .novelcraft JSON file.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleRestoreStarterPack = async () => {
    if (!confirm('This will seed the default Hogwarts starter pack (Draco, Hermione, Ron & scenes). Continue?')) {
      return;
    }
    setErrorMessage(null);
    try {
      await forceSeedStarterPack();
      await onRefresh();
      await loadStorageStats();
      setStatusMessage('Default starter pack restored successfully!');
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to restore seed pack');
    }
  };

  const handleClearAll = async () => {
    if (
      !confirm(
        'WARNING: This will permanently delete all uploaded artwork, characters, and scenes from your browser! Make sure you have exported a backup.'
      )
    ) {
      return;
    }
    try {
      await assetRepository.clearAll();
      await onRefresh();
      await loadStorageStats();
      setStatusMessage('All stored visual novel assets have been purged.');
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to clear database');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-amber-400" />
            Storage &amp; Persistence Management
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Local IndexedDB persistence, quota tracking, and complete asset portability.
          </p>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs rounded-lg flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            {statusMessage}
          </span>
          <button onClick={() => setStatusMessage(null)} className="font-bold ml-2">
            &times;
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 bg-red-950/60 border border-red-800/80 text-red-300 text-xs rounded-lg flex items-center justify-between">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400" />
            {errorMessage}
          </span>
          <button onClick={() => setErrorMessage(null)} className="font-bold ml-2">
            &times;
          </button>
        </div>
      )}

      {/* Storage Gauge & Explanations */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span className="font-semibold text-slate-200">IndexedDB Storage Usage</span>
              <span className="font-mono text-amber-400">{stats.percent}% Quota</span>
            </div>
            <div className="w-full h-3 bg-slate-800 rounded-full overflow-hidden p-0.5 border border-slate-700/60">
              <div
                className="h-full bg-gradient-to-r from-amber-500 to-amber-300 rounded-full transition-all duration-500"
                style={{ width: `${Math.max(2, stats.percent)}%` }}
              />
            </div>
            <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
              <span>Used: {formatBytes(stats.usedBytes)}</span>
              <span>Available Quota: ~{formatBytes(stats.quotaBytes)}</span>
            </div>
          </div>
          <button
            onClick={loadStorageStats}
            className="mt-4 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg flex items-center justify-center gap-1.5 border border-slate-700"
          >
            <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
            Recalculate Usage
          </button>
        </div>

        {/* Browser Limitations Notice */}
        <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between md:col-span-2">
          <div>
            <h4 className="text-xs font-semibold text-amber-300 uppercase tracking-wider flex items-center gap-1.5 mb-2">
              <Database className="w-4 h-4" />
              Browser Storage Architecture &amp; Quota Policy
            </h4>
            <p className="text-xs text-slate-300 leading-relaxed">
              Images and sprites are stored directly as raw binary <code>Blob</code> objects in client-side{' '}
              <strong className="text-white">IndexedDB</strong> object stores. Unlike <code>localStorage</code> (which is strictly capped at 5MB and requires expensive base64 encoding), IndexedDB allows hundreds of megabytes of high-resolution visual novel artwork with instantaneous retrieval and persistent browser caching.
            </p>
            <p className="text-[11px] text-slate-400 mt-2">
              <strong>Persistence Tip:</strong> Browsers might evict storage on rare occasions if local disk space drops below 10%. To prevent loss, use the &quot;Export Library&quot; tool below to keep safe copies of your asset packs.
            </p>
          </div>
        </div>
      </div>

      {/* Full Workspace Backup & Restore System */}
      <WorkspaceBackupPanel books={books} onRefresh={onRefresh} />

      {/* Legacy Asset-Only Export & Import Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Export Card */}
        <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between">
          <div>
            <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3">
              <Download className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-semibold text-slate-100">Export Artwork &amp; Scene Package</h4>
            <p className="text-xs text-slate-400 mt-1">
              Creates a self-contained <code>.novelcraft</code> backup containing all background images, character sprites across all expressions, and saved scene configurations.
            </p>
          </div>
          <button
            onClick={handleExport}
            disabled={isExporting}
            className="mt-5 w-full py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center justify-center gap-2 shadow-md cursor-pointer"
          >
            {isExporting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Packaging assets...
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                Download .novelcraft Package
              </>
            )}
          </button>
        </div>

        {/* Import Card */}
        <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between">
          <div>
            <div className="w-10 h-10 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 mb-3">
              <Upload className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-semibold text-slate-100">Import Asset Pack</h4>
            <p className="text-xs text-slate-400 mt-1">
              Restore a previous backup or import community art packages. Extracted images are automatically registered into your local IndexedDB.
            </p>
          </div>
          <input
            ref={importInputRef}
            type="file"
            accept=".novelcraft,.json"
            onChange={(e) => handleImportFile(e.target.files)}
            className="hidden"
          />
          <button
            onClick={() => importInputRef.current?.click()}
            disabled={isImporting}
            className="mt-5 w-full py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 font-semibold text-xs rounded-lg border border-slate-700 transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            {isImporting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                Unpacking &amp; saving to IndexedDB...
              </>
            ) : (
              <>
                <FileCheck className="w-4 h-4 text-cyan-400" />
                Select .novelcraft File
              </>
            )}
          </button>
        </div>
      </div>

      {/* Cloud Migration Architecture Callout & Reset Buttons */}
      <div className="p-5 rounded-xl bg-slate-900/40 border border-slate-800/80 space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-200">Cloud Storage Architecture Readiness</h4>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              The storage tier is designed around the <code>IAssetRepository</code> contract pattern in <code>src/services/storage/assetRepository.ts</code>. In production, this client-side IndexedDB provider can be seamlessly swapped for a cloud provider (Firebase Storage, AWS S3, or Supabase Storage) without modifying any UI components or scene logic.
            </p>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={handleRestoreStarterPack}
            className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
            Restore Default Hogwarts Starter Pack
          </button>
          <button
            onClick={handleClearAll}
            className="px-3.5 py-1.5 bg-red-950/40 hover:bg-red-900/50 text-red-300 text-xs rounded-lg border border-red-800/50 flex items-center gap-1.5 cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Purge All Stored Data
          </button>
        </div>
      </div>
    </div>
  );
};
