import React, { useState, useEffect, useMemo } from 'react';
import {
  BackgroundAsset,
  BookRecord,
  ImportedStoryRecord,
  SceneConfig,
  StoryTurn,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  normalizeAssetSlug,
  prettifyAssetName,
  resolveBackgroundAsset,
} from '../../services/assetMatcher';
import {
  areLocationsEquivalent,
  isGenericLocationPlaceholder,
} from '../../services/sceneTransitionService';
import { findAuthoritativeSceneForPlay } from '../../services/scenePersistenceService';
import {
  MapPin,
  X,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  Image as ImageIcon,
  Compass,
  Clock,
  Sparkles,
} from 'lucide-react';

interface SceneLocationModalProps {
  currentTurn: StoryTurn;
  effectiveBackgroundId: string;
  effectiveLocationName?: string;
  effectiveLocationDescription?: string;
  currentBackground?: BackgroundAsset | null;
  authoritativeScene?: SceneConfig | null;
  backgrounds: BackgroundAsset[];
  allLibraryBackgrounds?: BackgroundAsset[];
  savedScenes: SceneConfig[];
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  onApplyLocation: (params: {
    locationName: string;
    locationDescription?: string;
    backgroundId: string;
    sceneId?: string;
    manualLocationOverride: boolean;
    openInitAfterSave?: boolean;
  }) => Promise<void> | void;
  onOpenInitializeBackground: (target: {
    id: string;
    name: string;
    description?: string;
  }) => void;
  onClose: () => void;
}

export const SceneLocationModal: React.FC<SceneLocationModalProps> = ({
  currentTurn,
  effectiveBackgroundId,
  effectiveLocationName,
  effectiveLocationDescription,
  currentBackground,
  authoritativeScene,
  backgrounds,
  allLibraryBackgrounds,
  savedScenes,
  activeBook,
  activeStory,
  onApplyLocation,
  onOpenInitializeBackground,
  onClose,
}) => {
  const displayCurrentName = useMemo(() => {
    if (effectiveLocationName && !isGenericLocationPlaceholder(effectiveLocationName)) {
      return effectiveLocationName;
    }
    if (currentBackground?.name) return currentBackground.name;
    if (authoritativeScene?.name && authoritativeScene.name !== 'Runtime Scene') {
      return authoritativeScene.name;
    }
    if (effectiveBackgroundId && !isGenericLocationPlaceholder(effectiveBackgroundId)) {
      return prettifyAssetName(effectiveBackgroundId);
    }
    return 'Unspecified Location';
  }, [
    effectiveLocationName,
    currentBackground?.name,
    authoritativeScene?.name,
    effectiveBackgroundId,
  ]);

  const isManualOverrideActive = Boolean(
    currentTurn.manualLocationOverride ?? activeStory?.continuationPoint?.manualLocationOverride
  );

  const [locationNameInput, setLocationNameInput] = useState(displayCurrentName);
  const [descriptionInput, setDescriptionInput] = useState(
    effectiveLocationDescription || currentBackground?.description || ''
  );
  const [selectedBgId, setSelectedBgId] = useState<string>(() => {
    if (currentBackground?.id) return currentBackground.id;
    return 'auto_match';
  });
  const [selectedSceneId, setSelectedSceneId] = useState<string>(authoritativeScene?.id || '');
  const [currentThumbUrl, setCurrentThumbUrl] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    if (currentBackground?.blobId) {
      assetRepository.getBlobUrl(currentBackground.blobId).then((url) => {
        if (mounted) setCurrentThumbUrl(url);
      });
    } else {
      setCurrentThumbUrl(null);
    }
    return () => {
      mounted = false;
    };
  }, [currentBackground?.blobId]);

  const allAvailableBackgrounds = useMemo(() => {
    const map = new Map<string, BackgroundAsset>();
    for (const bg of backgrounds) map.set(bg.id, bg);
    for (const bg of allLibraryBackgrounds || []) {
      if (!map.has(bg.id)) map.set(bg.id, bg);
    }
    return Array.from(map.values());
  }, [backgrounds, allLibraryBackgrounds]);

  const bookScopedScenes = useMemo(() => {
    if (!activeBook) return savedScenes;
    return savedScenes.filter((s) => !s.bookId || s.bookId === activeBook.id);
  }, [savedScenes, activeBook]);

  const recentTransitions = useMemo(() => {
    const entries = activeStory?.storyMemory?.locationHistory || [];
    return [...entries].slice(-6).reverse();
  }, [activeStory?.storyMemory?.locationHistory]);

  const handleSelectPresetScene = (scene: SceneConfig) => {
    const matchedBg = resolveBackgroundAsset(
      scene.backgroundId,
      scene.name,
      allAvailableBackgrounds
    );
    setSelectedSceneId(scene.id);
    setLocationNameInput(
      scene.name && scene.name !== 'Runtime Scene'
        ? scene.name
        : matchedBg?.name || prettifyAssetName(scene.backgroundId)
    );
    setDescriptionInput(matchedBg?.description || '');
    setSelectedBgId(matchedBg?.id || 'auto_match');
  };

  const handleSelectPresetBg = (bg: BackgroundAsset) => {
    setSelectedSceneId('');
    setLocationNameInput(bg.name);
    setDescriptionInput(bg.description || '');
    setSelectedBgId(bg.id);
  };

  const computeTargetResolution = () => {
    const cleanName = locationNameInput.trim() || displayCurrentName;
    const explicitBg =
      selectedBgId !== 'auto_match' && selectedBgId !== 'slug_only'
        ? allAvailableBackgrounds.find((b) => b.id === selectedBgId) || null
        : selectedBgId === 'auto_match'
        ? resolveBackgroundAsset(undefined, cleanName, allAvailableBackgrounds)
        : null;

    const targetBgId =
      explicitBg?.id || normalizeAssetSlug(cleanName) || effectiveBackgroundId || 'unknown_location';

    const matchedScene =
      (selectedSceneId
        ? bookScopedScenes.find((s) => s.id === selectedSceneId) || null
        : null) ||
      findAuthoritativeSceneForPlay(bookScopedScenes, activeBook, {
        backgroundId: targetBgId,
        locationName: cleanName,
      });

    return {
      cleanName,
      targetBgId,
      explicitBg,
      matchedScene,
    };
  };

  const handleSaveCorrection = async (openInitAfterSave = false) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const { cleanName, targetBgId, matchedScene } = computeTargetResolution();
      await onApplyLocation({
        locationName: cleanName,
        locationDescription: descriptionInput.trim() || undefined,
        backgroundId: targetBgId,
        sceneId:
          matchedScene && areLocationsEquivalent(matchedScene.backgroundId, targetBgId)
            ? matchedScene.id
            : undefined,
        manualLocationOverride: true,
        openInitAfterSave,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearManualLock = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      await onApplyLocation({
        locationName: displayCurrentName,
        locationDescription: effectiveLocationDescription,
        backgroundId: effectiveBackgroundId,
        sceneId: authoritativeScene?.id,
        manualLocationOverride: false,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="scene-location-modal-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
              <MapPin className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h3
                id="scene-location-modal-title"
                className="text-sm sm:text-base font-bold text-slate-100"
              >
                Active Scene &amp; Physical Location Inspector
              </h3>
              <p className="text-[11px] text-slate-400">
                Inspect the current stage location, switch scenes, or apply a manual correction.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location inspector"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-1 text-xs">
          {/* Current Active Location Card */}
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-24 aspect-[16/9] rounded-lg overflow-hidden bg-slate-900 border border-slate-800 shrink-0 flex items-center justify-center">
                  {currentThumbUrl ? (
                    <img
                      src={currentThumbUrl}
                      alt={displayCurrentName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-5 h-5 text-slate-600" />
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-sm text-amber-300 truncate">
                      {displayCurrentName}
                    </span>
                    {isManualOverrideActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-950/70 border border-cyan-700/60 text-[10px] font-semibold text-cyan-200">
                        <Lock className="w-2.5 h-2.5" />
                        Manual Lock
                      </span>
                    )}
                    {currentBackground ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-700/60 text-[10px] font-medium text-emerald-300">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        Background Ready
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-950/70 border border-amber-700/60 text-[10px] font-medium text-amber-300">
                        <AlertTriangle className="w-2.5 h-2.5" />
                        No Background Asset
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[10px] text-slate-400">
                    Location Slug: <span className="text-slate-300">{effectiveBackgroundId || '(none)'}</span>
                    {authoritativeScene?.id ? (
                      <>
                        {' · '}Scene ID: <span className="text-cyan-300">{authoritativeScene.id}</span>
                      </>
                    ) : null}
                  </p>
                  {effectiveLocationDescription && (
                    <p className="text-[11px] text-slate-300/90 line-clamp-2">
                      {effectiveLocationDescription}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onOpenInitializeBackground({
                      id: effectiveBackgroundId || normalizeAssetSlug(displayCurrentName),
                      name: displayCurrentName,
                      description: effectiveLocationDescription,
                    })
                  }
                  className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/50 text-amber-300 font-semibold text-[11px] rounded-lg cursor-pointer flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3" />
                  {currentBackground ? 'Replace / Assign Artwork' : 'Initialize Background'}
                </button>
                {isManualOverrideActive && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleClearManualLock}
                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] rounded-lg cursor-pointer flex items-center gap-1"
                    title="Allow future AI turns to update location freely without manual lock"
                  >
                    <Unlock className="w-3 h-3" />
                    Unlock
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Quick Select Existing Scenes / Registered Backgrounds */}
          {(bookScopedScenes.length > 0 || allAvailableBackgrounds.length > 0) && (
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-cyan-400" />
                Switch to Existing Scene or Registered Location
              </span>

              {bookScopedScenes.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[10px] text-slate-500 block">Saved Scenes in Book:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {bookScopedScenes.map((sc) => {
                      const isCurrent =
                        areLocationsEquivalent(sc.backgroundId, effectiveBackgroundId) ||
                        sc.id === authoritativeScene?.id;
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => handleSelectPresetScene(sc)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                            isCurrent
                              ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-semibold'
                              : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {sc.name || prettifyAssetName(sc.backgroundId)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {allAvailableBackgrounds.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[10px] text-slate-500 block">Registered Backgrounds:</span>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                    {allAvailableBackgrounds.map((bg) => {
                      const isCurrent = areLocationsEquivalent(bg.id, effectiveBackgroundId);
                      return (
                        <button
                          key={bg.id}
                          type="button"
                          onClick={() => handleSelectPresetBg(bg)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                            isCurrent
                              ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200 font-semibold'
                              : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {bg.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Manual Location Correction Form */}
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                Correct or Set Current Location
              </span>
              <span className="text-[10px] text-slate-400">
                Persisted cleanly &amp; protected from AI drift
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Physical Location Name
                </label>
                <input
                  type="text"
                  value={locationNameInput}
                  onChange={(e) => setLocationNameInput(e.target.value)}
                  placeholder="e.g., Great Hall, Hogwarts Corridor, Library"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Background Asset Pairing
                </label>
                <select
                  value={selectedBgId}
                  onChange={(e) => setSelectedBgId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                >
                  <option value="auto_match">Auto-match by location name (Recommended)</option>
                  <option value="slug_only">Use location name only (Initialize new if missing)</option>
                  {allAvailableBackgrounds.map((bg) => (
                    <option key={bg.id} value={bg.id}>
                      {bg.name} ({bg.id})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">
                Location Description (Optional)
              </label>
              <input
                type="text"
                value={descriptionInput}
                onChange={(e) => setDescriptionInput(e.target.value)}
                placeholder="Brief visual atmosphere sent to AI prompt for spatial continuity"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSaving || !locationNameInput.trim()}
                onClick={() => handleSaveCorrection(true)}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-amber-300 border border-amber-500/40 rounded-lg text-xs font-medium cursor-pointer"
              >
                Apply &amp; Assign Background Image
              </button>
              <button
                type="button"
                disabled={isSaving || !locationNameInput.trim()}
                onClick={() => handleSaveCorrection(false)}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold rounded-lg text-xs cursor-pointer shadow-sm"
              >
                {isSaving ? 'Saving...' : 'Apply Location Update'}
              </button>
            </div>
          </div>

          {/* Physical Travel History Log */}
          {recentTransitions.length > 0 && (
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-indigo-400" />
                Recent Physical Location Transitions ({recentTransitions.length})
              </span>
              <div className="space-y-1">
                {recentTransitions.map((entry, idx) => (
                  <div
                    key={`${entry.turnId}_${entry.timestamp}_${idx}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800/80 text-[11px]"
                  >
                    <span className="text-slate-200 truncate">
                      {entry.previousLocation ? (
                        <>
                          <span className="text-slate-400">{entry.previousLocation}</span>
                          <span className="mx-1.5 text-amber-400">&rarr;</span>
                        </>
                      ) : null}
                      <strong className="text-amber-300">{entry.location}</strong>
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0">
                      {entry.locationId || 'Physical'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
