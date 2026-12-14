import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  History,
  Plus,
  RotateCcw,
  Trash2,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  BookOpen,
  Users,
  Image as ImageIcon,
  Film,
  Feather,
  Sparkles,
} from 'lucide-react';
import {
  createRecoverySnapshot,
  deleteRecoverySnapshot,
  listRecoverySnapshots,
  RecoverySnapshotSummary,
  restoreRecoverySnapshot,
} from '../../services/recoverySnapshotService';
import type { RecoverySnapshotRecord } from '../../services/syncStateStore';

interface RecoverySnapshotsModalProps {
  userId: string | null;
  onClose: () => void;
  onWorkspaceRestored: () => Promise<void> | void;
}

function formatReasonLabel(reason: RecoverySnapshotRecord['reason']): {
  text: string;
  classes: string;
} {
  switch (reason) {
    case 'pre_migration':
      return {
        text: 'Pre-Migration',
        classes: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      };
    case 'pre_conflict_resolution':
      return {
        text: 'Pre-Conflict',
        classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      };
    case 'pre_restore':
      return {
        text: 'Pre-Restore Undo',
        classes: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
      };
    case 'pre_sync':
      return {
        text: 'Pre-Sync',
        classes: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
      };
    case 'manual':
    default:
      return {
        text: 'Manual',
        classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      };
  }
}

export const RecoverySnapshotsModal: React.FC<RecoverySnapshotsModalProps> = ({
  userId,
  onClose,
  onWorkspaceRestored,
}) => {
  const [snapshots, setSnapshots] = useState<RecoverySnapshotSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadSnapshots = useCallback(async () => {
    setIsLoading(true);
    try {
      const list = await listRecoverySnapshots();
      setSnapshots(list);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to load local recovery checkpoints.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyId && !isCreating) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, busyId, isCreating]);

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsCreating(true);
    try {
      const created = await createRecoverySnapshot({
        label: newLabel.trim() || undefined,
        reason: 'manual',
        userId,
      });
      setNewLabel('');
      setSuccessMessage(`Saved checkpoint "${created.label}".`);
      await loadSnapshots();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to create recovery checkpoint.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmRestore = async (snapshotId: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setBusyId(snapshotId);
    try {
      const res = await restoreRecoverySnapshot({
        snapshotId,
        userId,
        createPreRestoreBackup: true,
        preserveDeviceApiKeys: true,
        enqueueSyncDiff: Boolean(userId),
      });
      setConfirmRestoreId(null);
      await onWorkspaceRestored();
      await loadSnapshots();
      setSuccessMessage(
        `Restored "${res.restoredLabel}". An automatic undo checkpoint was saved right before restoring${
          res.queuedSyncMutations > 0
            ? `, and ${res.queuedSyncMutations} change${
                res.queuedSyncMutations === 1 ? '' : 's'
              } were queued for cloud sync.`
            : '.'
        }`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to restore checkpoint.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async (snapshotId: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setBusyId(snapshotId);
    try {
      await deleteRecoverySnapshot(snapshotId);
      setConfirmDeleteId(null);
      await loadSnapshots();
      setSuccessMessage('Checkpoint removed from local recovery storage.');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not remove checkpoint.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="novelcraft-snapshots-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyId && !isCreating) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="novelcraft-snapshots-modal-title"
                className="text-base font-semibold text-slate-100"
              >
                Workspace Recovery Snapshots
              </h2>
              <p className="text-xs text-slate-400">
                Restore earlier local checkpoints safely — device API keys are always preserved
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={Boolean(busyId) || isCreating}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
            aria-label="Close recovery snapshots modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4">
          {/* Create Manual Checkpoint */}
          <form
            onSubmit={handleCreateManual}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">
                Create Manual Checkpoint
              </span>
              <span className="text-[11px] text-slate-500">
                Up to 12 local checkpoints retained
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Optional label (e.g., Before Year 5 Rewrite)"
                maxLength={100}
                disabled={isCreating || Boolean(busyId)}
                className="flex-1 px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={isCreating || Boolean(busyId)}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5 shrink-0"
              >
                {isCreating ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>{isCreating ? 'Saving...' : 'Save Checkpoint'}</span>
              </button>
            </div>
          </form>

          {/* Feedback Banners */}
          {errorMessage && (
            <div className="p-3.5 rounded-xl bg-red-950/70 border border-red-800/80 text-red-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{errorMessage}</p>
            </div>
          )}

          {successMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-950/70 border border-emerald-800/80 text-emerald-200 text-xs flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{successMessage}</p>
            </div>
          )}

          {/* Safety Guarantee */}
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 flex items-start gap-2.5 text-[11px] text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Checkpoints are captured automatically before migrations, conflict resolutions, and
              restores. Restoring any checkpoint saves a new &ldquo;Pre-Restore Undo&rdquo;
              snapshot first so you can always step back.
            </span>
          </div>

          {/* Snapshot List */}
          {isLoading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
              <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
              <span>Loading recovery checkpoints...</span>
            </div>
          ) : snapshots.length === 0 ? (
            <div className="py-10 px-4 rounded-xl bg-slate-950/60 border border-slate-800 text-center space-y-2">
              <History className="w-6 h-6 text-slate-600 mx-auto" />
              <p className="text-sm font-medium text-slate-300">No recovery checkpoints yet</p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Save a manual checkpoint above anytime, or NovelCraft will capture automatic
                checkpoints before cloud migrations and conflict resolutions.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {snapshots.map((snap) => {
                const badge = formatReasonLabel(snap.reason);
                const isRestoring = busyId === snap.id && confirmRestoreId === snap.id;
                const isDeleting = busyId === snap.id && confirmDeleteId === snap.id;
                return (
                  <div
                    key={snap.id}
                    className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-100 truncate">
                            {snap.label}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${badge.classes}`}
                          >
                            {badge.text}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Captured {new Date(snap.createdAt).toLocaleString()}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(busyId) || isCreating}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setConfirmRestoreId((curr) => (curr === snap.id ? null : snap.id));
                          }}
                          className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 text-amber-300 border border-amber-500/30 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyId) || isCreating}
                          onClick={() => {
                            setConfirmRestoreId(null);
                            setConfirmDeleteId((curr) => (curr === snap.id ? null : snap.id));
                          }}
                          className="p-1.5 bg-slate-900 hover:bg-red-950/70 disabled:opacity-40 text-slate-400 hover:text-red-300 border border-slate-800 hover:border-red-800/70 rounded-lg transition-colors cursor-pointer"
                          title="Delete checkpoint"
                          aria-label={`Delete checkpoint ${snap.label}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Counts Summary */}
                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <BookOpen className="w-3 h-3 text-amber-400" />
                        {snap.counts.books} {snap.counts.books === 1 ? 'book' : 'books'}
                      </span>
                      <span>{snap.counts.stories} stories</span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3 h-3 text-slate-500" />
                        {snap.counts.characters} characters
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ImageIcon className="w-3 h-3 text-slate-500" />
                        {snap.counts.backgrounds} backgrounds ({snap.counts.blobs} media files)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Film className="w-3 h-3 text-slate-500" />
                        {snap.counts.scenes} scenes
                      </span>
                      {snap.counts.diaryEntries > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Feather className="w-3 h-3 text-slate-500" />
                          {snap.counts.diaryEntries} diary
                        </span>
                      )}
                      {snap.counts.interactions > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-slate-500" />
                          {snap.counts.interactions} interactions
                        </span>
                      )}
                    </div>

                    {/* Inline Restore Confirmation */}
                    {confirmRestoreId === snap.id && (
                      <div className="p-3 rounded-xl bg-amber-950/50 border border-amber-700/60 space-y-2.5">
                        <p className="text-xs text-amber-200 leading-relaxed">
                          Restore this checkpoint into your workspace? Your current workspace will
                          be saved automatically as a &ldquo;Pre-Restore Undo&rdquo; checkpoint
                          first, and your local AI/TTS API keys will stay intact.
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => void handleConfirmRestore(snap.id)}
                            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
                          >
                            {isRestoring ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                            <span>{isRestoring ? 'Restoring...' : 'Confirm Restore'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => setConfirmRestoreId(null)}
                            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg transition-colors cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Inline Delete Confirmation */}
                    {confirmDeleteId === snap.id && (
                      <div className="p-3 rounded-xl bg-red-950/50 border border-red-800/60 flex items-center justify-between gap-3">
                        <p className="text-xs text-red-200">
                          Remove this checkpoint? Active workspace data is unaffected.
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => void handleConfirmDelete(snap.id)}
                            className="px-3 py-1.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                          >
                            {isDeleting ? 'Removing...' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg transition-colors cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
