import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Check,
  Compass,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  ActiveInteractionState,
  CharacterAsset,
  InteractionAsset,
  ManualInteractionOverrideState,
  PlayerCharacterProfile,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { isProtagonistParticipantRef } from '../../services/interactionAssetService';

export interface InteractionRedetectFeedback {
  status: 'idle' | 'running' | 'updated' | 'no_match' | 'error';
  message?: string;
}

interface InteractionSceneCorrectionControlProps {
  availableInteractions: InteractionAsset[];
  allCharacters: CharacterAsset[];
  protagonistChar: CharacterAsset | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeInteraction: ActiveInteractionState | null;
  manualOverride: ManualInteractionOverrideState | null;
  selectionSource: 'manual_override' | 'manual_suppressed' | 'ai_redetect' | 'automatic' | 'none';
  aiProviderLabel: string;
  redetectFeedback: InteractionRedetectFeedback;
  isFocusMode?: boolean;
  onDetectAgain: () => void;
  onSelectManualAsset: (interaction: InteractionAsset) => void;
  onSelectNoInteraction: () => void;
  onDisableManualOverride: () => void;
  // Scene Location Change integration (shared across Normal Play & Full Screen Play)
  resolvedLocationLabel?: string;
  locationVariantLabel?: string;
  isManualLocationOverride?: boolean;
  isMissingLocationBackground?: boolean;
  unmatchedDestinationName?: string | null;
  pendingJourneyDestinationName?: string | null;
  pendingConfirmationDestinationName?: string | null;
  onOpenLocationModal?: () => void;
}

const InteractionThumbnail: React.FC<{ interaction: InteractionAsset }> = ({ interaction }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!interaction.blobId) {
      setUrl(null);
      return;
    }
    assetRepository
      .getBlobUrl(interaction.blobId)
      .then((resolved) => {
        if (!cancelled) setUrl(resolved || null);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [interaction.blobId]);

  if (!url) {
    return (
      <div className="w-12 h-9 rounded-md bg-slate-900 border border-slate-700/80 flex items-center justify-center shrink-0 text-slate-500">
        <ImageIcon className="w-4 h-4" />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={interaction.name}
      className="w-12 h-9 rounded-md object-cover bg-slate-950 border border-slate-700/80 shrink-0"
    />
  );
};

export const InteractionSceneCorrectionControl: React.FC<InteractionSceneCorrectionControlProps> = ({
  availableInteractions,
  allCharacters,
  protagonistChar,
  playerCharacterProfile,
  activeInteraction,
  manualOverride,
  selectionSource,
  aiProviderLabel,
  redetectFeedback,
  isFocusMode = false,
  onDetectAgain,
  onSelectManualAsset,
  onSelectNoInteraction,
  onDisableManualOverride,
  resolvedLocationLabel,
  locationVariantLabel,
  isManualLocationOverride = false,
  isMissingLocationBackground = false,
  unmatchedDestinationName = null,
  pendingJourneyDestinationName = null,
  pendingConfirmationDestinationName = null,
  onOpenLocationModal,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  const resolveParticipantDisplayNames = (participantIds: string[]): string[] =>
    (participantIds || []).map((pid) => {
      if (isProtagonistParticipantRef(pid, protagonistChar, playerCharacterProfile)) {
        return protagonistChar?.name || playerCharacterProfile?.name || 'Protagonist';
      }
      const match = allCharacters.find((c) => c.id === pid);
      return match?.name || pid;
    });

  const isManualActive = Boolean(manualOverride);
  const isManualNone = manualOverride?.mode === 'none';
  const isRunning = redetectFeedback.status === 'running';

  const statusBadgeText = isManualNone
    ? 'Manual: No Asset'
    : isManualActive
    ? 'Manual Override'
    : selectionSource === 'ai_redetect'
    ? 'Re-detected'
    : activeInteraction
    ? 'Automatic'
    : 'Automatic (None)';

  const displayLocationName = resolvedLocationLabel?.trim() || 'Location';
  const hasLocationControl = Boolean(onOpenLocationModal);

  const locationTooltip = unmatchedDestinationName
    ? `Location: ${displayLocationName} · Detected "${unmatchedDestinationName}" has no registered background — Click to change or assign`
    : pendingConfirmationDestinationName
    ? `Location: ${displayLocationName} · Confirm possible move to "${pendingConfirmationDestinationName}" — Click to review`
    : pendingJourneyDestinationName
    ? `Location: ${displayLocationName} · In transit toward ${pendingJourneyDestinationName} — Click to inspect or change`
    : isManualLocationOverride
    ? `Authoritative location: ${displayLocationName} (Manual override active) — Click to change location`
    : `Current scene location: ${displayLocationName} — Click to change location or switch background variant`;

  return (
    <div
      ref={containerRef}
      className="relative"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="inline-flex items-center gap-1.5">
        {hasLocationControl && (
          <button
            type="button"
            data-testid="scene-location-trigger-btn"
            aria-label={`Change scene location: ${displayLocationName}`}
            title={locationTooltip}
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen(false);
              onOpenLocationModal?.();
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer select-none min-w-0 ${
              isFocusMode
                ? 'px-2.5 py-1 max-w-[190px]'
                : 'px-2.5 py-1.5 max-w-[230px] shadow-md backdrop-blur-sm'
            } ${
              unmatchedDestinationName
                ? 'bg-orange-950/85 border-orange-500/65 text-orange-200 hover:bg-orange-900/85'
                : isMissingLocationBackground
                ? 'bg-amber-950/85 border-amber-500/60 text-amber-200 hover:bg-amber-900/85'
                : isManualLocationOverride
                ? 'bg-cyan-950/85 border-cyan-500/60 text-cyan-200 hover:bg-cyan-900/85'
                : 'bg-slate-950/80 border-slate-700/75 text-slate-200 hover:border-amber-500/55 hover:text-amber-100'
            }`}
          >
            <MapPin
              className={`w-3.5 h-3.5 shrink-0 ${
                unmatchedDestinationName
                  ? 'text-orange-400'
                  : isManualLocationOverride && !isMissingLocationBackground
                  ? 'text-cyan-400'
                  : 'text-amber-400'
              }`}
            />
            <span className="truncate">{displayLocationName}</span>
            {unmatchedDestinationName ? (
              <span className="px-1 py-0.5 rounded bg-orange-500/25 text-orange-200 text-[9px] font-semibold shrink-0">
                Unmatched
              </span>
            ) : pendingConfirmationDestinationName ? (
              <span className="px-1 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[9px] font-semibold shrink-0">
                Confirm?
              </span>
            ) : pendingJourneyDestinationName ? (
              <span className="px-1 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[9px] font-semibold shrink-0">
                Transit
              </span>
            ) : isManualLocationOverride ? (
              <span className="px-1 py-0.5 rounded bg-cyan-500/25 text-cyan-200 text-[9px] font-semibold shrink-0">
                Manual
              </span>
            ) : null}
          </button>
        )}

        <button
          type="button"
          data-testid="interaction-scene-correction-btn"
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          title={
            isManualActive
              ? 'Scene controls (manual interaction override active) — click to adjust scene location or interaction asset'
              : 'Scene controls — change location or adjust interaction scene asset'
          }
          onClick={(e) => {
            e.stopPropagation();
            setIsOpen((prev) => !prev);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer select-none ${
            isFocusMode ? 'px-2.5 py-1' : 'px-2.5 py-1.5 shadow-md backdrop-blur-sm'
          } ${
            isManualActive
              ? 'bg-amber-950/85 border-amber-500/70 text-amber-200 hover:bg-amber-900/85'
              : activeInteraction
              ? 'bg-slate-950/80 border-emerald-500/50 text-slate-100 hover:border-emerald-400/80'
              : 'bg-slate-950/75 border-slate-700/70 text-slate-200 hover:border-slate-500 hover:text-white'
          }`}
        >
          {isRunning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
          ) : (
            <Layers
              className={`w-3.5 h-3.5 ${
                isManualActive
                  ? 'text-amber-400'
                  : activeInteraction
                  ? 'text-emerald-400'
                  : 'text-slate-400'
              }`}
            />
          )}
          <span>Scene</span>
          {isManualActive && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
              aria-label="Manual override active"
            />
          )}
        </button>
      </div>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Scene and Location Controls"
          data-testid="interaction-scene-correction-popover"
          className="absolute right-0 top-full mt-2 w-[21rem] max-w-[90vw] rounded-xl bg-slate-950/95 backdrop-blur-md border border-slate-700/80 shadow-2xl text-slate-100 z-[80] overflow-hidden"
        >
          {/* Header */}
          <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/70">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-100 truncate">
                  Scene Controls
                </span>
              </div>
              <p className="text-[10px] text-slate-400 truncate mt-0.5">
                {statusBadgeText}
                {activeInteraction ? ` · ${activeInteraction.interactionName}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close scene controls"
              className="p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Scene Location Change Section */}
          {hasLocationControl && (
            <div
              data-testid="scene-popover-location-section"
              className="px-3.5 py-2.5 border-b border-slate-800/80 bg-slate-900/35 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block">
                    Current Location
                  </span>
                  <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                    <MapPin
                      className={`w-3.5 h-3.5 shrink-0 ${
                        unmatchedDestinationName
                          ? 'text-orange-400'
                          : isManualLocationOverride
                          ? 'text-cyan-400'
                          : 'text-amber-400'
                      }`}
                    />
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {displayLocationName}
                    </span>
                    {isManualLocationOverride && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-700/60 text-[9px] font-semibold text-cyan-200 shrink-0">
                        <Lock className="w-2.5 h-2.5" />
                        Manual
                      </span>
                    )}
                  </div>
                  {(locationVariantLabel ||
                    unmatchedDestinationName ||
                    pendingConfirmationDestinationName ||
                    pendingJourneyDestinationName) && (
                    <p className="text-[10px] text-slate-400 truncate mt-0.5">
                      {unmatchedDestinationName
                        ? `Unmatched destination: ${unmatchedDestinationName}`
                        : pendingConfirmationDestinationName
                        ? `Confirm move to: ${pendingConfirmationDestinationName}`
                        : pendingJourneyDestinationName
                        ? `In transit toward ${pendingJourneyDestinationName}`
                        : `Variant: ${locationVariantLabel}`}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="scene-popover-change-location-btn"
                  onClick={() => {
                    setIsOpen(false);
                    onOpenLocationModal?.();
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-amber-200 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Compass className="w-3.5 h-3.5 text-amber-400" />
                  <span>Change Location</span>
                </button>
              </div>
            </div>
          )}

          {/* Primary Actions: Detect Again + Disable Manual Override */}
          <div className="p-3 border-b border-slate-800/80 space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="interaction-detect-again-btn"
                disabled={isRunning || availableInteractions.length === 0}
                onClick={() => onDetectAgain()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/90 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{isRunning ? 'Detecting...' : 'Detect again'}</span>
              </button>

              {isManualActive && (
                <button
                  type="button"
                  data-testid="interaction-disable-override-btn"
                  onClick={() => onDisableManualOverride()}
                  title="Resume automatic interaction scene detection"
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/60 text-amber-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Auto</span>
                </button>
              )}
            </div>

            <p className="text-[10px] text-slate-400 leading-snug">
              Re-evaluates the current scene via{' '}
              <span className="text-slate-200 font-medium">{aiProviderLabel}</span> without
              advancing the story.
            </p>

            {redetectFeedback.status !== 'idle' && redetectFeedback.message && (
              <div
                data-testid="interaction-redetect-feedback"
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] leading-snug ${
                  redetectFeedback.status === 'updated'
                    ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
                    : redetectFeedback.status === 'error'
                    ? 'bg-red-950/60 border-red-700/60 text-red-200'
                    : 'bg-slate-900 border-slate-700/80 text-slate-300'
                }`}
              >
                {redetectFeedback.message}
              </div>
            )}

            {isManualActive && (
              <div className="px-2.5 py-1.5 rounded-lg bg-amber-950/40 border border-amber-700/50 text-[10px] text-amber-200/90 leading-snug">
                Manual override stays active for this scene until the scene changes or you click{' '}
                <span className="font-semibold">Auto</span>.
              </div>
            )}
          </div>

          {/* Choose Manually */}
          <div
            data-testid="interaction-manual-picker"
            className="p-2.5 max-h-[20rem] overflow-y-auto space-y-1.5"
          >
            <div className="px-1 flex items-center justify-between text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              <span>Choose manually</span>
              <span>{availableInteractions.length} asset{availableInteractions.length === 1 ? '' : 's'}</span>
            </div>

            {/* Explicit "No interaction asset" option */}
            <button
              type="button"
              data-testid="interaction-choose-none-btn"
              onClick={() => {
                onSelectNoInteraction();
                setIsOpen(false);
              }}
              className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-center gap-2.5 cursor-pointer ${
                isManualNone
                  ? 'bg-amber-950/60 border-amber-500/70 text-amber-100'
                  : 'bg-slate-900/70 border-slate-800 hover:border-slate-600 text-slate-200'
              }`}
            >
              <div className="w-12 h-9 rounded-md bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0">
                <Ban className={`w-4 h-4 ${isManualNone ? 'text-amber-400' : 'text-slate-400'}`} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">No interaction asset</span>
                  {isManualNone && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                </div>
                <p className="text-[10px] text-slate-400 line-clamp-1">
                  Show normal scene &amp; suppress automatic activation here
                </p>
              </div>
            </button>

            {availableInteractions.length === 0 ? (
              <p className="px-2 py-3 text-[11px] text-slate-500 text-center">
                No enabled interaction assets found for this book.
              </p>
            ) : (
              availableInteractions.map((inter) => {
                const isSelectedManual =
                  manualOverride?.mode === 'asset' && manualOverride.interactionId === inter.id;
                const isCurrentlyDisplayed = activeInteraction?.interactionId === inter.id;
                const participantNames = resolveParticipantDisplayNames(inter.participantIds || []);
                return (
                  <button
                    key={inter.id}
                    type="button"
                    data-testid={`interaction-choose-asset-${inter.id}`}
                    onClick={() => {
                      onSelectManualAsset(inter);
                      setIsOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-start gap-2.5 cursor-pointer ${
                      isSelectedManual
                        ? 'bg-amber-950/50 border-amber-500/70 text-amber-100'
                        : isCurrentlyDisplayed
                        ? 'bg-emerald-950/35 border-emerald-600/60 text-slate-100'
                        : 'bg-slate-900/70 border-slate-800 hover:border-slate-600 text-slate-200'
                    }`}
                  >
                    <InteractionThumbnail interaction={inter} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-semibold truncate">{inter.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono shrink-0 border ${
                            inter.type === 'full_scene'
                              ? 'bg-purple-950/70 border-purple-700/60 text-purple-200'
                              : 'bg-cyan-950/70 border-cyan-700/60 text-cyan-200'
                          }`}
                        >
                          {inter.type === 'full_scene' ? 'Type B' : 'Type A'}
                        </span>
                      </div>
                      {inter.description && (
                        <p className="text-[10px] text-slate-400 line-clamp-2 leading-snug">
                          {inter.description}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400 pt-0.5">
                        <span className="inline-flex items-center gap-1 truncate max-w-full">
                          <Users className="w-2.5 h-2.5 shrink-0 text-slate-500" />
                          <span className="truncate">{participantNames.join(' + ')}</span>
                        </span>
                        {inter.location && (
                          <span className="text-slate-500 truncate">· {inter.location}</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
