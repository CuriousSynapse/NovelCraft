import React, { useState } from 'react';
import {
  PendingAssetsRegistry,
  PendingSceneAsset,
  PendingCharacterAsset,
} from '../../types/vn';
import {
  X,
  Image as ImageIcon,
  UserPlus,
  Trash2,
  Layers,
  Loader2,
  AlertCircle,
} from 'lucide-react';

interface PendingAssetsModalProps {
  pendingAssets: PendingAssetsRegistry;
  onInitializeScene: (scene: PendingSceneAsset) => void;
  onInitializeCharacter: (character: PendingCharacterAsset) => void;
  onDismissScene: (sceneId: string, scene?: PendingSceneAsset) => Promise<void> | void;
  onDismissCharacter: (characterId: string, character?: PendingCharacterAsset) => Promise<void> | void;
  onClose: () => void;
}

export const PendingAssetsModal: React.FC<PendingAssetsModalProps> = ({
  pendingAssets,
  onInitializeScene,
  onInitializeCharacter,
  onDismissScene,
  onDismissCharacter,
  onClose,
}) => {
  const { scenes, characters } = pendingAssets;
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleDeleteScene = async (sc: PendingSceneAsset, idx: number) => {
    const key = `scene:${sc.id || sc.name || 'unknown'}:${idx}`;
    if (deletingKey) return;
    setErrorMessage(null);
    setDeletingKey(key);
    try {
      await onDismissScene(sc.id, sc);
    } catch (err: any) {
      console.error('Failed to delete pending scene entry:', err);
      setErrorMessage(
        err?.message || `Failed to remove pending scene "${sc.name || sc.id || 'Unnamed'}".`
      );
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteCharacter = async (ch: PendingCharacterAsset, idx: number) => {
    const key = `char:${ch.id || ch.name || 'unknown'}:${idx}`;
    if (deletingKey) return;
    setErrorMessage(null);
    setDeletingKey(key);
    try {
      await onDismissCharacter(ch.id, ch);
    } catch (err: any) {
      console.error('Failed to delete pending character entry:', err);
      setErrorMessage(
        err?.message || `Failed to remove pending character "${ch.name || ch.id || 'Unnamed'}".`
      );
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-2xl w-full p-6 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-amber-400" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Pending Missing Assets
              </h3>
              <p className="text-xs text-slate-400">
                Initialize skipped scenes or characters anytime without interrupting story playback.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mb-3 px-3 py-2.5 rounded-xl bg-red-950/70 border border-red-500/40 text-xs text-red-200 flex items-start justify-between gap-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-red-300 hover:text-red-100 cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-5 pr-1">
          {/* Missing Scenes */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5" />
              Uninitialized Scenes ({scenes.length})
            </h4>
            {scenes.length === 0 ? (
              <p className="text-xs text-slate-500 italic">
                No missing scene backgrounds right now.
              </p>
            ) : (
              scenes.map((sc, idx) => {
                const rowKey = `scene:${sc.id || sc.name || 'unknown'}:${idx}`;
                const isDeleting = deletingKey === rowKey;
                return (
                  <div
                    key={`${sc.id || sc.name || 'scene'}_${idx}`}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {sc.name}
                        </span>
                        <code className="px-1.5 py-0.5 rounded bg-slate-900 text-[10px] font-mono text-slate-400">
                          {sc.id}
                        </code>
                        {sc.skipped && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-400">
                            Skipped
                          </span>
                        )}
                      </div>
                      {sc.description && (
                        <p className="text-[11px] text-slate-400 mt-1 line-clamp-1">
                          {sc.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(deletingKey)}
                        onClick={() => onInitializeScene(sc)}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer"
                      >
                        Initialize
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(deletingKey)}
                        onClick={() => handleDeleteScene(sc, idx)}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-red-950 disabled:opacity-50 text-slate-400 hover:text-red-400 border border-slate-800 cursor-pointer"
                        title="Dismiss from pending list"
                        aria-label={`Delete pending scene ${sc.name || sc.id || 'unnamed'}`}
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Missing Characters */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              Uninitialized Characters ({characters.length})
            </h4>
            {characters.length === 0 ? (
              <p className="text-xs text-slate-500 italic">
                No missing character sprites right now.
              </p>
            ) : (
              characters.map((ch, idx) => {
                const rowKey = `char:${ch.id || ch.name || 'unknown'}:${idx}`;
                const isDeleting = deletingKey === rowKey;
                return (
                  <div
                    key={`${ch.id || ch.name || 'char'}_${idx}`}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {ch.name}
                        </span>
                        <code className="px-1.5 py-0.5 rounded bg-slate-900 text-[10px] font-mono text-slate-400">
                          {ch.id}
                        </code>
                        {ch.skipped && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-400">
                            Skipped
                          </span>
                        )}
                      </div>
                      {ch.description && (
                        <p className="text-[11px] text-slate-400 mt-1 line-clamp-1">
                          {ch.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(deletingKey)}
                        onClick={() => onInitializeCharacter(ch)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold text-xs cursor-pointer"
                      >
                        Initialize
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(deletingKey)}
                        onClick={() => handleDeleteCharacter(ch, idx)}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-red-950 disabled:opacity-50 text-slate-400 hover:text-red-400 border border-slate-800 cursor-pointer"
                        title="Dismiss from pending list"
                        aria-label={`Delete pending character ${ch.name || ch.id || 'unnamed'}`}
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="pt-4 mt-4 border-t border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
