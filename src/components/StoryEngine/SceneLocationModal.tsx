import React, { useState, useEffect, useMemo } from 'react';
import {
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookRecord,
  ImportedStoryRecord,
  LocationDetectionStatus,
  LocationEvidenceSource,
  LocationRejectionCategory,
  LocationTransitionStage,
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
  formatBackgroundDisplayTitle,
  getVariantsForPhysicalLocation,
  organizeBackgroundLibrary,
  resolveBackgroundOrganization,
} from '../../services/backgroundOrganizationService';
import { CategorizedBackgroundSelector } from './CategorizedBackgroundSelector';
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
  Layers,
  Navigation,
  Eye,
  PlusCircle,
} from 'lucide-react';

interface SceneLocationModalProps {
  currentTurn: StoryTurn;
  effectiveBackgroundId: string;
  effectiveLocationName?: string;
  effectiveLocationDescription?: string;
  currentBackground?: BackgroundAsset | null;
  authoritativeScene?: SceneConfig | null;
  authoritativeLocation?: BookAuthoritativeLocationState | null;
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
    variantOnly?: boolean;
    physicalLocationName?: string;
    visualVariant?: string;
    category?: string;
  }) => Promise<void> | void;
  onOpenInitializeBackground: (target: {
    id: string;
    name: string;
    description?: string;
  }) => void;
  onDismissPendingConfirmation?: () => Promise<void> | void;
  onClose: () => void;
}

function formatEvidenceSourceLabel(source?: LocationEvidenceSource): string {
  switch (source) {
    case 'dialogue':
      return 'Dialogue';
    case 'narration':
      return 'Narration';
    case 'both':
      return 'Narration & Dialogue';
    case 'context':
      return 'Story Context';
    default:
      return 'None';
  }
}

function formatTransitionStageLabel(stage?: LocationTransitionStage): string {
  switch (stage) {
    case 'arrival':
      return 'Arrival';
    case 'established_presence':
      return 'Established Presence';
    case 'departure_or_movement':
      return 'Departure / Movement';
    case 'travel_intention':
      return 'Travel Intention';
    case 'location_mention':
      return 'Location Mention';
    case 'memory_or_hypothetical':
      return 'Memory / Hypothetical';
    case 'uncertain':
      return 'Uncertain';
    case 'same_location':
      return 'Same Location';
    default:
      return 'Unspecified';
  }
}

function formatRejectionCategoryLabel(category?: LocationRejectionCategory): string {
  switch (category) {
    case 'uncertainty_requires_confirmation':
      return 'Uncertainty — Confirmation Requested';
    case 'objective_structural_error':
      return 'Objective Structural Error';
    case 'semantic_non_transition':
      return 'Semantic Non-Transition';
    default:
      return 'Validation';
  }
}

function formatValidationRuleLabel(rule?: string): string {
  switch (rule) {
    case 'corroborated_dialogue_arrival':
      return 'Arrival established in dialogue';
    case 'corroborated_dialogue_established_presence':
      return 'Established presence supported by dialogue';
    case 'corroborated_narration_arrival':
      return 'Arrival established in narration';
    case 'corroborated_combined_context_arrival':
      return 'Arrival established across narration & dialogue';
    case 'corroborated_combined_context_presence':
      return 'Established presence across narration & dialogue';
    case 'corroborated_ai_contextual_interpretation':
      return 'Grounded contextual transition interpretation';
    case 'objective_destination_not_in_book':
      return 'Destination does not exist in this book';
    case 'objective_destination_outside_active_book':
      return 'Destination belongs to another book';
    case 'objective_hierarchy_inconsistent':
      return 'Destination parent hierarchy is inconsistent';
    case 'objective_invalid_destination_id':
      return 'Invalid or placeholder destination ID';
    case 'semantic_memory_or_recall_only':
      return 'Memory or past recall only';
    case 'semantic_hypothetical_or_planned_only':
      return 'Hypothetical or planned future visit only';
    case 'semantic_mention_without_travel':
      return 'Mentioned without travel, arrival, or presence';
    case 'semantic_in_transit_or_travel_intention':
      return 'Travel intention or departure without arrival yet';
    case 'semantic_other_character_movement_only':
      return 'Another character moved; player stayed put';
    case 'semantic_no_supporting_evidence':
      return 'No supporting evidence in narration, dialogue, or context';
    case 'semantic_ai_declared_non_physical':
      return 'AI classified reference as non-physical';
    case 'uncertainty_confirmation_requested':
      return 'Arrival uncertain — awaiting user confirmation';
    case 'manual_override_lock':
    case 'manual_override_requires_confirmed_arrival':
    case 'manual_override_no_supporting_evidence':
      return 'Manual location override held';
    default:
      return rule || 'Standard validation';
  }
}

function getDetectionStatusMeta(status?: LocationDetectionStatus): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'transition_detected':
      return {
        label: 'Transition Detected',
        badgeClass: 'bg-emerald-950/80 border-emerald-700/60 text-emerald-300',
      };
    case 'uncertain':
      return {
        label: 'Uncertain / In Transit',
        badgeClass: 'bg-amber-950/80 border-amber-700/60 text-amber-300',
      };
    case 'unmatched_destination':
      return {
        label: 'Unmatched Destination',
        badgeClass: 'bg-orange-950/80 border-orange-600/70 text-orange-300',
      };
    default:
      return {
        label: 'No Change',
        badgeClass: 'bg-slate-900 border-slate-700/80 text-slate-300',
      };
  }
}

export const SceneLocationModal: React.FC<SceneLocationModalProps> = ({
  currentTurn,
  effectiveBackgroundId,
  effectiveLocationName,
  effectiveLocationDescription,
  currentBackground,
  authoritativeScene,
  authoritativeLocation,
  backgrounds,
  allLibraryBackgrounds,
  savedScenes,
  activeBook,
  activeStory,
  onApplyLocation,
  onOpenInitializeBackground,
  onDismissPendingConfirmation,
  onClose,
}) => {
  const allAvailableBackgrounds = useMemo(() => {
    const map = new Map<string, BackgroundAsset>();
    for (const bg of backgrounds) map.set(bg.id, bg);
    for (const bg of allLibraryBackgrounds || []) {
      if (!map.has(bg.id)) map.set(bg.id, bg);
    }
    return Array.from(map.values());
  }, [backgrounds, allLibraryBackgrounds]);

  const currentBgOrg = useMemo(
    () => (currentBackground ? resolveBackgroundOrganization(currentBackground) : null),
    [currentBackground]
  );

  const displayCurrentPhysicalName = useMemo(() => {
    if (
      authoritativeLocation?.physicalLocationName &&
      !isGenericLocationPlaceholder(authoritativeLocation.physicalLocationName)
    ) {
      return authoritativeLocation.physicalLocationName;
    }
    if (currentBgOrg?.physicalLocation) {
      return currentBgOrg.physicalLocation;
    }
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
    authoritativeLocation?.physicalLocationName,
    currentBgOrg?.physicalLocation,
    effectiveLocationName,
    currentBackground?.name,
    authoritativeScene?.name,
    effectiveBackgroundId,
  ]);

  const displayCurrentCategory =
    authoritativeLocation?.category || currentBgOrg?.category || undefined;
  const displayCurrentVariant =
    authoritativeLocation?.visualVariant || currentBgOrg?.visualVariant || undefined;

  const currentLocationVariants = useMemo(
    () =>
      getVariantsForPhysicalLocation(
        {
          background: currentBackground,
          locationId: effectiveBackgroundId,
          locationName: displayCurrentPhysicalName,
        },
        allAvailableBackgrounds
      ),
    [allAvailableBackgrounds, currentBackground, effectiveBackgroundId, displayCurrentPhysicalName]
  );

  const isManualOverrideActive = Boolean(
    authoritativeLocation?.overrideActive ??
      currentTurn.manualLocationOverride ??
      activeStory?.continuationPoint?.manualLocationOverride
  );
  const locationSourceLabel =
    authoritativeLocation?.source === 'manual_override' || isManualOverrideActive
      ? 'Manual Override'
      : authoritativeLocation?.source === 'automatic_transition'
      ? 'Automatic Transition'
      : 'Initialization';

  const lastDecision = authoritativeLocation?.lastDecision || currentTurn.locationDecision;
  const detectionStatus: LocationDetectionStatus =
    lastDecision?.detectionStatus ||
    (authoritativeLocation?.unmatchedDestination
      ? 'unmatched_destination'
      : authoritativeLocation?.pendingJourney
      ? 'uncertain'
      : lastDecision?.didTransition
      ? 'transition_detected'
      : 'no_change');
  const detectionMeta = getDetectionStatusMeta(detectionStatus);
  const detectedDestinationName =
    authoritativeLocation?.unmatchedDestination?.locationName ||
    authoritativeLocation?.pendingJourney?.destinationName ||
    lastDecision?.detectedDestinationName ||
    (lastDecision?.didTransition ? lastDecision.acceptedLocationName : undefined);

  const [selectionMode, setSelectionMode] = useState<'registered' | 'custom'>('registered');
  const [locationNameInput, setLocationNameInput] = useState(displayCurrentPhysicalName);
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

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const bookScopedScenes = useMemo(() => {
    if (!activeBook) return savedScenes;
    return savedScenes.filter((s) => !s.bookId || s.bookId === activeBook.id);
  }, [savedScenes, activeBook]);

  const recentTransitions = useMemo(() => {
    const entries = activeStory?.storyMemory?.locationHistory || [];
    return [...entries].slice(-8).reverse();
  }, [activeStory?.storyMemory?.locationHistory]);

  const organizedPairingGroups = useMemo(
    () =>
      organizeBackgroundLibrary(allAvailableBackgrounds, {
        activeBook,
        sortBy: 'location',
        includeEmptyCategories: false,
      }).categories,
    [allAvailableBackgrounds, activeBook]
  );

  const selectedBackgroundObj = useMemo(
    () =>
      selectedBgId !== 'auto_match' && selectedBgId !== 'slug_only'
        ? allAvailableBackgrounds.find((b) => b.id === selectedBgId) || null
        : null,
    [selectedBgId, allAvailableBackgrounds]
  );

  const selectedLocationVariants = useMemo(() => {
    if (!selectedBackgroundObj) return [];
    return getVariantsForPhysicalLocation(
      { background: selectedBackgroundObj },
      allAvailableBackgrounds
    );
  }, [selectedBackgroundObj, allAvailableBackgrounds]);

  const handleSelectPresetScene = (scene: SceneConfig) => {
    const matchedBg = resolveBackgroundAsset(
      scene.backgroundId,
      scene.name,
      allAvailableBackgrounds
    );
    const org = matchedBg ? resolveBackgroundOrganization(matchedBg) : null;
    setSelectionMode('registered');
    setSelectedSceneId(scene.id);
    setLocationNameInput(
      org?.physicalLocation ||
        (scene.name && scene.name !== 'Runtime Scene'
          ? scene.name
          : matchedBg?.name || prettifyAssetName(scene.backgroundId))
    );
    setDescriptionInput(matchedBg?.description || '');
    setSelectedBgId(matchedBg?.id || 'auto_match');
  };

  const handleSelectPresetBg = (bg: BackgroundAsset) => {
    const org = resolveBackgroundOrganization(bg);
    setSelectionMode('registered');
    setSelectedSceneId('');
    setLocationNameInput(org.physicalLocation || bg.name);
    setDescriptionInput(bg.description || '');
    setSelectedBgId(bg.id);
  };

  const handleQuickVariantSwitch = async (variantBg: BackgroundAsset) => {
    if (isSaving || variantBg.id === currentBackground?.id) return;
    setIsSaving(true);
    try {
      const org = resolveBackgroundOrganization(variantBg);
      const matchedScene = findAuthoritativeSceneForPlay(bookScopedScenes, activeBook, {
        backgroundId: variantBg.id,
        locationName: displayCurrentPhysicalName,
      });
      await onApplyLocation({
        locationName: displayCurrentPhysicalName,
        physicalLocationName: displayCurrentPhysicalName,
        visualVariant: org.visualVariant,
        category: org.category,
        locationDescription: variantBg.description || effectiveLocationDescription,
        backgroundId: variantBg.id,
        sceneId:
          matchedScene && areLocationsEquivalent(matchedScene.backgroundId, variantBg.id)
            ? matchedScene.id
            : undefined,
        manualLocationOverride: isManualOverrideActive,
        variantOnly: true,
      });
      setSelectedBgId(variantBg.id);
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyUnmatchedManually = async () => {
    const unmatched = authoritativeLocation?.unmatchedDestination;
    if (!unmatched || isSaving) return;
    setIsSaving(true);
    try {
      await onApplyLocation({
        locationName: unmatched.locationName,
        physicalLocationName: unmatched.locationName,
        locationDescription: unmatched.locationDescription,
        backgroundId: unmatched.locationId || normalizeAssetSlug(unmatched.locationName),
        manualLocationOverride: true,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleArrivePendingJourney = async () => {
    const pending = authoritativeLocation?.pendingJourney;
    if (!pending || isSaving) return;
    setIsSaving(true);
    try {
      const matchedBg = resolveBackgroundAsset(
        pending.destinationId,
        pending.destinationName,
        allAvailableBackgrounds
      );
      const org = matchedBg ? resolveBackgroundOrganization(matchedBg) : null;
      const targetBgId =
        matchedBg?.id || pending.destinationId || normalizeAssetSlug(pending.destinationName);
      const matchedScene = findAuthoritativeSceneForPlay(bookScopedScenes, activeBook, {
        backgroundId: targetBgId,
        locationName: org?.physicalLocation || pending.destinationName,
      });
      await onApplyLocation({
        locationName: org?.physicalLocation || pending.destinationName,
        physicalLocationName: org?.physicalLocation || pending.destinationName,
        visualVariant: org?.visualVariant,
        category: org?.category,
        locationDescription: matchedBg?.description,
        backgroundId: targetBgId,
        sceneId:
          matchedScene && areLocationsEquivalent(matchedScene.backgroundId, targetBgId)
            ? matchedScene.id
            : undefined,
        manualLocationOverride: true,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmPendingLocation = async () => {
    const pendingConf = authoritativeLocation?.pendingConfirmation;
    if (!pendingConf || isSaving) return;
    setIsSaving(true);
    try {
      const matchedBg = resolveBackgroundAsset(
        pendingConf.locationId,
        pendingConf.locationName,
        allAvailableBackgrounds
      );
      const org = matchedBg ? resolveBackgroundOrganization(matchedBg) : null;
      const targetBgId =
        matchedBg?.id || pendingConf.locationId || normalizeAssetSlug(pendingConf.locationName);
      const matchedScene = findAuthoritativeSceneForPlay(bookScopedScenes, activeBook, {
        explicitSceneId: pendingConf.sceneId,
        backgroundId: targetBgId,
        locationName: org?.physicalLocation || pendingConf.locationName,
      });
      await onApplyLocation({
        locationName: org?.physicalLocation || pendingConf.locationName,
        physicalLocationName: org?.physicalLocation || pendingConf.locationName,
        visualVariant: org?.visualVariant,
        category: org?.category,
        locationDescription: pendingConf.locationDescription || matchedBg?.description,
        backgroundId: targetBgId,
        sceneId:
          matchedScene && areLocationsEquivalent(matchedScene.backgroundId, targetBgId)
            ? matchedScene.id
            : undefined,
        manualLocationOverride: false,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDismissPendingConfirmation = async () => {
    if (!onDismissPendingConfirmation || isSaving) return;
    setIsSaving(true);
    try {
      await onDismissPendingConfirmation();
    } finally {
      setIsSaving(false);
    }
  };

  const computeTargetResolution = () => {
    const cleanName = locationNameInput.trim() || displayCurrentPhysicalName;
    const explicitBg =
      selectionMode === 'custom'
        ? selectedBgId !== 'auto_match' && selectedBgId !== 'slug_only'
          ? allAvailableBackgrounds.find((b) => b.id === selectedBgId) || null
          : null
        : selectedBgId !== 'auto_match' && selectedBgId !== 'slug_only'
        ? allAvailableBackgrounds.find((b) => b.id === selectedBgId) || null
        : selectedBgId === 'auto_match'
        ? resolveBackgroundAsset(undefined, cleanName, allAvailableBackgrounds)
        : null;

    const explicitOrg = explicitBg ? resolveBackgroundOrganization(explicitBg) : null;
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
      explicitOrg,
      matchedScene,
    };
  };

  const handleSaveCorrection = async (openInitAfterSave = false) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const { cleanName, targetBgId, explicitOrg, matchedScene } = computeTargetResolution();
      await onApplyLocation({
        locationName: cleanName,
        physicalLocationName: explicitOrg?.physicalLocation || cleanName,
        visualVariant: explicitOrg?.visualVariant,
        category: explicitOrg?.category,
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
        locationName: displayCurrentPhysicalName,
        physicalLocationName: displayCurrentPhysicalName,
        visualVariant: displayCurrentVariant,
        category: displayCurrentCategory,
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
      data-testid="scene-location-modal"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[85] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col"
      >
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
                Scene Location &amp; Automatic Detection
              </h3>
              <p className="text-[11px] text-slate-400">
                Inspect physical location, background variant, detection status, or set location manually.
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
          {/* Section 1: Current Active Location & Automatic Detection Status */}
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-24 aspect-[16/9] rounded-lg overflow-hidden bg-slate-900 border border-slate-800 shrink-0 flex items-center justify-center">
                  {currentThumbUrl ? (
                    <img
                      src={currentThumbUrl}
                      alt={displayCurrentPhysicalName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-5 h-5 text-slate-600" />
                  )}
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-sm text-amber-300 truncate">
                      {displayCurrentPhysicalName}
                    </span>
                    {displayCurrentCategory && (
                      <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700/80 text-[10px] font-medium text-slate-300">
                        {displayCurrentCategory}
                      </span>
                    )}
                    {isManualOverrideActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-950/70 border border-cyan-700/60 text-[10px] font-semibold text-cyan-200">
                        <Lock className="w-2.5 h-2.5" />
                        Manual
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

                  {/* Separated Physical Location vs Background Asset vs Visual Variant */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] text-slate-400">
                    <div className="truncate">
                      <span className="text-slate-500">Background Asset:</span>{' '}
                      <span className="text-slate-200 font-medium">
                        {currentBackground?.name || effectiveBackgroundId || '(none)'}
                      </span>
                    </div>
                    <div className="truncate">
                      <span className="text-slate-500">Visual Variant:</span>{' '}
                      <span className="text-amber-200 font-medium">
                        {displayCurrentVariant || 'Default'}
                      </span>
                    </div>
                  </div>

                  <p className="font-mono text-[10px] text-slate-500">
                    Source: <span className="text-amber-300">{locationSourceLabel}</span>
                    {' · '}ID: <span className="text-slate-300">{effectiveBackgroundId || '(none)'}</span>
                    {authoritativeScene?.id ? (
                      <>
                        {' · '}Scene: <span className="text-cyan-300">{authoritativeScene.id}</span>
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
                      id: effectiveBackgroundId || normalizeAssetSlug(displayCurrentPhysicalName),
                      name: displayCurrentPhysicalName,
                      description: effectiveLocationDescription,
                    })
                  }
                  className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/50 text-amber-300 font-semibold text-[11px] rounded-lg cursor-pointer flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3" />
                  {currentBackground ? 'Replace / Assign' : 'Initialize Background'}
                </button>
                {isManualOverrideActive && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleClearManualLock}
                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] rounded-lg cursor-pointer flex items-center gap-1"
                    title="Release manual lock while keeping current location"
                  >
                    <Unlock className="w-3 h-3" />
                    Unlock
                  </button>
                )}
              </div>
            </div>

            {/* Quick Visual Variant Switcher (changes visual appearance WITHOUT changing physical location) */}
            {currentLocationVariants.length > 1 && (
              <div className="pt-2.5 border-t border-slate-800/80 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Layers className="w-3 h-3 text-amber-400" />
                    Visual Variants for {displayCurrentPhysicalName}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Switches lighting/appearance only — keeps physical location unchanged
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {currentLocationVariants.map((variantItem) => {
                    const variantBg = variantItem.asset;
                    const org = variantItem.org;
                    const isActive = variantBg.id === currentBackground?.id;
                    return (
                      <button
                        key={variantBg.id}
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleQuickVariantSwitch(variantBg)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-semibold'
                            : 'bg-slate-900 border-slate-700/90 text-slate-300 hover:border-amber-500/40 hover:text-amber-200'
                        }`}
                      >
                        {org.visualVariant || variantBg.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Automatic Detection Status */}
            <div
              data-testid="location-detection-status-panel"
              className="pt-2.5 border-t border-slate-800/80 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Eye className="w-3 h-3 text-cyan-400" />
                  Automatic Detection Status
                </span>
                <span
                  data-testid="location-detection-status-badge"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold ${detectionMeta.badgeClass}`}
                >
                  {detectionMeta.label}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-slate-900/60 border border-slate-800/80 rounded-lg p-2.5">
                <div>
                  <span className="text-slate-500 block text-[10px]">Current Physical Location</span>
                  <span className="text-slate-200 font-medium">{displayCurrentPhysicalName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Detected Destination</span>
                  <span className="text-slate-200 font-medium">
                    {detectedDestinationName || 'None (staying in current location)'}
                  </span>
                </div>
                {lastDecision?.decisionReason && (
                  <div className="sm:col-span-2 pt-1.5 border-t border-slate-800/70">
                    <span className="text-slate-500 text-[10px] mr-1.5">Evaluation:</span>
                    <span className="text-slate-200">{lastDecision.decisionReason}</span>
                  </div>
                )}

                {lastDecision &&
                  (lastDecision.aiProposedTransition ||
                    lastDecision.rejectionCategory ||
                    lastDecision.requiresUserConfirmation ||
                    lastDecision.supportingEvidence ||
                    lastDecision.validationRule) && (
                    <div
                      data-testid="location-evaluation-diagnostics"
                      className="sm:col-span-2 pt-2 border-t border-slate-800/70 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]"
                    >
                      {(lastDecision.aiProposedLocationName || lastDecision.aiProposedLocationId) && (
                        <div>
                          <span className="text-slate-500 block text-[10px]">
                            Proposed Destination
                          </span>
                          <span className="text-slate-200 font-medium">
                            {lastDecision.aiProposedLocationName || lastDecision.aiProposedLocationId}
                          </span>
                        </div>
                      )}
                      {lastDecision.evidenceSource && (
                        <div>
                          <span className="text-slate-500 block text-[10px]">Evidence Source</span>
                          <span className="text-slate-200 font-medium">
                            {formatEvidenceSourceLabel(lastDecision.evidenceSource)}
                            {lastDecision.transitionStage
                              ? ` · ${formatTransitionStageLabel(lastDecision.transitionStage)}`
                              : ''}
                          </span>
                        </div>
                      )}
                      {lastDecision.aiInterpretation && (
                        <div className="sm:col-span-2">
                          <span className="text-slate-500 block text-[10px]">
                            AI Interpretation
                          </span>
                          <span className="text-slate-300">{lastDecision.aiInterpretation}</span>
                        </div>
                      )}
                      {lastDecision.supportingEvidence && (
                        <div className="sm:col-span-2">
                          <span className="text-slate-500 block text-[10px]">
                            Supporting Story Evidence
                          </span>
                          <span className="text-slate-300 italic">
                            &ldquo;{lastDecision.supportingEvidence}&rdquo;
                          </span>
                        </div>
                      )}
                      {lastDecision.validationRule && (
                        <div>
                          <span className="text-slate-500 block text-[10px]">Validation Rule</span>
                          <span className="text-slate-200">
                            {formatValidationRuleLabel(lastDecision.validationRule)}
                          </span>
                          <span className="block font-mono text-[10px] text-slate-500">
                            {lastDecision.validationRule}
                          </span>
                        </div>
                      )}
                      {lastDecision.rejectionCategory && (
                        <div>
                          <span className="text-slate-500 block text-[10px]">
                            Outcome Classification
                          </span>
                          <span
                            className={`font-medium ${
                              lastDecision.rejectionCategory === 'uncertainty_requires_confirmation'
                                ? 'text-amber-300'
                                : lastDecision.rejectionCategory === 'objective_structural_error'
                                ? 'text-orange-300'
                                : 'text-slate-300'
                            }`}
                          >
                            {formatRejectionCategoryLabel(lastDecision.rejectionCategory)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
              </div>

              {/* Actionable Uncertain Proposal Confirmation Callout */}
              {authoritativeLocation?.pendingConfirmation && (
                <div
                  data-testid="location-pending-confirmation-callout"
                  className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/55 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <Compass className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-[11px] font-semibold text-amber-200">
                        Confirm possible move to &ldquo;
                        {authoritativeLocation.pendingConfirmation.locationName}&rdquo;?
                      </p>
                      <p className="text-[11px] text-amber-200/80">
                        {authoritativeLocation.pendingConfirmation.reason}
                      </p>
                      {authoritativeLocation.pendingConfirmation.supportingEvidence && (
                        <p className="text-[10px] text-slate-300 italic pt-0.5">
                          Evidence ({formatEvidenceSourceLabel(authoritativeLocation.pendingConfirmation.evidenceSource)}): &ldquo;
                          {authoritativeLocation.pendingConfirmation.supportingEvidence}&rdquo;
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    <button
                      type="button"
                      data-testid="confirm-pending-location-btn"
                      disabled={isSaving}
                      onClick={handleConfirmPendingLocation}
                      className="px-2.5 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/60 text-amber-200 font-semibold text-[11px] rounded-lg cursor-pointer inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Confirm &amp; Switch Location
                    </button>
                    {onDismissPendingConfirmation && (
                      <button
                        type="button"
                        data-testid="dismiss-pending-location-btn"
                        disabled={isSaving}
                        onClick={handleDismissPendingConfirmation}
                        className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] rounded-lg cursor-pointer"
                      >
                        Keep {displayCurrentPhysicalName}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Actionable Unmatched Destination Callout */}
              {authoritativeLocation?.unmatchedDestination && (
                <div className="p-2.5 rounded-lg bg-orange-950/35 border border-orange-600/50 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="text-[11px] font-semibold text-orange-200">
                        Detected destination &ldquo;
                        {authoritativeLocation.unmatchedDestination.locationName}&rdquo; has no
                        registered background
                      </p>
                      <p className="text-[11px] text-orange-200/80">
                        Your current scene background was safely preserved instead of selecting an
                        unrelated image. Register a background or set this location manually below.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenInitializeBackground({
                          id: authoritativeLocation.unmatchedDestination!.locationId,
                          name: authoritativeLocation.unmatchedDestination!.locationName,
                          description: authoritativeLocation.unmatchedDestination!.locationDescription,
                        })
                      }
                      className="px-2.5 py-1.5 bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/50 text-orange-200 font-semibold text-[11px] rounded-lg cursor-pointer inline-flex items-center gap-1"
                    >
                      <PlusCircle className="w-3 h-3" />
                      Register Background
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleApplyUnmatchedManually}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] rounded-lg cursor-pointer"
                    >
                      Set as Current Location (No Image Yet)
                    </button>
                  </div>
                </div>
              )}

              {/* Actionable In-Transit / Pending Journey Callout */}
              {authoritativeLocation?.pendingJourney && (
                <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-600/50 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Navigation className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="text-[11px] text-amber-200">
                      In transit toward{' '}
                      <strong>{authoritativeLocation.pendingJourney.destinationName}</strong>{' '}
                      (holding current location until arrival is confirmed)
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleArrivePendingJourney}
                    className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-200 font-semibold text-[11px] rounded-lg cursor-pointer shrink-0"
                  >
                    Mark Arrived Now
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Section 2: Correct or Set Current Location */}
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-amber-400" />
                Correct or Set Current Location
              </span>
              <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setSelectionMode('registered')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                    selectionMode === 'registered'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Registered Locations
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode('custom');
                    setSelectedBgId('slug_only');
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                    selectionMode === 'custom'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Custom / Unregistered
                </button>
              </div>
            </div>

            {selectionMode === 'registered' && (
              <div className="space-y-3">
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

                {allAvailableBackgrounds.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-300">
                        Browse Physical Locations by Category
                      </span>
                      <span className="text-[10px] text-slate-500 tabular-nums">
                        {allAvailableBackgrounds.length} backgrounds
                      </span>
                    </div>
                    <CategorizedBackgroundSelector
                      backgrounds={allAvailableBackgrounds}
                      activeBook={activeBook}
                      selectedBackgroundId={
                        selectedBgId !== 'auto_match' && selectedBgId !== 'slug_only'
                          ? selectedBgId
                          : undefined
                      }
                      activeStageBackgroundId={currentBackground?.id || effectiveBackgroundId}
                      onSelect={handleSelectPresetBg}
                      showScopeFilter={true}
                      showThumbnails={false}
                      maxHeightClass="max-h-60"
                      testIdPrefix="scene-location-registered-bg"
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    No registered backgrounds yet. Switch to Custom / Unregistered or initialize a background.
                  </p>
                )}

                {/* Variants for the selected registered physical location */}
                {selectedLocationVariants.length > 1 && (
                  <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Available Variants for Selected Location
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedLocationVariants.map((variantItem) => {
                        const variantBg = variantItem.asset;
                        const org = variantItem.org;
                        const isPicked = variantBg.id === selectedBgId;
                        return (
                          <button
                            key={variantBg.id}
                            type="button"
                            onClick={() => handleSelectPresetBg(variantBg)}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                              isPicked
                                ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-semibold'
                                : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500'
                            }`}
                          >
                            {org.visualVariant || variantBg.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Physical Location Name, Pairing & Description */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Physical Location Name
                </label>
                <input
                  type="text"
                  value={locationNameInput}
                  onChange={(e) => setLocationNameInput(e.target.value)}
                  placeholder="e.g., Great Hall, Black Lake, Library"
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
                  <option value="auto_match">Auto-match by location name</option>
                  <option value="slug_only">Custom / Unregistered location (no image yet)</option>
                  {organizedPairingGroups.map((catGroup) => (
                    <optgroup key={catGroup.category} label={catGroup.category}>
                      {catGroup.items.map((item) => (
                        <option key={item.asset.id} value={item.asset.id}>
                          {formatBackgroundDisplayTitle(item)} ({item.asset.id})
                        </option>
                      ))}
                    </optgroup>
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

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-slate-500">
                Becomes authoritative immediately until a genuine future transition or manual change.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSaving || !locationNameInput.trim()}
                  onClick={() => handleSaveCorrection(true)}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-amber-300 border border-amber-500/40 rounded-lg text-xs font-medium cursor-pointer"
                >
                  Apply &amp; Assign Image
                </button>
                <button
                  type="button"
                  disabled={isSaving || !locationNameInput.trim()}
                  onClick={() => handleSaveCorrection(false)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold rounded-lg text-xs cursor-pointer shadow-sm"
                >
                  {isSaving ? 'Applying...' : 'Apply Location'}
                </button>
              </div>
            </div>
          </div>

          {/* Section 3: Structured Location Transition History */}
          {recentTransitions.length > 0 && (
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-indigo-400" />
                Location Transition History ({recentTransitions.length})
              </span>
              <div className="space-y-1.5">
                {recentTransitions.map((entry, idx) => {
                  const isManual = entry.source === 'manual';
                  const timeMeta = [entry.inBookDate, entry.inBookTime || entry.timeOfDay]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <div
                      key={`${entry.turnId}_${entry.timestamp}_${idx}`}
                      className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800/80 space-y-1 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-200 truncate">
                          {entry.previousLocation ? (
                            <>
                              <span className="text-slate-400">{entry.previousLocation}</span>
                              <span className="mx-1.5 text-amber-400">&rarr;</span>
                            </>
                          ) : null}
                          <strong className="text-amber-300">
                            {entry.physicalLocation || entry.location}
                          </strong>
                          {entry.visualVariant && (
                            <span className="ml-1.5 text-[10px] text-slate-400">
                              ({entry.visualVariant})
                            </span>
                          )}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                            isManual
                              ? 'bg-cyan-950/70 border border-cyan-700/50 text-cyan-300'
                              : 'bg-emerald-950/70 border border-emerald-700/50 text-emerald-300'
                          }`}
                        >
                          {isManual ? 'Manual' : 'Automatic'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                        <span className="truncate">
                          {entry.cause || entry.backgroundId || entry.locationId || 'Physical transition'}
                        </span>
                        {timeMeta && <span className="font-mono shrink-0">{timeMeta}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
