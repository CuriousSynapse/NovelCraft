import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  AlertTriangle,
  HardDrive,
  Cloud,
  Copy,
  CheckCircle2,
  ShieldCheck,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Trash2,
} from 'lucide-react';
import {
  cloudSyncEngine,
  ConflictResolutionStrategy,
  DUPLICABLE_CONFLICT_ENTITY_TYPES,
} from '../../services/cloudSyncEngine';
import type { SyncConflictRecord } from '../../services/syncStateStore';
import type { CloudSyncEntityType } from '../../services/cloudSyncRepository';

interface SyncConflictModalProps {
  onClose: () => void;
  onResolved?: () => Promise<void> | void;
}

interface PayloadSummaryLine {
  label: string;
  value: string;
}

function formatEntityTypeLabel(entityType: CloudSyncEntityType): string {
  switch (entityType) {
    case 'books':
      return 'Book';
    case 'stories':
      return 'Story Progress';
    case 'imported_sources':
      return 'Imported Source';
    case 'characters':
      return 'Character';
    case 'backgrounds':
      return 'Background';
    case 'scenes':
      return 'Scene';
    case 'diary_entries':
      return 'Diary Entry';
    case 'interactions':
      return 'Interaction Asset';
    case 'custom_fonts':
      return 'Custom Font';
    case 'world_maps':
      return 'World Map';
    case 'map_locations':
      return 'Map Location';
    case 'map_markers':
      return 'Map Marker';
    case 'user_settings':
      return 'Setting';
    case 'user_preferences':
      return 'Preference';
  }
}

function summarizeConflictPayload(
  entityType: CloudSyncEntityType,
  payload: any
): PayloadSummaryLine[] {
  if (payload === null || payload === undefined) {
    return [{ label: 'State', value: 'Deleted on this side' }];
  }
  if (typeof payload !== 'object') {
    return [{ label: 'Value', value: String(payload).slice(0, 180) }];
  }

  const lines: PayloadSummaryLine[] = [];
  if (entityType === 'books') {
    if (payload.title) lines.push({ label: 'Title', value: String(payload.title) });
    if (payload.authoritativeLocation?.currentLocationName) {
      lines.push({
        label: 'Current Location',
        value: String(payload.authoritativeLocation.currentLocationName),
      });
    }
    if (payload.timeEngine?.currentDateIso) {
      lines.push({
        label: 'Fictional Date',
        value: `${payload.timeEngine.currentDateIso} ${payload.timeEngine.currentTime24h || ''}`.trim(),
      });
    }
    if (Array.isArray(payload.plannedEvents)) {
      lines.push({ label: 'Planned Events', value: String(payload.plannedEvents.length) });
    }
  } else if (entityType === 'stories') {
    if (payload.title) lines.push({ label: 'Story', value: String(payload.title) });
    const msgCount = Array.isArray(payload.parsedMessages) ? payload.parsedMessages.length : 0;
    lines.push({ label: 'Story Turns / Messages', value: String(msgCount) });
    const lastMsg = msgCount > 0 ? payload.parsedMessages[msgCount - 1] : null;
    if (lastMsg?.text) {
      lines.push({
        label: 'Latest Text',
        value: String(lastMsg.text).slice(0, 140) + (String(lastMsg.text).length > 140 ? '…' : ''),
      });
    }
  } else if (entityType === 'characters') {
    if (payload.name) lines.push({ label: 'Name', value: String(payload.name) });
    const exprCount = Object.keys(payload.expressions || {}).length;
    const ageCount = Object.keys(payload.ageAppearances || {}).length;
    lines.push({ label: 'Expressions', value: String(exprCount) });
    lines.push({ label: 'Age Profiles', value: String(ageCount) });
  } else if (entityType === 'diary_entries') {
    if (payload.title) lines.push({ label: 'Entry Title', value: String(payload.title) });
    if (payload.content) {
      const text = String(payload.content);
      lines.push({ label: 'Excerpt', value: text.slice(0, 150) + (text.length > 150 ? '…' : '') });
    }
  } else if (entityType === 'backgrounds') {
    if (payload.name) lines.push({ label: 'Location', value: String(payload.name) });
    if (payload.category) lines.push({ label: 'Category', value: String(payload.category) });
    if (payload.physicalLocation) {
      lines.push({ label: 'Physical Place', value: String(payload.physicalLocation) });
    }
  } else if (entityType === 'scenes') {
    if (payload.name) lines.push({ label: 'Scene Name', value: String(payload.name) });
    if (Array.isArray(payload.characters)) {
      lines.push({ label: 'Characters Placed', value: String(payload.characters.length) });
    }
  } else if (entityType === 'world_maps') {
    if (payload.name) lines.push({ label: 'Map Name', value: String(payload.name) });
    if (payload.mapLevel) lines.push({ label: 'Scale', value: String(payload.mapLevel) });
  } else if (entityType === 'map_locations') {
    if (payload.name) lines.push({ label: 'Location', value: String(payload.name) });
    if (payload.locationType) lines.push({ label: 'Type', value: String(payload.locationType) });
    if (payload.visibility) lines.push({ label: 'Visibility', value: String(payload.visibility) });
  } else if (entityType === 'map_markers') {
    if (payload.labelOverride) lines.push({ label: 'Label', value: String(payload.labelOverride) });
    if (typeof payload.x === 'number' && typeof payload.y === 'number') {
      lines.push({
        label: 'Position',
        value: `${(payload.x * 100).toFixed(1)}%, ${(payload.y * 100).toFixed(1)}%`,
      });
    }
  } else {
    if (payload.title || payload.name) {
      lines.push({ label: 'Name', value: String(payload.title || payload.name) });
    }
  }

  if (typeof payload.updatedAt === 'number' && Number.isFinite(payload.updatedAt)) {
    lines.push({ label: 'Modified', value: new Date(payload.updatedAt).toLocaleString() });
  }
  if (lines.length === 0) {
    lines.push({ label: 'Keys', value: Object.keys(payload).slice(0, 6).join(', ') || 'Empty' });
  }
  return lines;
}

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({ onClose, onResolved }) => {
  const [conflicts, setConflicts] = useState<SyncConflictRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isResolving, setIsResolving] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadConflicts = useCallback(async () => {
    setIsLoading(true);
    try {
      const list = await cloudSyncEngine.listPendingConflicts();
      setConflicts(list);
      setSelectedId((prev) =>
        prev && list.some((c) => c.conflictId === prev) ? prev : list[0]?.conflictId ?? null
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConflicts();
  }, [loadConflicts]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isResolving) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isResolving, onClose]);

  const activeConflict = conflicts.find((c) => c.conflictId === selectedId) || conflicts[0] || null;

  const handleResolve = async (strategy: ConflictResolutionStrategy) => {
    if (!activeConflict) return;
    setIsResolving(true);
    setErrorMessage(null);
    setStatusMessage(null);

    const res = await cloudSyncEngine.resolveConflict({
      conflictId: activeConflict.conflictId,
      strategy,
      createSafetySnapshot: true,
    });

    setIsResolving(false);
    if (!res.ok) {
      setErrorMessage(res.error || 'Could not resolve conflict.');
      return;
    }

    setStatusMessage(
      strategy === 'keep_both'
        ? `Resolved "${activeConflict.label}" by keeping cloud version and saving your local version as a new copy.`
        : strategy === 'keep_local'
        ? `Resolved "${activeConflict.label}" using your local version.`
        : `Resolved "${activeConflict.label}" using the cloud version.`
    );
    await onResolved?.();
    await loadConflicts();
  };

  const canKeepBoth =
    activeConflict &&
    DUPLICABLE_CONFLICT_ENTITY_TYPES.has(activeConflict.entityType) &&
    activeConflict.localPayload !== null &&
    activeConflict.remotePayload !== null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="novelcraft-conflict-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isResolving) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="novelcraft-conflict-modal-title"
                className="text-base font-semibold text-slate-100"
              >
                Resolve Sync Conflicts ({conflicts.length})
              </h2>
              <p className="text-xs text-slate-400">
                Both versions have been preserved safely — choose how to keep your work
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isResolving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            aria-label="Close conflict resolution modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4">
          {errorMessage && (
            <div className="p-3.5 rounded-xl bg-red-950/70 border border-red-800 text-red-200 text-xs">
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-700/70 text-emerald-200 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-400">
              <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
              <span>Loading conflicts...</span>
            </div>
          ) : conflicts.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-100">All Sync Conflicts Resolved</p>
              <p className="text-xs text-slate-400">
                Your local browser workspace and cloud account are aligned.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Conflict Selector Strip (when multiple conflicts exist) */}
              {conflicts.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  {conflicts.map((c) => (
                    <button
                      key={c.conflictId}
                      type="button"
                      onClick={() => setSelectedId(c.conflictId)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        activeConflict?.conflictId === c.conflictId
                          ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {formatEntityTypeLabel(c.entityType)}: {c.label}
                    </button>
                  ))}
                </div>
              )}

              {activeConflict && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-800">
                    <div>
                      <span className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold">
                        {formatEntityTypeLabel(activeConflict.entityType)}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-100">
                        {activeConflict.label}
                      </h3>
                    </div>
                    <span className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-400">
                      {activeConflict.reason === 'delete_vs_edit'
                        ? 'Deleted on one device, edited on another'
                        : activeConflict.reason === 'migration_collision'
                        ? 'Different versions found during merge'
                        : 'Edited concurrently on two devices'}
                    </span>
                  </div>

                  {/* Side-by-Side Comparison */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Local Version */}
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                          <HardDrive className="w-3.5 h-3.5" />
                          This Browser (Local)
                        </span>
                        {activeConflict.localUpdatedAt && (
                          <span className="text-[10px] text-slate-500">
                            {new Date(activeConflict.localUpdatedAt).toLocaleString()}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5 text-xs">
                        {summarizeConflictPayload(
                          activeConflict.entityType,
                          activeConflict.localPayload
                        ).map((line) => (
                          <div key={line.label} className="flex flex-col">
                            <span className="text-[10px] text-slate-500">{line.label}</span>
                            <span className="text-slate-200 break-words">{line.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Remote Version */}
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                          <Cloud className="w-3.5 h-3.5" />
                          Cloud Account (v{activeConflict.remoteVersion})
                        </span>
                        {activeConflict.remoteUpdatedAt && (
                          <span className="text-[10px] text-slate-500">
                            {new Date(activeConflict.remoteUpdatedAt).toLocaleString()}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5 text-xs">
                        {summarizeConflictPayload(
                          activeConflict.entityType,
                          activeConflict.remotePayload
                        ).map((line) => (
                          <div key={line.label} className="flex flex-col">
                            <span className="text-[10px] text-slate-500">{line.label}</span>
                            <span className="text-slate-200 break-words">{line.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Optional Raw Details Toggle */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowRawJson((v) => !v)}
                      className="text-xs text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {showRawJson ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                      <span>{showRawJson ? 'Hide technical details' : 'Inspect technical details'}</span>
                    </button>
                    {showRawJson && (
                      <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2">
                        <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[10px] text-slate-400 max-h-48 overflow-auto font-mono">
                          {JSON.stringify(activeConflict.localPayload, null, 2)}
                        </pre>
                        <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[10px] text-slate-400 max-h-48 overflow-auto font-mono">
                          {JSON.stringify(activeConflict.remotePayload, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>

                  {/* Safety note */}
                  <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-400 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>
                      An automatic local recovery checkpoint is created before applying your choice.
                    </span>
                  </div>

                  {/* Resolution Actions */}
                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={isResolving}
                      onClick={() => void handleResolve('keep_local')}
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                    >
                      {isResolving ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : activeConflict.localPayload === null ? (
                        <Trash2 className="w-3.5 h-3.5" />
                      ) : (
                        <HardDrive className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {activeConflict.localPayload === null ? 'Confirm Delete' : 'Keep Local'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isResolving}
                      onClick={() => void handleResolve('keep_remote')}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      <span>
                        {activeConflict.remotePayload === null ? 'Accept Cloud Delete' : 'Keep Cloud'}
                      </span>
                    </button>

                    {canKeepBoth && (
                      <button
                        type="button"
                        disabled={isResolving}
                        onClick={() => void handleResolve('keep_both')}
                        className="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 text-xs font-semibold rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Copy className="w-3.5 h-3.5 text-amber-400" />
                        <span>Keep Both (Save Local Copy)</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
