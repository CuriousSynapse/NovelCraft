import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  CloudUpload,
  CloudDownload,
  GitMerge,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
  HardDrive,
  Cloud,
  Database,
  Copy,
  Check,
  Minimize2,
} from 'lucide-react';
import {
  inspectMigrationPlan,
  MigrationExecutionMode,
  MigrationPlanInspection,
  MigrationTargetItem,
} from '../../services/cloudMigrationService';
import {
  BackgroundMigrationSnapshot,
  cloudMigrationManager,
} from '../../services/cloudMigrationManager';
import { formatWorkspaceFileSize } from '../../services/workspaceBackupService';
import type { AccountUser } from '../../services/authService';

interface CloudMigrationModalProps {
  user: AccountUser;
  onClose: () => void;
  onWorkspaceUpdated?: () => Promise<void> | void;
  onOpenConflictModal?: () => void;
}

export const CloudMigrationModal: React.FC<CloudMigrationModalProps> = ({
  user,
  onClose,
  onWorkspaceUpdated,
  onOpenConflictModal,
}) => {
  const [inspection, setInspection] = useState<MigrationPlanInspection | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [isInspecting, setIsInspecting] = useState(true);
  const [checkCount, setCheckCount] = useState(0);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [copiedErrors, setCopiedErrors] = useState(false);
  const inspectInFlightRef = useRef(false);

  const [migrationState, setMigrationState] = useState<BackgroundMigrationSnapshot>(() =>
    cloudMigrationManager.getState()
  );

  const isSameUserState =
    migrationState.userId === null || migrationState.userId === user.id;
  const isMigrating = migrationState.isRunning && migrationState.userId === user.id;
  const progress = isMigrating ? migrationState.progress : null;
  const result = isSameUserState ? migrationState.result : null;
  const execError = isSameUserState ? migrationState.error : null;

  const runInspect = useCallback(async () => {
    if (inspectInFlightRef.current) return;
    inspectInFlightRef.current = true;
    setIsInspecting(true);
    setInspectError(null);
    try {
      const plan = await inspectMigrationPlan({ userId: user.id });
      setInspection(plan);
      setLastCheckedAt(plan.schemaHealth.checkedAt ?? Date.now());
      setCheckCount((c) => c + 1);
    } catch (err: any) {
      setInspectError(err?.message || 'Unable to inspect local and cloud workspaces.');
      setLastCheckedAt(Date.now());
      setCheckCount((c) => c + 1);
    } finally {
      inspectInFlightRef.current = false;
      setIsInspecting(false);
    }
  }, [user.id]);

  // Subscribe to singleton background migration manager & restore persisted failures/results
  useEffect(() => {
    const unsub = cloudMigrationManager.subscribe(setMigrationState);
    void cloudMigrationManager.hydratePersistedState(user.id);
    return unsub;
  }, [user.id]);

  // Initial inspection on modal open
  useEffect(() => {
    void runInspect();
  }, [runInspect]);

  // Re-inspect automatically when a background migration finishes while the modal is open
  const prevFinishedAtRef = useRef<number | null>(migrationState.finishedAt);
  useEffect(() => {
    if (
      migrationState.userId === user.id &&
      !migrationState.isRunning &&
      migrationState.finishedAt &&
      migrationState.finishedAt !== prevFinishedAtRef.current
    ) {
      prevFinishedAtRef.current = migrationState.finishedAt;
      if (
        migrationState.result &&
        (migrationState.result.downloadedRecords > 0 || migrationState.result.downloadedBlobs > 0)
      ) {
        void onWorkspaceUpdated?.();
      }
      void runInspect();
    }
  }, [
    migrationState.userId,
    migrationState.isRunning,
    migrationState.finishedAt,
    migrationState.result,
    user.id,
    onWorkspaceUpdated,
    runInspect,
  ]);

  // Escape always closes the modal cleanly without interrupting any active background migration
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleRunMigration = async (
    mode: MigrationExecutionMode,
    options?: {
      reuseExistingSnapshot?: boolean;
      targetItems?: MigrationTargetItem[];
    }
  ) => {
    if (cloudMigrationManager.getState().isRunning) return;
    try {
      await cloudMigrationManager.startMigration({
        userId: user.id,
        mode,
        reuseExistingSnapshot: options?.reuseExistingSnapshot,
        targetItems: options?.targetItems,
      });
    } catch {
      // Error state is captured and persisted by cloudMigrationManager
    }
  };

  const handleCopyErrors = async () => {
    const lines: string[] = [];
    if (execError) lines.push(`Error: ${execError}`);
    if (result?.failures?.length) {
      for (const f of result.failures) {
        lines.push(`${f.scope}/${f.id}${f.label ? ` (${f.label})` : ''}: ${f.error}`);
      }
    }
    const text = lines.join('\n');
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedErrors(true);
      setTimeout(() => setCopiedErrors(false), 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const localCounts = inspection?.local;
  const cloudCounts = inspection?.cloud?.counts;
  const pendingSummary = inspection?.pendingRecoverySummary;

  const displayedFailures =
    result?.failures ??
    (migrationState.persistedState?.userId === user.id &&
    migrationState.persistedState.failures.length > 0
      ? migrationState.persistedState.failures.map((f) => ({
          scope: f.scope as any,
          id: f.id,
          error: f.error,
        }))
      : []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="novelcraft-migration-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <CloudUpload className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="novelcraft-migration-modal-title"
                className="text-base font-semibold text-slate-100"
              >
                Cloud Workspace Migration
              </h2>
              <p className="text-xs text-slate-400">
                Signed in as <span className="text-slate-200">{user.email || user.displayName}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label={isMigrating ? 'Minimize migration to background' : 'Close migration modal'}
            title={
              isMigrating
                ? 'Close window (migration keeps running safely in background)'
                : 'Close window'
            }
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Loading Inspection */}
          {isInspecting && !inspection && (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-slate-400 text-sm">
              <RefreshCw className="w-6 h-6 animate-spin text-amber-400" />
              <span>Inspecting local IndexedDB and cloud workspace...</span>
            </div>
          )}

          {/* Inspection Error */}
          {inspectError && (
            <div className="p-4 rounded-xl bg-red-950/70 border border-red-800/80 text-red-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-2 flex-1">
                <p className="whitespace-pre-wrap break-words">{inspectError}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isInspecting}
                    onClick={() => void runInspect()}
                    className="px-3 py-1 bg-red-900/60 hover:bg-red-900 disabled:opacity-60 text-red-100 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isInspecting ? 'animate-spin' : ''}`} />
                    <span>{isInspecting ? 'Checking…' : 'Retry Check'}</span>
                  </button>
                  {lastCheckedAt && (
                    <span className="text-[11px] text-red-300/75">
                      Last checked: {new Date(lastCheckedAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Execution Error (Complete, Untruncated) */}
          {execError && (
            <div className="p-4 rounded-xl bg-red-950/70 border border-red-800/80 text-red-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed whitespace-pre-wrap break-words font-mono flex-1">
                {execError}
              </p>
            </div>
          )}

          {/* Schema / Permissions Not Ready */}
          {inspection?.scenario === 'schema_not_ready' && (() => {
            const health = inspection.schemaHealth;
            const reason =
              health.reason ||
              (health.needsSqlMigration ? 'missing_tables' : 'network_or_unknown');
            const heading =
              reason === 'permission_denied'
                ? 'Supabase Table Permissions Required'
                : reason === 'not_authenticated'
                ? 'Active Sign-In Session Required'
                : reason === 'missing_tables'
                ? 'Supabase Database Setup Required'
                : 'Cloud Schema Check Failed';

            return (
              <div className="p-4 rounded-xl bg-amber-950/50 border border-amber-700/60 text-amber-100 space-y-3">
                <div className="flex items-start gap-2.5">
                  <Database className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold">{heading}</p>
                      {health.errorCode && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-950/90 border border-amber-700/50 text-[10px] font-mono text-amber-300">
                          {health.errorCode}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-amber-200/95 leading-relaxed font-mono bg-slate-950/60 px-2.5 py-1.5 rounded-lg border border-amber-800/40 whitespace-pre-wrap break-words">
                      {health.error ||
                        'Cloud sync tables could not be accessed in your Supabase project.'}
                    </p>
                    {reason === 'permission_denied' && (
                      <p className="text-xs text-amber-200/85 leading-relaxed">
                        Your cloud sync tables exist in Supabase, but the PostgreSQL{' '}
                        <code className="px-1 py-0.5 rounded bg-slate-950 text-amber-300">
                          authenticated
                        </code>{' '}
                        role is missing table-level{' '}
                        <code className="px-1 py-0.5 rounded bg-slate-950 text-amber-300">
                          GRANT SELECT, INSERT, UPDATE, DELETE
                        </code>{' '}
                        privileges (RLS policies remain enforced, but PostgreSQL checks table
                        grants first). Grant access to{' '}
                        <code className="px-1 py-0.5 rounded bg-slate-950 text-amber-300">
                          authenticated
                        </code>{' '}
                        in Supabase SQL Editor, then click Re-check below.
                      </p>
                    )}
                    {reason === 'not_authenticated' && (
                      <p className="text-xs text-amber-200/85 leading-relaxed">
                        Your authenticated Supabase session token was not available for the
                        database check. Sign out and sign in again from the Account panel, then
                        retry.
                      </p>
                    )}
                    {reason === 'missing_tables' && (
                      <p className="text-xs text-amber-200/80 leading-relaxed">
                        Open your Supabase Dashboard &rarr; <strong>SQL Editor</strong> and run{' '}
                        <code className="px-1.5 py-0.5 rounded bg-slate-950 text-amber-300">
                          supabase/migrations/001_novelcraft_cloud_sync.sql
                        </code>
                        , then click Re-check below.
                      </p>
                    )}
                    {reason === 'network_or_unknown' && (
                      <p className="text-xs text-amber-200/80 leading-relaxed">
                        Verify your network connection and Supabase project availability, then
                        click Re-check below.
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isInspecting}
                    onClick={() => void runInspect()}
                    className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-semibold rounded-xl cursor-pointer inline-flex items-center gap-1.5 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isInspecting ? 'animate-spin' : ''}`} />
                    <span>{isInspecting ? 'Checking Cloud Schema…' : 'Re-check Cloud Schema'}</span>
                  </button>
                  {lastCheckedAt && (
                    <span className="text-[11px] text-amber-200/75">
                      {isInspecting
                        ? 'Contacting Supabase…'
                        : `Last checked: ${new Date(lastCheckedAt).toLocaleTimeString()}${
                            checkCount > 1 ? ` (check #${checkCount})` : ''
                          }`}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Side-by-Side Workspace Preview */}
          {inspection && localCounts && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Local Summary */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <HardDrive className="w-4 h-4 text-amber-400" />
                    <span>This Browser (Local)</span>
                  </div>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {formatWorkspaceFileSize(localCounts.totalBlobBytes)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-400">
                  <span>Books:</span>
                  <span className="text-slate-100 font-mono text-right">{localCounts.books}</span>
                  <span>Stories:</span>
                  <span className="text-slate-100 font-mono text-right">{localCounts.stories}</span>
                  <span>Characters:</span>
                  <span className="text-slate-100 font-mono text-right">{localCounts.characters}</span>
                  <span>Backgrounds:</span>
                  <span className="text-slate-100 font-mono text-right">{localCounts.backgrounds}</span>
                  <span>Scenes &amp; Interactions:</span>
                  <span className="text-slate-100 font-mono text-right">
                    {localCounts.scenes + localCounts.interactions}
                  </span>
                  <span>Diary &amp; Fonts:</span>
                  <span className="text-slate-100 font-mono text-right">
                    {localCounts.diaryEntries + localCounts.customFonts}
                  </span>
                  <span>Media Files:</span>
                  <span className="text-slate-100 font-mono text-right">{localCounts.blobs}</span>
                </div>
                {localCounts.bookTitles.length > 0 && (
                  <div className="pt-2 border-t border-slate-800/80">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">
                      Local Books
                    </p>
                    <p className="text-xs text-slate-300 line-clamp-2">
                      {localCounts.bookTitles.join(', ')}
                    </p>
                  </div>
                )}
              </div>

              {/* Cloud Summary */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <Cloud className="w-4 h-4 text-emerald-400" />
                    <span>Cloud Account</span>
                  </div>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {inspection.cloud
                      ? formatWorkspaceFileSize(inspection.cloud.totalBlobBytes)
                      : '—'}
                  </span>
                </div>
                {cloudCounts ? (
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span>Books:</span>
                    <span className="text-slate-100 font-mono text-right">{cloudCounts.books}</span>
                    <span>Stories:</span>
                    <span className="text-slate-100 font-mono text-right">{cloudCounts.stories}</span>
                    <span>Characters:</span>
                    <span className="text-slate-100 font-mono text-right">{cloudCounts.characters}</span>
                    <span>Backgrounds:</span>
                    <span className="text-slate-100 font-mono text-right">{cloudCounts.backgrounds}</span>
                    <span>Scenes &amp; Interactions:</span>
                    <span className="text-slate-100 font-mono text-right">
                      {cloudCounts.scenes + cloudCounts.interactions}
                    </span>
                    <span>Diary &amp; Fonts:</span>
                    <span className="text-slate-100 font-mono text-right">
                      {cloudCounts.diary_entries + cloudCounts.custom_fonts}
                    </span>
                    <span>Media Files:</span>
                    <span className="text-slate-100 font-mono text-right">
                      {cloudCounts.asset_blobs}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 pt-2">
                    Unavailable until cloud database tables are provisioned.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Active Progress Bar (Non-Blocking — Safe to Close & Run in Background) */}
          {isMigrating && progress && (
            <div className="p-4 rounded-xl bg-slate-950 border border-amber-500/40 space-y-3">
              <div className="flex items-start justify-between gap-3 text-xs">
                <span className="text-amber-200 font-medium flex items-start gap-2 min-w-0">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0 mt-0.5" />
                  <span className="break-words">{progress.message}</span>
                </span>
                <span className="font-mono text-amber-300 shrink-0">{progress.percent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-200"
                  style={{ width: `${Math.min(100, Math.max(2, progress.percent))}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-400">
                  You can safely close this modal and keep using NovelCraft while migration
                  completes in the background.
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Continue in Background</span>
                </button>
              </div>
            </div>
          )}

          {/* Result / Verification Report */}
          {result && !isMigrating && (
            <div
              className={`p-4 rounded-xl border space-y-3 text-xs ${
                result.ok
                  ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-100'
                  : 'bg-amber-950/50 border-amber-700/60 text-amber-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  {result.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span>
                    {result.ok
                      ? 'Migration Verified & Complete'
                      : result.failures.length > 0
                      ? `Migration Finished with ${result.failures.length} Failed Item(s)`
                      : result.conflictsCreated.length > 0
                      ? `Migration Paused — ${result.conflictsCreated.length} Conflict(s) Need Review`
                      : 'Migration Requires Verification Retry'}
                  </span>
                </div>
                {displayedFailures.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleCopyErrors()}
                    className="px-2.5 py-1 rounded-lg bg-slate-950/80 hover:bg-slate-900 border border-amber-700/40 text-[11px] text-amber-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedErrors ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy Errors</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] opacity-90">
                <div>Uploaded records: {result.uploadedRecords}</div>
                <div>Downloaded records: {result.downloadedRecords}</div>
                <div>Already matched: {result.unchangedRecords}</div>
                <div>Media uploaded: {result.uploadedBlobs}</div>
                <div>Media deduplicated: {result.deduplicatedBlobs}</div>
                <div>Media downloaded: {result.downloadedBlobs}</div>
              </div>

              {/* Hash & Storage Verification Breakdown */}
              {result.verification && (
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/80 space-y-1 text-[11px]">
                  <p className="font-semibold text-slate-200">Verification Summary</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-slate-300">
                    <div>
                      Books:{' '}
                      <span className="font-mono text-slate-100">
                        {result.verification.checkedBookIds.length -
                          result.verification.missingBookIds.length -
                          result.verification.mismatchedBookIds.length}
                        /{result.verification.checkedBookIds.length}
                      </span>{' '}
                      hash-verified
                    </div>
                    <div>
                      Stories:{' '}
                      <span className="font-mono text-slate-100">
                        {result.verification.checkedStoryIds.length -
                          result.verification.missingStoryIds.length -
                          result.verification.mismatchedStoryIds.length}
                        /{result.verification.checkedStoryIds.length}
                      </span>{' '}
                      hash-verified
                    </div>
                    <div>
                      Media:{' '}
                      <span className="font-mono text-slate-100">
                        {result.verification.verifiedMediaCount}/
                        {result.verification.checkedMediaCount}
                      </span>{' '}
                      {result.verification.storageObjectsVerified
                        ? 'storage-verified'
                        : 'registry-verified'}
                    </div>
                  </div>
                  {result.verification.missingStorageObjectBlobIds.length > 0 && (
                    <p className="text-red-300 pt-1">
                      {result.verification.missingStorageObjectBlobIds.length} media reference(s)
                      are missing their underlying cloud Storage object and will be re-uploaded on
                      retry.
                    </p>
                  )}
                  <p className="text-slate-400 pt-0.5">
                    {result.ok
                      ? 'Two-way cloud sync is now enabled.'
                      : 'Normal two-way sync remains paused until all records and hashes verify cleanly.'}
                  </p>
                </div>
              )}

              {result.conflictsCreated.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-950/60 border border-amber-700/50 text-amber-100 space-y-2">
                  <p className="leading-relaxed">
                    {result.conflictsCreated.length} record(s) already existed in the cloud with
                    different content. Neither local nor cloud versions were overwritten — both
                    versions are preserved in Conflict Review.
                  </p>
                  {onOpenConflictModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenConflictModal();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      Open Conflict Review ({result.conflictsCreated.length})
                    </button>
                  )}
                </div>
              )}

              {/* Complete, Untruncated Failure Details */}
              {displayedFailures.length > 0 && (
                <div className="pt-1 space-y-2">
                  <p className="text-[11px] font-semibold text-red-200">
                    Complete Error Details ({displayedFailures.length} item
                    {displayedFailures.length === 1 ? '' : 's'} — saved across refresh):
                  </p>
                  <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                    {displayedFailures.map((f, idx) => (
                      <div
                        key={`${f.scope}:${f.id}:${idx}`}
                        className="p-2.5 rounded-lg bg-slate-950/90 border border-red-900/60 text-red-200 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                      >
                        <div className="text-red-300 font-semibold">
                          {f.scope}/{f.id}
                          {(f as any).label ? ` — ${(f as any).label}` : ''}
                        </div>
                        <div className="mt-1 text-red-100/95">{f.error}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] opacity-80 pt-1">
                {result.reusedExistingSnapshot
                  ? 'Reused existing local recovery checkpoint '
                  : 'Recovery checkpoint saved locally '}
                (<code className="font-mono">{result.snapshotId}</code>).
              </p>
            </div>
          )}

          {/* Scenario Guidance & Primary Actions */}
          {inspection && !isMigrating && inspection.scenario !== 'schema_not_ready' && (
            <div className="space-y-3">
              {inspection.scenario === 'incomplete_migration' && pendingSummary && (
                <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-700/60 text-xs text-amber-100 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1.5 flex-1">
                      <p className="font-semibold text-amber-100">
                        Incomplete Cloud Migration Detected — Targeted Recovery Ready
                      </p>
                      <p className="text-amber-200/90 leading-relaxed">
                        <strong>{pendingSummary.matchedRecordsCount}</strong> structured records and{' '}
                        <strong>
                          {pendingSummary.verifiedMediaCount}/{localCounts?.blobs ?? 0}
                        </strong>{' '}
                        media files are already verified in the cloud.
                        {inspection.existingPreMigrationSnapshot && (
                          <>
                            {' '}
                            Your existing pre-migration checkpoint (
                            <code className="font-mono">
                              {inspection.existingPreMigrationSnapshot.id}
                            </code>
                            ) will be reused — no redundant local backup will be created.
                          </>
                        )}
                      </p>
                      {pendingSummary.totalPendingCount > 0 ? (
                        <div className="pt-1 space-y-1 text-[11px] text-amber-100/95">
                          {pendingSummary.missingInCloud.length > 0 && (
                            <div>
                              • Missing in cloud (will create):{' '}
                              <span className="font-mono">
                                {pendingSummary.missingInCloud
                                  .map((i) => `${i.scope}/${i.label}`)
                                  .join(', ')}
                              </span>
                            </div>
                          )}
                          {pendingSummary.fastForwardUpdates.length > 0 && (
                            <div>
                              • Safe local updates (will update):{' '}
                              <span className="font-mono">
                                {pendingSummary.fastForwardUpdates
                                  .map((i) => `${i.scope}/${i.label}`)
                                  .join(', ')}
                              </span>
                            </div>
                          )}
                          {pendingSummary.conflictingInCloud.length > 0 && (
                            <div className="text-amber-300">
                              • Different cloud version detected (will preserve both in Conflict
                              Review — never overwritten):{' '}
                              <span className="font-mono">
                                {pendingSummary.conflictingInCloud
                                  .map((i) => `${i.scope}/${i.label}`)
                                  .join(', ')}
                              </span>
                            </div>
                          )}
                          {pendingSummary.missingMediaBlobs.length > 0 && (
                            <div>
                              • Missing media files / storage objects:{' '}
                              <span className="font-mono">
                                {pendingSummary.missingMediaBlobs.length}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-emerald-300 text-[11px]">
                          All local records and media files match the cloud! Click below to run
                          final verification and enable two-way sync.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {inspection.scenario === 'local_to_cloud' && (
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300 leading-relaxed flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Your cloud account is currently empty. Uploading will copy your local books,
                    story progress, characters, outfits, scenes, and media assets to your private
                    cloud workspace while keeping all local IndexedDB data intact. Plaintext API
                    keys are excluded automatically.
                  </span>
                </div>
              )}

              {inspection.scenario === 'cloud_to_local' && (
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300 leading-relaxed flex items-start gap-2.5">
                  <CloudDownload className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    This browser has no local workspace yet, and your cloud account contains synced
                    books and assets. Download your cloud workspace to continue right where you left
                    off.
                  </span>
                </div>
              )}

              {inspection.scenario === 'both_have_data' && (
                <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-700/50 text-xs text-amber-100 leading-relaxed flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Both this browser and your cloud account already contain data.{' '}
                    <strong>Safe Merge</strong> will preserve unique records from both sides, link
                    identical records, and hold any modified duplicates for your review without
                    overwriting either version.
                  </span>
                </div>
              )}

              {inspection.scenario === 'already_migrated' && (
                <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-200 leading-relaxed flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    This browser completed initial cloud workspace migration on{' '}
                    {inspection.existingAccountMeta?.migrationCompletedAt
                      ? new Date(inspection.existingAccountMeta.migrationCompletedAt).toLocaleString()
                      : 'an earlier session'}
                    . You can safely re-verify or merge any unlinked items below without creating
                    duplicates.
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-xl transition-colors cursor-pointer"
                >
                  {result?.ok ? 'Done' : 'Later (Keep Local)'}
                </button>

                {result && !result.ok && result.failures.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleRunMigration('retry_pending', {
                        reuseExistingSnapshot: true,
                        targetItems: result.failures.map((f) => ({
                          scope: f.scope,
                          id: f.id,
                        })),
                      })
                    }
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      Retry {result.failures.length} Failed Item
                      {result.failures.length === 1 ? '' : 's'} Only
                    </span>
                  </button>
                )}

                {inspection.scenario === 'incomplete_migration' &&
                  !(result && !result.ok && result.failures.length > 0) && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleRunMigration('retry_pending', {
                          reuseExistingSnapshot: true,
                        })
                      }
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {pendingSummary && pendingSummary.totalPendingCount > 0
                          ? `Retry ${pendingSummary.totalPendingCount} Pending Item${
                              pendingSummary.totalPendingCount === 1 ? '' : 's'
                            } & Verify`
                          : 'Verify Cloud Hashes & Complete Migration'}
                      </span>
                    </button>
                  )}

                {inspection.scenario === 'local_to_cloud' && (
                  <button
                    type="button"
                    onClick={() => void handleRunMigration('upload_local')}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>Upload &amp; Verify Local Workspace</span>
                  </button>
                )}

                {inspection.scenario === 'cloud_to_local' && (
                  <button
                    type="button"
                    onClick={() => void handleRunMigration('pull_cloud')}
                    className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CloudDownload className="w-3.5 h-3.5" />
                    <span>Download Cloud Workspace</span>
                  </button>
                )}

                {inspection.scenario === 'both_have_data' && (
                  <button
                    type="button"
                    onClick={() => void handleRunMigration('merge_both')}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <GitMerge className="w-3.5 h-3.5" />
                    <span>Safe Merge Both Workspaces</span>
                  </button>
                )}

                {inspection.scenario === 'both_empty' && (
                  <button
                    type="button"
                    onClick={() => void handleRunMigration('both_empty')}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Initialize Cloud Sync</span>
                  </button>
                )}

                {inspection.scenario === 'already_migrated' && (
                  <button
                    type="button"
                    onClick={() => void handleRunMigration('merge_both')}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Re-verify &amp; Merge Missing Items</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
