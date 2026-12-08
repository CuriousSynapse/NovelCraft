import React, { useEffect, useRef, useState } from 'react';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookCanonConfig,
  BookRecord,
  CanonCollection,
  ImportedStoryRecord,
  NarrativeMode,
  StoryPlayVisualSettings,
  StoryTurn,
} from '../../types/vn';
import { prettifyAssetName } from '../../services/assetMatcher';
import { isGenericLocationPlaceholder } from '../../services/sceneTransitionService';
import { AutoPlaybackStatus } from '../../services/autoStoryPlaybackService';
import {
  blurAudioControlElement,
  handleAudioControlMouseDown,
  preventSpacebarAudioActivation,
} from '../../services/storyPresentationState';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Brain,
  BrainCircuit,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Feather,
  FolderArchive,
  History,
  Layers,
  Library,
  MapPin,
  Maximize2,
  Pencil,
  Play,
  ScrollText,
  Sliders,
  Sparkles,
  Square,
  Sun,
  Upload,
  User,
  Wrench,
} from 'lucide-react';

export interface StoryPlayToolbarProps {
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  allBooks?: BookRecord[];
  onSelectBook?: (bookId: string) => Promise<boolean> | boolean | void;
  aiConfig: AiProviderConfig;
  onSaveAiConfig?: (config: AiProviderConfig) => Promise<void> | void;
  onOpenAiSettings: () => void;
  onToggleFocusMode?: () => void;
  effectivePlayerCharacterProfile?: any;
  onOpenPlayerProfile: () => void;
  effectiveLocationName?: string;
  currentBackground?: BackgroundAsset | null;
  effectiveBackgroundId: string;
  currentTurn: StoryTurn;
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  onOpenLocationModal: () => void;
  hasUsableBible: boolean;
  onOpenStoryBible: () => void;
  memoryRecoveredCount: number;
  memoryUnprocessedCount: number;
  memoryNeedsReviewCount: number;
  onOpenStoryMemory: () => void;
  activeCanonConfig: BookCanonConfig;
  activeCanonCollection: CanonCollection | null;
  onOpenCanonKnowledge: () => void;
  pendingCounts: {
    scenesCount: number;
    charactersCount: number;
    total: number;
  };
  onOpenPendingAssets: () => void;
  onOpenTimeline: () => void;
  canEditScene: boolean;
  onEditActiveScene: () => void;
  onOpenManageSources?: () => void;
  onOpenStoryImport: () => void;
  onOpenDiary?: () => void;
  isContextInspectorOpen: boolean;
  onToggleContextInspector: () => void;
  isBacklogOpen: boolean;
  onToggleBacklog: () => void;
  historyCount: number;
  onSimulatePreset: (preset: string) => void;
  visualSettings?: StoryPlayVisualSettings;
  onUpdateVisualSettings?: (updates: Partial<StoryPlayVisualSettings>) => void;
  isAutoPlaying?: boolean;
  autoPlaybackStatus?: AutoPlaybackStatus;
  onStartAutoPlay?: () => void;
  onStopAutoPlay?: () => void;
}

const NARRATIVE_MODE_LABELS: Record<NarrativeMode, string> = {
  novel_roleplay: 'Novel Roleplay',
  interactive_dialogue: 'Interactive Dialogue',
  free_flow: 'Free-flow',
};

export const StoryPlayToolbar: React.FC<StoryPlayToolbarProps> = ({
  activeBook,
  activeStory,
  allBooks = [],
  onSelectBook,
  aiConfig,
  onSaveAiConfig,
  onOpenAiSettings,
  onToggleFocusMode,
  effectivePlayerCharacterProfile,
  onOpenPlayerProfile,
  effectiveLocationName,
  currentBackground,
  effectiveBackgroundId,
  currentTurn,
  authoritativeLocation,
  onOpenLocationModal,
  hasUsableBible,
  onOpenStoryBible,
  memoryRecoveredCount,
  memoryUnprocessedCount,
  memoryNeedsReviewCount,
  onOpenStoryMemory,
  activeCanonConfig,
  activeCanonCollection,
  onOpenCanonKnowledge,
  pendingCounts,
  onOpenPendingAssets,
  onOpenTimeline,
  canEditScene,
  onEditActiveScene,
  onOpenManageSources,
  onOpenStoryImport,
  onOpenDiary,
  isContextInspectorOpen,
  onToggleContextInspector,
  isBacklogOpen,
  onToggleBacklog,
  historyCount,
  onSimulatePreset,
  visualSettings,
  onUpdateVisualSettings,
  isAutoPlaying = false,
  autoPlaybackStatus,
  onStartAutoPlay,
  onStopAutoPlay,
}) => {
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const toolsContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isToolsOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (
        toolsContainerRef.current &&
        !toolsContainerRef.current.contains(e.target as Node)
      ) {
        setIsToolsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsToolsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isToolsOpen]);

  const activeBookTitle =
    activeBook?.title || activeStory?.title || 'Unified Storyline';

  const resolvedLocationLabel =
    authoritativeLocation?.physicalLocationName ||
    effectiveLocationName ||
    currentBackground?.name ||
    (effectiveBackgroundId && !isGenericLocationPlaceholder(effectiveBackgroundId)
      ? prettifyAssetName(effectiveBackgroundId)
      : 'Location');

  const isMissingLocationBackground =
    !currentBackground &&
    Boolean(effectiveBackgroundId) &&
    !isGenericLocationPlaceholder(effectiveBackgroundId);

  const isManualLocationOverride = Boolean(
    authoritativeLocation?.overrideActive ?? currentTurn.manualLocationOverride
  );
  const unmatchedDest = authoritativeLocation?.unmatchedDestination || null;
  const isUncertainOrInTransit = Boolean(
    !unmatchedDest &&
      (authoritativeLocation?.pendingJourney ||
        authoritativeLocation?.lastDecision?.detectionStatus === 'uncertain')
  );

  const providerLabel =
    aiConfig.provider === 'deepseek' ? 'DeepSeek API' : 'Gemini 4 Hydrogen';

  const modelLabel =
    aiConfig.provider === 'deepseek'
      ? aiConfig.thinkingMode &&
        (!aiConfig.deepseekModel || aiConfig.deepseekModel === 'deepseek-chat')
        ? 'deepseek-reasoner'
        : aiConfig.deepseekModel || 'deepseek-chat'
      : aiConfig.geminiModel === 'gemini-3.1-flash-lite'
      ? 'gemini-3.1-flash-lite'
      : 'gemini-4-hydrogen';

  const narrativeMode: NarrativeMode = aiConfig.narrativeMode || 'novel_roleplay';
  const narrativeModeLabel = NARRATIVE_MODE_LABELS[narrativeMode] || 'Novel Roleplay';

  const isThinkingActive =
    aiConfig.provider === 'deepseek' &&
    Boolean(aiConfig.thinkingMode || aiConfig.deepseekModel === 'deepseek-reasoner');

  const canonActive =
    activeCanonConfig.enabled && activeCanonConfig.adherenceMode !== 'disabled';
  const canonCollectionLabel =
    canonActive && activeCanonCollection
      ? activeCanonCollection.name.replace(/\s*\(.*?\)/g, '')
      : canonActive
      ? 'Active'
      : 'Off';
  const auDeviationsCount = activeCanonConfig.deviations?.length || 0;

  const hasPendingMemoryReview =
    memoryUnprocessedCount > 0 || memoryNeedsReviewCount > 0;

  return (
    <div className="rounded-xl bg-slate-900/75 border border-slate-800/90 shadow-sm">
      {/* Row 1: Page Title, Compact AI Configuration Status & Focus Mode */}
      <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 tracking-tight whitespace-nowrap">
            Interactive Story Play
          </h2>

          <span className="h-3.5 w-px bg-slate-800 hidden md:block shrink-0" aria-hidden="true" />

          {/* Clean AI Provider, Model & Roleplay Status */}
          <div className="hidden sm:flex items-center gap-2 min-w-0 text-xs text-slate-400">
            <button
              type="button"
              onClick={onOpenAiSettings}
              className="inline-flex items-center gap-1.5 text-slate-300 hover:text-amber-300 transition-colors cursor-pointer min-w-0 truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 rounded px-1 py-0.5"
              title={`Active AI: ${providerLabel} (${modelLabel}) — Click to open AI Settings`}
            >
              <span className="font-medium text-amber-300/95 whitespace-nowrap">
                {providerLabel}
              </span>
              <span className="hidden lg:inline text-slate-500 font-mono text-[11px] truncate">
                ({modelLabel})
              </span>
            </button>

            <span className="text-slate-700" aria-hidden="true">
              |
            </span>

            {onSaveAiConfig ? (
              <label className="inline-flex items-center gap-1 text-slate-300 hover:text-slate-100 transition-colors">
                <span className="sr-only">Roleplay Mode</span>
                <select
                  aria-label="Roleplay Mode"
                  value={narrativeMode}
                  onChange={(e) => {
                    onSaveAiConfig({
                      ...aiConfig,
                      narrativeMode: e.target.value as NarrativeMode,
                    });
                  }}
                  className="bg-transparent text-xs font-medium text-slate-200 hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 rounded cursor-pointer py-0.5 pr-1"
                  title="Select Narrative Generation Mode"
                >
                  <option value="novel_roleplay" className="bg-slate-900 text-slate-100">
                    Novel Roleplay
                  </option>
                  <option value="interactive_dialogue" className="bg-slate-900 text-slate-100">
                    Interactive Dialogue
                  </option>
                  <option value="free_flow" className="bg-slate-900 text-slate-100">
                    Free-flow
                  </option>
                </select>
              </label>
            ) : (
              <span className="text-xs text-slate-300 whitespace-nowrap">
                {narrativeModeLabel}
              </span>
            )}

            {isThinkingActive && (
              <>
                <span className="text-slate-700 hidden xl:inline" aria-hidden="true">
                  ·
                </span>
                <span
                  className="hidden xl:inline-flex items-center gap-1 text-[11px] text-purple-300 font-medium whitespace-nowrap"
                  title="DeepSeek Thinking / Reasoning Mode Active"
                >
                  <BrainCircuit className="w-3 h-3 text-purple-400" />
                  Thinking ({aiConfig.reasoningEffort || 'high'})
                </span>
              </>
            )}

            <button
              type="button"
              onClick={onOpenAiSettings}
              className="p-1 text-slate-400 hover:text-amber-300 hover:bg-slate-800/80 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
              title="Open AI Settings"
              aria-label="Open AI Settings"
            >
              <Sliders className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right Header Actions: Pending Assets Alert, Automatic Story Playback & Focus Mode */}
        <div className="flex items-center gap-2 shrink-0">
          {pendingCounts.total > 0 && (
            <button
              type="button"
              onClick={onOpenPendingAssets}
              className="h-8 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
              title="Review and initialize missing scenes and characters detected in this story"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="tabular-nums hidden sm:inline">
                {pendingCounts.total} Missing
              </span>
              <span className="tabular-nums sm:hidden">{pendingCounts.total}</span>
            </button>
          )}

          {isAutoPlaying && onStopAutoPlay ? (
            <button
              type="button"
              data-testid="toolbar-auto-playback-stop-btn"
              data-audio-control="true"
              onMouseDown={handleAudioControlMouseDown}
              onKeyDown={preventSpacebarAudioActivation}
              onKeyUp={preventSpacebarAudioActivation}
              onClick={(e) => {
                blurAudioControlElement(e.currentTarget);
                onStopAutoPlay();
              }}
              title="Stop automatic story playback immediately"
              aria-label="Stop automatic story playback"
              className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white border border-rose-400/70 text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <Square className="w-3 h-3 fill-current shrink-0" />
              <span>Stop</span>
            </button>
          ) : onStartAutoPlay ? (
            <button
              type="button"
              data-testid="toolbar-auto-playback-start-btn"
              data-audio-control="true"
              onMouseDown={handleAudioControlMouseDown}
              onKeyDown={preventSpacebarAudioActivation}
              onKeyUp={preventSpacebarAudioActivation}
              onClick={(e) => {
                blurAudioControlElement(e.currentTarget);
                onStartAutoPlay();
              }}
              title="Continuously read narration and NPC dialogue aloud, pausing automatically for your turns"
              aria-label="Play Story Automatically"
              data-auto-status={autoPlaybackStatus || 'stopped'}
              className="h-8 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/40 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Play className="w-3.5 h-3.5 fill-current text-emerald-400 shrink-0" />
              <span className="hidden sm:inline">Play Story Automatically</span>
              <span className="sm:hidden">Auto Play</span>
            </button>
          ) : null}

          {onToggleFocusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              title="Enter immersive Focus Mode (F)"
              aria-label="Focus Mode"
              className="h-8 px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/35 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <Maximize2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Focus Mode</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Group A (Primary Story Context) | Group B (Story Knowledge & Continuity) | Group C (Tools Menu) */}
      <div className="px-3.5 py-2 border-t border-slate-800/80 bg-slate-950/30 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2.5">
        {/* A. Primary Story Context */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 min-w-0 max-w-full">
          {/* Book / Year Selector */}
          {allBooks.length > 0 && onSelectBook ? (
            <div
              className="h-8 px-2.5 rounded-lg bg-slate-800/75 hover:bg-slate-800 text-amber-200 inline-flex items-center gap-1.5 min-w-0 max-w-[190px] sm:max-w-[210px] transition-colors"
              title={`Active Book: ${activeBookTitle}`}
            >
              <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <select
                aria-label="Select Book or Story Year"
                value={activeBook?.id || ''}
                onChange={(e) => {
                  if (e.target.value && e.target.value !== activeBook?.id) {
                    onSelectBook(e.target.value);
                  }
                }}
                className="bg-transparent text-xs font-semibold text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 rounded cursor-pointer truncate min-w-0 pr-1"
              >
                {allBooks.map((b) => (
                  <option key={b.id} value={b.id} className="bg-slate-900 text-slate-100">
                    {b.title}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div
              className="h-8 px-2.5 rounded-lg bg-slate-800/75 text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 min-w-0 max-w-[190px]"
              title={`Active Book: ${activeBookTitle}`}
            >
              <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">{activeBookTitle}</span>
            </div>
          )}

          {/* Player Character Selector */}
          {activeStory && activeBook && (
            <button
              type="button"
              onClick={onOpenPlayerProfile}
              className="h-8 px-2.5 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-200 hover:text-indigo-200 text-xs font-medium inline-flex items-center gap-1.5 min-w-0 max-w-[165px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70"
              title="View or edit protagonist character profile"
            >
              <User className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="truncate">
                {effectivePlayerCharacterProfile?.name || 'Player Profile'}
              </span>
            </button>
          )}

          {/* Current Physical Location */}
          <button
            type="button"
            onClick={onOpenLocationModal}
            className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 min-w-0 max-w-[260px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
              unmatchedDest
                ? 'bg-orange-500/15 hover:bg-orange-500/25 text-orange-200 border border-orange-500/40'
                : isMissingLocationBackground
                ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200'
                : isManualLocationOverride
                ? 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/35'
                : 'bg-slate-800/60 hover:bg-slate-800 text-slate-200'
            }`}
            title={
              unmatchedDest
                ? `Location: ${resolvedLocationLabel} · Detected "${unmatchedDest.locationName}" has no registered background — Click to assign or update`
                : isUncertainOrInTransit && authoritativeLocation?.pendingJourney
                ? `Location: ${resolvedLocationLabel} · In transit toward ${authoritativeLocation.pendingJourney.destinationName} — Click to inspect`
                : isManualLocationOverride
                ? `Authoritative location: ${resolvedLocationLabel} (Manual override — persists until a validated physical transition) — Click to inspect or change`
                : `Authoritative location: ${resolvedLocationLabel} — Click to inspect detection status, switch variants, or change location`
            }
          >
            <MapPin
              className={`w-3.5 h-3.5 shrink-0 ${
                unmatchedDest
                  ? 'text-orange-400'
                  : isManualLocationOverride && !isMissingLocationBackground
                  ? 'text-cyan-400'
                  : 'text-amber-400'
              }`}
            />
            <span className="truncate">{resolvedLocationLabel}</span>
            {unmatchedDest && (
              <span className="px-1 py-0.5 rounded bg-orange-500/25 text-orange-200 text-[10px] font-semibold shrink-0">
                Unmatched
              </span>
            )}
            {!unmatchedDest && isUncertainOrInTransit && (
              <span className="px-1 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[10px] font-semibold shrink-0">
                In Transit
              </span>
            )}
            {!unmatchedDest && !isUncertainOrInTransit && isManualLocationOverride && (
              <span className="px-1 py-0.5 rounded bg-cyan-500/25 text-cyan-200 text-[10px] font-semibold shrink-0">
                Manual
              </span>
            )}
          </button>
        </div>

        {/* Right Side: Group B (Story Knowledge & Continuity) + Group C (Tools Menu) */}
        <div className="flex items-start sm:items-center justify-between lg:justify-end gap-2 w-full lg:w-auto min-w-0">
          {/* B. Story Knowledge & Continuity */}
          <div
            role="group"
            aria-label="Story Knowledge and Continuity"
            className="inline-flex flex-wrap sm:flex-nowrap items-center bg-slate-900/90 border border-slate-800 rounded-lg p-0.5 gap-0.5 min-w-0 max-w-full"
          >
            <span className="hidden xl:inline-block px-2 text-[11px] font-medium text-slate-500 whitespace-nowrap select-none">
              Story Knowledge
            </span>

            {/* Story Bible */}
            <button
              type="button"
              onClick={onOpenStoryBible}
              className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
                hasUsableBible
                  ? 'text-amber-200 hover:bg-amber-500/15'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
              title="View, edit, or configure Story Bible policy"
            >
              <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Bible</span>
              {hasUsableBible && (
                <Check className="w-3 h-3 text-emerald-400 shrink-0" aria-label="Attached" />
              )}
            </button>

            <span className="h-4 w-px bg-slate-800 hidden sm:block shrink-0" aria-hidden="true" />

            {/* Story Memory */}
            {activeStory && (
              <>
                <button
                  type="button"
                  onClick={onOpenStoryMemory}
                  className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
                    hasPendingMemoryReview
                      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-100'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                  title={
                    memoryUnprocessedCount > 0
                      ? `${memoryUnprocessedCount} historical turns can be scanned for continuity recovery`
                      : 'Inspect, verify, and recover agreements, character knowledge, facts, and unresolved tasks'
                  }
                >
                  <Brain
                    className={`w-3.5 h-3.5 shrink-0 ${
                      hasPendingMemoryReview ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  />
                  <span>Memory</span>
                  {memoryRecoveredCount > 0 && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      ({memoryRecoveredCount})
                    </span>
                  )}
                  {memoryUnprocessedCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[10px] font-semibold tabular-nums">
                      +{memoryUnprocessedCount}
                    </span>
                  )}
                  {memoryUnprocessedCount === 0 && memoryNeedsReviewCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[10px] font-semibold tabular-nums">
                      {memoryNeedsReviewCount} review
                    </span>
                  )}
                </button>

                <span className="h-4 w-px bg-slate-800 hidden sm:block shrink-0" aria-hidden="true" />
              </>
            )}

            {/* Canon Knowledge */}
            <button
              type="button"
              onClick={onOpenCanonKnowledge}
              className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer min-w-0 max-w-[175px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 ${
                canonActive
                  ? 'text-cyan-200 hover:bg-cyan-500/15'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
              title={`Canon Knowledge (${canonCollectionLabel}) — Manage universe canon & Book AU overrides`}
            >
              <Library
                className={`w-3.5 h-3.5 shrink-0 ${
                  canonActive ? 'text-cyan-400' : 'text-slate-400'
                }`}
              />
              <span className="truncate whitespace-nowrap">
                Canon: {canonCollectionLabel}
              </span>
              {auDeviationsCount > 0 && (
                <span className="px-1 py-0.5 rounded bg-purple-500/25 text-purple-200 text-[10px] font-semibold tabular-nums shrink-0">
                  AU×{auDeviationsCount}
                </span>
              )}
            </button>
          </div>

          {/* C. Tools and Management Menu */}
          <div ref={toolsContainerRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setIsToolsOpen((prev) => !prev)}
              aria-expanded={isToolsOpen}
              aria-haspopup="menu"
              aria-label="StoryPlay Tools and Management Menu"
              className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
                isToolsOpen || isContextInspectorOpen || isBacklogOpen
                  ? 'bg-slate-800 border-amber-500/45 text-amber-200'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
              }`}
              title="Open Scene Tools, Book Management, AI & Context, and Diagnostics"
            >
              <Wrench className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Tools</span>
              {pendingCounts.total > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[10px] font-semibold tabular-nums">
                  {pendingCounts.total}
                </span>
              )}
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                  isToolsOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isToolsOpen && (
              <div
                role="menu"
                aria-label="StoryPlay Tools and Management"
                className="absolute right-0 mt-2 w-72 sm:w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 border border-slate-700/90 shadow-2xl z-50 overflow-hidden divide-y divide-slate-800/90"
              >
                {/* Category 1: Scene Tools */}
                <div className="p-2.5 space-y-1">
                  <p className="px-2 py-0.5 text-[11px] font-semibold text-slate-400">
                    Scene Tools
                  </p>

                  {canEditScene && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsToolsOpen(false);
                        onEditActiveScene();
                      }}
                      className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Pencil className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Edit Scene</span>
                      </span>
                      <span className="text-[11px] text-slate-500">Scene Editor</span>
                    </button>
                  )}

                  {activeBook && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsToolsOpen(false);
                        onOpenTimeline();
                      }}
                      className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Timeline</span>
                      </span>
                      <span className="text-[11px] text-slate-400 truncate max-w-[120px]">
                        {activeBook.storyTimeline?.currentYearLabel || 'Configure'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenPendingAssets();
                    }}
                    className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Layers className="w-3.5 h-3.5 text-amber-400" />
                      <span>Missing Assets</span>
                    </span>
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        pendingCounts.total > 0 ? 'text-amber-300 font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {pendingCounts.total > 0
                        ? `${pendingCounts.scenesCount}S · ${pendingCounts.charactersCount}C`
                        : 'All ready'}
                    </span>
                  </button>
                </div>

                {/* Category 2: Book Management */}
                <div className="p-2.5 space-y-1">
                  <p className="px-2 py-0.5 text-[11px] font-semibold text-slate-400">
                    Book Management
                  </p>

                  {onOpenDiary && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsToolsOpen(false);
                        onOpenDiary();
                      }}
                      className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Feather className="w-3.5 h-3.5 text-amber-400" />
                        <span>Personal Diary</span>
                      </span>
                      <span className="text-[11px] text-slate-500">Private</span>
                    </button>
                  )}

                  {onOpenManageSources && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsToolsOpen(false);
                        onOpenManageSources();
                      }}
                      className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <FolderArchive className="w-3.5 h-3.5 text-amber-400" />
                        <span>Manage Sources</span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenStoryImport();
                    }}
                    className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Upload className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Import Story</span>
                    </span>
                  </button>
                </div>

                {/* Category 3: AI and Context */}
                <div className="p-2.5 space-y-1.5">
                  <p className="px-2 py-0.5 text-[11px] font-semibold text-slate-400">
                    AI and Context
                  </p>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenAiSettings();
                    }}
                    className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Sliders className="w-3.5 h-3.5 text-amber-400" />
                      <span>AI Settings</span>
                    </span>
                    <span className="text-[11px] text-slate-400 truncate max-w-[120px]">
                      {providerLabel}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsToolsOpen(false);
                      onToggleContextInspector();
                    }}
                    className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Activity className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Active Context</span>
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        isContextInspectorOpen ? 'text-amber-300' : 'text-slate-500'
                      }`}
                    >
                      {isContextInspectorOpen ? 'Visible' : 'Inspect'}
                    </span>
                  </button>

                  {onSaveAiConfig && (
                    <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs text-slate-300">
                        <ScrollText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>Roleplay Mode</span>
                      </span>
                      <select
                        aria-label="Roleplay Mode in Tools Menu"
                        value={narrativeMode}
                        onChange={(e) => {
                          onSaveAiConfig({
                            ...aiConfig,
                            narrativeMode: e.target.value as NarrativeMode,
                          });
                        }}
                        className="h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-[11px] text-amber-200 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 cursor-pointer"
                      >
                        <option value="novel_roleplay">Novel Roleplay (Default)</option>
                        <option value="interactive_dialogue">Interactive Dialogue</option>
                        <option value="free_flow">Free-flow</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Category 3b: Display and Atmosphere */}
                {visualSettings && onUpdateVisualSettings && (
                  <div className="p-2.5 space-y-2">
                    <p className="px-2 py-0.5 text-[11px] font-semibold text-slate-400">
                      Display &amp; Atmosphere
                    </p>

                    <label className="px-2.5 py-1 flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer hover:bg-slate-800/60 rounded-lg">
                      <span className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>In-Game Clock</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={visualSettings.showInGameClock}
                        onChange={(e) =>
                          onUpdateVisualSettings({ showInGameClock: e.target.checked })
                        }
                        aria-label="Toggle In-Game Clock"
                        className="rounded border-slate-700 bg-slate-950 text-amber-500 focus:ring-amber-500 cursor-pointer"
                      />
                    </label>

                    <label className="px-2.5 py-1 flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer hover:bg-slate-800/60 rounded-lg">
                      <span className="flex items-center gap-2">
                        <Sun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        <span>Dynamic Outdoor Lighting</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={visualSettings.dynamicOutdoorLightingEnabled}
                        onChange={(e) =>
                          onUpdateVisualSettings({
                            dynamicOutdoorLightingEnabled: e.target.checked,
                          })
                        }
                        aria-label="Toggle Dynamic Outdoor Lighting"
                        className="rounded border-slate-700 bg-slate-950 text-amber-500 focus:ring-amber-500 cursor-pointer"
                      />
                    </label>

                    {visualSettings.dynamicOutdoorLightingEnabled && (
                      <div className="px-2.5 py-1 space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Lighting Intensity</span>
                          <span className="font-mono tabular-nums text-amber-300">
                            {Math.round((visualSettings.outdoorLightingIntensity ?? 1.0) * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={1.5}
                          step={0.1}
                          value={visualSettings.outdoorLightingIntensity ?? 1.0}
                          onChange={(e) =>
                            onUpdateVisualSettings({
                              outdoorLightingIntensity: parseFloat(e.target.value),
                            })
                          }
                          aria-label="Outdoor Lighting Intensity"
                          className="w-full accent-amber-500 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Category 4: Development and Diagnostics */}
                <div className="p-2.5 space-y-1.5">
                  <p className="px-2 py-0.5 text-[11px] font-semibold text-slate-400">
                    Development and Diagnostics
                  </p>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsToolsOpen(false);
                      onToggleBacklog();
                    }}
                    className="w-full h-8 px-2.5 rounded-lg text-xs text-slate-200 hover:bg-slate-800 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <History className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Backlog</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      ({historyCount})
                    </span>
                  </button>

                  <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs text-slate-300">
                      <Sparkles className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>Simulate Turn</span>
                    </span>
                    <select
                      aria-label="Simulate AI Turn"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          onSimulatePreset(e.target.value);
                          e.target.value = '';
                          setIsToolsOpen(false);
                        }
                      }}
                      className="h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-[11px] text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 cursor-pointer max-w-[145px]"
                    >
                      <option value="">Choose preset...</option>
                      <option value="draco_confrontation">Confrontation with Draco</option>
                      <option value="great_hall_banquet">Great Hall Feast with Ron</option>
                    </select>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
