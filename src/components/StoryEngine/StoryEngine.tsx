import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  buildStorySyncKey,
  buildStoryTurnContentSignature,
  shouldHandleStoryPlayKeyShortcuts,
  shouldResetStoryBeatOnSync,
} from '../../services/storySessionPreservation';
import {
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookCanonConfig,
  BookCanonDeviation,
  BookRecord,
  CanonCollection,
  CanonValidationReport,
  CharacterAsset,
  StoryLocationTransitionEntry,
  StoryTurn,
  SceneConfig,
  AiProviderConfig,
  AiRequestDiagnostics,
  ImportedStoryRecord,
  ImportedMessage,
  InteractionAsset,
  ManualInteractionOverrideState,
  InteractionPreviousSceneSnapshot,
  TurnInteractionDecisionRecord,
  GenerationFailureInfo,
  LiveGenerationTelemetry,
  NarrativeMode,
  PendingSceneAsset,
  PendingCharacterAsset,
  PendingAssetsRegistry,
  SceneCharacterPlacement,
  MinimalDiagnosticResult,
  AiDirectionConfig,
  PersistentAiDirectionState,
  TemporaryAiDirectionState,
  StoryPlayVisualSettings,
  ExplicitLocationTransitionTarget,
  SceneSyncDiagnostics,
} from '../../types/vn';
import {
  loadStoryPlayVisualSettings,
  resolveStoryPlayClock,
  saveStoryPlayVisualSettings,
} from '../../services/storyVisualEnvironmentService';
import { StageRenderer, InteractionRenderStatus } from '../Stage/StageRenderer';
import { StageDialogueBox, StageDialogueChoicesArea } from '../Stage/StageDialogueBox';
import { StageNarrationOverlay } from '../Stage/StageNarrationOverlay';
import { BeatNavigationBar } from './BeatNavigationBar';
import {
  advanceHistoricalBeatView,
  buildNavigableBeatList,
  resolveBeatNavigationViewState,
  returnToLatestBeat,
  selectBeatDot,
} from '../../services/beatNavigationService';
import { AiDirectionSelector } from './AiDirectionSelector';
import { PromptInspectorModal } from './PromptInspectorModal';
import { Drama3PerformanceInspectorModal } from './Drama3PerformanceInspectorModal';
import { CustomTtsToneInput, PlayerActionInputBar, PlayerActionInputBarHandle } from './PlayerActionInputBar';
import { AiOrchestrator } from '../../services/aiOrchestrator';
import {
  assembleAiDirectionsForTurn,
  clearTemporaryAiDirectionForBook,
  cloneAiDirectionConfig,
  clonePersistentAiDirection,
  cloneTemporaryAiDirection,
  combineAiDirectionStates,
  getPersistedBookAiDirectionField,
  hasActiveAiDirection,
  hasActiveTemporaryAiDirection,
  loadPersistentAiDirectionForBook,
  loadTemporaryAiDirectionForBook,
  resolveNextAiDirectionAfterCommit,
  savePersistentAiDirectionForBook,
  saveTemporaryAiDirectionForBook,
} from '../../services/aiDirectionService';
import {
  CanonicalPlayerAction,
  CONTINUE_SCENE_CANONICAL_TEXT,
  createChoicePlayerAction,
  createContinueSceneAction,
  createLocationTransitionAction,
  createManualPlayerAction,
  normalizeCanonicalPlayerAction,
} from '../../services/playerActionService';
import { StoryBibleModal } from './StoryBibleModal';
import { StoryMemoryModal } from './StoryMemoryModal';
import { CanonKnowledgeModal } from './CanonKnowledgeModal';
import { StoryPlayToolbar } from './StoryPlayToolbar';
import {
  getDefaultCanonCollections,
  loadCanonCollections,
  resolveBookCanonConfig,
  retrieveRelevantCanonForPrompt,
} from '../../services/canonKnowledgeService';
import { applyCanonicalCorrectionsToTurn } from '../../services/canonValidationService';
import { auditStoryHistoricalMemory } from '../../services/storyMemoryBackfillService';
import { retrieveRelevantMemoryForPrompt } from '../../services/storyMemoryService';
import { resolveAuthoritativeStoryTimeline } from '../../services/storyContinuityEngine';
import {
  formatCompactUpcomingIndicator,
  getNextUpcomingPlannedEvent,
} from '../../services/plannedEventsService';
import { CharacterCreationStudio } from './CharacterCreationStudio';
import { SceneInitModal } from './SceneInitModal';
import { SceneLocationModal } from './SceneLocationModal';
import { LocationSelectorModal } from './LocationSelectorModal';
import { GameplayMapModal } from '../Maps/GameplayMapModal';
import {
  listMapLocationsForBook,
  listMapMarkersForBook,
  listWorldMapsForBook,
} from '../../services/worldMapService';
import type {
  MapLocationRecord,
  MapMarkerRecord,
  WorldMapRecord,
} from '../../types/vn';
import { CharacterInitModal } from './CharacterInitModal';
import { PendingAssetsModal } from './PendingAssetsModal';
import { CharacterAppearanceModal } from '../AssetManager/CharacterAppearanceModal';
import { TimelineProgressionModal } from './TimelineProgressionModal';
import { DeepSeekParser } from '../../services/deepseekParser';
import {
  applyBookCharacterAgePolicyDecision,
  applyCharacterAgePolicyDecision,
  detectPotentialAgeSuggestionForBook,
  formatAgeAppearanceNotification,
  getBookCharacterAgeState,
  hasPendingAgeAppearanceNotification,
  setBookCharacterAge,
} from '../../services/characterAgeService';
import {
  resolveBackgroundAsset,
  resolveCharacterAsset,
  detectMissingAssetsForTurn,
  syncPendingAssetsRegistry,
  markPendingSceneSkipped,
  markPendingCharacterSkipped,
  removeInitializedSceneFromPending,
  removeInitializedCharacterFromPending,
  countPendingAssets,
  prettifyAssetName,
  normalizeComparisonKey,
  isSceneDismissedInPending,
  isCharacterDismissedInPending,
  matchesPendingEntry,
} from '../../services/assetMatcher';
import {
  persistPendingAssetsRegistryUpdate,
  dismissPendingSceneAndPersist,
  dismissPendingCharacterAndPersist,
} from '../../services/pendingAssetsService';
import {
  getStoryBiblePolicyLabel,
  getUsableStoryBibleText,
  hasUsableStoryBibleText,
  resolveStoryBiblePolicy,
  shouldInjectStoryBibleIntoPrompt,
  shouldWarnMissingStoryBible,
  shouldWarnMissingTranscript,
} from '../../services/storyBiblePolicy';
import { findAuthoritativeSceneForPlay } from '../../services/scenePersistenceService';
import {
  applyManualLocationCorrection,
  applyVisualVariantChange,
  areLocationsEquivalent,
  dismissPendingLocationConfirmation,
  isGenericLocationPlaceholder,
  resolveActiveSegmentSceneState,
  resolveAuthoritativeLocationForBook,
} from '../../services/sceneTransitionService';
import {
  arePhysicalLocationsEquivalent,
  resolveBackgroundOrganization,
} from '../../services/backgroundOrganizationService';
import {
  formatExplicitLocationTransitionAction,
  isSameDestinationAsCurrent,
} from '../../services/locationNavigationService';
import { resolveActiveSegmentInteractionState } from '../../services/interactionDetectionService';
import { filterInteractionsForBook } from '../../services/interactionAssetService';
import {
  clearManualInteractionOverride,
  createManualAssetOverride,
  createManualSuppressionOverride,
  isStaleAsyncInteractionUpdate,
  loadManualInteractionOverride,
  RedetectOverrideState,
  resolveEffectiveInteractionWithOverride,
  saveManualInteractionOverride,
  shouldReleaseManualOverrideForScene,
} from '../../services/interactionOverrideService';
import {
  InteractionRedetectFeedback,
  InteractionSceneCorrectionControl,
} from './InteractionSceneCorrectionControl';
import { directStoryPlayStage, identifyProtagonistCharacter } from '../../services/storyStageDirector';
import {
  buildSceneSyncDiagnostics,
  StageRenderSnapshot,
} from '../../services/beatSceneSyncService';
import {
  StoryPresentationStage,
  resolveStoryPresentationStage,
  computeNarrativeDismissAction,
  shouldNarrativeClickDismiss,
  shouldDismissNarrativeOnKey,
  shouldAdvanceDialogueOnKey,
  isSpaceKeyEvent,
  isInteractiveOrEditableElement,
  isAnyModalOrDropdownOpenInDom,
  preventSpacebarAudioActivation,
  handleAudioControlMouseDown,
  blurAudioControlElement,
} from '../../services/storyPresentationState';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  fishAudioService,
  fetchFishAudioEnvStatus,
  FishAudioPlaybackState,
  FishAudioSequenceItem,
  FishAudioTtsError,
  stripMarkdownForNarrationTts,
  stripStageDirectionsForTts,
} from '../../services/fishAudioService';
import {
  FishAudioStoredSettings,
  loadFishAudioSettings,
  resolveCharacterTtsRouting,
  updateFishAudioSettings,
} from '../../config/characterVoices';
import {
  TTS_TONE_PRESET_OPTIONS,
  analyzeDialogueEmotionalTone,
  prepareFishAudioDialogue,
  PreviousTtsToneContext,
  RecentDialogueTurnContext,
} from '../../services/ttsEmotionService';
import {
  loadPlayerCharacterFromLocalStorage,
  resolvePlayerCharacterIdentity,
} from '../../services/playerCharacterProfileService';
import {
  AutoPlaybackSnapshot,
  AutoPlaybackTurnContext,
  AutoStoryPlaybackController,
  createInitialAutoPlaybackSnapshot,
} from '../../services/autoStoryPlaybackService';
import {
  buildPrivacyExplanation,
  createTextboxAnchor,
  detectVoiceDictationSupport,
  loadVoiceDictationPreferences,
  VoiceDictationController,
  VoiceDictationSnapshot,
} from '../../services/voiceDictationService';
import {
  VoiceDictationControl,
  VoiceDictationStatusStrip,
} from './VoiceDictationControl';
import {
  StoryGenerationPhase,
  PreparedStoryCommitContext,
  restoreTurnStateFromStory,
  buildHistoryFromMessages,
  executeStoryProgression,
  commitPreparedStoryTurn,
  buildExplicitGeminiFallbackConfig,
  createGenerationFailureInfo,
} from '../../services/storyProgressionController';
import {
  formatFailureCategoryLabel,
  formatFailureStateLabel,
  resolveTimeoutConfig,
} from '../../services/streamReliability';
import {
  MessageSquare,
  Sparkles,
  Play,
  Pause,
  Square,
  Loader2,
  RotateCcw,
  History,
  Sliders,
  ChevronRight,
  AlertCircle,
  AlertTriangle,
  Volume2,
  VolumeX,
  FastForward,
  BookOpen,
  FileText,
  Upload,
  ShieldCheck,
  Wrench,
  CheckCircle2,
  Activity,
  ChevronDown,
  ChevronUp,
  Layers,
  FolderArchive,
  Brain,
  BrainCircuit,
  ScrollText,
  Settings2,
  Image as ImageIcon,
  UserPlus,
  User,
  Calendar,
  Pencil,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Library,
  GitBranch,
  Eye,
} from 'lucide-react';

const AUDIO_CONTROL_BUTTON_PROPS = {
  'data-audio-control': 'true',
  onMouseDown: (e: React.MouseEvent<HTMLButtonElement>) => handleAudioControlMouseDown(e),
  onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
    preventSpacebarAudioActivation(e);
  },
  onKeyUp: (e: React.KeyboardEvent<HTMLButtonElement>) => {
    preventSpacebarAudioActivation(e);
  },
} as const;

interface StoryEngineProps {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  allLibraryBackgrounds?: BackgroundAsset[];
  allLibraryCharacters?: CharacterAsset[];
  interactions?: InteractionAsset[];
  savedScenes?: SceneConfig[];
  initialScene?: SceneConfig | null;
  playSceneTrigger?: number;
  activeStory?: ImportedStoryRecord | null;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  importedStories?: ImportedStoryRecord[];
  onSelectBook?: (bookId: string) => Promise<boolean> | boolean | void;
  onSelectStory?: (storyId: string) => void;
  onUpdateActiveStory?: (story: ImportedStoryRecord) => void;
  onUpdateActiveBook?: (book: BookRecord) => Promise<void> | void;
  onCommitStoryProgress?: (
    updatedStory: ImportedStoryRecord | null,
    updatedBook: BookRecord | null
  ) => void;
  onRefreshAssets?: () => Promise<void>;
  onOpenStoryImport: () => void;
  onOpenManageSources?: () => void;
  aiConfig: AiProviderConfig;
  onSaveAiConfig?: (config: AiProviderConfig) => Promise<void>;
  onOpenAiSettings: () => void;
  onOpenSceneEditor?: (scene: SceneConfig) => void;
  onOpenDiary?: () => void;
  onOpenPlannedEvents?: () => void;
  onOpenMapEditor?: () => void;
  isFocusMode?: boolean;
  onToggleFocusMode?: () => void;
  onExitFocusMode?: () => void;
  hasExternalModalOpen?: boolean;
  isViewActive?: boolean;
}

export const StoryEngine: React.FC<StoryEngineProps> = ({
  backgrounds,
  characters,
  allLibraryBackgrounds,
  allLibraryCharacters,
  interactions = [],
  savedScenes = [],
  initialScene,
  playSceneTrigger = 0,
  activeStory,
  activeBook,
  allBooks,
  importedStories = [],
  onSelectBook,
  onSelectStory,
  onUpdateActiveStory,
  onUpdateActiveBook,
  onCommitStoryProgress,
  onRefreshAssets,
  onOpenStoryImport,
  onOpenManageSources,
  aiConfig,
  onSaveAiConfig,
  onOpenAiSettings,
  onOpenSceneEditor,
  onOpenDiary,
  onOpenPlannedEvents,
  onOpenMapEditor,
  isFocusMode = false,
  onToggleFocusMode,
  onExitFocusMode,
  hasExternalModalOpen = false,
  isViewActive = true,
}) => {
  const isViewActiveRef = useRef<boolean>(isViewActive);
  isViewActiveRef.current = isViewActive;
  const wasViewActiveRef = useRef<boolean>(isViewActive);
  const [isStoryBibleOpen, setIsStoryBibleOpen] = useState(false);
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState(false);
  const [isCanonModalOpen, setIsCanonModalOpen] = useState(false);
  const [canonCollections, setCanonCollections] = useState<CanonCollection[]>(() =>
    getDefaultCanonCollections()
  );
  const [pendingCanonReview, setPendingCanonReview] = useState<{
    pendingTurn: StoryTurn;
    canonReport: CanonValidationReport;
    collectionId?: string;
    collectionName?: string;
    preparedCommit: PreparedStoryCommitContext;
    requestId: string;
    playerActionId: string;
    submittedAiDirection: AiDirectionConfig | null;
  } | null>(null);
  const [isContextInspectorOpen, setIsContextInspectorOpen] = useState(false);
  const [repairNotice, setRepairNotice] = useState<string | null>(null);
  const [isRepairing, setIsRepairing] = useState(false);
  const [isPreviewRepairOpen, setIsPreviewRepairOpen] = useState(false);

  // Dynamic Scene / Character Initialization Modals & Pending Assets state
  const [initializingScene, setInitializingScene] = useState<PendingSceneAsset | null>(null);
  const [initializingCharacter, setInitializingCharacter] = useState<PendingCharacterAsset | null>(null);
  const [isPendingModalOpen, setIsPendingModalOpen] = useState(false);
  const [localPendingRegistryOverride, setLocalPendingRegistryOverride] =
    useState<PendingAssetsRegistry | null>(null);

  useEffect(() => {
    setLocalPendingRegistryOverride(null);
  }, [activeBook?.id, activeStory?.id, activeBook?.pendingAssets, activeStory?.pendingAssets]);
  const [appearanceModalChar, setAppearanceModalChar] = useState<{
    char: CharacterAsset;
    targetAge?: number;
  } | null>(null);
  const [isTimelineModalOpen, setIsTimelineModalOpen] = useState(false);
  const [isPlayerProfileModalOpen, setIsPlayerProfileModalOpen] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [isGoToLocationOpen, setIsGoToLocationOpen] = useState(false);
  const [isWorldMapOpen, setIsWorldMapOpen] = useState(false);
  const [bookWorldMaps, setBookWorldMaps] = useState<WorldMapRecord[]>([]);
  const [bookMapLocations, setBookMapLocations] = useState<MapLocationRecord[]>([]);
  const [bookMapMarkers, setBookMapMarkers] = useState<MapMarkerRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    if (!activeBook?.id) {
      setBookWorldMaps([]);
      setBookMapLocations([]);
      setBookMapMarkers([]);
      return;
    }
    Promise.all([
      listWorldMapsForBook(activeBook.id, assetRepository),
      listMapLocationsForBook(activeBook.id, assetRepository),
      listMapMarkersForBook(activeBook.id, assetRepository),
    ])
      .then(([loadedMaps, loadedLocs, loadedMarkers]) => {
        if (cancelled) return;
        setBookWorldMaps(loadedMaps);
        setBookMapLocations(loadedLocs);
        setBookMapMarkers(loadedMarkers);
      })
      .catch(() => {
        if (cancelled) return;
        setBookWorldMaps([]);
        setBookMapLocations([]);
        setBookMapMarkers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeBook?.id, isWorldMapOpen, isGoToLocationOpen]);
  const [visualSettings, setVisualSettings] = useState<StoryPlayVisualSettings>(() =>
    loadStoryPlayVisualSettings()
  );

  const handleUpdateVisualSettings = (updates: Partial<StoryPlayVisualSettings>) => {
    setVisualSettings((prev) => saveStoryPlayVisualSettings({ ...prev, ...updates }));
  };

  const storyPlayClock = React.useMemo(
    () =>
      resolveStoryPlayClock({
        book: activeBook,
        story: activeStory,
      }),
    [activeBook, activeStory]
  );

  const nextUpcomingPlannedEvent = React.useMemo(
    () => getNextUpcomingPlannedEvent(activeBook?.plannedEvents, activeBook?.timeEngine),
    [activeBook?.plannedEvents, activeBook?.timeEngine]
  );

  useEffect(() => {
    let mounted = true;
    loadCanonCollections().then((cols) => {
      if (mounted) setCanonCollections(cols);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const activeCanonInfo = React.useMemo(() => {
    return resolveBookCanonConfig({
      book: activeBook,
      story: activeStory,
      collections: canonCollections,
    });
  }, [activeBook, activeStory, canonCollections]);

  const effectivePlayerCharacterProfile = React.useMemo(
    () =>
      activeStory?.playerCharacterProfile ||
      activeBook?.playerCharacterProfile ||
      loadPlayerCharacterFromLocalStorage(activeBook?.id),
    [activeStory?.playerCharacterProfile, activeBook?.playerCharacterProfile, activeBook?.id]
  );

  const memoryAudit = React.useMemo(() => {
    if (!activeStory) return null;
    return auditStoryHistoricalMemory(activeStory, {
      characters,
      characterProfiles: activeStory.extractedCharacterProfiles,
      detectedCharacters: activeStory.detectedCharacters,
      playerCharacterProfile: effectivePlayerCharacterProfile,
    });
  }, [activeStory, characters, effectivePlayerCharacterProfile]);

  // Current Story Beat State - immediately initializes clean dialogue/narration & links authoritative SceneConfig
  const [currentTurn, setCurrentTurn] = useState<StoryTurn>(() => {
    if (initialScene && (playSceneTrigger > 0 || !activeStory)) {
      const fallbackNarration =
        initialScene.dialogue?.narration || activeStory?.continuationPoint?.narration;
      const rawText =
        initialScene.dialogue?.text ??
        activeStory?.continuationPoint?.lastDialogue ??
        (fallbackNarration
          ? ''
          : 'The corridor is silent, save for the faint crackle of torchlight against damp stone.');
      const cleanDialogue = rawText ? DeepSeekParser.cleanProse(rawText) : '';

      return {
        sceneId: initialScene.id,
        backgroundId: initialScene.backgroundId,
        lighting: initialScene.lighting,
        characters: (initialScene.characters || []).map((c) => ({ ...c })),
        speaker: cleanDialogue
          ? initialScene.dialogue?.speaker ||
            activeStory?.continuationPoint?.lastSpeaker ||
            'Narrator'
          : '',
        dialogue: cleanDialogue,
        narration: fallbackNarration,
        choices: Array.isArray(activeStory?.continuationPoint?.choices)
          ? activeStory!.continuationPoint.choices
          : [
              { id: 'c1', text: 'Step forward cautiously', promptHint: 'Approach with care' },
              { id: 'c2', text: 'Demand to know who is there', promptHint: 'Speak out boldly' },
            ],
      };
    }

    if (activeStory) {
      return restoreTurnStateFromStory(activeStory, backgrounds, activeBook).turn;
    }

    if (initialScene) {
      const rawText = initialScene.dialogue?.text || 'The corridor is silent, save for the faint crackle of torchlight against damp stone.';
      const cleanDialogue = DeepSeekParser.cleanProse(rawText);

      return {
        sceneId: initialScene.id,
        backgroundId: initialScene.backgroundId,
        lighting: initialScene.lighting,
        characters: (initialScene.characters || []).map((c) => ({ ...c })),
        speaker: initialScene.dialogue?.speaker || 'Narrator',
        dialogue: cleanDialogue,
        narration: initialScene.dialogue?.narration,
        choices: [
          { id: 'c1', text: 'Step forward cautiously', promptHint: 'Approach with care' },
          { id: 'c2', text: 'Demand to know who is there', promptHint: 'Speak out boldly' },
        ],
      };
    }

    // Guard: when an activeBook is loaded without a story/scene yet, NEVER inject unrelated starter cast (draco/hermione)
    if (activeBook) {
      return {
        backgroundId: activeBook.backgroundIds?.[0] || '',
        characters: [],
        speaker: '',
        dialogue: '',
        narration: 'Ready to continue your story.',
        choices: [
          { id: 'c1', text: 'Begin the next scene', promptHint: 'Continue the story naturally' },
          { id: 'c2', text: 'Look around the surroundings', promptHint: 'Observe the current location' },
        ],
      };
    }

    // Clean neutral empty-workspace beat when no book or story is active yet
    const defaultBg = backgrounds[0]?.id || '';
    const firstChar = characters[0];
    return {
      backgroundId: defaultBg,
      characters: firstChar
        ? [
            {
              characterId: firstChar.id,
              expression: 'neutral',
              position: 'center',
              isSpeaking: false,
            },
          ]
        : [],
      speaker: 'Narrator',
      dialogue:
        'Open My Library to create an original book or import a story, then return here to begin playing.',
      narration:
        'Your interactive stage is ready. Create a book or load a story from My Library to bring your characters and world to life.',
      choices: [
        { id: 'c1', text: 'Begin the opening scene', promptHint: 'Start the story naturally' },
        { id: 'c2', text: 'Describe the setting and atmosphere', promptHint: 'Establish the opening location' },
      ],
    };
  });

  // Story History for AI context & backlog
  const [history, setHistory] = useState<
    { id?: string; role?: 'user' | 'assistant'; turnId?: string; speaker: string; dialogue: string; narration?: string }[]
  >(() => buildHistoryFromMessages(activeStory?.parsedMessages, 40));
  const [isBacklogOpen, setIsBacklogOpen] = useState(false);

  // Typewriter and scene beat / segment navigation state
  // `currentSegmentIndex` tracks the authoritative position within `currentTurn`.
  // `viewingBeatId` tracks read-only historical beat inspection (`null` = live authoritative beat).
  const [currentSegmentIndex, setCurrentSegmentIndex] = useState<number>(0);
  const [viewingBeatId, setViewingBeatId] = useState<string | null>(null);
  const [displayedText, setDisplayedText] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  // Fish Audio TTS playback state & stable turn key for in-memory caching
  const [turnAudioKey, setTurnAudioKey] = useState<string>(() =>
    activeStory
      ? `story_${activeStory.id}_${activeStory.updatedAt}`
      : initialScene
      ? `scene_${initialScene.id}`
      : 'turn_initial'
  );
  const [ttsState, setTtsState] = useState<FishAudioPlaybackState>(() =>
    fishAudioService.getState()
  );
  const [ttsErrorModal, setTtsErrorModal] = useState<{
    message: string;
    isAuthOrCreditError: boolean;
    isPremiumModelFailure?: boolean;
    model?: string;
  } | null>(null);
  const activeBookRoutingRef = useRef<{
    id?: string;
    voiceRouting?: typeof activeBook extends { voiceRouting?: infer R } ? R : any;
  }>({ id: activeBook?.id, voiceRouting: activeBook?.voiceRouting });
  activeBookRoutingRef.current = {
    id: activeBook?.id,
    voiceRouting: activeBook?.voiceRouting,
  };
  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(() =>
    fishAudioService.getMuted()
  );
  const [fishAudioSettings, setFishAudioSettings] = useState<FishAudioStoredSettings>(() =>
    loadFishAudioSettings()
  );
  const [fishEnvConfigured, setFishEnvConfigured] = useState<boolean>(false);
  const fishAutoToneEnabled = fishAudioSettings.autoEmotionEnabled !== false;
  const fishInlineVocalCuesEnabled = fishAudioSettings.inlineVocalCuesEnabled !== false;
  const fishNarrativeTtsEnabled = fishAudioSettings.narrativeTtsEnabled !== false;
  const fishDialogueTtsEnabled = fishAudioSettings.dialogueTtsEnabled !== false;
  const fishAutoPlayNarrative = fishAudioSettings.autoPlayNarrative !== false;
  const hasFishAudioCredentials = Boolean(
    aiConfig.fishAudioApiKey?.trim() || fishEnvConfigured
  );
  const [messageToneOverrides, setMessageToneOverrides] = useState<Record<string, string>>({});
  const [customToneInputs, setCustomToneInputs] = useState<Record<string, string>>({});
  const customToneInputsRef = useRef<Record<string, string>>({});
  const handleSyncCustomToneRef = React.useCallback((messageId: string, value: string) => {
    customToneInputsRef.current = {
      ...customToneInputsRef.current,
      [messageId]: value,
    };
  }, []);
  const handleCommitCustomTone = React.useCallback((messageId: string, value: string) => {
    customToneInputsRef.current = {
      ...customToneInputsRef.current,
      [messageId]: value,
    };
    setCustomToneInputs((prev) =>
      prev[messageId] === value ? prev : { ...prev, [messageId]: value }
    );
  }, []);
  const lastPlayedTtsToneRef = useRef<PreviousTtsToneContext | null>(null);
  const lastAutoPlayedNarrativeKeyRef = useRef<string | null>(null);
  const [autoPlaybackState, setAutoPlaybackState] = useState<AutoPlaybackSnapshot>(() =>
    createInitialAutoPlaybackSnapshot()
  );
  const [drama3DiagnosticsVersion, setDrama3DiagnosticsVersion] = useState<number>(0);
  const [isDrama3InspectorOpen, setIsDrama3InspectorOpen] = useState<boolean>(false);
  const [selectedDrama3DiagnosticId, setSelectedDrama3DiagnosticId] = useState<string | null>(null);
  const autoPlaybackControllerRef = useRef<AutoStoryPlaybackController | null>(null);
  const autoPlaybackActiveRef = useRef<boolean>(false);
  const autoCallbacksRef = useRef<{
    dismissNarrative: () => void;
    advanceDialogueSegment: () => void;
    requestContinueGeneration: (signal: AbortSignal) => void | Promise<void>;
    abortGeneration: () => void;
    advancePlayerTurnDialogue: () => void;
  }>({
    dismissNarrative: () => {},
    advanceDialogueSegment: () => {},
    requestContinueGeneration: () => {},
    abortGeneration: () => {},
    advancePlayerTurnDialogue: () => {},
  });
  const [showFocusOverlay, setShowFocusOverlay] = useState<boolean>(true);
  const focusOverlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revealFocusOverlay = () => {
    setShowFocusOverlay(true);
    if (focusOverlayTimerRef.current) {
      clearTimeout(focusOverlayTimerRef.current);
    }
    focusOverlayTimerRef.current = setTimeout(() => {
      setShowFocusOverlay(false);
    }, 2800);
  };

  useEffect(() => {
    if (isFocusMode) {
      revealFocusOverlay();
    } else if (focusOverlayTimerRef.current) {
      clearTimeout(focusOverlayTimerRef.current);
      focusOverlayTimerRef.current = null;
    }
    return () => {
      if (focusOverlayTimerRef.current) {
        clearTimeout(focusOverlayTimerRef.current);
        focusOverlayTimerRef.current = null;
      }
    };
  }, [isFocusMode]);

  useEffect(() => {
    let mounted = true;
    fetchFishAudioEnvStatus().then(({ envKeyConfigured }) => {
      if (mounted) {
        setFishEnvConfigured(envKeyConfigured);
      }
    });
    const unsubscribe = fishAudioService.subscribe(setTtsState);
    const unsubscribeMute = fishAudioService.subscribeMute(setIsAudioMuted);
    const unsubscribeDiagnostics = fishAudioService.subscribeDiagnostics(() => {
      setDrama3DiagnosticsVersion((v) => v + 1);
    });
    const syncFishAudioConfig = () => {
      const updated = loadFishAudioSettings();
      setFishAudioSettings(updated);
      fishAudioService.invalidateCacheForCurrentSettings(
        activeBookRoutingRef.current.id,
        activeBookRoutingRef.current.voiceRouting
      );
      autoPlaybackControllerRef.current?.handleVoiceSettingsChanged();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('novelcraft:fish-audio-settings-updated', syncFishAudioConfig);
      window.addEventListener('storage', syncFishAudioConfig);
    }
    return () => {
      mounted = false;
      unsubscribe();
      unsubscribeMute();
      unsubscribeDiagnostics();
      if (typeof window !== 'undefined') {
        window.removeEventListener('novelcraft:fish-audio-settings-updated', syncFishAudioConfig);
        window.removeEventListener('storage', syncFishAudioConfig);
      }
      autoPlaybackControllerRef.current?.stop();
      fishAudioService.stop();
    };
  }, []);

  // Fixed dialogue box scroll container & interaction guards
  const dialogueScrollRef = useRef<HTMLDivElement | null>(null);
  const savedDialogueScrollTopRef = useRef<number>(0);
  const lastScrollTimeRef = useRef<number>(0);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const [scrollMeta, setScrollMeta] = useState<{ canScroll: boolean; isAtBottom: boolean }>({
    canScroll: false,
    isAtBottom: true,
  });

  // Two-stage visual-novel presentation state (NARRATIVE overlay -> DIALOGUE / CHOOSING)
  const [isNarrativeDismissed, setIsNarrativeDismissed] = useState<boolean>(false);
  const [isNarrativeFadingOut, setIsNarrativeFadingOut] = useState<boolean>(false);
  const narrativeDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activePresentationBeatKeyRef = useRef<string>('');
  const [stageRenderSnapshot, setStageRenderSnapshot] = useState<StageRenderSnapshot | null>(null);
  const [interactionRenderStatus, setInteractionRenderStatus] =
    useState<InteractionRenderStatus>({
      interactionId: null,
      interactionType: null,
      status: 'none',
    });
  const narrativeScrollRef = useRef<HTMLDivElement | null>(null);
  const savedNarrativeScrollTopRef = useRef<number>(0);
  const lastNarrativeScrollTimeRef = useRef<number>(0);
  const narrativePointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const [narrativeScrollMeta, setNarrativeScrollMeta] = useState<{
    canScroll: boolean;
    isAtBottom: boolean;
  }>({
    canScroll: false,
    isAtBottom: true,
  });

  const resetNarrativePresentation = React.useCallback(() => {
    if (narrativeDismissTimerRef.current) {
      clearTimeout(narrativeDismissTimerRef.current);
      narrativeDismissTimerRef.current = null;
    }
    narrativePointerDownRef.current = null;
    setIsNarrativeFadingOut(false);
    setIsNarrativeDismissed(false);
  }, []);

  // User input (isolated inside PlayerActionInputBar so typing never re-renders StoryEngine),
  // independent persistent/temporary AI Direction states & explicit AI generation lifecycle state machine
  const playerActionBarRef = useRef<PlayerActionInputBarHandle | null>(null);
  const playerInputValueRef = useRef<string>('');
  const syncPlayerInputRef = React.useCallback((nextVal: string) => {
    playerInputValueRef.current = nextVal;
  }, []);
  const clearPlayerInput = React.useCallback(() => {
    playerInputValueRef.current = '';
    playerActionBarRef.current?.clear();
  }, []);
  const dictationControllerRef = useRef<VoiceDictationController | null>(null);
  const [dictationSnapshot, setDictationSnapshot] = useState<VoiceDictationSnapshot>(() => {
    const caps = detectVoiceDictationSupport();
    const prefs = loadVoiceDictationPreferences(caps);
    const recognitionMode = !caps.supported
      ? 'unavailable'
      : prefs.preferLocalRecognition && caps.supportsProcessLocally
      ? 'on_device'
      : prefs.preferLocalRecognition && !caps.supportsProcessLocally
      ? 'unavailable'
      : 'browser_standard';
    return {
      state: caps.supported ? 'idle' : 'unsupported',
      recognitionMode,
      language: prefs.language,
      preferLocalRecognition: prefs.preferLocalRecognition,
      capabilities: caps,
      localPackStatus: 'unknown',
      interimTranscript: '',
      finalTranscript: '',
      hasTranscriptInSession: false,
      statusMessage: '',
      errorMessage: caps.supported ? null : caps.browserNote,
      errorCode: caps.supported ? null : 'unsupported',
      canOfferStandardFallback: false,
      privacyExplanation: buildPrivacyExplanation({
        capabilities: caps,
        recognitionMode,
        preferLocalRecognition: prefs.preferLocalRecognition,
      }),
    };
  });

  const isDictating =
    dictationSnapshot.state === 'listening' ||
    dictationSnapshot.state === 'checking_local' ||
    dictationSnapshot.state === 'processing';

  const capturePlayerInputAnchor = React.useCallback(() => {
    if (playerActionBarRef.current) {
      return playerActionBarRef.current.captureAnchor();
    }
    const currentText = playerInputValueRef.current;
    return createTextboxAnchor(currentText, currentText.length, currentText.length);
  }, []);

  const interruptDictationIfActive = React.useCallback(() => {
    if (dictationControllerRef.current?.isActivelyDictating()) {
      dictationControllerRef.current.interruptSafely();
    }
  }, []);

  useEffect(() => {
    const controller = new VoiceDictationController({
      onStateChange: (snapshot) => {
        setDictationSnapshot(snapshot);
      },
      onTranscriptUpdate: (composition) => {
        playerInputValueRef.current = composition.value;
        playerActionBarRef.current?.applyDictationComposition(composition);
      },
    });
    dictationControllerRef.current = controller;
    setDictationSnapshot(controller.getSnapshot());
    return () => {
      controller.destroy();
      if (dictationControllerRef.current === controller) {
        dictationControllerRef.current = null;
      }
    };
  }, []);

  const handleToggleVoiceDictation = React.useCallback(() => {
    const controller = dictationControllerRef.current;
    if (!controller) return;
    const snap = controller.getSnapshot();
    if (snap.state === 'listening' || snap.state === 'checking_local' || snap.state === 'processing') {
      controller.stop();
    } else if (snap.state === 'paused') {
      void controller.resume(capturePlayerInputAnchor());
    } else {
      void controller.start(capturePlayerInputAnchor());
    }
  }, [capturePlayerInputAnchor]);

  const handlePauseVoiceDictation = React.useCallback(() => {
    dictationControllerRef.current?.pause();
  }, []);

  const handleResumeVoiceDictation = React.useCallback(() => {
    void dictationControllerRef.current?.resume(capturePlayerInputAnchor());
  }, [capturePlayerInputAnchor]);

  const handleStopVoiceDictation = React.useCallback(() => {
    dictationControllerRef.current?.stop();
  }, []);

  const handleChangeDictationLanguage = React.useCallback((language: string) => {
    dictationControllerRef.current?.updatePreferences({ language });
  }, []);

  const handleChangeDictationPreferLocal = React.useCallback((preferLocalRecognition: boolean) => {
    dictationControllerRef.current?.updatePreferences({ preferLocalRecognition });
  }, []);

  const handleDismissDictationMessage = React.useCallback(() => {
    dictationControllerRef.current?.clearError();
  }, []);

  const [persistentAiDirection, setPersistentAiDirection] = useState<PersistentAiDirectionState>(
    () => loadPersistentAiDirectionForBook(activeBook)
  );
  const persistentAiDirectionRef = useRef<PersistentAiDirectionState>(persistentAiDirection);
  persistentAiDirectionRef.current = persistentAiDirection;

  const [temporaryAiDirection, setTemporaryAiDirection] = useState<TemporaryAiDirectionState>(
    () => loadTemporaryAiDirectionForBook(activeBook?.id)
  );
  const temporaryAiDirectionRef = useRef<TemporaryAiDirectionState>(temporaryAiDirection);
  temporaryAiDirectionRef.current = temporaryAiDirection;

  const activeBookRef = useRef<BookRecord | null | undefined>(activeBook);
  activeBookRef.current = activeBook;
  const [currentTurnBookId, setCurrentTurnBookId] = useState<string | undefined>(activeBook?.id);
  const latestAuthoritativeLocationRef = useRef<{
    bookId?: string;
    state: BookAuthoritativeLocationState | null;
  }>({
    bookId: activeBook?.id,
    state: activeBook?.authoritativeLocation || null,
  });
  const aiDirectionBookIdRef = useRef<string | undefined>(activeBook?.id);
  const aiDirectionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPersistentBookSaveRef = useRef<BookRecord | null>(null);

  const getCombinedAiDirectionSnapshot = React.useCallback((): AiDirectionConfig => {
    return combineAiDirectionStates(
      persistentAiDirectionRef.current,
      temporaryAiDirectionRef.current
    );
  }, []);
  const [isPromptInspectorOpen, setIsPromptInspectorOpen] = useState(false);
  const [isAiDirectionDrawerOpen, setIsAiDirectionDrawerOpen] = useState(false);
  const [generationPhase, setGenerationPhase] = useState<StoryGenerationPhase>('idle');
  const isGenerating =
    generationPhase === 'generating' ||
    generationPhase === 'parsing' ||
    generationPhase === 'saving';
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generationFailure, setGenerationFailure] = useState<GenerationFailureInfo | null>(null);
  const [lastFailedDiagnostics, setLastFailedDiagnostics] = useState<AiRequestDiagnostics | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState<LiveGenerationTelemetry | null>(null);
  const [elapsedTickerMs, setElapsedTickerMs] = useState<number>(0);
  const [minimalDiagnostic, setMinimalDiagnostic] = useState<MinimalDiagnosticResult | null>(null);
  const [isMinimalDiagnosticRunning, setIsMinimalDiagnosticRunning] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const activeRequestIdRef = useRef<string | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const pendingSubmissionRef = useRef<{
    actionText: string;
    canonicalAction?: CanonicalPlayerAction;
    playerActionId: string;
    bookId?: string;
    locationTransitionTarget?: ExplicitLocationTransitionTarget;
  } | null>(null);
  const committedRequestIdsRef = useRef<Set<string>>(new Set());
  const committedActionIdsRef = useRef<Set<string>>(new Set());
  const lastProtagonistExprRef = useRef<string | null>(null);
  const lastCharacterExprsRef = useRef<Record<string, string>>({});
  const lastExprTurnKeyRef = useRef<string>('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeRequestIdRef.current = null;
      inFlightRef.current = false;
      if (narrativeDismissTimerRef.current) {
        clearTimeout(narrativeDismissTimerRef.current);
        narrativeDismissTimerRef.current = null;
      }
      if (aiDirectionSaveTimerRef.current) {
        clearTimeout(aiDirectionSaveTimerRef.current);
        aiDirectionSaveTimerRef.current = null;
      }
      if (pendingPersistentBookSaveRef.current) {
        const bookToFlush = pendingPersistentBookSaveRef.current;
        pendingPersistentBookSaveRef.current = null;
        const latestField = getPersistedBookAiDirectionField(persistentAiDirectionRef.current);
        const updatedBookRecord: BookRecord = {
          ...bookToFlush,
          aiDirection: latestField,
          updatedAt: Date.now(),
        };
        assetRepository.saveBook(updatedBookRecord).catch((err) => {
          console.warn('Could not flush book AI Direction preference on unmount:', err);
        });
      }
    };
  }, []);

  useEffect(() => {
    if (!isGenerating || !liveTelemetry?.startedAt) {
      setElapsedTickerMs(0);
      return;
    }
    const updateElapsed = () => {
      setElapsedTickerMs(Math.max(0, Date.now() - liveTelemetry.startedAt));
    };
    updateElapsed();
    const timer = setInterval(updateElapsed, 250);
    return () => clearInterval(timer);
  }, [isGenerating, liveTelemetry?.startedAt]);

  // Cancel/ignore any stale in-flight request when switching books or stories
  useEffect(() => {
    activeRequestIdRef.current = null;
    inFlightRef.current = false;
    pendingSubmissionRef.current = null;
    committedRequestIdsRef.current = new Set();
    committedActionIdsRef.current = new Set();
    lastProtagonistExprRef.current = null;
    lastCharacterExprsRef.current = {};
    lastExprTurnKeyRef.current = '';
    setGenerationPhase('idle');
    setGenerationError(null);
    setGenerationFailure(null);
    setLastFailedDiagnostics(null);
    setLiveTelemetry(null);
    setStageRenderSnapshot(null);
    setIsGoToLocationOpen(false);
    resetNarrativePresentation();
  }, [activeBook?.id, activeStory?.id, resetNarrativePresentation]);

  // Reload strictly book-scoped AI Direction states ONLY when switching books (never resets on provider switches or book metadata updates)
  useEffect(() => {
    if (aiDirectionBookIdRef.current !== activeBook?.id) {
      if (aiDirectionSaveTimerRef.current) {
        clearTimeout(aiDirectionSaveTimerRef.current);
        aiDirectionSaveTimerRef.current = null;
      }
      if (pendingPersistentBookSaveRef.current) {
        const previousBook = pendingPersistentBookSaveRef.current;
        pendingPersistentBookSaveRef.current = null;
        const latestField = getPersistedBookAiDirectionField(persistentAiDirectionRef.current);
        assetRepository
          .saveBook({
            ...previousBook,
            aiDirection: latestField,
            updatedAt: Date.now(),
          })
          .catch((err) => {
            console.warn('Could not flush previous book AI Direction preference:', err);
          });
      }
      aiDirectionBookIdRef.current = activeBook?.id;
      const loadedPersistent = loadPersistentAiDirectionForBook(activeBook);
      const loadedTemporary = loadTemporaryAiDirectionForBook(activeBook?.id);
      persistentAiDirectionRef.current = loadedPersistent;
      temporaryAiDirectionRef.current = loadedTemporary;
      setPersistentAiDirection(loadedPersistent);
      setTemporaryAiDirection(loadedTemporary);
    }
  }, [activeBook?.id]);

  // Independent handler for persistent ("Until disabled") AI Direction — never modifies temporary state
  const handlePersistentAiDirectionChange = React.useCallback(
    (nextPersistent: PersistentAiDirectionState) => {
      const normalized = clonePersistentAiDirection({
        ...nextPersistent,
        updatedAt: nextPersistent.updatedAt || Date.now(),
      });
      persistentAiDirectionRef.current = normalized;
      setPersistentAiDirection(normalized);

      const currentBook = activeBookRef.current;
      // Immediately persist to dedicated per-book persistent localStorage key
      savePersistentAiDirectionForBook(currentBook?.id, normalized);

      // Persist ONLY the persistent preference onto BookRecord in IndexedDB without overwriting any story/book data
      if (currentBook) {
        const persistedField = getPersistedBookAiDirectionField(normalized);
        const hadPersistedField = Boolean(currentBook.aiDirection);
        if (persistedField !== undefined || hadPersistedField) {
          if (aiDirectionSaveTimerRef.current) {
            clearTimeout(aiDirectionSaveTimerRef.current);
          }
          const targetBookId = currentBook.id;
          pendingPersistentBookSaveRef.current = currentBook;
          aiDirectionSaveTimerRef.current = setTimeout(() => {
            aiDirectionSaveTimerRef.current = null;
            pendingPersistentBookSaveRef.current = null;
            if (aiDirectionBookIdRef.current !== targetBookId) return;
            const latestBook = activeBookRef.current;
            if (!latestBook || latestBook.id !== targetBookId) return;
            const latestField = getPersistedBookAiDirectionField(persistentAiDirectionRef.current);
            const updatedBookRecord: BookRecord = {
              ...latestBook,
              aiDirection: latestField,
              updatedAt: Date.now(),
            };
            assetRepository
              .saveBook(updatedBookRecord)
              .then(() => {
                if (isMountedRef.current && aiDirectionBookIdRef.current === targetBookId) {
                  onUpdateActiveBook?.(updatedBookRecord);
                }
              })
              .catch((err) => {
                console.warn('Could not persist book AI Direction preference:', err);
              });
          }, 200);
        }
      }
    },
    [onUpdateActiveBook]
  );

  // Independent handler for temporary AI Direction — never touches persistent state or storage
  const handleTemporaryAiDirectionChange = React.useCallback(
    (nextTemporary: TemporaryAiDirectionState) => {
      const normalized = cloneTemporaryAiDirection({
        ...nextTemporary,
        updatedAt: nextTemporary.updatedAt || Date.now(),
      });
      temporaryAiDirectionRef.current = normalized;
      setTemporaryAiDirection(normalized);

      // Persist ONLY to dedicated per-book temporary sessionStorage key (never localStorage / BookRecord)
      saveTemporaryAiDirectionForBook(activeBookRef.current?.id, normalized);
    },
    []
  );

  // Live deterministic 3-layer AI Direction assembly preview — computed ONLY when
  // Prompt Inspector or AI Direction drawer is actually open (zero work during normal typing!)
  const liveAiDirectionReport = React.useMemo(() => {
    if (!isPromptInspectorOpen && !isAiDirectionDrawerOpen) {
      return undefined;
    }
    return assembleAiDirectionsForTurn({
      config: combineAiDirectionStates(persistentAiDirection, temporaryAiDirection),
      sceneContext: {
        currentScene: {
          name: currentTurn.locationName || currentTurn.backgroundId || 'Scene',
          backgroundId: currentTurn.backgroundId || 'default',
          characters: currentTurn.characters || [],
        },
        characters,
        locationName: currentTurn.locationName || currentTurn.backgroundId,
        playerAction: playerInputValueRef.current,
        recentHistory: [
          ...history.slice(-3).map((h) => ({
            speaker: h.speaker,
            dialogue: h.dialogue,
            narration: h.narration,
          })),
          {
            speaker: currentTurn.speaker,
            dialogue: currentTurn.dialogue,
            narration: currentTurn.narration,
          },
        ],
      },
    });
  }, [
    isPromptInspectorOpen,
    isAiDirectionDrawerOpen,
    persistentAiDirection,
    temporaryAiDirection,
    currentTurn.characters,
    currentTurn.locationName,
    currentTurn.backgroundId,
    currentTurn.speaker,
    currentTurn.narration,
    currentTurn.dialogue,
    characters,
    history,
  ]);

  // Live deterministic Canon Facts assembly preview — computed ONLY when Prompt Inspector is open
  // so typing in any textbox NEVER runs Canon retrieval, Story Bible scanning, or conflict checks.
  const liveCanonFactsReport = React.useMemo(() => {
    if (!isPromptInspectorOpen) {
      return null;
    }
    const injectBible = shouldInjectStoryBibleIntoPrompt(activeBook, activeStory);
    const activeBibleText = injectBible ? getUsableStoryBibleText(activeStory) : '';
    const gameBibleText =
      activeStory?.gameBibleText ||
      activeStory?.originalGameBibleText ||
      activeBook?.gameBibleText ||
      '';
    const combinedSummary = [activeStory?.editableSummary, activeStory?.rollingSummary]
      .filter(Boolean)
      .join('\n\n');
    const result = retrieveRelevantCanonForPrompt({
      collection: activeCanonInfo.collection,
      bookConfig: activeCanonInfo.config,
      currentScene: {
        id: currentTurn.sceneId || 'runtime_scene',
        name: currentTurn.locationName || currentTurn.backgroundId || 'Scene',
        backgroundId: currentTurn.backgroundId || 'default',
        characters: (currentTurn.characters || []).map((c) => {
          const matched = characters.find((ch) => ch.id === c.characterId);
          return {
            ...c,
            characterName: c.characterName || matched?.name || c.characterId,
          };
        }),
        lighting: currentTurn.lighting || 'day',
        createdAt: 0,
        updatedAt: 0,
      },
      playerAction: playerInputValueRef.current,
      history: [
        ...history.slice(-8),
        {
          speaker: currentTurn.speaker,
          dialogue: currentTurn.dialogue,
          narration: currentTurn.narration,
        },
      ],
      storyBibleText: activeBibleText || undefined,
      gameBibleText: gameBibleText || undefined,
      storyMemory: activeStory?.storyMemory || null,
      bookCanonRules: activeStory?.extractedContinuityRules,
      characterProfiles: activeStory?.extractedCharacterProfiles,
      storySoFarSummary: combinedSummary || undefined,
      bookId: activeBook?.id || activeStory?.id,
    });
    return result.canonFactsReport;
  }, [
    isPromptInspectorOpen,
    activeBook,
    activeStory,
    activeCanonInfo,
    currentTurn.sceneId,
    currentTurn.locationName,
    currentTurn.backgroundId,
    currentTurn.characters,
    currentTurn.lighting,
    currentTurn.speaker,
    currentTurn.dialogue,
    currentTurn.narration,
    characters,
    history,
  ]);

  // Active scene beat segment — strictly separated into authoritative progression vs. read-only history viewing
  const activeSegment =
    currentTurn.segments && currentTurn.segments[currentSegmentIndex]
      ? currentTurn.segments[currentSegmentIndex]
      : null;

  const navigableBeatList = React.useMemo(
    () =>
      buildNavigableBeatList({
        activeStory,
        currentTurn,
        turnKey: turnAudioKey,
        authoritativeSegmentIndex: currentSegmentIndex,
        maxHistoryBeats: 20,
      }),
    [activeStory, currentTurn, turnAudioKey, currentSegmentIndex]
  );

  const beatNavState = React.useMemo(
    () =>
      resolveBeatNavigationViewState({
        beats: navigableBeatList.beats,
        authoritativeBeatId: navigableBeatList.authoritativeBeatId,
        latestBeatId: navigableBeatList.latestBeatId,
        viewingBeatId,
      }),
    [navigableBeatList, viewingBeatId]
  );

  const isViewingHistoricalBeat = beatNavState.isViewingHistoricalBeat;
  const viewedHistoricalBeat = isViewingHistoricalBeat ? beatNavState.activeBeat : null;

  activePresentationBeatKeyRef.current = viewedHistoricalBeat
    ? `hist_${viewedHistoricalBeat.id}`
    : `${turnAudioKey}_${currentSegmentIndex}`;

  const {
    effectiveNarration,
    effectiveDialogue,
    effectiveSpeaker,
    hasSpokenDialogue,
    spokenTtsPreview,
    narrativeTtsPreview,
  } = React.useMemo(() => {
    const rawSpeaker = viewedHistoricalBeat
      ? viewedHistoricalBeat.speaker || ''
      : (activeSegment ? activeSegment.speaker : currentTurn.speaker) || '';
    const rawDialogue = viewedHistoricalBeat
      ? viewedHistoricalBeat.dialogue
      : activeSegment
      ? activeSegment.text
      : currentTurn.dialogue;
    const cleanedDialogue = rawDialogue ? DeepSeekParser.cleanProse(rawDialogue).trim() : '';
    const rawNarration = viewedHistoricalBeat
      ? viewedHistoricalBeat.narration
      : activeSegment
      ? activeSegment.narration
      : currentTurn.narration;
    const cleanedNarration = rawNarration ? DeepSeekParser.cleanProse(rawNarration).trim() : '';
    const deduped = DeepSeekParser.deduplicateNarrativeAndDialogue(
      cleanedNarration,
      cleanedDialogue
    );
    const effNarration = deduped.narration || '';
    const effDialogue = deduped.dialogue || '';
    const effSpeaker = effDialogue ? rawSpeaker : '';
    const hasSpoken = Boolean(effDialogue.length > 0);
    return {
      effectiveNarration: effNarration,
      effectiveDialogue: effDialogue,
      effectiveSpeaker: effSpeaker,
      hasSpokenDialogue: hasSpoken,
      spokenTtsPreview: hasSpoken ? stripStageDirectionsForTts(effDialogue) : '',
      narrativeTtsPreview: effNarration ? stripMarkdownForNarrationTts(effNarration) : '',
    };
  }, [
    viewedHistoricalBeat,
    activeSegment,
    currentTurn.speaker,
    currentTurn.dialogue,
    currentTurn.narration,
  ]);
  const activeAudioMessageId = viewedHistoricalBeat
    ? `hist_${viewedHistoricalBeat.id}`
    : `${turnAudioKey}_${activeSegment?.id || `seg_${currentSegmentIndex}`}`;
  const activeNarrativeAudioId = `${activeAudioMessageId}__narr`;
  const isLastSegment =
    !currentTurn.segments || currentSegmentIndex >= currentTurn.segments.length - 1;
  const isInteractiveLatestBeat = !isViewingHistoricalBeat && isLastSegment;
  const hasChoicesForStage = Boolean(
    isInteractiveLatestBeat && currentTurn.choices && currentTurn.choices.length > 0
  );
  const presentationStage: StoryPresentationStage = resolveStoryPresentationStage({
    isGenerating,
    hasNarrative: Boolean(effectiveNarration.length > 0),
    isNarrativeDismissed,
    hasChoices: hasChoicesForStage,
  });
  const isNarrativeStage = presentationStage === 'NARRATIVE';
  const isConversationStage =
    presentationStage === 'DIALOGUE' || presentationStage === 'CHOOSING';

  // Single book-scoped authoritative physical location shared identically by Normal Play and Focus Mode.
  // Never pass a stale currentTurn belonging to a different book during book switches.
  const authoritativeLocation = React.useMemo(
    () =>
      resolveAuthoritativeLocationForBook({
        activeBook,
        activeStory,
        currentTurn: currentTurnBookId === activeBook?.id ? currentTurn : null,
        currentScene: null,
        backgrounds,
        savedScenes,
      }),
    [activeBook, activeStory, currentTurn, currentTurnBookId, backgrounds, savedScenes]
  );

  // Keep synchronous ref updated for in-flight async AI reconciliation & strict book isolation
  useEffect(() => {
    const activeId = activeBook?.id;
    const prevRef = latestAuthoritativeLocationRef.current;
    if (prevRef.bookId !== activeId) {
      latestAuthoritativeLocationRef.current = {
        bookId: activeId,
        state: authoritativeLocation,
      };
      return;
    }
    const prevVer = prevRef.state?.version ?? -1;
    const nextVer = authoritativeLocation?.version ?? -1;
    if (!prevRef.state || nextVer >= prevVer) {
      latestAuthoritativeLocationRef.current = {
        bookId: activeId,
        state: authoritativeLocation,
      };
    }
  }, [activeBook?.id, authoritativeLocation]);

  // Synchronize active scene/location per segment beat (keeping NARRATIVE and DIALOGUE stages in lockstep)
  const activeSegmentScene = React.useMemo(
    () =>
      resolveActiveSegmentSceneState({
        turn: currentTurn,
        activeSegment,
        segmentIndex: currentSegmentIndex,
        backgrounds,
        savedScenes,
        activeBook,
        authoritativeLocation,
      }),
    [
      currentTurn,
      activeSegment,
      currentSegmentIndex,
      backgrounds,
      savedScenes,
      activeBook,
      authoritativeLocation,
    ]
  );

  // Only pass explicitSceneId when its backgroundId does not conflict with the transitioned location
  const effectiveExplicitSceneId = React.useMemo(() => {
    if (activeSegmentScene.sceneId) return activeSegmentScene.sceneId;
    const turnExplicitId = currentTurn.sceneId || activeStory?.continuationPoint?.sceneId;
    if (!turnExplicitId) return undefined;
    const matchedById = savedScenes.find(
      (s) => s.id === turnExplicitId || s.sourceSceneId === turnExplicitId
    );
    if (
      matchedById &&
      activeSegmentScene.backgroundId &&
      !isGenericLocationPlaceholder(activeSegmentScene.backgroundId) &&
      !areLocationsEquivalent(matchedById.backgroundId, activeSegmentScene.backgroundId)
    ) {
      return undefined;
    }
    return turnExplicitId;
  }, [
    activeSegmentScene.sceneId,
    activeSegmentScene.backgroundId,
    currentTurn.sceneId,
    activeStory?.continuationPoint?.sceneId,
    savedScenes,
  ]);

  // Resolve single authoritative SceneConfig from book-scoped savedScenes
  const authoritativeScene = React.useMemo(
    () =>
      findAuthoritativeSceneForPlay(savedScenes, activeBook, {
        explicitSceneId: effectiveExplicitSceneId,
        backgroundId: activeSegmentScene.backgroundId,
        locationName: activeSegmentScene.locationName,
      }),
    [
      savedScenes,
      activeBook,
      effectiveExplicitSceneId,
      activeSegmentScene.backgroundId,
      activeSegmentScene.locationName,
    ]
  );

  // Active background object lookup (read-only historical snapshot takes visual priority when inspecting past beats;
  // NEVER mutates authoritativeLocation or activeBook)
  const effectiveBackgroundId =
    (viewedHistoricalBeat?.backgroundId || undefined) ||
    activeSegmentScene.backgroundId ||
    authoritativeScene?.backgroundId ||
    currentTurn.backgroundId;
  const effectiveLocationName =
    (viewedHistoricalBeat?.locationName || undefined) ||
    activeSegmentScene.locationName ||
    (authoritativeScene?.name && authoritativeScene.name !== 'Runtime Scene'
      ? authoritativeScene.name
      : undefined) ||
    currentTurn.locationName;
  const effectiveLocationDescription =
    (viewedHistoricalBeat?.locationDescription || undefined) ||
    activeSegmentScene.locationDescription ||
    currentTurn.locationDescription;

  const currentBackground = React.useMemo(
    () => resolveBackgroundAsset(effectiveBackgroundId, effectiveLocationName, backgrounds),
    [effectiveBackgroundId, effectiveLocationName, backgrounds]
  );

  const turnForAssetDetection = React.useMemo(
    () => ({
      ...currentTurn,
      backgroundId: effectiveBackgroundId,
      locationName: effectiveLocationName,
      locationDescription: effectiveLocationDescription,
    }),
    [currentTurn, effectiveBackgroundId, effectiveLocationName, effectiveLocationDescription]
  );

  // Detect missing scene/characters for current turn/segment and merge with persisted pending registry
  const missingForCurrentTurn = React.useMemo(
    () => detectMissingAssetsForTurn(turnForAssetDetection, backgrounds, characters, activeBook, activeStory),
    [turnForAssetDetection, backgrounds, characters, activeBook, activeStory]
  );

  const storedPendingRegistry: PendingAssetsRegistry = React.useMemo(
    () =>
      localPendingRegistryOverride ||
      activeBook?.pendingAssets ||
      activeStory?.pendingAssets || {
        scenes: [],
        characters: [],
      },
    [localPendingRegistryOverride, activeBook?.pendingAssets, activeStory?.pendingAssets]
  );

  const effectivePendingRegistry = React.useMemo(
    () =>
      syncPendingAssetsRegistry(
        storedPendingRegistry,
        missingForCurrentTurn,
        backgrounds,
        characters
      ),
    [storedPendingRegistry, missingForCurrentTurn, backgrounds, characters]
  );

  const pendingCounts = React.useMemo(
    () => countPendingAssets(effectivePendingRegistry),
    [effectivePendingRegistry]
  );

  const unskippedMissingScene = React.useMemo(() => {
    if (!missingForCurrentTurn.missingScene) return null;
    if (
      isSceneDismissedInPending(
        effectivePendingRegistry,
        missingForCurrentTurn.missingScene.id,
        missingForCurrentTurn.missingScene.name
      )
    ) {
      return null;
    }
    const match = effectivePendingRegistry.scenes.find((s) =>
      matchesPendingEntry(
        s,
        missingForCurrentTurn.missingScene!.id,
        missingForCurrentTurn.missingScene!.name
      )
    );
    return match?.skipped ? null : (match || missingForCurrentTurn.missingScene);
  }, [missingForCurrentTurn.missingScene, effectivePendingRegistry]);

  const unskippedMissingCharacters = React.useMemo(() => {
    return missingForCurrentTurn.missingCharacters.filter((mc) => {
      if (isCharacterDismissedInPending(effectivePendingRegistry, mc.id, mc.name)) {
        return false;
      }
      const match = effectivePendingRegistry.characters.find((c) =>
        matchesPendingEntry(c, mc.id, mc.name)
      );
      return !match?.skipped;
    });
  }, [missingForCurrentTurn.missingCharacters, effectivePendingRegistry]);

  const [dismissedAgeSuggestionKeys, setDismissedAgeSuggestionKeys] = useState<Record<string, boolean>>({});

  // Detect characters in scene or active book whose age increased without an initialized appearance (or ambiguous shared age)
  const pendingAgedCharacters = React.useMemo(() => {
    const stagedIds = new Set<string>();
    const list: CharacterAsset[] = [];
    for (const pl of currentTurn.characters || []) {
      const matched = resolveCharacterAsset(pl.characterId, pl.characterName, characters);
      if (
        matched &&
        hasPendingAgeAppearanceNotification(matched, activeBook, allBooks) &&
        !stagedIds.has(matched.id)
      ) {
        stagedIds.add(matched.id);
        list.push(matched);
      }
    }
    for (const c of characters) {
      if (hasPendingAgeAppearanceNotification(c, activeBook, allBooks) && !stagedIds.has(c.id)) {
        stagedIds.add(c.id);
        list.push(c);
      }
    }
    return list;
  }, [currentTurn.characters, characters, activeBook, allBooks]);

  // Optional non-destructive local heuristic spotting age mentions in story prose or Story Bible
  const optionalAgeSuggestions = React.useMemo(() => {
    if (!activeBook) return [];
    const recentStoryText = [currentTurn.narration, currentTurn.dialogue].filter(Boolean).join(' ');
    const storyBibleText = activeStory?.originalStoryBibleText;
    const seen = new Set<string>();
    const out: Array<{ char: CharacterAsset; suggestedAge: number; reason: string; key: string }> = [];

    for (const pl of currentTurn.characters || []) {
      const matched = resolveCharacterAsset(pl.characterId, pl.characterName, characters);
      if (!matched || seen.has(matched.id)) continue;
      seen.add(matched.id);
      const bookState = getBookCharacterAgeState(activeBook, matched, allBooks);
      if (bookState.ageStatus === 'ambiguous_review') continue;
      const suggestion = detectPotentialAgeSuggestionForBook(matched, bookState, {
        storyBibleText,
        recentStoryText,
      });
      if (!suggestion) continue;
      const key = `${activeBook.id}_${matched.id}_${suggestion.suggestedAge}`;
      if (dismissedAgeSuggestionKeys[key]) continue;
      out.push({ char: matched, suggestedAge: suggestion.suggestedAge, reason: suggestion.reason, key });
    }
    return out;
  }, [
    activeBook,
    allBooks,
    characters,
    currentTurn.characters,
    currentTurn.narration,
    currentTurn.dialogue,
    activeStory?.originalStoryBibleText,
    dismissedAgeSuggestionKeys,
  ]);

  // Detect whether active story contains raw serialized DeepSeek JSON
  const isHistoryPolluted = Boolean(
    activeStory &&
      (DeepSeekParser.isSerializedDeepSeekJson(activeStory.continuationPoint.lastDialogue) ||
        (activeStory.parsedMessages || []).some((m) => DeepSeekParser.isSerializedDeepSeekJson(m.content)) ||
        DeepSeekParser.isSerializedDeepSeekJson(activeStory.editableSummary))
  );

  // Stable refs to prevent cascading re-render loops
  const repairedIdsRef = useRef<Set<string>>(new Set());
  const lastSyncedStoryRef = useRef<string>('');
  const lastSyncedBookIdRef = useRef<string | undefined>(undefined);
  const lastSyncedStoryIdRef = useRef<string | undefined>(undefined);
  const lastSyncedTurnContentSigRef = useRef<string>('');
  const lastHandledPlayTriggerRef = useRef<number>(playSceneTrigger);

  const markStorySynced = React.useCallback(
    (bookId: string | null | undefined, story: ImportedStoryRecord | null | undefined) => {
      if (!story) {
        lastSyncedStoryRef.current = '';
        lastSyncedBookIdRef.current = undefined;
        lastSyncedStoryIdRef.current = undefined;
        lastSyncedTurnContentSigRef.current = '';
        return;
      }
      lastSyncedStoryRef.current = buildStorySyncKey(bookId, story.id, story.updatedAt);
      lastSyncedBookIdRef.current = bookId || undefined;
      lastSyncedStoryIdRef.current = story.id;
      lastSyncedTurnContentSigRef.current = buildStoryTurnContentSignature(story);
    },
    []
  );

  // Explicit "Play in Story Mode" trigger from SceneEditor always applies that exact scene
  useEffect(() => {
    if (!initialScene || !playSceneTrigger || playSceneTrigger === lastHandledPlayTriggerRef.current) {
      return;
    }
    lastHandledPlayTriggerRef.current = playSceneTrigger;
    fishAudioService.stop();
    lastPlayedTtsToneRef.current = null;
    lastAutoPlayedNarrativeKeyRef.current = null;
    setTurnAudioKey(`scene_${initialScene.id}_${playSceneTrigger}`);
    resetNarrativePresentation();
    setCurrentTurn((prev) => ({
      ...prev,
      sceneId: initialScene.id,
      backgroundId: initialScene.backgroundId,
      lighting: initialScene.lighting,
      characters: (initialScene.characters || []).map((c) => ({ ...c })),
      speaker: initialScene.dialogue?.speaker || prev.speaker || 'Narrator',
      dialogue: initialScene.dialogue?.text
        ? DeepSeekParser.cleanProse(initialScene.dialogue.text)
        : prev.dialogue,
      narration: initialScene.dialogue?.narration || prev.narration,
    }));
    setCurrentSegmentIndex(0);
    setViewingBeatId(null);
  }, [initialScene, playSceneTrigger, resetNarrativePresentation]);

  // Sync when active imported story or active book changes and auto-migrate if polluted
  useEffect(() => {
    if (!activeStory) {
      markStorySynced(undefined, null);
      committedRequestIdsRef.current = new Set();
      committedActionIdsRef.current = new Set();
      setHistory([]);
      if (activeBook && currentTurnBookId !== activeBook.id) {
        const bookAuth = activeBook.authoritativeLocation || null;
        latestAuthoritativeLocationRef.current = {
          bookId: activeBook.id,
          state: bookAuth,
        };
        setCurrentTurnBookId(activeBook.id);
        setCurrentTurn({
          sceneId: bookAuth?.sceneId,
          backgroundId: bookAuth?.backgroundId || bookAuth?.locationId || activeBook.backgroundIds?.[0] || '',
          locationName: bookAuth?.physicalLocationName || bookAuth?.locationName,
          locationDescription: bookAuth?.locationDescription,
          authoritativeLocation: bookAuth || undefined,
          characters: [],
          speaker: '',
          dialogue: '',
          narration: 'Ready to continue your story.',
          choices: [
            { id: 'c1', text: 'Begin the next scene', promptHint: 'Continue the story naturally' },
            { id: 'c2', text: 'Look around the surroundings', promptHint: 'Observe the current location' },
          ],
        });
        setCurrentSegmentIndex(0);
        setViewingBeatId(null);
      }
      return;
    }

    const storySyncKey = buildStorySyncKey(activeBook?.id, activeStory.id, activeStory.updatedAt);
    const nextTurnContentSig = buildStoryTurnContentSignature(activeStory);
    const shouldResetBeat = shouldResetStoryBeatOnSync({
      previousSyncKey: lastSyncedStoryRef.current,
      nextSyncKey: storySyncKey,
      previousBookId: lastSyncedBookIdRef.current,
      nextBookId: activeBook?.id,
      previousStoryId: lastSyncedStoryIdRef.current,
      nextStoryId: activeStory.id,
      previousTurnSignature: lastSyncedTurnContentSigRef.current,
      nextTurnSignature: nextTurnContentSig,
      isHistoryPolluted,
      alreadyRepairedStory: repairedIdsRef.current.has(activeStory.id),
    });

    if (!shouldResetBeat) {
      // Metadata-only refresh (e.g. Asset Manager refresh, Story Memory / Planned Event update):
      // update sync markers without interrupting the active beat, scroll position, or audio.
      markStorySynced(activeBook?.id, activeStory);
      return;
    }

    let effectiveStory = activeStory;
    if (isHistoryPolluted && !repairedIdsRef.current.has(activeStory.id)) {
      repairedIdsRef.current.add(activeStory.id);
      const { repairedStory, wasRepaired } = DeepSeekParser.sanitizeStoryRecord(activeStory);
      if (wasRepaired) {
        effectiveStory = repairedStory;
        // Persist clean story to IndexedDB silently without triggering full app reload loop
        assetRepository.saveImportedStory(repairedStory).catch((e) => {
          console.warn('Could not auto-save repaired story:', e);
        });
        onUpdateActiveStory?.(repairedStory);
      }
    }

    markStorySynced(activeBook?.id, effectiveStory);

    // Seed runtime idempotency sets from persisted story so retries/reloads never double-commit
    committedRequestIdsRef.current = new Set([
      ...(effectiveStory.committedRequestIds || []),
      ...(effectiveStory.continuationPoint?.lastRequestId
        ? [effectiveStory.continuationPoint.lastRequestId]
        : []),
    ]);
    committedActionIdsRef.current = new Set([
      ...(effectiveStory.committedPlayerActionIds || []),
      ...(effectiveStory.continuationPoint?.lastPlayerActionId
        ? [effectiveStory.continuationPoint.lastPlayerActionId]
        : []),
    ]);

    const restored = restoreTurnStateFromStory(effectiveStory, backgrounds, activeBook);

    fishAudioService.stop();
    lastPlayedTtsToneRef.current = null;
    lastAutoPlayedNarrativeKeyRef.current = null;
    setTurnAudioKey(`story_${effectiveStory.id}_${effectiveStory.updatedAt}`);
    resetNarrativePresentation();
    latestAuthoritativeLocationRef.current = {
      bookId: activeBook?.id,
      state:
        restored.turn.authoritativeLocation ||
        activeBook?.authoritativeLocation ||
        effectiveStory.continuationPoint?.authoritativeLocation ||
        null,
    };
    setCurrentTurnBookId(activeBook?.id);
    setCurrentTurn(restored.turn);
    setCurrentSegmentIndex(0);
    setViewingBeatId(null);
    // CRITICAL: Always update history (including resetting to [] on a new/empty book) so no prior book context leaks
    setHistory(restored.history);
  }, [activeBook?.id, activeStory?.id, activeStory?.updatedAt, isHistoryPolluted, resetNarrativePresentation, markStorySynced]);

  const interactionOverrideScopeBookId = activeBook?.id || 'sandbox_book';
  const interactionOverrideScopeStoryId = activeStory?.id || 'default_story';

  const [manualInteractionOverride, setManualInteractionOverride] =
    useState<ManualInteractionOverrideState | null>(() =>
      loadManualInteractionOverride(
        interactionOverrideScopeBookId,
        interactionOverrideScopeStoryId
      )
    );
  const [redetectOverrideState, setRedetectOverrideState] =
    useState<RedetectOverrideState | null>(null);
  const [latestRedetectDecision, setLatestRedetectDecision] =
    useState<TurnInteractionDecisionRecord | null>(null);
  const [redetectFeedback, setRedetectFeedback] = useState<InteractionRedetectFeedback>({
    status: 'idle',
  });
  const interactionOverrideRevisionRef = useRef<number>(1);
  const redetectAbortRef = useRef<AbortController | null>(null);

  // Sync persisted manual interaction override whenever the active book or story switches
  useEffect(() => {
    redetectAbortRef.current?.abort();
    redetectAbortRef.current = null;
    interactionOverrideRevisionRef.current += 1;
    const loaded = loadManualInteractionOverride(
      interactionOverrideScopeBookId,
      interactionOverrideScopeStoryId
    );
    setManualInteractionOverride(loaded);
    setRedetectOverrideState(null);
    setLatestRedetectDecision(null);
    setRedetectFeedback({ status: 'idle' });
  }, [interactionOverrideScopeBookId, interactionOverrideScopeStoryId]);

  useEffect(() => {
    return () => {
      redetectAbortRef.current?.abort();
    };
  }, []);

  const bookAvailableInteractions = React.useMemo(
    () => filterInteractionsForBook(interactions, activeBook, { enabledOnly: true }),
    [interactions, activeBook]
  );

  const protagonistAssetForControl = React.useMemo(
    () => identifyProtagonistCharacter(characters, effectivePlayerCharacterProfile, activeBook),
    [characters, effectivePlayerCharacterProfile, activeBook]
  );

  const autoActiveSegmentInteraction = React.useMemo(
    () =>
      resolveActiveSegmentInteractionState({
        turn: currentTurn,
        activeSegment,
        segmentIndex: currentSegmentIndex,
      }),
    [currentTurn, activeSegment, currentSegmentIndex]
  );

  const autoInteractionDecision = React.useMemo(
    () =>
      activeSegment?.interactionDecision ||
      currentTurn.interactionDecision ||
      currentTurn.diagnostics?.interactionDecision ||
      null,
    [
      activeSegment?.interactionDecision,
      currentTurn.interactionDecision,
      currentTurn.diagnostics?.interactionDecision,
    ]
  );

  const authoritativeLocationNameForInteraction =
    authoritativeLocation?.physicalLocationName || effectiveLocationName;
  const authoritativeBackgroundIdForInteraction =
    authoritativeLocation?.backgroundId || effectiveBackgroundId;

  // Abort any in-flight "Detect Again" request and advance the revision token whenever
  // the active turn, segment, or authoritative physical location changes so a slow async
  // AI response from an earlier scene can never overwrite the current scene.
  useEffect(() => {
    if (redetectAbortRef.current) {
      redetectAbortRef.current.abort();
      redetectAbortRef.current = null;
    }
    interactionOverrideRevisionRef.current += 1;
    setRedetectFeedback((prev) => (prev.status === 'idle' ? prev : { status: 'idle' }));
  }, [
    turnAudioKey,
    currentSegmentIndex,
    authoritativeBackgroundIdForInteraction,
    authoritativeLocationNameForInteraction,
  ]);

  const resolvedInteractionState = React.useMemo(
    () =>
      resolveEffectiveInteractionWithOverride({
        override: manualInteractionOverride,
        autoActiveInteraction: autoActiveSegmentInteraction,
        autoDecision: autoInteractionDecision,
        redetectState: redetectOverrideState,
        allInteractions: interactions,
        currentBookId: interactionOverrideScopeBookId,
        currentStoryId: interactionOverrideScopeStoryId,
        currentTurnId: turnAudioKey,
        currentSegmentIndex,
        currentSceneId: currentTurn.sceneId || authoritativeScene?.id,
        currentSceneName: authoritativeScene?.name,
        currentBackgroundId: authoritativeBackgroundIdForInteraction,
        currentLocationName: authoritativeLocationNameForInteraction,
        currentNarration: activeSegment?.narration || currentTurn.narration || '',
        sceneTransition: Boolean(
          activeSegment?.sceneUpdate?.transition || currentTurn.sceneUpdate?.transition
        ),
        sceneTransitionReason:
          activeSegment?.sceneUpdate?.reason || currentTurn.sceneUpdate?.reason || null,
        manualLocationOverride: Boolean(
          authoritativeLocation?.overrideActive ?? currentTurn.manualLocationOverride
        ),
      }),
    [
      manualInteractionOverride,
      autoActiveSegmentInteraction,
      autoInteractionDecision,
      redetectOverrideState,
      interactions,
      interactionOverrideScopeBookId,
      interactionOverrideScopeStoryId,
      turnAudioKey,
      currentSegmentIndex,
      currentTurn.sceneId,
      currentTurn.narration,
      currentTurn.sceneUpdate?.transition,
      currentTurn.sceneUpdate?.reason,
      currentTurn.manualLocationOverride,
      authoritativeLocation?.overrideActive,
      authoritativeScene?.id,
      authoritativeScene?.name,
      authoritativeBackgroundIdForInteraction,
      authoritativeLocationNameForInteraction,
      activeSegment?.narration,
      activeSegment?.sceneUpdate?.transition,
      activeSegment?.sceneUpdate?.reason,
    ]
  );

  // Shared Scene Location display metadata (used by Scene interface in both Normal Play & Full Screen Play)
  const sceneLocationDisplayMeta = React.useMemo(() => {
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
    const unmatchedDestinationName =
      authoritativeLocation?.unmatchedDestination?.locationName || null;
    const pendingConfirmationDestinationName =
      !unmatchedDestinationName
        ? authoritativeLocation?.pendingConfirmation?.locationName || null
        : null;
    const pendingJourneyDestinationName =
      !unmatchedDestinationName && !pendingConfirmationDestinationName
        ? authoritativeLocation?.pendingJourney?.destinationName || null
        : null;
    const locationVariantLabel = authoritativeLocation?.visualVariant || undefined;
    return {
      resolvedLocationLabel,
      locationVariantLabel,
      isManualLocationOverride,
      isMissingLocationBackground,
      unmatchedDestinationName,
      pendingConfirmationDestinationName,
      pendingJourneyDestinationName,
    };
  }, [
    authoritativeLocation,
    effectiveLocationName,
    currentBackground,
    effectiveBackgroundId,
    currentTurn.manualLocationOverride,
  ]);

  // Cleanly release & unpersist any manual override that was invalidated by a genuine scene change
  useEffect(() => {
    if (!resolvedInteractionState.releasedOverride) return;
    clearManualInteractionOverride(
      interactionOverrideScopeBookId,
      interactionOverrideScopeStoryId
    );
    setManualInteractionOverride(null);
  }, [
    resolvedInteractionState.releasedOverride,
    interactionOverrideScopeBookId,
    interactionOverrideScopeStoryId,
  ]);

  const activeSegmentInteraction = resolvedInteractionState.activeInteraction;
  const activeInteractionDecision = React.useMemo(() => {
    if (resolvedInteractionState.decision) return resolvedInteractionState.decision;
    if (latestRedetectDecision) return latestRedetectDecision;
    return null;
  }, [resolvedInteractionState.decision, latestRedetectDecision]);

  const captureCurrentSceneSnapshotForOverride = React.useCallback((): InteractionPreviousSceneSnapshot => {
    if (manualInteractionOverride?.previousSceneState) {
      return manualInteractionOverride.previousSceneState;
    }
    if (autoActiveSegmentInteraction?.previousSceneState) {
      return autoActiveSegmentInteraction.previousSceneState;
    }
    return {
      sceneId: currentTurn.sceneId || authoritativeScene?.id,
      backgroundId: effectiveBackgroundId,
      locationName: effectiveLocationName,
      locationDescription: effectiveLocationDescription,
      lighting: currentTurn.lighting || authoritativeScene?.lighting,
      characters: (currentTurn.characters || []).map((c) => ({ ...c })),
    };
  }, [
    manualInteractionOverride?.previousSceneState,
    autoActiveSegmentInteraction?.previousSceneState,
    currentTurn.sceneId,
    currentTurn.lighting,
    currentTurn.characters,
    authoritativeScene?.id,
    authoritativeScene?.lighting,
    effectiveBackgroundId,
    effectiveLocationName,
    effectiveLocationDescription,
  ]);

  const handleSelectManualInteractionAsset = React.useCallback(
    (interaction: InteractionAsset) => {
      redetectAbortRef.current?.abort();
      redetectAbortRef.current = null;
      const nextRevision = interactionOverrideRevisionRef.current + 1;
      interactionOverrideRevisionRef.current = nextRevision;

      const nextOverride = createManualAssetOverride({
        bookId: interactionOverrideScopeBookId,
        storyId: interactionOverrideScopeStoryId,
        interaction,
        sceneId: currentTurn.sceneId || authoritativeScene?.id,
        backgroundId: effectiveBackgroundId,
        locationName: effectiveLocationName,
        previousSceneState: captureCurrentSceneSnapshotForOverride(),
        revision: nextRevision,
      });

      saveManualInteractionOverride(nextOverride);
      setManualInteractionOverride(nextOverride);
      setRedetectOverrideState(null);
      setLatestRedetectDecision(null);
      setRedetectFeedback({ status: 'idle' });
    },
    [
      interactionOverrideScopeBookId,
      interactionOverrideScopeStoryId,
      currentTurn.sceneId,
      authoritativeScene?.id,
      effectiveBackgroundId,
      effectiveLocationName,
      captureCurrentSceneSnapshotForOverride,
    ]
  );

  const handleSelectNoInteractionAsset = React.useCallback(() => {
    redetectAbortRef.current?.abort();
    redetectAbortRef.current = null;
    const nextRevision = interactionOverrideRevisionRef.current + 1;
    interactionOverrideRevisionRef.current = nextRevision;

    const nextOverride = createManualSuppressionOverride({
      bookId: interactionOverrideScopeBookId,
      storyId: interactionOverrideScopeStoryId,
      sceneId: currentTurn.sceneId || authoritativeScene?.id,
      backgroundId: effectiveBackgroundId,
      locationName: effectiveLocationName,
      previousSceneState: captureCurrentSceneSnapshotForOverride(),
      revision: nextRevision,
    });

    saveManualInteractionOverride(nextOverride);
    setManualInteractionOverride(nextOverride);
    setRedetectOverrideState(null);
    setLatestRedetectDecision(null);
    setRedetectFeedback({ status: 'idle' });
  }, [
    interactionOverrideScopeBookId,
    interactionOverrideScopeStoryId,
    currentTurn.sceneId,
    authoritativeScene?.id,
    effectiveBackgroundId,
    effectiveLocationName,
    captureCurrentSceneSnapshotForOverride,
  ]);

  const handleDisableManualInteractionOverride = React.useCallback(() => {
    redetectAbortRef.current?.abort();
    redetectAbortRef.current = null;
    interactionOverrideRevisionRef.current += 1;

    clearManualInteractionOverride(
      interactionOverrideScopeBookId,
      interactionOverrideScopeStoryId
    );
    setManualInteractionOverride(null);
    setRedetectOverrideState(null);
    setLatestRedetectDecision(null);
    setRedetectFeedback({ status: 'idle' });
  }, [interactionOverrideScopeBookId, interactionOverrideScopeStoryId]);

  const handleRedetectInteractionScene = React.useCallback(async () => {
    if (bookAvailableInteractions.length === 0) {
      setRedetectFeedback({
        status: 'no_match',
        message: 'No interaction assets are registered for this book.',
      });
      return;
    }

    redetectAbortRef.current?.abort();
    const controller = new AbortController();
    redetectAbortRef.current = controller;

    // Capture monotonic revision before starting async AI call so a newer manual choice wins
    const capturedRevision = interactionOverrideRevisionRef.current;
    const capturedTurnKey = turnAudioKey;
    const capturedSegmentIdx = currentSegmentIndex;

    setRedetectFeedback({
      status: 'running',
      message: `Analyzing current scene with ${aiConfig.provider === 'deepseek' ? 'DeepSeek' : 'Gemini'}...`,
    });

    try {
      const result = await AiOrchestrator.redetectInteractionForCurrentScene({
        aiConfig,
        interactions: bookAvailableInteractions,
        characters,
        activeBook,
        playerCharacterProfile: effectivePlayerCharacterProfile,
        currentScene: authoritativeScene,
        currentTurn,
        currentSegment: activeSegment,
        recentTurns: history.slice(-4).map((h) => ({
          speaker: h.speaker,
          narration: h.narration,
          dialogue: h.dialogue,
        })),
        aiDirection: getCombinedAiDirectionSnapshot(),
        currentActiveInteraction: activeSegmentInteraction,
        playerAction: activeStory?.lastPlayerAction || '',
        turnId: capturedTurnKey,
        signal: controller.signal,
      });

      // Race-condition guard: never overwrite a newer manual selection or scene change
      if (
        !isMountedRef.current ||
        controller.signal.aborted ||
        isStaleAsyncInteractionUpdate(capturedRevision, interactionOverrideRevisionRef.current)
      ) {
        return;
      }

      setLatestRedetectDecision(result.decision);

      if (result.activeInteraction) {
        // Valid AI match found: release any older manual override so fresh detection takes effect cleanly
        if (manualInteractionOverride) {
          clearManualInteractionOverride(
            interactionOverrideScopeBookId,
            interactionOverrideScopeStoryId
          );
          setManualInteractionOverride(null);
        }
        interactionOverrideRevisionRef.current += 1;
        setRedetectOverrideState({
          turnId: capturedTurnKey,
          segmentIndex: capturedSegmentIdx,
          revision: interactionOverrideRevisionRef.current,
          activeInteraction: result.activeInteraction,
          decision: result.decision,
        });
        setRedetectFeedback({
          status: 'updated',
          message: `Matched "${result.activeInteraction.interactionName}" (${
            result.provider === 'deepseek' ? 'DeepSeek' : 'Gemini'
          }).`,
        });
      } else {
        // No valid match found: if an automatic interaction was wrongly displayed (and no manual override is active),
        // clear it for this beat so normal scene composition renders cleanly.
        if (!manualInteractionOverride && activeSegmentInteraction) {
          interactionOverrideRevisionRef.current += 1;
          setRedetectOverrideState({
            turnId: capturedTurnKey,
            segmentIndex: capturedSegmentIdx,
            revision: interactionOverrideRevisionRef.current,
            activeInteraction: null,
            decision: result.decision,
          });
        }
        setRedetectFeedback({
          status: 'no_match',
          message:
            result.decision.aiSceneInterpretation ||
            result.decision.reason ||
            'No matching interaction asset found for the current scene.',
        });
      }
    } catch (err: any) {
      if (
        !isMountedRef.current ||
        controller.signal.aborted ||
        err?.name === 'AbortError' ||
        isStaleAsyncInteractionUpdate(capturedRevision, interactionOverrideRevisionRef.current)
      ) {
        return;
      }
      setRedetectFeedback({
        status: 'error',
        message: err?.message || 'Scene re-detection failed. You can still choose manually.',
      });
    }
  }, [
    bookAvailableInteractions,
    turnAudioKey,
    currentSegmentIndex,
    aiConfig,
    characters,
    activeBook,
    effectivePlayerCharacterProfile,
    authoritativeScene,
    currentTurn,
    activeSegment,
    history,
    getCombinedAiDirectionSnapshot,
    activeSegmentInteraction,
    activeStory?.lastPlayerAction,
    manualInteractionOverride,
    interactionOverrideScopeBookId,
    interactionOverrideScopeStoryId,
  ]);

  // Compute directed StoryPlay stage cast (<= 2 visible sprites, dynamic protagonist & NPC expressions,
  // Left protagonist / Right active NPC, NPC-only right speaker mode, and clean scene transitions)
  const stageDirection = React.useMemo(
    () => {
      const isSameTurnForExprRef = lastExprTurnKeyRef.current === turnAudioKey;
      const turnForStage: StoryTurn = viewedHistoricalBeat
        ? {
            ...currentTurn,
            ...(viewedHistoricalBeat.backgroundId
              ? { backgroundId: viewedHistoricalBeat.backgroundId }
              : {}),
            ...(viewedHistoricalBeat.locationName
              ? { locationName: viewedHistoricalBeat.locationName }
              : {}),
            ...(viewedHistoricalBeat.characters && viewedHistoricalBeat.characters.length > 0
              ? { characters: viewedHistoricalBeat.characters }
              : {}),
            speaker: viewedHistoricalBeat.speaker || currentTurn.speaker,
            dialogue: viewedHistoricalBeat.dialogue,
            narration: viewedHistoricalBeat.narration,
          }
        : currentTurn;
      const segmentForStage = viewedHistoricalBeat
        ? {
            id: viewedHistoricalBeat.id,
            speaker: viewedHistoricalBeat.speaker || '',
            text: viewedHistoricalBeat.dialogue,
            narration: viewedHistoricalBeat.narration || undefined,
            expression: viewedHistoricalBeat.expression,
            emotion: viewedHistoricalBeat.emotion,
            vocalDelivery: viewedHistoricalBeat.vocalDelivery,
            characters: viewedHistoricalBeat.characters,
            backgroundId: viewedHistoricalBeat.backgroundId,
            locationName: viewedHistoricalBeat.locationName,
          }
        : activeSegment;
      return directStoryPlayStage({
        turn: turnForStage,
        activeSegment: segmentForStage,
        authoritativeScene,
        allCharacters: characters,
        activeBook,
        allBooks,
        activeStory,
        playerCharacterProfile: effectivePlayerCharacterProfile,
        storyUpdatedAt: activeStory?.updatedAt,
        isConversationStage,
        hasSpokenDialogue,
        effectiveSpeaker,
        effectiveDialogue,
        effectiveNarration,
        explicitSceneMatch: Boolean(
          !viewedHistoricalBeat &&
            authoritativeScene &&
            (currentTurn.sceneId === authoritativeScene.id ||
              currentTurn.sceneId === authoritativeScene.sourceSceneId ||
              activeStory?.continuationPoint?.sceneId === authoritativeScene.id)
        ),
        previousProtagonistExpression: isSameTurnForExprRef
          ? lastProtagonistExprRef.current
          : null,
        previousCharacterExpressions: isSameTurnForExprRef
          ? lastCharacterExprsRef.current
          : null,
        lastPlayerAction: activeStory?.lastPlayerAction,
        activeInteraction: viewedHistoricalBeat ? null : activeSegmentInteraction,
        allInteractions: interactions,
      });
    },
    [
      currentTurn,
      viewedHistoricalBeat,
      activeSegment,
      activeSegmentInteraction,
      authoritativeScene,
      characters,
      activeBook,
      allBooks,
      activeStory,
      effectivePlayerCharacterProfile,
      isConversationStage,
      hasSpokenDialogue,
      effectiveSpeaker,
      effectiveDialogue,
      effectiveNarration,
      interactions,
      turnAudioKey,
    ]
  );

  const stagedCharacters = stageDirection.renderedCharacters;
  const stageDiagnostics = stageDirection.diagnostics;

  const sceneSyncDiagnostics: SceneSyncDiagnostics = React.useMemo(
    () =>
      buildSceneSyncDiagnostics({
        beatId: activeSegment?.id || 'seg_0',
        segmentIndex: currentSegmentIndex,
        totalSegments: currentTurn.segments?.length || 1,
        expectedBackgroundId: effectiveBackgroundId || '',
        expectedBackgroundName: effectiveLocationName || currentBackground?.name || '',
        currentBackground,
        beatSceneState:
          activeSegment?.beatSceneState || (!activeSegment ? currentTurn.beatSceneState : null),
        stageDiagnostics,
        stagedCharacters,
        renderSnapshot: stageRenderSnapshot,
        activeInteraction: stageDirection.activeInteractionRender
          ? {
              interactionId: stageDirection.activeInteractionRender.interaction.id,
              interactionType: stageDirection.activeInteractionRender.mode,
            }
          : null,
        allCharacters: characters,
        authoritativeLocation,
        locationDecision:
          activeSegmentScene.locationDecision ||
          currentTurn.locationDecision ||
          authoritativeLocation?.lastDecision ||
          null,
      }),
    [
      activeSegment,
      currentSegmentIndex,
      currentTurn.segments?.length,
      currentTurn.beatSceneState,
      currentTurn.locationDecision,
      effectiveBackgroundId,
      effectiveLocationName,
      currentBackground,
      stageDiagnostics,
      stagedCharacters,
      stageRenderSnapshot,
      stageDirection.activeInteractionRender,
      characters,
      authoritativeLocation,
      activeSegmentScene.locationDecision,
    ]
  );

  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).__NOVELCRAFT_SCENE_SYNC_DIAGNOSTICS__ = sceneSyncDiagnostics;
    }
  }, [sceneSyncDiagnostics]);

  const activeRecentTtsHistory: RecentDialogueTurnContext[] = React.useMemo(() => {
    const fromHistory: RecentDialogueTurnContext[] = history.slice(-4).map((h) => ({
      speaker: h.speaker,
      dialogue: h.dialogue,
      narration: h.narration,
    }));
    const priorTurnSegs: RecentDialogueTurnContext[] =
      currentTurn.segments && currentSegmentIndex > 0
        ? currentTurn.segments.slice(0, currentSegmentIndex).map((s) => ({
            speaker: s.speaker,
            dialogue: s.text,
            narration: s.narration,
          }))
        : [];
    return [...fromHistory, ...priorTurnSegs].slice(-5);
  }, [history, currentTurn.segments, currentSegmentIndex]);

  const activeSpeakerCharacter = React.useMemo(
    () => (effectiveSpeaker ? resolveCharacterAsset(undefined, effectiveSpeaker, characters) : null),
    [effectiveSpeaker, characters]
  );

  const resolvedPlayerIdentity = React.useMemo(
    () =>
      resolvePlayerCharacterIdentity({
        characters,
        playerCharacterProfile: effectivePlayerCharacterProfile,
        activeBook,
        activeStory,
      }),
    [characters, effectivePlayerCharacterProfile, activeBook, activeStory]
  );

  const isActiveSpeakerProtagonist = React.useMemo(() => {
    if (!effectiveSpeaker) return false;
    const normSpeaker = normalizeComparisonKey(effectiveSpeaker);
    const profName =
      resolvedPlayerIdentity?.displayName ||
      effectivePlayerCharacterProfile?.name ||
      stageDiagnostics.protagonistName;
    if (profName && normalizeComparisonKey(profName) === normSpeaker) return true;
    return Boolean(
      activeSpeakerCharacter &&
        (stageDiagnostics.protagonistId || resolvedPlayerIdentity?.characterId) &&
        (activeSpeakerCharacter.id === stageDiagnostics.protagonistId ||
          activeSpeakerCharacter.id === resolvedPlayerIdentity?.characterId)
    );
  }, [
    effectiveSpeaker,
    resolvedPlayerIdentity?.displayName,
    resolvedPlayerIdentity?.characterId,
    effectivePlayerCharacterProfile?.name,
    stageDiagnostics.protagonistName,
    stageDiagnostics.protagonistId,
    activeSpeakerCharacter,
  ]);

  const activeSpeakerRelationshipHints = React.useMemo(() => {
    const memory = activeStory?.storyMemory;
    if (!memory || !effectiveSpeaker) return [];
    const firstToken = normalizeComparisonKey(effectiveSpeaker).split(/\s+/)[0];
    const fullKey = normalizeComparisonKey(effectiveSpeaker);
    const matchesText = (entry?: string) => {
      if (!entry) return false;
      const n = normalizeComparisonKey(entry);
      return (
        (Boolean(fullKey) && n.includes(fullKey)) ||
        (Boolean(firstToken) && firstToken.length >= 3 && n.includes(firstToken))
      );
    };
    const rels = (memory.relationships || [])
      .filter((r) => r.participants.some((p) => matchesText(p)) || matchesText(r.summary))
      .slice(0, 3)
      .map((r) => `${r.type}: ${r.summary}`);
    const agrees = (memory.agreements || [])
      .filter((a) => a.participants.some((p) => matchesText(p)) || matchesText(a.summary))
      .slice(0, 2)
      .map((a) => `${a.status}: ${a.summary}`);
    return [...rels, ...agrees];
  }, [activeStory?.storyMemory, effectiveSpeaker]);

  const activeSpeakerMetadata = React.useMemo(() => {
    const normSpeaker = normalizeComparisonKey(effectiveSpeaker || '');
    const slot =
      stageDiagnostics.renderedSlots.find((s) => s.isSpeaking) ||
      stageDiagnostics.renderedSlots.find((s) => normalizeComparisonKey(s.characterName) === normSpeaker);
    const exprDiag = stageDiagnostics.expressionDiagnostics.find(
      (d) =>
        (activeSpeakerCharacter && d.characterId === activeSpeakerCharacter.id) ||
        normalizeComparisonKey(d.characterName) === normSpeaker
    );
    return {
      aiEmotion: activeSegment?.emotion || currentTurn?.emotion || exprDiag?.aiRequestedEmotion || null,
      aiExpression: activeSegment?.expression || slot?.expression || null,
      aiVocalDelivery: activeSegment?.vocalDelivery || currentTurn?.vocalDelivery || null,
    };
  }, [
    effectiveSpeaker,
    stageDiagnostics.renderedSlots,
    stageDiagnostics.expressionDiagnostics,
    activeSpeakerCharacter,
    activeSegment?.emotion,
    currentTurn?.emotion,
    activeSegment?.expression,
    activeSegment?.vocalDelivery,
    currentTurn?.vocalDelivery,
  ]);

  const activePreviousTtsTone: PreviousTtsToneContext | null = React.useMemo(() => {
    if (
      lastPlayedTtsToneRef.current &&
      normalizeComparisonKey(lastPlayedTtsToneRef.current.speaker || '') ===
        normalizeComparisonKey(effectiveSpeaker || '')
    ) {
      return lastPlayedTtsToneRef.current;
    }
    if (currentTurn.segments && currentSegmentIndex > 0) {
      const prevSeg = currentTurn.segments[currentSegmentIndex - 1];
      if (
        prevSeg?.speaker &&
        effectiveSpeaker &&
        normalizeComparisonKey(prevSeg.speaker) === normalizeComparisonKey(effectiveSpeaker)
      ) {
        const prevRes = analyzeDialogueEmotionalTone({
          dialogueText: prevSeg.text || '',
          speaker: prevSeg.speaker,
          narrationText: prevSeg.narration,
          character: activeSpeakerCharacter,
          allCharacters: characters,
          isProtagonist: isActiveSpeakerProtagonist,
          aiEmotion: prevSeg.emotion,
          aiExpression: prevSeg.expression,
          aiVocalDelivery: prevSeg.vocalDelivery,
          recentHistory: history.slice(-4),
          relationshipHints: activeSpeakerRelationshipHints,
          autoToneEnabled: fishAutoToneEnabled,
        });
        if (prevRes.toneKey !== 'neutral' && prevRes.toneKey !== 'disabled') {
          return {
            speaker: prevSeg.speaker,
            toneKey: prevRes.toneKey,
            emotion: prevRes.emotion,
            delivery: prevRes.delivery,
            instructionTag: prevRes.instructionTag,
          };
        }
      }
    }
    return null;
  }, [
    effectiveSpeaker,
    currentTurn.segments,
    currentSegmentIndex,
    activeSpeakerCharacter,
    characters,
    isActiveSpeakerProtagonist,
    history,
    activeSpeakerRelationshipHints,
    fishAutoToneEnabled,
  ]);

  const activeToneSelection = messageToneOverrides[activeAudioMessageId] || 'auto';
  const effectiveManualToneOverride =
    activeToneSelection === 'custom'
      ? (customToneInputsRef.current[activeAudioMessageId] ?? customToneInputs[activeAudioMessageId])?.trim() || 'auto'
      : activeToneSelection;

  // Live automatic tone preview computed through the EXACT same prepareFishAudioDialogue pipeline
  // used by fishAudioService so UI display and Fish Audio parameters stay in 100% parity
  const autoTonePreview = React.useMemo(() => {
    if (!spokenTtsPreview) return null;
    const routing = resolveCharacterTtsRouting({
      characterId: activeSpeakerCharacter?.id || null,
      speakerName: effectiveSpeaker,
      isProtagonist: isActiveSpeakerProtagonist,
      bookId: activeBook?.id || null,
      bookVoiceRouting: activeBook?.voiceRouting || null,
      settings: fishAudioSettings,
    });
    const prepared = prepareFishAudioDialogue({
      dialogueText: effectiveDialogue,
      speaker: effectiveSpeaker,
      narrationText: effectiveNarration,
      character: activeSpeakerCharacter,
      allCharacters: characters,
      isProtagonist: isActiveSpeakerProtagonist,
      aiEmotion: activeSpeakerMetadata.aiEmotion,
      aiExpression: activeSpeakerMetadata.aiExpression,
      aiVocalDelivery: activeSpeakerMetadata.aiVocalDelivery,
      recentHistory: activeRecentTtsHistory,
      previousTtsTone: activePreviousTtsTone,
      relationshipHints: activeSpeakerRelationshipHints,
      model: routing.model || routing.standardModel,
      autoToneEnabled: fishAutoToneEnabled,
      inlineVocalCuesEnabled: fishInlineVocalCuesEnabled,
    });
    return prepared.resolution;
  }, [
    spokenTtsPreview,
    effectiveDialogue,
    effectiveSpeaker,
    effectiveNarration,
    activeSpeakerCharacter,
    characters,
    isActiveSpeakerProtagonist,
    activeBook?.id,
    activeBook?.voiceRouting,
    fishAudioSettings,
    activeSpeakerMetadata.aiEmotion,
    activeSpeakerMetadata.aiExpression,
    activeSpeakerMetadata.aiVocalDelivery,
    activeRecentTtsHistory,
    activePreviousTtsTone,
    activeSpeakerRelationshipHints,
    fishAutoToneEnabled,
    fishInlineVocalCuesEnabled,
  ]);

  useEffect(() => {
    if (lastExprTurnKeyRef.current !== turnAudioKey || currentSegmentIndex === 0) {
      lastProtagonistExprRef.current = null;
      lastCharacterExprsRef.current = {};
      lastPlayedTtsToneRef.current = null;
      lastExprTurnKeyRef.current = turnAudioKey;
    }
    if (stageDirection.protagonistResolvedExpression) {
      lastProtagonistExprRef.current = stageDirection.protagonistResolvedExpression;
    }
    if (
      stageDirection.resolvedCharacterExpressions &&
      Object.keys(stageDirection.resolvedCharacterExpressions).length > 0
    ) {
      lastCharacterExprsRef.current = {
        ...lastCharacterExprsRef.current,
        ...stageDirection.resolvedCharacterExpressions,
      };
    }
    if (typeof window !== 'undefined') {
      (window as any).__NOVELCRAFT_EXPRESSION_DIAGNOSTICS__ =
        stageDirection.diagnostics.expressionDiagnostics;
    }
    const isDevMode = Boolean((import.meta as any).env?.DEV);
    if (isDevMode && stageDirection.diagnostics.expressionDiagnostics.length > 0) {
      try {
        console.groupCollapsed(
          `[NovelCraft][DEV] Character Expression Selection (${stageDirection.diagnostics.activeSpeaker})`
        );
        for (const diag of stageDirection.diagnostics.expressionDiagnostics) {
          console.log(diag.characterName, diag);
        }
      } finally {
        console.groupEnd();
      }
    }
  }, [
    stageDirection.protagonistResolvedExpression,
    stageDirection.resolvedCharacterExpressions,
    stageDirection.diagnostics,
    turnAudioKey,
    currentSegmentIndex,
  ]);

  // Typewriter animation on current segment spoken dialogue (begins only in conversation stage;
  // renders instantly when inspecting a historical beat so original text is immediately readable)
  useEffect(() => {
    const fullText = effectiveDialogue;
    if (!fullText || !isConversationStage) {
      setDisplayedText('');
      setIsTyping(false);
      return;
    }

    if (isViewingHistoricalBeat) {
      setDisplayedText(fullText);
      setIsTyping(false);
      return;
    }

    let index = 0;
    setDisplayedText('');
    setIsTyping(true);

    const timer = setInterval(() => {
      index++;
      setDisplayedText(fullText.slice(0, index));
      if (index >= fullText.length) {
        clearInterval(timer);
        setIsTyping(false);
      }
    }, 18);

    return () => clearInterval(timer);
  }, [effectiveDialogue, isConversationStage, isViewingHistoricalBeat]);

  const updateScrollMeta = React.useCallback(() => {
    const el = dialogueScrollRef.current;
    if (!el || !isViewActiveRef.current) return;
    const canScroll = el.scrollHeight - el.clientHeight > 6;
    const isAtBottom = !canScroll || el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
    setScrollMeta((prev) =>
      prev.canScroll === canScroll && prev.isAtBottom === isAtBottom
        ? prev
        : { canScroll, isAtBottom }
    );
  }, []);

  // Automatically reset dialogue scroll position to the top when a new turn or segment loads
  useEffect(() => {
    savedDialogueScrollTopRef.current = 0;
    if (dialogueScrollRef.current) {
      dialogueScrollRef.current.scrollTop = 0;
    }
    updateScrollMeta();
  }, [currentTurn, currentSegmentIndex, effectiveDialogue, updateScrollMeta]);

  // Update overflow fade/hint as typewriter fills text without hijacking user scroll
  useEffect(() => {
    updateScrollMeta();
  }, [displayedText, updateScrollMeta]);

  // Keep overflow indicator accurate across responsive viewport resizes
  useEffect(() => {
    const el = dialogueScrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => updateScrollMeta());
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateScrollMeta]);

  const updateNarrativeScrollMeta = React.useCallback(() => {
    const el = narrativeScrollRef.current;
    if (!el || !isViewActiveRef.current) return;
    const canScroll = el.scrollHeight - el.clientHeight > 6;
    const isAtBottom = !canScroll || el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
    setNarrativeScrollMeta((prev) =>
      prev.canScroll === canScroll && prev.isAtBottom === isAtBottom
        ? prev
        : { canScroll, isAtBottom }
    );
  }, []);

  useEffect(() => {
    if (presentationStage !== 'NARRATIVE') return;
    savedNarrativeScrollTopRef.current = 0;
    if (narrativeScrollRef.current) {
      narrativeScrollRef.current.scrollTop = 0;
    }
    updateNarrativeScrollMeta();
  }, [
    presentationStage,
    currentTurn,
    currentSegmentIndex,
    effectiveNarration,
    updateNarrativeScrollMeta,
  ]);

  useEffect(() => {
    if (presentationStage !== 'NARRATIVE') return;
    const el = narrativeScrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => updateNarrativeScrollMeta());
    observer.observe(el);
    return () => observer.disconnect();
  }, [presentationStage, updateNarrativeScrollMeta]);

  // Restore scroll positions when returning from another workspace tab (display:none resets browser scrollTop to 0)
  // and safely pause microphone dictation when leaving Story Mode without discarding draft text or audio.
  useLayoutEffect(() => {
    const wasActive = wasViewActiveRef.current;
    wasViewActiveRef.current = isViewActive;

    if (!isViewActive) {
      if (dictationControllerRef.current?.isActivelyDictating()) {
        dictationControllerRef.current.interruptSafely(
          'Microphone paused while viewing another tab. Your text has been preserved.'
        );
      }
      return;
    }

    if (!wasActive && isViewActive) {
      const restoreScroll = () => {
        if (dialogueScrollRef.current && savedDialogueScrollTopRef.current > 0) {
          dialogueScrollRef.current.scrollTop = savedDialogueScrollTopRef.current;
        }
        if (narrativeScrollRef.current && savedNarrativeScrollTopRef.current > 0) {
          narrativeScrollRef.current.scrollTop = savedNarrativeScrollTopRef.current;
        }
        updateScrollMeta();
        updateNarrativeScrollMeta();
      };
      restoreScroll();
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        const rafId = window.requestAnimationFrame(restoreScroll);
        return () => window.cancelAnimationFrame(rafId);
      }
    }
    return undefined;
  }, [isViewActive, updateScrollMeta, updateNarrativeScrollMeta]);

  // Shared read-only forward navigation helper used by click-to-advance and Spacebar
  // while reviewing an earlier beat (never triggers AI generation or mutates authoritative state)
  const advanceHistoricalBeat = React.useCallback((): boolean => {
    const decision = advanceHistoricalBeatView({
      beats: navigableBeatList.beats,
      authoritativeBeatId: navigableBeatList.authoritativeBeatId,
      viewingBeatId,
    });
    if (!decision.didAdvance) {
      return false;
    }
    autoPlaybackControllerRef.current?.stop();
    fishAudioService.stop();
    resetNarrativePresentation();
    savedDialogueScrollTopRef.current = 0;
    savedNarrativeScrollTopRef.current = 0;
    if (dialogueScrollRef.current) {
      dialogueScrollRef.current.scrollTop = 0;
    }
    if (narrativeScrollRef.current) {
      narrativeScrollRef.current.scrollTop = 0;
    }
    setViewingBeatId(decision.nextViewingBeatId);
    return true;
  }, [
    navigableBeatList.beats,
    navigableBeatList.authoritativeBeatId,
    viewingBeatId,
    resetNarrativePresentation,
  ]);

  const completeNarrativeDismissal = React.useCallback(() => {
    savedNarrativeScrollTopRef.current = 0;
    if (narrativeScrollRef.current) {
      narrativeScrollRef.current.scrollTop = 0;
    }

    // Prevent audio overlap when moving between narrative overlay and next segment or dialogue stage
    fishAudioService.stop();

    if (isViewingHistoricalBeat) {
      if (!hasSpokenDialogue) {
        advanceHistoricalBeat();
      } else {
        setIsNarrativeDismissed(true);
      }
      setIsNarrativeFadingOut(false);
      narrativeDismissTimerRef.current = null;
      return;
    }

    const outcome = computeNarrativeDismissAction({
      hasSpokenDialogue,
      hasMoreSegments: !isLastSegment,
      currentSegmentIndex,
    });

    if (outcome.type === 'advance_segment') {
      setCurrentSegmentIndex(outcome.nextSegmentIndex);
      setIsNarrativeDismissed(false);
    } else {
      setIsNarrativeDismissed(true);
    }
    setIsNarrativeFadingOut(false);
    narrativeDismissTimerRef.current = null;
  }, [
    isViewingHistoricalBeat,
    hasSpokenDialogue,
    advanceHistoricalBeat,
    isLastSegment,
    currentSegmentIndex,
  ]);

  useEffect(() => {
    return () => {
      if (narrativeDismissTimerRef.current) {
        clearTimeout(narrativeDismissTimerRef.current);
        narrativeDismissTimerRef.current = null;
      }
    };
  }, [turnAudioKey, currentSegmentIndex, viewingBeatId]);

  const triggerNarrativeDismissal = React.useCallback(() => {
    if (presentationStage !== 'NARRATIVE' || isNarrativeFadingOut) {
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      completeNarrativeDismissal();
      return;
    }

    const scheduledBeatKey = activePresentationBeatKeyRef.current;
    setIsNarrativeFadingOut(true);
    if (narrativeDismissTimerRef.current) {
      clearTimeout(narrativeDismissTimerRef.current);
    }
    narrativeDismissTimerRef.current = setTimeout(() => {
      if (activePresentationBeatKeyRef.current !== scheduledBeatKey) {
        narrativeDismissTimerRef.current = null;
        return;
      }
      completeNarrativeDismissal();
    }, 180);
  }, [presentationStage, isNarrativeFadingOut, completeNarrativeDismissal]);

  const hasAnyModalOpen = Boolean(
    isBacklogOpen ||
      isStoryBibleOpen ||
      isMemoryModalOpen ||
      isCanonModalOpen ||
      isPreviewRepairOpen ||
      initializingScene ||
      initializingCharacter ||
      isPendingModalOpen ||
      appearanceModalChar ||
      isTimelineModalOpen ||
      isPlayerProfileModalOpen ||
      isLocationModalOpen ||
      isGoToLocationOpen ||
      pendingCanonReview ||
      ttsErrorModal ||
      hasExternalModalOpen ||
      isAnyModalOrDropdownOpenInDom()
  );

  // Keyboard accessibility: Enter or Space dismisses active narrative overlay cleanly
  useEffect(() => {
    if (
      !shouldHandleStoryPlayKeyShortcuts(isViewActive) ||
      presentationStage !== 'NARRATIVE' ||
      isNarrativeFadingOut
    ) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      const modalOrDropdownOpen = hasAnyModalOpen || isAnyModalOrDropdownOpenInDom();
      const targetBlocked =
        isInteractiveOrEditableElement(target) || isInteractiveOrEditableElement(activeEl);
      const allowed = shouldDismissNarrativeOnKey({
        key: e.key,
        code: e.code,
        stage: presentationStage,
        isFadingOut: isNarrativeFadingOut,
        hasOpenModal: modalOrDropdownOpen || targetBlocked || e.isComposing,
        defaultPrevented: e.defaultPrevented,
        repeat: e.repeat,
        hasModifier: e.metaKey || e.ctrlKey || e.altKey,
        targetTagName: target?.tagName,
        targetIsContentEditable: Boolean(target?.isContentEditable),
        isDictating,
      });
      if (!allowed) return;
      e.preventDefault();
      e.stopPropagation();
      triggerNarrativeDismissal();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isViewActive,
    presentationStage,
    isNarrativeFadingOut,
    hasAnyModalOpen,
    isDictating,
    triggerNarrativeDismissal,
  ]);

  const handleNarrativeOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();

    if (isInteractiveOrEditableElement(e.target as HTMLElement | null)) {
      return;
    }

    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    const selectedTextLength = selection ? selection.toString().trim().length : 0;

    const downPos = narrativePointerDownRef.current;
    narrativePointerDownRef.current = null;
    const pointerDeltaX = downPos ? e.clientX - downPos.x : 0;
    const pointerDeltaY = downPos ? e.clientY - downPos.y : 0;

    const scrollEl = narrativeScrollRef.current;
    let clickedOnScrollbarTrack = false;
    if (scrollEl && e.target === scrollEl) {
      const rect = scrollEl.getBoundingClientRect();
      if (e.clientX >= rect.left + scrollEl.clientWidth) {
        clickedOnScrollbarTrack = true;
      }
    }

    const shouldDismiss = shouldNarrativeClickDismiss({
      isFadingOut: isNarrativeFadingOut,
      msSinceLastScroll: Date.now() - lastNarrativeScrollTimeRef.current,
      selectedTextLength,
      pointerDeltaX,
      pointerDeltaY,
      clickedOnScrollbarTrack,
    });

    if (!shouldDismiss) {
      return;
    }

    triggerNarrativeDismissal();
  };

  const hasMoreDialogueSegments = Boolean(
    currentTurn.segments && currentSegmentIndex < currentTurn.segments.length - 1
  );
  const isWaitingForManualAutoAdvance = Boolean(
    autoPlaybackState.isActive &&
      (autoPlaybackState.status === 'waiting_for_manual_progression' ||
        (autoPlaybackState.status === 'error' &&
          autoPlaybackState.boundaryReason === 'tts_error'))
  );
  const canAdvancePlayerTurnDialogue = Boolean(
    autoPlaybackState.isActive &&
      ((autoPlaybackState.status === 'waiting_for_player_input' &&
        autoPlaybackState.boundaryReason === 'player_dialogue') ||
        isWaitingForManualAutoAdvance) &&
      isConversationStage &&
      !isGenerating &&
      !hasMoreDialogueSegments &&
      (!currentTurn.choices || currentTurn.choices.length === 0)
  );
  const canAdvanceDialogueBox = Boolean(
    isConversationStage &&
      !isGenerating &&
      (isViewingHistoricalBeat ||
        isTyping ||
        hasMoreDialogueSegments ||
        canAdvancePlayerTurnDialogue)
  );

  // Read-only beat dot navigation handlers (never mutate authoritative story state or trigger AI calls)
  const handleSelectBeatDot = React.useCallback(
    (targetBeatId: string) => {
      const decision = selectBeatDot({
        beats: navigableBeatList.beats,
        authoritativeBeatId: navigableBeatList.authoritativeBeatId,
        targetBeatId,
      });
      autoPlaybackControllerRef.current?.stop();
      fishAudioService.stop();
      resetNarrativePresentation();
      savedDialogueScrollTopRef.current = 0;
      savedNarrativeScrollTopRef.current = 0;
      if (dialogueScrollRef.current) {
        dialogueScrollRef.current.scrollTop = 0;
      }
      if (typeof decision.nextCurrentSegmentIndex === 'number') {
        setCurrentSegmentIndex(decision.nextCurrentSegmentIndex);
      }
      setViewingBeatId(decision.nextViewingBeatId);
    },
    [navigableBeatList.beats, navigableBeatList.authoritativeBeatId, resetNarrativePresentation]
  );

  const handleReturnToLatestBeat = React.useCallback(() => {
    const decision = returnToLatestBeat();
    fishAudioService.stop();
    resetNarrativePresentation();
    savedDialogueScrollTopRef.current = 0;
    savedNarrativeScrollTopRef.current = 0;
    if (dialogueScrollRef.current) {
      dialogueScrollRef.current.scrollTop = 0;
    }
    setViewingBeatId(decision.nextViewingBeatId);
  }, [resetNarrativePresentation]);

  // Shared dialogue advancement function reused by dialogue box click/tap and Spacebar
  const advanceDialogueBox = React.useCallback((): boolean => {
    if (!isConversationStage || isGenerating) {
      return false;
    }

    // While reviewing an earlier beat, advance one stored beat forward without
    // triggering AI generation, submitting player input, or mutating authoritative state.
    if (isViewingHistoricalBeat) {
      return advanceHistoricalBeat();
    }

    if (isTyping) {
      const clean = DeepSeekParser.cleanProse(effectiveDialogue || '');
      setDisplayedText(clean);
      setIsTyping(false);
      return true;
    }

    if (currentTurn.segments && currentSegmentIndex < currentTurn.segments.length - 1) {
      fishAudioService.stop();
      resetNarrativePresentation();
      setCurrentSegmentIndex((prev) => prev + 1);
      return true;
    }

    if (canAdvancePlayerTurnDialogue) {
      autoCallbacksRef.current.advancePlayerTurnDialogue();
      return true;
    }

    return false;
  }, [
    isConversationStage,
    isGenerating,
    isViewingHistoricalBeat,
    advanceHistoricalBeat,
    isTyping,
    effectiveDialogue,
    currentTurn.segments,
    currentSegmentIndex,
    resetNarrativePresentation,
    canAdvancePlayerTurnDialogue,
  ]);

  // Keyboard accessibility: Spacebar advances one dialogue beat (same path as dialogue box click)
  useEffect(() => {
    if (
      !shouldHandleStoryPlayKeyShortcuts(isViewActive) ||
      !canAdvanceDialogueBox ||
      hasAnyModalOpen
    ) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isSpaceKeyEvent(e.key, e.code)) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      const modalOrDropdownOpen = hasAnyModalOpen || isAnyModalOrDropdownOpenInDom();
      const targetInteractive = isInteractiveOrEditableElement(target);
      const activeInteractive = isInteractiveOrEditableElement(activeEl);

      // Ignore held Space repeats for advancement, while still blocking accidental page scroll
      if (
        e.repeat &&
        !isDictating &&
        !modalOrDropdownOpen &&
        !targetInteractive &&
        !activeInteractive &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)
      ) {
        e.preventDefault();
        return;
      }

      const allowed = shouldAdvanceDialogueOnKey({
        key: e.key,
        code: e.code,
        stage: presentationStage,
        isGenerating,
        canAdvanceDialogue: canAdvanceDialogueBox,
        hasOpenModal: modalOrDropdownOpen,
        defaultPrevented: e.defaultPrevented,
        repeat: e.repeat,
        isComposing: e.isComposing,
        hasModifier: e.metaKey || e.ctrlKey || e.altKey || e.shiftKey,
        targetTagName: target?.tagName,
        targetIsContentEditable: Boolean(target?.isContentEditable),
        targetIsInteractiveOrEditable: targetInteractive,
        activeElementIsInteractiveOrEditable: activeInteractive,
        isDictating,
      });
      if (!allowed) return;

      e.preventDefault();
      e.stopPropagation();
      advanceDialogueBox();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isViewActive,
    canAdvanceDialogueBox,
    hasAnyModalOpen,
    presentationStage,
    isGenerating,
    isDictating,
    advanceDialogueBox,
  ]);

  // Click on dialogue box finishes typewriter or advances to next beat
  // Ignores wheel/scrollbar interactions, drag gestures, and text selection
  const handleDialogueBoxClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isConversationStage) {
      return;
    }

    if (isInteractiveOrEditableElement(e.target as HTMLElement | null)) {
      return;
    }

    if (Date.now() - lastScrollTimeRef.current < 160) {
      return;
    }

    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    if (selection && selection.toString().trim().length > 0) {
      return;
    }

    if (pointerDownPosRef.current) {
      const dx = Math.abs(e.clientX - pointerDownPosRef.current.x);
      const dy = Math.abs(e.clientY - pointerDownPosRef.current.y);
      pointerDownPosRef.current = null;
      if (dx > 6 || dy > 6) {
        return;
      }
    }

    const scrollEl = dialogueScrollRef.current;
    if (scrollEl && e.target === scrollEl) {
      const rect = scrollEl.getBoundingClientRect();
      if (e.clientX >= rect.left + scrollEl.clientWidth) {
        return;
      }
    }

    advanceDialogueBox();
  };

  // Manual repair action for polluted story history
  const handleRepairStoryHistory = async () => {
    if (!activeStory) return;
    setIsRepairing(true);
    setRepairNotice(null);

    try {
      const { repairedStory, wasRepaired, repairCount } = DeepSeekParser.sanitizeStoryRecord(activeStory);
      await assetRepository.saveImportedStory(repairedStory);
      onUpdateActiveStory?.(repairedStory);

      // Update current turn directly
      setCurrentTurn((prev) => ({
        ...prev,
        speaker: repairedStory.continuationPoint.lastSpeaker,
        dialogue: repairedStory.continuationPoint.lastDialogue,
        narration: repairedStory.continuationPoint.narration,
        choices:
          repairedStory.continuationPoint.choices && repairedStory.continuationPoint.choices.length > 0
            ? repairedStory.continuationPoint.choices
            : prev.choices,
      }));

      setRepairNotice(
        `Story history repaired! ${repairCount} raw DeepSeek JSON fragments and metadata were removed. Clean narrative prose and choices restored.`
      );
    } catch (err: any) {
      console.error('Repair failed:', err);
      setGenerationError(`Repair failed: ${err.message}`);
    } finally {
      setIsRepairing(false);
    }
  };

  // Switch provider explicitly to built-in Gemini while preserving pending action, AI Direction, book, and history
  const handleSwitchToGeminiAndContinue = async (
    explicitAction?: string | CanonicalPlayerAction
  ) => {
    if (inFlightRef.current) return;
    const preservedAction: CanonicalPlayerAction = explicitAction
      ? normalizeCanonicalPlayerAction(explicitAction)
      : pendingSubmissionRef.current?.canonicalAction
      ? pendingSubmissionRef.current.canonicalAction
      : generationFailure?.pendingAction?.trim()
      ? normalizeCanonicalPlayerAction(generationFailure.pendingAction)
      : playerInputValueRef.current.trim()
      ? createManualPlayerAction(playerInputValueRef.current.trim())
      : createContinueSceneAction();
    const currentCombinedDirection = getCombinedAiDirectionSnapshot();
    const preservedDirection = hasActiveAiDirection(currentCombinedDirection)
      ? currentCombinedDirection
      : generationFailure?.pendingAiDirection ?? null;

    const geminiConfig = buildExplicitGeminiFallbackConfig(aiConfig);
    if (onSaveAiConfig) {
      await onSaveAiConfig(geminiConfig);
    }
    setGenerationError(null);
    setGenerationFailure(null);
    await handleAdvanceStory(preservedAction, geminiConfig, {
      aiDirectionOverride: preservedDirection,
      isRetry: Boolean(generationFailure),
      playerActionId:
        generationFailure?.pendingPlayerActionId || pendingSubmissionRef.current?.playerActionId,
      locationTransitionTarget: pendingSubmissionRef.current?.locationTransitionTarget,
    });
  };

  const handleRunMinimalDiagnostic = async () => {
    if (isMinimalDiagnosticRunning) return;
    setIsMinimalDiagnosticRunning(true);
    setMinimalDiagnostic(null);
    try {
      const result = await AiOrchestrator.runMinimalDiagnostic({
        model: aiConfig.geminiModel || 'auto',
        stream: !aiConfig.preferNonStreamingFallback,
      });
      if (isMountedRef.current) {
        setMinimalDiagnostic(result);
      }
    } finally {
      if (isMountedRef.current) {
        setIsMinimalDiagnosticRunning(false);
      }
    }
  };

  // Advance story turn through atomic, request-guarded lifecycle state machine
  const handleAdvanceStory = async (
    actionInput: string | CanonicalPlayerAction,
    configOverride?: AiProviderConfig,
    options?: {
      streamOverride?: boolean;
      aiDirectionOverride?: AiDirectionConfig | null;
      isRetry?: boolean;
      playerActionId?: string;
      locationTransitionTarget?: ExplicitLocationTransitionTarget;
      signal?: AbortSignal;
      isAutoContinuation?: boolean;
    }
  ) => {
    const canonicalAction = normalizeCanonicalPlayerAction(actionInput);
    const trimmedAction = canonicalAction.text;
    if (!trimmedAction) return;
    if (options?.signal?.aborted) return;
    if (inFlightRef.current) return;

    // Safely stop any active microphone dictation before submitting a story turn
    if (dictationControllerRef.current?.isActivelyDictating()) {
      dictationControllerRef.current.interruptSafely();
    }

    const currentCombinedDirection = getCombinedAiDirectionSnapshot();
    const submittedAiDirection: AiDirectionConfig | null =
      options?.aiDirectionOverride !== undefined
        ? options.aiDirectionOverride
          ? cloneAiDirectionConfig(options.aiDirectionOverride)
          : null
        : hasActiveAiDirection(currentCombinedDirection)
        ? currentCombinedDirection
        : null;

    const isRetry = Boolean(options?.isRetry);
    const locationTransitionTarget =
      options?.locationTransitionTarget ||
      (isRetry ? pendingSubmissionRef.current?.locationTransitionTarget : undefined);
    const reusedActionId =
      options?.playerActionId ||
      (isRetry ? pendingSubmissionRef.current?.playerActionId : undefined);
    const playerActionId =
      reusedActionId || `act_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    if (committedActionIdsRef.current.has(playerActionId)) {
      return;
    }

    pendingSubmissionRef.current = {
      actionText: trimmedAction,
      canonicalAction,
      playerActionId,
      bookId: activeBook?.id,
      ...(locationTransitionTarget ? { locationTransitionTarget } : {}),
    };

    const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const activeAiConfig = configOverride || aiConfig;
    const timeouts = resolveTimeoutConfig(activeAiConfig);
    const provider: 'gemini' | 'deepseek' =
      activeAiConfig.provider === 'gemini' ? 'gemini' : 'deepseek';
    const modelName =
      provider === 'deepseek'
        ? activeAiConfig.thinkingMode &&
          (!activeAiConfig.deepseekModel || activeAiConfig.deepseekModel === 'deepseek-chat')
          ? 'deepseek-reasoner'
          : activeAiConfig.deepseekModel || 'deepseek-chat'
        : activeAiConfig.geminiModel === 'gemini-3.1-flash-lite'
        ? 'gemini-3.1-flash-lite'
        : 'gemini-4-hydrogen';
    const useStreaming =
      typeof options?.streamOverride === 'boolean'
        ? options.streamOverride
        : !activeAiConfig.preferNonStreamingFallback;
    const startedAt = Date.now();

    inFlightRef.current = true;
    activeRequestIdRef.current = requestId;
    setGenerationError(null);
    setGenerationFailure(null);
    setMinimalDiagnostic(null);
    setGenerationPhase('generating');
    setLiveTelemetry({
      requestId,
      provider,
      model: modelName,
      startedAt,
      elapsedMs: 0,
      timeoutLimitMs: timeouts.totalTimeoutMs,
      inactivityLimitMs: timeouts.inactivityTimeoutMs,
      streamingActive: useStreaming,
      chunksReceived: 0,
      thoughtChunksReceived: 0,
      charsReceived: 0,
      phase: 'connecting',
      lastActivityAt: startedAt,
    });

    const externalSignal = options?.signal;
    const handleExternalAbort = () => {
      if (activeRequestIdRef.current === requestId) {
        activeRequestIdRef.current = null;
        inFlightRef.current = false;
        if (options?.isAutoContinuation) {
          pendingSubmissionRef.current = null;
        }
        if (isMountedRef.current) {
          setGenerationPhase('idle');
          setLiveTelemetry(null);
        }
      }
    };
    if (externalSignal) {
      externalSignal.addEventListener('abort', handleExternalAbort, { once: true });
    }

    try {
      const bookWithLatestDirection: BookRecord | null | undefined = activeBook
        ? {
            ...activeBook,
            aiDirection: getPersistedBookAiDirectionField(persistentAiDirectionRef.current),
          }
        : activeBook;

      const isDevMode = Boolean(import.meta.env?.DEV);

      if (isDevMode) {
        const injectBible = shouldInjectStoryBibleIntoPrompt(bookWithLatestDirection, activeStory);
        const storyBibleText = injectBible ? getUsableStoryBibleText(activeStory) || '' : '';
        const gameBibleText =
          activeStory?.gameBibleText ||
          activeStory?.originalGameBibleText ||
          bookWithLatestDirection?.gameBibleText ||
          '';

        // Audit conversation history stack for duplicate beats or stale state
        const seenBeatSignatures = new Map<string, number>();
        const duplicateHistoryBeats: Array<{ index: number; firstIndex: number; signature: string }> = [];
        history.forEach((beat, idx) => {
          const normSpeaker = (beat.speaker || '').trim().toLowerCase();
          const normDialogue = (beat.dialogue || '').replace(/\s+/g, ' ').trim();
          const normNarration = (beat.narration || '').replace(/\s+/g, ' ').trim();
          const sig = `${beat.role || 'assistant'}|${normSpeaker}|${normDialogue}|${normNarration}`;
          if (sig === 'assistant|||' || sig === 'user|||') return;
          const prevIdx = seenBeatSignatures.get(sig);
          if (prevIdx !== undefined) {
            duplicateHistoryBeats.push({
              index: idx,
              firstIndex: prevIdx,
              signature: sig.slice(0, 140),
            });
          } else {
            seenBeatSignatures.set(sig, idx);
          }
        });

        const expectedSyncKey = activeStory
          ? buildStorySyncKey(activeBook?.id, activeStory.id, activeStory.updatedAt)
          : '';
        const staleReasons: string[] = [];
        if (activeStory && lastSyncedStoryRef.current !== expectedSyncKey) {
          staleReasons.push(
            `lastSyncedStoryRef (${lastSyncedStoryRef.current || 'empty'}) !== activeStory syncKey (${expectedSyncKey})`
          );
        }
        if (
          activeBook &&
          activeStory &&
          activeBook.activeStoryId &&
          activeBook.activeStoryId !== activeStory.id
        ) {
          staleReasons.push(
            `activeBook.activeStoryId (${activeBook.activeStoryId}) !== activeStory.id (${activeStory.id})`
          );
        }

        const preDispatchSnapshot = {
          requestId,
          playerActionId,
          isRetry,
          provider,
          model: modelName,
          bookId: bookWithLatestDirection?.id || null,
          bookTitle: bookWithLatestDirection?.title || null,
          storyId: activeStory?.id || null,
          storyTitle: activeStory?.title || null,
          playerAction: trimmedAction,
          aiDirection: submittedAiDirection,
          currentTurn,
          conversationHistoryStack: history,
          storyBible: {
            policy: resolveStoryBiblePolicy(bookWithLatestDirection, activeStory),
            injectedIntoPrompt: injectBible,
            length: storyBibleText.length,
            text: storyBibleText,
            continuityRules: injectBible ? activeStory?.extractedContinuityRules || [] : [],
            editableSummary: activeStory?.editableSummary || '',
            rollingSummary: activeStory?.rollingSummary || '',
          },
          gameBible: {
            attached: Boolean(gameBibleText.trim().length > 0),
            length: gameBibleText.length,
            text: gameBibleText,
          },
          storyMemory: {
            agreementsCount: activeStory?.storyMemory?.agreements?.length || 0,
            factsCount: activeStory?.storyMemory?.facts?.length || 0,
            eventsCount: activeStory?.storyMemory?.events?.length || 0,
            characterKnowledgeScopes: Object.keys(activeStory?.storyMemory?.characterKnowledge || {}).length,
          },
          audit: {
            historyStackCount: history.length,
            persistedMessagesCount: activeStory?.parsedMessages?.length || 0,
            duplicateHistoryBeats,
            staleHistoryDetected: staleReasons.length > 0,
            staleReasons,
          },
        };

        try {
          console.groupCollapsed(
            `[NovelCraft][DEV] AI Request Dispatch (${provider.toUpperCase()} · ${modelName}) | req=${requestId} | history=${history.length} beats`
          );
          if (duplicateHistoryBeats.length > 0 || staleReasons.length > 0) {
            console.warn('[NovelCraft][DEV] Potential duplicate/stale history detected before dispatch:', {
              duplicateHistoryBeats,
              staleReasons,
            });
          }
          console.log('Full Pre-Dispatch Payload:', preDispatchSnapshot);
          console.log('Conversation History Stack:', history);
          console.log('Story Bible:', preDispatchSnapshot.storyBible);
          console.log('Game Bible:', preDispatchSnapshot.gameBible);
        } finally {
          console.groupEnd();
        }
      }

      const logOutboundDebugPayload = isDevMode
        ? (outboundPayload: Record<string, unknown>) => {
            const messages = Array.isArray(outboundPayload.messages)
              ? (outboundPayload.messages as Array<{ role: string; content: string }>)
              : [];
            const seenMessages = new Map<string, number>();
            const duplicateMessages: Array<{ index: number; firstIndex: number; role: string; preview: string }> = [];
            messages.forEach((msg, idx) => {
              const norm = `${msg.role}|${String(msg.content || '').replace(/\s+/g, ' ').trim()}`;
              const prevIdx = seenMessages.get(norm);
              if (prevIdx !== undefined) {
                duplicateMessages.push({
                  index: idx,
                  firstIndex: prevIdx,
                  role: msg.role,
                  preview: String(msg.content || '').slice(0, 120),
                });
              } else {
                seenMessages.set(norm, idx);
              }
            });

            try {
              console.groupCollapsed(
                `[NovelCraft][DEV] Full Outbound AI Payload (${String(outboundPayload.provider || provider).toUpperCase()}) | endpoint=${String(
                  outboundPayload.endpoint || ''
                )} | messages=${messages.length}`
              );
              if (duplicateMessages.length > 0) {
                console.warn('[NovelCraft][DEV] Duplicate messages found in outbound stack:', duplicateMessages);
              }
              console.log('Full Outbound Request Payload:', outboundPayload);
              if (messages.length > 0) {
                console.log('Outbound Messages Stack:', messages);
              }
              console.log('Outbound Conversation History Stack:', outboundPayload.conversationHistoryStack);
              console.log('Outbound Story Bible:', outboundPayload.storyBible);
              console.log('Outbound Game Bible:', outboundPayload.gameBible);
              if (outboundPayload.storyMemory) {
                console.log('Outbound Story Memory:', outboundPayload.storyMemory);
              }
            } finally {
              console.groupEnd();
            }
          }
        : undefined;

      const result = await executeStoryProgression({
        requestId,
        playerActionId,
        isRetry,
        isRequestActive: () =>
          isMountedRef.current &&
          activeRequestIdRef.current === requestId &&
          !externalSignal?.aborted,
        actionText: trimmedAction,
        canonicalAction,
        aiDirection: submittedAiDirection,
        currentTurn,
        history,
        backgrounds,
        characters,
        savedScenes,
        worldMaps: bookWorldMaps,
        mapLocations: bookMapLocations,
        mapMarkers: bookMapMarkers,
        authoritativeScene,
        activeStory,
        activeBook: bookWithLatestDirection,
        stagedCharacters,
        effectiveBackgroundId,
        aiConfig: activeAiConfig,
        playerCharacterProfile: effectivePlayerCharacterProfile,
        interactions,
        repository: assetRepository,
        getLatestAuthoritativeLocation: () =>
          latestAuthoritativeLocationRef.current.bookId === activeBookRef.current?.id
            ? latestAuthoritativeLocationRef.current.state
            : null,
        streamOverride: options?.streamOverride,
        locationTransitionTarget,
        signal: externalSignal,
        onStreamText: (accumulatedText) => {
          if (
            isMountedRef.current &&
            activeRequestIdRef.current === requestId &&
            !externalSignal?.aborted
          ) {
            autoPlaybackControllerRef.current?.handleStreamedGenerationText(
              accumulatedText,
              requestId
            );
          }
        },
        onDebugRequestPayload: logOutboundDebugPayload,
        onPhaseChange: (phase) => {
          if (
            isMountedRef.current &&
            activeRequestIdRef.current === requestId &&
            !externalSignal?.aborted
          ) {
            setGenerationPhase(phase);
          }
        },
        onTelemetry: (telemetry) => {
          if (
            isMountedRef.current &&
            activeRequestIdRef.current === requestId &&
            !externalSignal?.aborted
          ) {
            setLiveTelemetry(telemetry);
          }
        },
      });

      if (result.status === 'stale' || externalSignal?.aborted) {
        if (options?.isAutoContinuation) {
          pendingSubmissionRef.current = null;
        }
        return;
      }

      if (!isMountedRef.current || activeRequestIdRef.current !== requestId) {
        return;
      }

      if (result.status === 'duplicate_prevented') {
        pendingSubmissionRef.current = null;
        committedActionIdsRef.current.add(playerActionId);
        clearPlayerInput();
        setGenerationFailure(null);
        setCurrentTurn((prev) => ({
          ...prev,
          diagnostics: result.nextTurn.diagnostics,
        }));
        setGenerationPhase('ready');
        return;
      }

      if (result.status === 'canon_review_required') {
        setPendingCanonReview({
          pendingTurn: result.pendingTurn,
          canonReport: result.canonReport,
          collectionId: result.collectionId,
          collectionName: result.collectionName,
          preparedCommit: result.preparedCommit,
          requestId,
          playerActionId,
          submittedAiDirection,
        });
        setGenerationPhase('ready');
        return;
      }

      if (committedRequestIdsRef.current.has(requestId) || committedActionIdsRef.current.has(playerActionId)) {
        return;
      }

      committedRequestIdsRef.current.add(requestId);
      committedActionIdsRef.current.add(playerActionId);
      pendingSubmissionRef.current = null;

      if (typeof window !== 'undefined' && result.nextTurn.diagnostics) {
        (window as any).__NOVELCRAFT_LAST_DEEPSEEK_DIAGNOSTICS__ = result.nextTurn.diagnostics;
      }

      // Commit UI state ONLY after validation and IndexedDB persistence succeeded
      fishAudioService.stop();
      lastPlayedTtsToneRef.current = null;
      lastAutoPlayedNarrativeKeyRef.current = null;
      setTurnAudioKey(`turn_${result.turnTimestamp}`);
      resetNarrativePresentation();
      // Abort any in-flight manual "Detect again" from the previous turn and release
      // a manual scene override ONLY when the incoming turn represents a genuine scene change.
      redetectAbortRef.current?.abort();
      redetectAbortRef.current = null;
      setRedetectOverrideState(null);
      setLatestRedetectDecision(null);
      setRedetectFeedback({ status: 'idle' });
      if (manualInteractionOverride) {
        const nextSeg0 = result.nextTurn.segments?.[0];
        const releaseEval = shouldReleaseManualOverrideForScene({
          override: manualInteractionOverride,
          currentBookId: interactionOverrideScopeBookId,
          currentStoryId: interactionOverrideScopeStoryId,
          currentSceneId: nextSeg0?.sceneId || result.nextTurn.sceneId,
          currentBackgroundId: nextSeg0?.backgroundId || result.nextTurn.backgroundId,
          currentLocationName: nextSeg0?.locationName || result.nextTurn.locationName,
          sceneTransition: Boolean(
            nextSeg0?.sceneUpdate?.transition || result.nextTurn.sceneUpdate?.transition
          ),
          sceneTransitionReason:
            nextSeg0?.sceneUpdate?.reason || result.nextTurn.sceneUpdate?.reason || null,
          manualLocationOverride: Boolean(result.nextTurn.manualLocationOverride),
        });
        if (releaseEval.release) {
          clearManualInteractionOverride(
            interactionOverrideScopeBookId,
            interactionOverrideScopeStoryId
          );
          setManualInteractionOverride(null);
        }
      }

      setCurrentTurnBookId(activeBookRef.current?.id);
      setCurrentTurn(result.nextTurn);
      if (result.updatedBook?.authoritativeLocation || result.nextTurn.authoritativeLocation) {
        latestAuthoritativeLocationRef.current = {
          bookId: activeBookRef.current?.id,
          state:
            result.updatedBook?.authoritativeLocation ||
            result.nextTurn.authoritativeLocation ||
            null,
        };
      }
      setCurrentSegmentIndex(0);
      setViewingBeatId(null);
      clearPlayerInput();
      setGenerationFailure(null);
      setLastFailedDiagnostics(null);
      setHistory(result.nextHistory);

      // Advance/expire ONLY temporary AI Directions after successful commit (decrementing multi-turn limits).
      // Persistent state and storage are NEVER touched here.
      if (hasActiveTemporaryAiDirection(submittedAiDirection)) {
        const resolved = resolveNextAiDirectionAfterCommit(
          getCombinedAiDirectionSnapshot(),
          submittedAiDirection
        );
        temporaryAiDirectionRef.current = resolved.temporary;
        setTemporaryAiDirection(resolved.temporary);
        if (hasActiveTemporaryAiDirection(resolved.temporary)) {
          saveTemporaryAiDirectionForBook(activeBookRef.current?.id, resolved.temporary);
        } else {
          clearTemporaryAiDirectionForBook(activeBookRef.current?.id);
        }
      }

      if (result.updatedStory) {
        markStorySynced(activeBookRef.current?.id, result.updatedStory);
      }

      if (onCommitStoryProgress) {
        onCommitStoryProgress(result.updatedStory, result.updatedBook);
      } else {
        if (result.updatedStory) onUpdateActiveStory?.(result.updatedStory);
        if (result.updatedBook) await onUpdateActiveBook?.(result.updatedBook);
      }
      setGenerationPhase('ready');
    } catch (err: any) {
      if (
        !isMountedRef.current ||
        activeRequestIdRef.current !== requestId ||
        externalSignal?.aborted ||
        err?.name === 'AbortError'
      ) {
        if (options?.isAutoContinuation) {
          pendingSubmissionRef.current = null;
        }
        return;
      }
      // On failure, DO NOT clear one-turn AI Direction or pendingPlayerActionId so retries reuse the same action ID
      const failure = createGenerationFailureInfo(
        err,
        trimmedAction,
        activeAiConfig,
        submittedAiDirection,
        playerActionId
      );
      if (typeof window !== 'undefined' && failure.diagnostics) {
        (window as any).__NOVELCRAFT_LAST_DEEPSEEK_DIAGNOSTICS__ = failure.diagnostics;
      }
      console.warn('[NovelCraft] Story progression failed:', failure.category, failure.message);
      setGenerationPhase('error');
      setGenerationFailure(failure);
      setLastFailedDiagnostics(failure.diagnostics);
      setGenerationError(failure.message);
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', handleExternalAbort);
      }
      if (activeRequestIdRef.current === requestId) {
        activeRequestIdRef.current = null;
        inFlightRef.current = false;
        setLiveTelemetry(null);
      }
    }
  };

  // Persist book-specific Canon adherence & AU deviations without touching story transcript or Story Memory
  const persistBookCanonConfig = async (nextConfig: BookCanonConfig) => {
    if (activeBook) {
      const updatedBook: BookRecord = {
        ...activeBook,
        canonSettings: nextConfig,
        updatedAt: Date.now(),
      };
      await assetRepository.saveBook(updatedBook);
      await onUpdateActiveBook?.(updatedBook);
    }
    if (activeStory) {
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        canonSettings: nextConfig,
        updatedAt: Date.now(),
      };
      markStorySynced(activeBook?.id, updatedStory);
      await assetRepository.saveImportedStory(updatedStory);
      onUpdateActiveStory?.(updatedStory);
    }
  };

  const handleResolvePendingCanonReview = async (
    resolution: 'apply_canon' | 'keep_au' | 'allow_once' | 'discard'
  ) => {
    if (!pendingCanonReview) return;
    if (resolution === 'discard') {
      pendingSubmissionRef.current = null;
      setPendingCanonReview(null);
      setRepairNotice('Discarded pending turn with canon contradictions; previous story state preserved.');
      return;
    }

    let turnToCommit = pendingCanonReview.pendingTurn;
    let deviationsToSave: BookCanonDeviation[] | undefined;

    if (resolution === 'apply_canon') {
      turnToCommit = applyCanonicalCorrectionsToTurn(
        pendingCanonReview.pendingTurn,
        pendingCanonReview.canonReport.contradictions
      );
      if (turnToCommit.diagnostics) {
        turnToCommit = {
          ...turnToCommit,
          diagnostics: {
            ...turnToCommit.diagnostics,
            canonAutoCorrectedCount:
              (turnToCommit.diagnostics.canonAutoCorrectedCount || 0) +
              pendingCanonReview.canonReport.unresolvedAmbiguousCount,
          },
        };
      }
    } else if (resolution === 'keep_au') {
      deviationsToSave = pendingCanonReview.canonReport.contradictions.map((c, idx) => ({
        id: `au_dev_${Date.now().toString(36)}_${idx}`,
        entityId: c.entityId,
        entityName: c.entityName,
        attributeKey: c.attributeKey,
        canonicalValue: c.canonicalValue,
        bookOverrideValue: c.detectedValue,
        reason: 'Confirmed by player during canon contradiction check',
        provenance: 'player_manual',
        sourceType: 'canon_review_confirmation',
        sourceLabel: 'Confirmed by player during canon review',
        ...(c.detectedExcerpt ? { sourceExcerpt: c.detectedExcerpt } : {}),
        sourceClassification: 'manual_override',
        storageKind: 'explicitly_stored',
        createdAt: Date.now(),
      }));
    }

    const commitRes = await commitPreparedStoryTurn(pendingCanonReview.preparedCommit, {
      resolvedTurn: turnToCommit,
      addDeviations: deviationsToSave,
      canonCollectionId: pendingCanonReview.collectionId,
      repository: assetRepository,
      getLatestAuthoritativeLocation: () =>
        latestAuthoritativeLocationRef.current.bookId === activeBookRef.current?.id
          ? latestAuthoritativeLocationRef.current.state
          : null,
    });

    if (commitRes.status !== 'committed') {
      setPendingCanonReview(null);
      return;
    }

    committedRequestIdsRef.current.add(pendingCanonReview.requestId);
    committedActionIdsRef.current.add(pendingCanonReview.playerActionId);
    pendingSubmissionRef.current = null;

    if (typeof window !== 'undefined' && commitRes.nextTurn.diagnostics) {
      (window as any).__NOVELCRAFT_LAST_DEEPSEEK_DIAGNOSTICS__ = commitRes.nextTurn.diagnostics;
    }

    fishAudioService.stop();
    lastPlayedTtsToneRef.current = null;
    lastAutoPlayedNarrativeKeyRef.current = null;
    setTurnAudioKey(`turn_${commitRes.turnTimestamp}`);
    resetNarrativePresentation();
    setCurrentTurnBookId(activeBookRef.current?.id);
    setCurrentTurn(commitRes.nextTurn);
    if (commitRes.updatedBook?.authoritativeLocation || commitRes.nextTurn.authoritativeLocation) {
      latestAuthoritativeLocationRef.current = {
        bookId: activeBookRef.current?.id,
        state:
          commitRes.updatedBook?.authoritativeLocation ||
          commitRes.nextTurn.authoritativeLocation ||
          null,
      };
    }
    setCurrentSegmentIndex(0);
    setViewingBeatId(null);
    clearPlayerInput();
    setGenerationFailure(null);
    setLastFailedDiagnostics(null);
    setHistory(commitRes.nextHistory);

    // Advance/expire ONLY temporary AI Directions after canon-review commit.
    // Persistent state and storage are NEVER touched here.
    if (hasActiveTemporaryAiDirection(pendingCanonReview.submittedAiDirection)) {
      const resolved = resolveNextAiDirectionAfterCommit(
        getCombinedAiDirectionSnapshot(),
        pendingCanonReview.submittedAiDirection
      );
      temporaryAiDirectionRef.current = resolved.temporary;
      setTemporaryAiDirection(resolved.temporary);
      if (hasActiveTemporaryAiDirection(resolved.temporary)) {
        saveTemporaryAiDirectionForBook(activeBookRef.current?.id, resolved.temporary);
      } else {
        clearTemporaryAiDirectionForBook(activeBookRef.current?.id);
      }
    }

    if (commitRes.updatedStory) {
      markStorySynced(activeBookRef.current?.id, commitRes.updatedStory);
    }

    if (onCommitStoryProgress) {
      onCommitStoryProgress(commitRes.updatedStory, commitRes.updatedBook);
    } else {
      if (commitRes.updatedStory) onUpdateActiveStory?.(commitRes.updatedStory);
      if (commitRes.updatedBook) await onUpdateActiveBook?.(commitRes.updatedBook);
    }

    setPendingCanonReview(null);
    setGenerationPhase('ready');
    if (resolution === 'apply_canon') {
      setRepairNotice('Applied canonical correction and committed story turn.');
    } else if (resolution === 'keep_au') {
      setRepairNotice('Saved book-specific AU deviation and committed story turn.');
    }
  };

  // Persist pending assets registry atomically to both activeStory and activeBook
  const persistPendingRegistry = async (nextRegistry: PendingAssetsRegistry) => {
    const res = await persistPendingAssetsRegistryUpdate({
      nextRegistry,
      activeBook,
      activeStory,
      repo: assetRepository,
    });
    if (res.updatedStory) {
      markStorySynced(activeBook?.id, res.updatedStory);
    }
    setLocalPendingRegistryOverride(res.nextRegistry);
    if (onCommitStoryProgress) {
      onCommitStoryProgress(res.updatedStory, res.updatedBook);
    } else {
      if (res.updatedBook) await onUpdateActiveBook?.(res.updatedBook);
      if (res.updatedStory) onUpdateActiveStory?.(res.updatedStory);
    }
  };

  const handleSceneInitialized = async (savedBg: BackgroundAsset) => {
    const oldSceneId = initializingScene?.id || currentTurn.backgroundId;
    let nextRegistry = removeInitializedSceneFromPending(
      effectivePendingRegistry,
      savedBg.id,
      savedBg.name
    );
    if (oldSceneId) {
      nextRegistry = removeInitializedSceneFromPending(
        nextRegistry,
        oldSceneId,
        initializingScene?.name
      );
    }

    // Update active book linked backgroundIds + pending registry
    if (activeBook) {
      const nextBgIds = Array.from(new Set([...(activeBook.backgroundIds || []), savedBg.id]));
      const updatedBook: BookRecord = {
        ...activeBook,
        backgroundIds: nextBgIds,
        pendingAssets: nextRegistry,
        updatedAt: Date.now(),
      };
      await assetRepository.saveBook(updatedBook);
      await onUpdateActiveBook?.(updatedBook);
    }

    // Update current turn & active story if current turn or active segment background matches
    const matchesCurrent =
      areLocationsEquivalent(currentTurn.backgroundId, oldSceneId) ||
      areLocationsEquivalent(currentTurn.backgroundId, savedBg.id) ||
      areLocationsEquivalent(effectiveBackgroundId, oldSceneId) ||
      areLocationsEquivalent(effectiveBackgroundId, savedBg.id);

    if (matchesCurrent) {
      setCurrentTurn((prev) => ({
        ...prev,
        backgroundId: savedBg.id,
        locationName: savedBg.name,
        locationDescription: savedBg.description || prev.locationDescription,
        segments: prev.segments?.map((seg, idx) =>
          idx === currentSegmentIndex ||
          areLocationsEquivalent(seg.backgroundId, oldSceneId) ||
          areLocationsEquivalent(seg.locationName, savedBg.name)
            ? {
                ...seg,
                backgroundId: savedBg.id,
                locationName: savedBg.name,
                locationDescription: savedBg.description || seg.locationDescription,
              }
            : seg
        ),
      }));
    }

    if (activeStory) {
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        pendingAssets: nextRegistry,
        continuationPoint: {
          ...activeStory.continuationPoint,
          backgroundId: matchesCurrent ? savedBg.id : activeStory.continuationPoint.backgroundId,
          locationName: matchesCurrent
            ? savedBg.name
            : activeStory.continuationPoint.locationName,
          locationDescription: matchesCurrent
            ? savedBg.description || activeStory.continuationPoint.locationDescription
            : activeStory.continuationPoint.locationDescription,
        },
        updatedAt: Date.now(),
      };
      markStorySynced(activeBook?.id, updatedStory);
      await assetRepository.saveImportedStory(updatedStory);
      onUpdateActiveStory?.(updatedStory);
    }

    await onRefreshAssets?.();
    setInitializingScene(null);
    setRepairNotice(`Scene "${savedBg.name}" initialized and added to your active book.`);
  };

  const handleApplyManualLocation = async (params: {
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
  }) => {
    const now = Date.now();
    const allKnownBgs = [
      ...backgrounds,
      ...(allLibraryBackgrounds || []).filter((b) => !backgrounds.some((e) => e.id === b.id)),
    ];
    const matchedBg = allKnownBgs.find((b) => b.id === params.backgroundId) || null;
    const matchedOrg = matchedBg ? resolveBackgroundOrganization(matchedBg) : null;

    const isVariantOnlySwitch = Boolean(params.variantOnly && matchedBg);
    const prevPhysicalName =
      authoritativeLocation?.physicalLocationName ||
      authoritativeLocation?.locationName ||
      effectiveLocationName ||
      '';

    const nextAuthLocation = isVariantOnlySwitch && matchedBg
      ? applyVisualVariantChange({
          prevState: authoritativeLocation,
          background: matchedBg,
          sceneId: params.sceneId,
          timestamp: now,
        })
      : params.manualLocationOverride
      ? applyManualLocationCorrection({
          prevState: authoritativeLocation,
          locationId: params.backgroundId,
          locationName: params.locationName,
          locationDescription: params.locationDescription,
          sceneId: params.sceneId,
          backgrounds: allKnownBgs,
          physicalLocationName: params.physicalLocationName || matchedOrg?.physicalLocation,
          visualVariant: params.visualVariant || matchedOrg?.visualVariant,
          category: params.category || matchedOrg?.category,
          timestamp: now,
        })
      : {
          locationId: params.backgroundId,
          locationName: params.physicalLocationName || params.locationName,
          physicalLocationName:
            params.physicalLocationName ||
            matchedOrg?.physicalLocation ||
            params.locationName,
          physicalLocationKey:
            matchedOrg?.physicalLocationKey ||
            authoritativeLocation?.physicalLocationKey,
          backgroundId: matchedBg?.id || params.backgroundId,
          ...(params.visualVariant || matchedOrg?.visualVariant
            ? { visualVariant: params.visualVariant || matchedOrg?.visualVariant }
            : {}),
          ...(params.category || matchedOrg?.category
            ? { category: params.category || matchedOrg?.category }
            : {}),
          ...(params.locationDescription ? { locationDescription: params.locationDescription } : {}),
          ...(params.sceneId ? { sceneId: params.sceneId } : {}),
          source: 'initialization' as const,
          overrideActive: false,
          version: (authoritativeLocation?.version ?? 0) + 1,
          updatedAt: now,
          lastConfirmedTransition: authoritativeLocation?.lastConfirmedTransition || {
            toLocationId: params.backgroundId,
            toLocationName: params.physicalLocationName || params.locationName,
            source: 'initialization' as const,
            reason: 'Manual location lock released by user',
            timestamp: now,
          },
          pendingJourney: null,
          unmatchedDestination: null,
          pendingConfirmation: null,
          lastDecision: {
            timestamp: now,
            aiProposedTransition: false,
            detectionStatus: 'no_change' as const,
            acceptedLocationId: params.backgroundId,
            acceptedLocationName: params.physicalLocationName || params.locationName,
            physicalLocationName:
              params.physicalLocationName ||
              matchedOrg?.physicalLocation ||
              params.locationName,
            selectedBackgroundId: matchedBg?.id || params.backgroundId,
            selectedVisualVariant: params.visualVariant || matchedOrg?.visualVariant,
            backgroundMatched: Boolean(matchedBg),
            accepted: true,
            didTransition: false,
            journeyPending: false,
            locationSource: 'initialization' as const,
            overrideActive: false,
            decisionReason: `Manual location override released for ${params.locationName}.`,
          },
        };

    // Synchronously update latest authoritative location ref BEFORE any async await
    // so an in-flight AI response cannot overwrite the user's manual selection.
    latestAuthoritativeLocationRef.current = {
      bookId: activeBookRef.current?.id,
      state: nextAuthLocation,
    };

    const resolvedLocationLabel =
      nextAuthLocation.physicalLocationName || nextAuthLocation.locationName;
    const resolvedBgId = nextAuthLocation.backgroundId || nextAuthLocation.locationId;
    const manualSceneUpdate = {
      transition: false,
      location: resolvedLocationLabel,
      locationId: resolvedBgId,
      ...(nextAuthLocation.locationDescription
        ? { sceneDescription: nextAuthLocation.locationDescription }
        : {}),
      reason: isVariantOnlySwitch
        ? ('variant_change' as const)
        : params.manualLocationOverride
        ? ('manual_override' as const)
        : ('scene_continuity' as const),
    };

    // Update currentTurn AND all remaining segments (idx >= currentSegmentIndex) so advancing beats
    // within the same turn never reverts to the previous incorrect AI location.
    const updatedSegments = currentTurn.segments?.map((seg, idx) =>
      idx >= currentSegmentIndex
        ? {
            ...seg,
            sceneId: nextAuthLocation.sceneId,
            backgroundId: resolvedBgId,
            locationName: resolvedLocationLabel,
            locationDescription: nextAuthLocation.locationDescription,
            sceneUpdate: manualSceneUpdate,
            locationDecision: nextAuthLocation.lastDecision,
            ...(seg.beatSceneState
              ? {
                  beatSceneState: {
                    ...seg.beatSceneState,
                    locationId: resolvedBgId,
                    locationName: resolvedLocationLabel,
                    ...(nextAuthLocation.locationDescription
                      ? { locationDescription: nextAuthLocation.locationDescription }
                      : {}),
                    ...(nextAuthLocation.sceneId ? { sceneId: nextAuthLocation.sceneId } : {}),
                  },
                }
              : {}),
          }
        : seg
    );

    const updatedTurnBeatSceneState = currentTurn.beatSceneState
      ? {
          ...currentTurn.beatSceneState,
          locationId: resolvedBgId,
          locationName: resolvedLocationLabel,
          ...(nextAuthLocation.locationDescription
            ? { locationDescription: nextAuthLocation.locationDescription }
            : {}),
          ...(nextAuthLocation.sceneId ? { sceneId: nextAuthLocation.sceneId } : {}),
        }
      : undefined;

    // Only release prior-scene interaction override when physical location actually changed
    if (!isVariantOnlySwitch) {
      redetectAbortRef.current?.abort();
      redetectAbortRef.current = null;
      setRedetectOverrideState(null);
      setLatestRedetectDecision(null);
      setRedetectFeedback({ status: 'idle' });
      if (manualInteractionOverride) {
        const releaseEval = shouldReleaseManualOverrideForScene({
          override: manualInteractionOverride,
          currentBookId: interactionOverrideScopeBookId,
          currentStoryId: interactionOverrideScopeStoryId,
          currentSceneId: nextAuthLocation.sceneId,
          currentBackgroundId: resolvedBgId,
          currentLocationName: resolvedLocationLabel,
          manualLocationOverride: params.manualLocationOverride,
        });
        if (releaseEval.release) {
          clearManualInteractionOverride(
            interactionOverrideScopeBookId,
            interactionOverrideScopeStoryId
          );
          setManualInteractionOverride(null);
        }
      }
    }

    setCurrentTurnBookId(activeBookRef.current?.id);
    setCurrentTurn((prev) => ({
      ...prev,
      sceneId: nextAuthLocation.sceneId,
      backgroundId: resolvedBgId,
      locationName: resolvedLocationLabel,
      locationDescription: nextAuthLocation.locationDescription,
      manualLocationOverride: nextAuthLocation.overrideActive,
      locationSource: nextAuthLocation.source,
      locationVersion: nextAuthLocation.version,
      locationDecision: nextAuthLocation.lastDecision,
      authoritativeLocation: nextAuthLocation,
      sceneUpdate: manualSceneUpdate,
      ...(updatedTurnBeatSceneState ? { beatSceneState: updatedTurnBeatSceneState } : {}),
      ...(updatedSegments ? { segments: updatedSegments } : {}),
    }));

    if (activeStory) {
      const physicalLocationChanged =
        !isVariantOnlySwitch &&
        params.manualLocationOverride &&
        (!prevPhysicalName ||
          !arePhysicalLocationsEquivalent(prevPhysicalName, resolvedLocationLabel));

      const existingHistory = activeStory.storyMemory?.locationHistory || [];
      let nextLocationHistory = existingHistory;
      if (physicalLocationChanged) {
        const manualHistoryEntry: StoryLocationTransitionEntry = {
          location: resolvedLocationLabel,
          physicalLocation: resolvedLocationLabel,
          locationId: resolvedBgId,
          backgroundId: matchedBg?.id || resolvedBgId,
          ...(nextAuthLocation.visualVariant
            ? { visualVariant: nextAuthLocation.visualVariant }
            : {}),
          ...(prevPhysicalName ? { previousLocation: prevPhysicalName } : {}),
          source: 'manual',
          cause: 'Manual location selection by user',
          ...(storyPlayClock?.currentDate ? { inBookDate: storyPlayClock.currentDate } : {}),
          ...(storyPlayClock?.time ? { inBookTime: storyPlayClock.time } : {}),
          ...(storyPlayClock?.timeOfDay ? { timeOfDay: storyPlayClock.timeOfDay } : {}),
          turnId: currentTurn.turnId || `manual_${now}`,
          timestamp: now,
        };
        nextLocationHistory = [...existingHistory, manualHistoryEntry].slice(-40);
      }

      const updatedMemory = activeStory.storyMemory
        ? {
            ...activeStory.storyMemory,
            currentLocation: resolvedLocationLabel,
            currentLocationId: resolvedBgId,
            locationHistory: nextLocationHistory,
            updatedAt: now,
          }
        : undefined;
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        ...(updatedMemory ? { storyMemory: updatedMemory } : {}),
        continuationPoint: {
          ...activeStory.continuationPoint,
          sceneId: nextAuthLocation.sceneId,
          backgroundId: resolvedBgId,
          locationName: resolvedLocationLabel,
          locationDescription: nextAuthLocation.locationDescription,
          manualLocationOverride: nextAuthLocation.overrideActive,
          locationSource: nextAuthLocation.source,
          locationVersion: nextAuthLocation.version,
          locationDecision: nextAuthLocation.lastDecision,
          authoritativeLocation: nextAuthLocation,
          sceneUpdate: manualSceneUpdate,
          ...(updatedTurnBeatSceneState ? { beatSceneState: updatedTurnBeatSceneState } : {}),
          ...(updatedSegments ? { segments: updatedSegments } : {}),
        },
        updatedAt: now,
      };
      markStorySynced(activeBook?.id, updatedStory);
      await assetRepository.saveImportedStory(updatedStory);
      onUpdateActiveStory?.(updatedStory);
    }

    if (activeBook) {
      const updatedBook: BookRecord = {
        ...activeBook,
        authoritativeLocation: nextAuthLocation,
        ...(activeBook.timeEngine
          ? {
              timeEngine: {
                ...activeBook.timeEngine,
                currentLocation: resolvedLocationLabel,
              },
            }
          : {}),
        updatedAt: now,
      };
      await assetRepository.saveBook(updatedBook);
      await onUpdateActiveBook?.(updatedBook);
    }

    if (!isVariantOnlySwitch) {
      setIsLocationModalOpen(false);
    }
    if (params.openInitAfterSave) {
      setInitializingScene({
        id: resolvedBgId,
        name: resolvedLocationLabel,
        aliases: [],
        description: nextAuthLocation.locationDescription || '',
        detectedAt: now,
        skipped: false,
      });
    } else if (isVariantOnlySwitch) {
      setRepairNotice(
        `Switched visual variant for "${resolvedLocationLabel}" to ${
          nextAuthLocation.visualVariant || matchedBg?.name || resolvedBgId
        } without changing physical location.`
      );
    } else {
      setRepairNotice(
        params.manualLocationOverride
          ? `Location set to "${resolvedLocationLabel}" (manual override persists until a validated physical transition).`
          : `Location lock released for "${resolvedLocationLabel}".`
      );
    }
  };

  const handleDismissPendingLocationConfirmation = async () => {
    if (!authoritativeLocation?.pendingConfirmation) return;
    const now = Date.now();
    const nextAuthLocation = dismissPendingLocationConfirmation(authoritativeLocation, now);
    if (!nextAuthLocation) return;

    setCurrentTurn((prev) => ({
      ...prev,
      locationDecision: nextAuthLocation.lastDecision,
      authoritativeLocation: nextAuthLocation,
    }));

    if (activeStory) {
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        continuationPoint: {
          ...activeStory.continuationPoint,
          locationDecision: nextAuthLocation.lastDecision,
          authoritativeLocation: nextAuthLocation,
        },
        updatedAt: now,
      };
      markStorySynced(activeBook?.id, updatedStory);
      await assetRepository.saveImportedStory(updatedStory);
      onUpdateActiveStory?.(updatedStory);
    }

    if (activeBook) {
      const updatedBook: BookRecord = {
        ...activeBook,
        authoritativeLocation: nextAuthLocation,
        updatedAt: now,
      };
      await assetRepository.saveBook(updatedBook);
      await onUpdateActiveBook?.(updatedBook);
    }
  };

  const handleSelectGoToLocation = async (target: ExplicitLocationTransitionTarget) => {
    if (inFlightRef.current || isGenerating || isNarrativeStage || isNarrativeFadingOut) {
      return;
    }
    const alreadyHere = isSameDestinationAsCurrent(target, {
      id: effectiveBackgroundId,
      backgroundId: effectiveBackgroundId,
      name: effectiveLocationName || currentBackground?.name,
      sceneId: authoritativeScene?.id,
    });
    if (alreadyHere) {
      setIsGoToLocationOpen(false);
      setRepairNotice(
        `You are already at "${effectiveLocationName || target.destinationName}".`
      );
      return;
    }

    setIsGoToLocationOpen(false);
    await handleAdvanceStory(
      createLocationTransitionAction(formatExplicitLocationTransitionAction(target)),
      undefined,
      {
        locationTransitionTarget: target,
      }
    );
  };

  const handleCharacterInitialized = async (savedChar: CharacterAsset) => {
    const oldCharId = initializingCharacter?.id || '';
    let nextRegistry = removeInitializedCharacterFromPending(
      effectivePendingRegistry,
      savedChar.id,
      savedChar.name
    );
    if (oldCharId) {
      nextRegistry = removeInitializedCharacterFromPending(
        nextRegistry,
        oldCharId,
        initializingCharacter?.name
      );
    }

    if (activeBook) {
      const nextCharIds = Array.from(new Set([...(activeBook.characterIds || []), savedChar.id]));
      const updatedBook: BookRecord = {
        ...activeBook,
        characterIds: nextCharIds,
        pendingAssets: nextRegistry,
        updatedAt: Date.now(),
      };
      await assetRepository.saveBook(updatedBook);
      await onUpdateActiveBook?.(updatedBook);
    }

    // Remap current turn placement characterId to canonical initialized ID so sprite renders immediately
    const targetOldKey = normalizeComparisonKey(oldCharId);
    const updatedTurnChars = currentTurn.characters.map((pl) => {
      if (
        normalizeComparisonKey(pl.characterId) === targetOldKey ||
        (pl.characterName && normalizeComparisonKey(pl.characterName) === normalizeComparisonKey(savedChar.name))
      ) {
        return {
          ...pl,
          characterId: savedChar.id,
          characterName: savedChar.name,
        };
      }
      return pl;
    });

    setCurrentTurn((prev) => ({
      ...prev,
      characters: updatedTurnChars,
    }));

    if (activeStory) {
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        pendingAssets: nextRegistry,
        detectedCharacters: Array.from(
          new Set([...(activeStory.detectedCharacters || []), savedChar.name])
        ),
        continuationPoint: {
          ...activeStory.continuationPoint,
          characters: updatedTurnChars,
        },
        updatedAt: Date.now(),
      };
      markStorySynced(activeBook?.id, updatedStory);
      await assetRepository.saveImportedStory(updatedStory);
      onUpdateActiveStory?.(updatedStory);
    }

    await onRefreshAssets?.();
    setInitializingCharacter(null);
    setRepairNotice(`Character "${savedChar.name}" initialized and linked to your active book.`);
  };

  const handleSkipScene = async (sceneId: string) => {
    const nextRegistry = markPendingSceneSkipped(effectivePendingRegistry, sceneId);
    await persistPendingRegistry(nextRegistry);
    setInitializingScene(null);
  };

  const handleSkipCharacter = async (charId: string) => {
    const nextRegistry = markPendingCharacterSkipped(effectivePendingRegistry, charId);
    await persistPendingRegistry(nextRegistry);
    setInitializingCharacter(null);
  };

  const handleDismissPendingScene = async (sceneId: string, scene?: PendingSceneAsset) => {
    const res = await dismissPendingSceneAndPersist({
      sceneId,
      sceneName: scene?.name,
      currentRegistry: effectivePendingRegistry,
      activeBook,
      activeStory,
      repo: assetRepository,
    });
    if (res.updatedStory) {
      markStorySynced(activeBook?.id, res.updatedStory);
    }
    setLocalPendingRegistryOverride(res.nextRegistry);
    if (onCommitStoryProgress) {
      onCommitStoryProgress(res.updatedStory, res.updatedBook);
    } else {
      if (res.updatedBook) await onUpdateActiveBook?.(res.updatedBook);
      if (res.updatedStory) onUpdateActiveStory?.(res.updatedStory);
    }
  };

  const handleDismissPendingCharacter = async (
    charId: string,
    character?: PendingCharacterAsset
  ) => {
    const res = await dismissPendingCharacterAndPersist({
      characterId: charId,
      characterName: character?.name,
      currentRegistry: effectivePendingRegistry,
      activeBook,
      activeStory,
      repo: assetRepository,
    });
    if (res.updatedStory) {
      markStorySynced(activeBook?.id, res.updatedStory);
    }
    setLocalPendingRegistryOverride(res.nextRegistry);
    if (onCommitStoryProgress) {
      onCommitStoryProgress(res.updatedStory, res.updatedBook);
    } else {
      if (res.updatedBook) await onUpdateActiveBook?.(res.updatedBook);
      if (res.updatedStory) onUpdateActiveStory?.(res.updatedStory);
    }
  };

  const openInitializeCharacterForPlacement = (placement: SceneCharacterPlacement) => {
    // If character exists and is using age-based appearance, open Appearance Modal scoped to activeBook
    const existingChar = resolveCharacterAsset(
      placement.characterId,
      placement.characterName,
      characters
    );
    const bookState = existingChar
      ? getBookCharacterAgeState(activeBook, existingChar, allBooks)
      : null;
    const hasKnownAge = Boolean(
      existingChar &&
        (bookState?.currentAge !== undefined ||
          bookState?.ageStatus === 'ambiguous_review' ||
          typeof existingChar.currentAge === 'number' ||
          existingChar.pendingAppearanceAge !== undefined ||
          Object.keys(existingChar.ageAppearances || {}).length > 0 ||
          (existingChar.age && /^\d+$/.test(existingChar.age.trim())))
    );
    if (existingChar && hasKnownAge) {
      setAppearanceModalChar({
        char: existingChar,
        targetAge:
          bookState?.pendingAppearanceAge ??
          bookState?.currentAge ??
          existingChar.pendingAppearanceAge ??
          existingChar.currentAge ??
          12,
      });
      return;
    }

    const existingPending = effectivePendingRegistry.characters.find(
      (c) => normalizeComparisonKey(c.id) === normalizeComparisonKey(placement.characterId)
    );
    if (existingPending) {
      setInitializingCharacter(existingPending);
      return;
    }
    const missingFromTurn = missingForCurrentTurn.missingCharacters.find(
      (c) => normalizeComparisonKey(c.id) === normalizeComparisonKey(placement.characterId)
    );
    setInitializingCharacter(
      missingFromTurn || {
        id: placement.characterId,
        name: placement.characterName || prettifyAssetName(placement.characterId),
        expressionRequested: placement.expression || 'neutral',
        aliases: [],
        description: '',
        detectedAt: Date.now(),
        skipped: false,
      }
    );
  };

  const handleAgePolicyDecision = async (
    char: CharacterAsset,
    decision: 'keep_previous' | 'decide_later'
  ) => {
    if (activeBook) {
      const res = await applyBookCharacterAgePolicyDecision(activeBook, char, decision);
      await onUpdateActiveBook?.(res.book);
      await onRefreshAssets?.();
      setRepairNotice(
        decision === 'keep_previous'
          ? `${char.name} will continue displaying their Age ${res.state.currentAppearanceAge ?? 'previous'} sprite in "${activeBook.title}".`
          : `Deferred new appearance for ${char.name} in "${activeBook.title}". Showing silhouette placeholder until initialized.`
      );
      return;
    }

    const updated = applyCharacterAgePolicyDecision(char, decision);
    await assetRepository.saveCharacter(updated);
    await onRefreshAssets?.();
    setRepairNotice(
      decision === 'keep_previous'
        ? `${char.name} will continue displaying their Age ${updated.currentAppearanceAge ?? 'previous'} sprite.`
        : `Deferred new appearance for ${char.name}. Showing silhouette placeholder until initialized.`
    );
  };

  // Preset simulation for testing
  const handleSimulate = (preset: string) => {
    autoPlaybackControllerRef.current?.stop();
    setGenerationError(null);
    fishAudioService.stop();
    lastAutoPlayedNarrativeKeyRef.current = null;
    setTurnAudioKey(`sim_${preset}_${Date.now()}`);
    setHistory((prev) => [
      ...prev,
      {
        id: `hist_sim_${Date.now()}`,
        speaker: currentTurn.speaker,
        dialogue: currentTurn.dialogue,
        narration: currentTurn.narration,
      },
    ]);
    const simTurn = AiOrchestrator.getPresetSimulationTurn(preset, backgrounds, characters);
    resetNarrativePresentation();
    setCurrentTurn(simTurn);
    setCurrentSegmentIndex(0);
    setViewingBeatId(null);
  };

  // Play / Pause / Resume / Stop narrative TTS using the independent Narrator voice
  const handlePlayNarrativeAudio = React.useCallback(
    async (opts: {
      messageId: string;
      narrationText: string;
      toneOverride?: string;
      isAutoTriggered?: boolean;
      forcePlay?: boolean;
    }) => {
      if (!opts.isAutoTriggered) {
        setTtsErrorModal(null);
      }
      try {
        await fishAudioService.playNarration({
          messageId: opts.messageId,
          narrationText: opts.narrationText,
          bookId: activeBook?.id || null,
          bookVoiceRouting: activeBook?.voiceRouting || null,
          apiKey: aiConfig.fishAudioApiKey,
          toneOverride: opts.toneOverride || 'auto',
          forcePlay: opts.forcePlay,
        });
      } catch (err: any) {
        if (opts.isAutoTriggered) {
          // Silently degrade on passive browser autoplay restrictions or transient background errors
          console.warn('[NovelCraft] Auto narrative TTS skipped:', err?.message || err);
          return;
        }
        const isAuthOrCreditError =
          err instanceof FishAudioTtsError ? err.isAuthOrCreditError : false;
        const isPremiumModelFailure =
          err instanceof FishAudioTtsError ? err.isPremiumModelFailure : false;
        const failedModel =
          err instanceof FishAudioTtsError ? err.model : undefined;
        setTtsErrorModal({
          message:
            err?.message ||
            'Unable to generate or play Fish Audio narration. Please check your settings and try again.',
          isAuthOrCreditError,
          isPremiumModelFailure,
          model: failedModel,
        });
      }
    },
    [aiConfig.fishAudioApiKey, activeBook?.id, activeBook?.voiceRouting]
  );

  // Stop narrative audio immediately if user turns off Narrative Voice Playback mid-clip
  useEffect(() => {
    if (!fishNarrativeTtsEnabled && ttsState.activeMode === 'narrative') {
      fishAudioService.stop();
    }
  }, [fishNarrativeTtsEnabled, ttsState.activeMode]);

  useEffect(() => {
    if (!fishDialogueTtsEnabled && ttsState.activeMode === 'dialogue') {
      fishAudioService.stop();
    }
  }, [fishDialogueTtsEnabled, ttsState.activeMode]);

  // Automatically read displayed narrative segment aloud when Narrative TTS + Auto-speak are active
  // Yields completely while Automatic Story Playback is active so there is only one playback owner.
  useEffect(() => {
    if (
      autoPlaybackState.isActive ||
      presentationStage !== 'NARRATIVE' ||
      !narrativeTtsPreview ||
      !fishNarrativeTtsEnabled ||
      !fishAutoPlayNarrative ||
      isAudioMuted ||
      !hasFishAudioCredentials
    ) {
      return;
    }
    if (lastAutoPlayedNarrativeKeyRef.current === activeNarrativeAudioId) {
      return;
    }
    lastAutoPlayedNarrativeKeyRef.current = activeNarrativeAudioId;
    void handlePlayNarrativeAudio({
      messageId: activeNarrativeAudioId,
      narrationText: effectiveNarration,
      isAutoTriggered: true,
    });
  }, [
    autoPlaybackState.isActive,
    presentationStage,
    narrativeTtsPreview,
    effectiveNarration,
    activeNarrativeAudioId,
    fishNarrativeTtsEnabled,
    fishAutoPlayNarrative,
    isAudioMuted,
    hasFishAudioCredentials,
    handlePlayNarrativeAudio,
  ]);

  // Keep latest callbacks accessible to AutoStoryPlaybackController without recreating the controller
  autoCallbacksRef.current = {
    dismissNarrative: () => {
      completeNarrativeDismissal();
    },
    advanceDialogueSegment: () => {
      fishAudioService.stop();
      resetNarrativePresentation();
      setCurrentSegmentIndex((prev) => {
        const total = currentTurn.segments?.length || 1;
        return prev < total - 1 ? prev + 1 : prev;
      });
    },
    requestContinueGeneration: (signal: AbortSignal) => {
      return handleAdvanceStory(createContinueSceneAction(), undefined, {
        signal,
        isAutoContinuation: true,
      });
    },
    abortGeneration: () => {
      if (inFlightRef.current) {
        activeRequestIdRef.current = null;
        inFlightRef.current = false;
        setGenerationPhase('idle');
        setLiveTelemetry(null);
      }
    },
    advancePlayerTurnDialogue: () => {
      void handleAdvanceStory(createContinueSceneAction(), undefined, {
        isAutoContinuation: true,
      });
    },
  };

  const getOrCreateAutoPlaybackController = React.useCallback((): AutoStoryPlaybackController => {
    if (!autoPlaybackControllerRef.current) {
      autoPlaybackControllerRef.current = new AutoStoryPlaybackController(fishAudioService, {
        onDismissNarrative: () => autoCallbacksRef.current.dismissNarrative(),
        onAdvanceDialogueSegment: () => autoCallbacksRef.current.advanceDialogueSegment(),
        onRequestContinueGeneration: (signal) =>
          autoCallbacksRef.current.requestContinueGeneration(signal),
        onAbortGeneration: () => autoCallbacksRef.current.abortGeneration(),
        onAudioError: (err) => {
          if (
            err instanceof FishAudioTtsError &&
            (err.isPremiumModelFailure || err.model === 's3-pro')
          ) {
            setTtsErrorModal({
              message: err.message,
              isAuthOrCreditError: err.isAuthOrCreditError,
              isPremiumModelFailure: err.isPremiumModelFailure,
              model: err.model,
            });
          }
        },
        onStateChange: (snapshot) => {
          autoPlaybackActiveRef.current = snapshot.isActive;
          setAutoPlaybackState(snapshot);
        },
      });
    }
    return autoPlaybackControllerRef.current;
  }, []);

  const hasBlockingAutoPlaybackModal = Boolean(
    pendingCanonReview ||
      initializingScene ||
      initializingCharacter ||
      appearanceModalChar ||
      isGoToLocationOpen ||
      hasExternalModalOpen
  );

  const buildCurrentAutoPlaybackContext = React.useCallback((): AutoPlaybackTurnContext => {
    return {
      turn: currentTurn,
      turnAudioKey,
      currentSegmentIndex,
      isNarrativeDismissed,
      isGenerating,
      hasBlockingModal: hasBlockingAutoPlaybackModal,
      playerIdentity: resolvedPlayerIdentity,
      characters,
      bookId: activeBook?.id || null,
      bookVoiceRouting: activeBook?.voiceRouting || null,
      apiKey: aiConfig.fishAudioApiKey,
      fishSettings: fishAudioSettings,
      messageToneOverrides,
      customToneInputs: customToneInputsRef.current,
      recentHistory: activeRecentTtsHistory,
      storyMemory: activeStory?.storyMemory || null,
    };
  }, [
    currentTurn,
    turnAudioKey,
    currentSegmentIndex,
    isNarrativeDismissed,
    isGenerating,
    hasBlockingAutoPlaybackModal,
    resolvedPlayerIdentity,
    characters,
    activeBook?.id,
    activeBook?.voiceRouting,
    aiConfig.fishAudioApiKey,
    fishAudioSettings,
    messageToneOverrides,
    customToneInputs,
    activeRecentTtsHistory,
    activeStory?.storyMemory,
  ]);

  const handleStartAutoPlayback = React.useCallback(() => {
    setTtsErrorModal(null);
    if (fishAudioService.getMuted()) {
      fishAudioService.setMuted(false);
    }
    const controller = getOrCreateAutoPlaybackController();
    controller.start(buildCurrentAutoPlaybackContext());
  }, [getOrCreateAutoPlaybackController, buildCurrentAutoPlaybackContext]);

  const handleStopAutoPlayback = React.useCallback(() => {
    autoPlaybackControllerRef.current?.stop();
  }, []);

  const handleTogglePauseAutoPlayback = React.useCallback(() => {
    const controller = autoPlaybackControllerRef.current;
    if (!controller) return;
    if (controller.getSnapshot().status === 'paused') {
      void controller.resume();
    } else if (controller.getSnapshot().status === 'playing') {
      controller.pause();
    }
  }, []);

  // Keep Automatic Story Playback synchronized with beat, turn, generation, and voice state
  useEffect(() => {
    if (!autoPlaybackState.isActive) return;
    const controller = getOrCreateAutoPlaybackController();
    controller.syncTurnState(buildCurrentAutoPlaybackContext());
  }, [
    autoPlaybackState.isActive,
    getOrCreateAutoPlaybackController,
    buildCurrentAutoPlaybackContext,
  ]);

  // Stop Automatic Story Playback and any active voice dictation cleanly if the user switches books or stories
  const activeBookIdForAutoRef = useRef<string | undefined>(activeBook?.id);
  const activeStoryIdForAutoRef = useRef<string | undefined>(activeStory?.id);
  useEffect(() => {
    if (
      activeBookIdForAutoRef.current !== activeBook?.id ||
      activeStoryIdForAutoRef.current !== activeStory?.id
    ) {
      activeBookIdForAutoRef.current = activeBook?.id;
      activeStoryIdForAutoRef.current = activeStory?.id;
      if (autoPlaybackActiveRef.current) {
        autoPlaybackControllerRef.current?.stop();
      }
      dictationControllerRef.current?.interruptSafely(
        'Microphone stopped because the book or story changed.'
      );
    }
  }, [activeBook?.id, activeStory?.id]);

  // Safely stop microphone dictation if the scene/location changes or while narrative/generation locks input
  const prevDictationSceneKeyRef = useRef<string>(`${currentTurn.sceneId || ''}|${effectiveBackgroundId || ''}`);
  useEffect(() => {
    const nextSceneKey = `${currentTurn.sceneId || ''}|${effectiveBackgroundId || ''}`;
    if (prevDictationSceneKeyRef.current !== nextSceneKey) {
      prevDictationSceneKeyRef.current = nextSceneKey;
      dictationControllerRef.current?.interruptSafely(
        'Microphone stopped safely on scene change. Your text has been preserved.'
      );
    }
  }, [currentTurn.sceneId, effectiveBackgroundId]);

  useEffect(() => {
    if ((isNarrativeStage || isGenerating) && dictationControllerRef.current?.isActivelyDictating()) {
      dictationControllerRef.current.interruptSafely();
    }
  }, [isNarrativeStage, isGenerating]);

  // Stop Automatic Story Playback if the user explicitly mutes audio
  useEffect(() => {
    if (isAudioMuted && autoPlaybackActiveRef.current) {
      autoPlaybackControllerRef.current?.stop();
    }
  }, [isAudioMuted]);

  const handleToggleNarrativeTtsEnabled = React.useCallback(() => {
    const nextEnabled = !fishNarrativeTtsEnabled;
    if (!nextEnabled && ttsState.activeMode === 'narrative') {
      fishAudioService.stop();
    }
    const updated = updateFishAudioSettings({ narrativeTtsEnabled: nextEnabled });
    setFishAudioSettings(updated);
    autoPlaybackControllerRef.current?.handleVoiceSettingsChanged();
  }, [fishNarrativeTtsEnabled, ttsState.activeMode]);

  const handlePlayBeatSequence = async (opts: {
    baseMessageId: string;
    narrationText?: string;
    dialogueText?: string;
    speaker?: string;
    toneOverride?: string;
    recentHistoryOverride?: RecentDialogueTurnContext[];
    isCurrentStageBeat?: boolean;
  }) => {
    setTtsErrorModal(null);
    try {
      const items: FishAudioSequenceItem[] = [];
      if (opts.narrationText && stripMarkdownForNarrationTts(opts.narrationText)) {
        items.push({
          mode: 'narrative',
          messageId: `${opts.baseMessageId}__narr`,
          narrationText: opts.narrationText,
          bookId: activeBook?.id || null,
          bookVoiceRouting: activeBook?.voiceRouting || null,
          apiKey: aiConfig.fishAudioApiKey,
        });
      }
      if (opts.dialogueText && stripStageDirectionsForTts(opts.dialogueText)) {
        const resolvedChar =
          opts.isCurrentStageBeat
            ? activeSpeakerCharacter
            : opts.speaker
            ? resolveCharacterAsset(undefined, opts.speaker, characters)
            : null;
        const profName = effectivePlayerCharacterProfile?.name || stageDiagnostics.protagonistName;
        const resolvedIsProtag = opts.isCurrentStageBeat
          ? isActiveSpeakerProtagonist
          : Boolean(
              profName &&
                opts.speaker &&
                normalizeComparisonKey(profName) === normalizeComparisonKey(opts.speaker)
            );
        if (!resolvedIsProtag) {
          items.push({
            mode: 'dialogue',
            messageId: opts.baseMessageId,
            speaker: opts.speaker,
            characterId: resolvedChar?.id || null,
            bookId: activeBook?.id || null,
            bookVoiceRouting: activeBook?.voiceRouting || null,
            text: opts.dialogueText,
            apiKey: aiConfig.fishAudioApiKey,
            narrationText: opts.narrationText,
            character: resolvedChar,
            allCharacters: characters,
            isProtagonist: false,
            aiEmotion: opts.isCurrentStageBeat ? activeSpeakerMetadata.aiEmotion : null,
            aiExpression: opts.isCurrentStageBeat ? activeSpeakerMetadata.aiExpression : null,
            aiVocalDelivery: opts.isCurrentStageBeat ? activeSpeakerMetadata.aiVocalDelivery : null,
            recentHistory: opts.recentHistoryOverride ?? activeRecentTtsHistory,
            previousTtsTone: opts.isCurrentStageBeat ? activePreviousTtsTone : null,
            relationshipHints: opts.isCurrentStageBeat ? activeSpeakerRelationshipHints : [],
            inlineVocalCuesEnabled: fishInlineVocalCuesEnabled,
            toneOverride: opts.toneOverride ?? 'auto',
          });
        }
      }
      if (items.length > 0) {
        await fishAudioService.playSequence(items);
      }
    } catch (err: any) {
      const isAuthOrCreditError =
        err instanceof FishAudioTtsError ? err.isAuthOrCreditError : false;
      const isPremiumModelFailure =
        err instanceof FishAudioTtsError ? err.isPremiumModelFailure : false;
      const failedModel =
        err instanceof FishAudioTtsError ? err.model : undefined;
      setTtsErrorModal({
        message:
          err?.message ||
          'Unable to generate or play Fish Audio scene sequence. Please check your settings and try again.',
        isAuthOrCreditError,
        isPremiumModelFailure,
        model: failedModel,
      });
    }
  };

  // Toggle Fish Audio TTS playback for a dialogue line (emotional tone tags are generated strictly for TTS)
  const handleToggleDialogueAudio = async (opts: {
    messageId: string;
    speaker: string;
    dialogueText: string;
    narrationText?: string;
    recentHistoryOverride?: RecentDialogueTurnContext[];
    toneOverride?: string;
    isCurrentStageBeat?: boolean;
  }) => {
    setTtsErrorModal(null);
    try {
      const resolvedChar =
        opts.isCurrentStageBeat
          ? activeSpeakerCharacter
          : opts.speaker
          ? resolveCharacterAsset(undefined, opts.speaker, characters)
          : null;
      const profName = effectivePlayerCharacterProfile?.name || stageDiagnostics.protagonistName;
      const resolvedIsProtag = opts.isCurrentStageBeat
        ? isActiveSpeakerProtagonist
        : Boolean(
            profName &&
              opts.speaker &&
              normalizeComparisonKey(profName) === normalizeComparisonKey(opts.speaker)
          );
      if (resolvedIsProtag) {
        const playerRouting = resolveCharacterTtsRouting({
          characterId: resolvedChar?.id || null,
          speakerName: opts.speaker,
          isProtagonist: true,
          bookId: activeBook?.id || null,
          bookVoiceRouting: activeBook?.voiceRouting || null,
          settings: fishAudioSettings,
        });
        if (playerRouting.voiceDisabled) {
          // Player character defaults to No Voice; never call Fish Audio TTS
          return;
        }
      }

      const firstTok = normalizeComparisonKey(opts.speaker || '').split(/\s+/)[0];
      const fullTok = normalizeComparisonKey(opts.speaker || '');
      const memory = activeStory?.storyMemory;
      const matchesMemoryText = (entry?: string) => {
        if (!entry) return false;
        const n = normalizeComparisonKey(entry);
        return (
          (Boolean(fullTok) && n.includes(fullTok)) ||
          (Boolean(firstTok) && firstTok.length >= 3 && n.includes(firstTok))
        );
      };
      const relHints: string[] = opts.isCurrentStageBeat
        ? activeSpeakerRelationshipHints
        : memory && opts.speaker
        ? [
            ...(memory.relationships || [])
              .filter((r) => r.participants.some((p) => matchesMemoryText(p)) || matchesMemoryText(r.summary))
              .slice(0, 3)
              .map((r) => `${r.type}: ${r.summary}`),
            ...(memory.agreements || [])
              .filter((a) => a.participants.some((p) => matchesMemoryText(p)) || matchesMemoryText(a.summary))
              .slice(0, 2)
              .map((a) => `${a.status}: ${a.summary}`),
          ]
        : [];

      const overrideValue =
        opts.toneOverride !== undefined
          ? opts.toneOverride
          : messageToneOverrides[opts.messageId] === 'custom'
          ? (customToneInputsRef.current[opts.messageId] ?? customToneInputs[opts.messageId])?.trim() || 'auto'
          : messageToneOverrides[opts.messageId] || 'auto';

      const result = await fishAudioService.togglePlayDialogue({
        messageId: opts.messageId,
        speaker: opts.speaker,
        characterId: resolvedChar?.id || null,
        bookId: activeBook?.id || null,
        bookVoiceRouting: activeBook?.voiceRouting || null,
        text: opts.dialogueText,
        apiKey: aiConfig.fishAudioApiKey,
        narrationText: opts.narrationText ?? (opts.isCurrentStageBeat ? effectiveNarration : undefined),
        character: resolvedChar,
        allCharacters: characters,
        isProtagonist: resolvedIsProtag,
        aiEmotion: opts.isCurrentStageBeat ? activeSpeakerMetadata.aiEmotion : null,
        aiExpression: opts.isCurrentStageBeat ? activeSpeakerMetadata.aiExpression : null,
        aiVocalDelivery: opts.isCurrentStageBeat ? activeSpeakerMetadata.aiVocalDelivery : null,
        recentHistory: opts.recentHistoryOverride ?? activeRecentTtsHistory,
        previousTtsTone: opts.isCurrentStageBeat ? activePreviousTtsTone : null,
        relationshipHints: relHints,
        inlineVocalCuesEnabled: fishInlineVocalCuesEnabled,
        toneOverride: overrideValue,
      });

      if (result.action === 'playing' && result.appliedTone) {
        if (result.appliedTone.toneKey === 'disabled') {
          lastPlayedTtsToneRef.current = null;
        } else {
          lastPlayedTtsToneRef.current = {
            speaker: opts.speaker,
            toneKey: result.appliedTone.toneKey,
            emotion: result.appliedTone.emotion,
            delivery: result.appliedTone.delivery,
            instructionTag: result.appliedTone.instructionTag,
          };
        }
      }
    } catch (err: any) {
      const isAuthOrCreditError =
        err instanceof FishAudioTtsError ? err.isAuthOrCreditError : false;
      const isPremiumModelFailure =
        err instanceof FishAudioTtsError ? err.isPremiumModelFailure : false;
      const failedModel =
        err instanceof FishAudioTtsError ? err.model : undefined;
      setTtsErrorModal({
        message:
          err?.message ||
          'Unable to generate or play Fish Audio speech. Please check your settings and try again.',
        isAuthOrCreditError,
        isPremiumModelFailure,
        model: failedModel,
      });
    }
  };

  // Check if active book/story is in an interactive character creation workflow
  const effectiveWorkflow = activeStory?.initializationWorkflow || activeBook?.initializationWorkflow;
  const isAwaitingSetup =
    (effectiveWorkflow &&
      (effectiveWorkflow.state === 'awaiting_character_creation_method' ||
        effectiveWorkflow.state === 'awaiting_character_details' ||
        effectiveWorkflow.state === 'awaiting_character_confirmation')) ||
    (Boolean(activeStory?.hasGameBible || activeBook?.hasGameBible) &&
      Boolean((activeStory?.gameBibleConfig || activeBook?.gameBibleConfig)?.hasCharacterCreation) &&
      !activeStory?.playerCharacterProfile &&
      !activeBook?.playerCharacterProfile &&
      effectiveWorkflow?.state !== 'story_in_progress');

  if (isAwaitingSetup && activeStory && activeBook) {
    return (
      <CharacterCreationStudio
        book={activeBook}
        story={activeStory}
        onUpdateStory={async (updatedStory, updatedBook) => {
          if (onUpdateActiveStory) {
            onUpdateActiveStory(updatedStory);
          }
          await assetRepository.saveImportedStory(updatedStory);
          await assetRepository.saveBook(updatedBook);
        }}
        onComplete={() => {
          if (activeStory) {
            setCurrentTurn(restoreTurnStateFromStory(activeStory, backgrounds, activeBook).turn);
          }
        }}
      />
    );
  }

  const activeStoryBiblePolicy = resolveStoryBiblePolicy(activeBook, activeStory);
  const showMissingStoryBibleWarning = shouldWarnMissingStoryBible(activeBook, activeStory);
  const showMissingTranscriptWarning = shouldWarnMissingTranscript(activeStory);
  const hasUsableBible = hasUsableStoryBibleText(activeStory);

  return (
    <div
      onMouseMove={isFocusMode ? revealFocusOverlay : undefined}
      onTouchStart={isFocusMode ? revealFocusOverlay : undefined}
      className={
        isFocusMode
          ? 'w-full h-[100dvh] bg-slate-950 flex flex-col justify-between overflow-hidden relative'
          : 'max-w-7xl mx-auto space-y-4'
      }
    >
      {/* Persistent Always-Visible Automatic Story Playback Controls in Focus Mode */}
      {isFocusMode && autoPlaybackState.isActive && (
        <div
          data-testid="focus-auto-playback-bar"
          className="fixed top-3 left-3 z-[65] flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950/92 backdrop-blur-md border border-slate-700/90 shadow-2xl max-w-[calc(100vw-1.5rem)]"
        >
          <button
            type="button"
            data-testid="focus-auto-playback-stop-btn"
            {...AUDIO_CONTROL_BUTTON_PROPS}
            onClick={(e) => {
              blurAudioControlElement(e.currentTarget);
              handleStopAutoPlayback();
            }}
            title="Stop automatic story playback immediately"
            aria-label="Stop automatic story playback"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 border border-rose-400/75 text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop</span>
          </button>

          {(autoPlaybackState.status === 'playing' || autoPlaybackState.status === 'paused') && (
            <button
              type="button"
              data-testid="focus-auto-playback-pause-btn"
              {...AUDIO_CONTROL_BUTTON_PROPS}
              onClick={(e) => {
                blurAudioControlElement(e.currentTarget);
                handleTogglePauseAutoPlayback();
              }}
              title={
                autoPlaybackState.status === 'paused'
                  ? 'Resume automatic story playback from current segment'
                  : 'Pause automatic story playback'
              }
              aria-label={
                autoPlaybackState.status === 'paused'
                  ? 'Resume automatic story playback'
                  : 'Pause automatic story playback'
              }
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600/80 text-slate-100 text-xs font-semibold transition-colors cursor-pointer"
            >
              {autoPlaybackState.status === 'paused' ? (
                <>
                  <Play className="w-3 h-3 fill-current text-emerald-300" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Pause className="w-3 h-3 text-amber-300" />
                  <span>Pause</span>
                </>
              )}
            </button>
          )}

          <div
            data-testid="auto-playback-status-indicator"
            data-status={autoPlaybackState.status}
            className="inline-flex items-center gap-1.5 text-xs font-medium"
          >
            {autoPlaybackState.status === 'waiting_for_player_input' ? (
              <span
                data-testid="auto-playback-your-turn-indicator"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/50 text-indigo-200 font-semibold"
              >
                <User className="w-3 h-3 text-indigo-300" />
                <span>
                  Your turn
                  {autoPlaybackState.boundaryReason === 'player_dialogue'
                    ? ' — press Space or click to continue'
                    : ' — choose or reply to resume'}
                </span>
              </span>
            ) : autoPlaybackState.status === 'waiting_for_manual_progression' ? (
              <span
                data-testid="auto-playback-manual-wait-indicator"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-200 font-semibold"
              >
                <VolumeX className="w-3 h-3 text-amber-300 shrink-0" />
                <span>
                  {autoPlaybackState.boundaryReason === 'voice_disabled'
                    ? `Voice disabled${autoPlaybackState.activeLabel ? ` (${autoPlaybackState.activeLabel})` : ''} — manual continue`
                    : `No registered voice${autoPlaybackState.activeLabel ? ` (${autoPlaybackState.activeLabel})` : ''} — manual continue`}
                </span>
              </span>
            ) : autoPlaybackState.status === 'paused' ? (
              <span className="inline-flex items-center gap-1.5 text-amber-200">
                <Pause className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  Paused {autoPlaybackState.activeLabel || 'Story'}
                  {autoPlaybackState.activePerformanceSegmentCount > 1 &&
                  autoPlaybackState.activePerformanceSegmentIndex !== null
                    ? ` (${autoPlaybackState.activePerformanceSegmentIndex + 1}/${autoPlaybackState.activePerformanceSegmentCount})`
                    : ''}
                </span>
              </span>
            ) : autoPlaybackState.status === 'generating_next' ? (
              <span className="inline-flex items-center gap-1.5 text-cyan-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                <span>Generating next scene...</span>
              </span>
            ) : autoPlaybackState.status === 'preparing' ? (
              <span className="inline-flex items-center gap-1.5 text-amber-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                <span>Preparing {autoPlaybackState.activeLabel || 'audio'}...</span>
              </span>
            ) : autoPlaybackState.status === 'error' ? (
              <span className="inline-flex items-center gap-1.5 text-rose-300">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="truncate max-w-[260px]">
                  {autoPlaybackState.errorMessage || 'Audio error'} — manual continue
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-emerald-200">
                <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  Playing {autoPlaybackState.activeLabel || 'Story'}
                  {autoPlaybackState.activePerformanceSegmentCount > 1 &&
                  autoPlaybackState.activePerformanceSegmentIndex !== null
                    ? ` (${autoPlaybackState.activePerformanceSegmentIndex + 1}/${autoPlaybackState.activePerformanceSegmentCount})`
                    : ''}
                </span>
              </span>
            )}
          </div>

          {isWaitingForManualAutoAdvance &&
            (isNarrativeStage || canAdvanceDialogueBox) && (
              <button
                type="button"
                data-testid="focus-auto-playback-continue-btn"
                {...AUDIO_CONTROL_BUTTON_PROPS}
                onClick={(e) => {
                  blurAudioControlElement(e.currentTarget);
                  if (isNarrativeStage) {
                    triggerNarrativeDismissal();
                  } else {
                    advanceDialogueBox();
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-100 text-xs font-semibold transition-colors cursor-pointer"
              >
                <span>Continue</span>
              </button>
            )}

          {autoPlaybackState.status !== 'waiting_for_player_input' &&
            autoPlaybackState.status !== 'waiting_for_manual_progression' &&
            autoPlaybackState.status !== 'error' && (
            <span
              data-testid="auto-playback-preload-status"
              data-next-status={autoPlaybackState.nextAudioStatus}
              className={`text-[11px] px-2 py-0.5 rounded-md border ${
                autoPlaybackState.nextAudioStatus === 'ready'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : autoPlaybackState.nextAudioStatus === 'preparing' ||
                    autoPlaybackState.nextAudioStatus === 'queued'
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                  : 'bg-slate-800/80 border-slate-700 text-slate-400'
              }`}
            >
              {autoPlaybackState.nextAudioStatus === 'ready'
                ? `Next ready${autoPlaybackState.readyAheadCount > 1 ? ` (${autoPlaybackState.readyAheadCount})` : ''}`
                : autoPlaybackState.nextAudioStatus === 'preparing' ||
                  autoPlaybackState.nextAudioStatus === 'queued'
                ? 'Preparing next...'
                : 'Next unavailable'}
            </span>
          )}
        </div>
      )}

      {/* Minimal Auto-Hiding Focus Mode Overlay Controls */}
      {isFocusMode && (
        <div
          onMouseEnter={revealFocusOverlay}
          onFocusCapture={revealFocusOverlay}
          className={`fixed top-3 right-3 z-[60] flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950/85 backdrop-blur-md border border-slate-700/80 shadow-xl transition-opacity duration-300 ${
            showFocusOverlay
              ? 'opacity-100 pointer-events-auto'
              : 'opacity-0 pointer-events-none focus-within:opacity-100 focus-within:pointer-events-auto'
          }`}
        >
          {!autoPlaybackState.isActive && (
            <button
              type="button"
              data-testid="focus-auto-playback-start-btn"
              {...AUDIO_CONTROL_BUTTON_PROPS}
              onClick={(e) => {
                blurAudioControlElement(e.currentTarget);
                handleStartAutoPlayback();
              }}
              title="Play Story Automatically — continuously read narration and NPC dialogue aloud"
              aria-label="Play Story Automatically"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current text-emerald-300" />
              <span>Play Story Automatically</span>
            </button>
          )}

          {(ttsState.playingMessageId || ttsState.pausedMessageId || ttsState.loadingMessageId) && (
            <div className="inline-flex items-center gap-1 pr-1 border-r border-slate-700/80">
              {ttsState.playingMessageId ? (
                <button
                  type="button"
                  {...AUDIO_CONTROL_BUTTON_PROPS}
                  onClick={(e) => {
                    blurAudioControlElement(e.currentTarget);
                    fishAudioService.pause();
                  }}
                  title="Pause active voice playback"
                  aria-label="Pause audio"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/60 text-amber-200 hover:bg-amber-500/30 text-xs font-medium cursor-pointer"
                >
                  <Pause className="w-3 h-3" />
                  <span>Pause</span>
                </button>
              ) : ttsState.pausedMessageId ? (
                <button
                  type="button"
                  {...AUDIO_CONTROL_BUTTON_PROPS}
                  onClick={(e) => {
                    blurAudioControlElement(e.currentTarget);
                    void fishAudioService.resume();
                  }}
                  title="Resume paused voice playback"
                  aria-label="Resume audio"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 hover:bg-emerald-500/30 text-xs font-medium cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Resume</span>
                </button>
              ) : null}
              <button
                type="button"
                {...AUDIO_CONTROL_BUTTON_PROPS}
                onClick={(e) => {
                  blurAudioControlElement(e.currentTarget);
                  if (autoPlaybackState.isActive) {
                    handleStopAutoPlayback();
                  } else {
                    fishAudioService.stop();
                  }
                }}
                title="Stop voice playback"
                aria-label="Stop audio"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900/90 border border-slate-700 text-slate-200 hover:text-red-300 hover:border-red-500/50 text-xs font-medium cursor-pointer"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>Stop</span>
              </button>
            </div>
          )}

          <button
            type="button"
            {...AUDIO_CONTROL_BUTTON_PROPS}
            onClick={(e) => {
              blurAudioControlElement(e.currentTarget);
              handleToggleNarrativeTtsEnabled();
            }}
            title={
              fishNarrativeTtsEnabled
                ? 'Disable narrative voice playback'
                : 'Enable narrative voice playback'
            }
            aria-label={
              fishNarrativeTtsEnabled
                ? 'Disable narrative voice'
                : 'Enable narrative voice'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              fishNarrativeTtsEnabled
                ? 'bg-slate-900/90 border-slate-700 text-slate-200 hover:text-amber-200 hover:border-amber-500/50'
                : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <ScrollText
              className={`w-3.5 h-3.5 ${
                fishNarrativeTtsEnabled ? 'text-amber-400' : 'text-slate-500'
              }`}
            />
            <span>{fishNarrativeTtsEnabled ? 'Narrator On' : 'Narrator Off'}</span>
          </button>

          <button
            type="button"
            {...AUDIO_CONTROL_BUTTON_PROPS}
            onClick={(e) => {
              blurAudioControlElement(e.currentTarget);
              fishAudioService.toggleMute();
            }}
            title={isAudioMuted ? 'Unmute voice audio' : 'Mute & stop voice audio'}
            aria-label={isAudioMuted ? 'Unmute audio' : 'Mute audio'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              isAudioMuted
                ? 'bg-red-950/70 border-red-700/60 text-red-200 hover:bg-red-900/70'
                : 'bg-slate-900/90 border-slate-700 text-slate-200 hover:text-amber-200 hover:border-amber-500/50'
            }`}
          >
            {isAudioMuted ? (
              <VolumeX className="w-3.5 h-3.5 text-red-300" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>{isAudioMuted ? 'Muted' : 'Audio'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsBacklogOpen(true)}
            title="View dialogue history"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-700 text-xs font-medium text-slate-200 hover:text-cyan-200 hover:border-cyan-500/50 transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-cyan-400" />
            <span>Backlog</span>
          </button>

          <InteractionSceneCorrectionControl
            availableInteractions={bookAvailableInteractions}
            allCharacters={characters}
            protagonistChar={protagonistAssetForControl}
            playerCharacterProfile={effectivePlayerCharacterProfile}
            activeInteraction={activeSegmentInteraction}
            manualOverride={
              resolvedInteractionState.overrideActive ? manualInteractionOverride : null
            }
            selectionSource={resolvedInteractionState.selectionSource}
            aiProviderLabel={aiConfig.provider === 'deepseek' ? 'DeepSeek' : 'Gemini'}
            redetectFeedback={redetectFeedback}
            isFocusMode={true}
            onDetectAgain={handleRedetectInteractionScene}
            onSelectManualAsset={handleSelectManualInteractionAsset}
            onSelectNoInteraction={handleSelectNoInteractionAsset}
            onDisableManualOverride={handleDisableManualInteractionOverride}
            resolvedLocationLabel={sceneLocationDisplayMeta.resolvedLocationLabel}
            locationVariantLabel={sceneLocationDisplayMeta.locationVariantLabel}
            isManualLocationOverride={sceneLocationDisplayMeta.isManualLocationOverride}
            isMissingLocationBackground={sceneLocationDisplayMeta.isMissingLocationBackground}
            unmatchedDestinationName={sceneLocationDisplayMeta.unmatchedDestinationName}
            pendingConfirmationDestinationName={
              sceneLocationDisplayMeta.pendingConfirmationDestinationName
            }
            pendingJourneyDestinationName={sceneLocationDisplayMeta.pendingJourneyDestinationName}
            onOpenLocationModal={() => setIsLocationModalOpen(true)}
          />

          <button
            type="button"
            onClick={() => onExitFocusMode?.()}
            title="Exit Focus Mode (Esc)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold shadow transition-colors cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" />
            <span>Exit Focus</span>
          </button>
        </div>
      )}

      {/* Administrative Header, Context Policy Notices & Diagnostic Banners (Hidden in Focus Mode) */}
      {!isFocusMode && (
        <>
          {/* Reorganized StoryPlay Toolbar (Primary Context, Story Knowledge, Tools Menu) */}
          <StoryPlayToolbar
            activeBook={activeBook}
            activeStory={activeStory}
            allBooks={allBooks}
            onSelectBook={onSelectBook}
            aiConfig={aiConfig}
            onSaveAiConfig={onSaveAiConfig}
            onOpenAiSettings={onOpenAiSettings}
            onToggleFocusMode={onToggleFocusMode}
            isAutoPlaying={autoPlaybackState.isActive}
            autoPlaybackStatus={autoPlaybackState.status}
            onStartAutoPlay={handleStartAutoPlayback}
            onStopAutoPlay={handleStopAutoPlayback}
            effectivePlayerCharacterProfile={effectivePlayerCharacterProfile}
            onOpenPlayerProfile={() => setIsPlayerProfileModalOpen(true)}
            effectiveLocationName={effectiveLocationName}
            currentBackground={currentBackground}
            effectiveBackgroundId={effectiveBackgroundId}
            currentTurn={currentTurn}
            authoritativeLocation={authoritativeLocation}
            onOpenLocationModal={() => setIsLocationModalOpen(true)}
            hasUsableBible={hasUsableBible}
            onOpenStoryBible={() => setIsStoryBibleOpen(true)}
            memoryRecoveredCount={memoryAudit?.recoveredTotalCount || 0}
            memoryUnprocessedCount={memoryAudit?.unprocessedTurnCount || 0}
            memoryNeedsReviewCount={memoryAudit?.needsReviewCount || 0}
            onOpenStoryMemory={() => setIsMemoryModalOpen(true)}
            activeCanonConfig={activeCanonInfo.config}
            activeCanonCollection={activeCanonInfo.collection}
            onOpenCanonKnowledge={() => setIsCanonModalOpen(true)}
            pendingCounts={pendingCounts}
            onOpenPendingAssets={() => setIsPendingModalOpen(true)}
            onOpenTimeline={() => setIsTimelineModalOpen(true)}
            canEditScene={Boolean(onOpenSceneEditor)}
            visualSettings={visualSettings}
            onUpdateVisualSettings={handleUpdateVisualSettings}
            onEditActiveScene={() => {
              if (!onOpenSceneEditor) return;
              const sceneToEdit: SceneConfig = authoritativeScene
                ? authoritativeScene
                : {
                    id: `scene_${effectiveBackgroundId || Date.now()}`,
                    name:
                      effectiveLocationName ||
                      currentBackground?.name ||
                      'Current Story Scene',
                    bookId: activeBook?.id,
                    backgroundId: effectiveBackgroundId,
                    characters: stagedCharacters.map((c) => ({ ...c })),
                    characterOverrides: {},
                    lighting: currentTurn.lighting || 'day',
                    dialogue: {
                      speaker: effectiveSpeaker,
                      text: effectiveDialogue,
                      narration: effectiveNarration,
                    },
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                  };
              onOpenSceneEditor(sceneToEdit);
            }}
            onOpenManageSources={onOpenManageSources}
            onOpenStoryImport={onOpenStoryImport}
            onOpenDiary={onOpenDiary}
            isContextInspectorOpen={isContextInspectorOpen}
            onToggleContextInspector={() =>
              setIsContextInspectorOpen(!isContextInspectorOpen)
            }
            isBacklogOpen={isBacklogOpen}
            onToggleBacklog={() => setIsBacklogOpen(!isBacklogOpen)}
            historyCount={history.length}
            onSimulatePreset={handleSimulate}
          />

          {/* Active Story Missing Context Warning Banner (ONLY when Story Bible is Required yet missing, or an expected imported transcript is empty) */}
          {activeStory && (showMissingStoryBibleWarning || showMissingTranscriptWarning) && (
            <div className="p-3.5 bg-amber-950/70 border border-amber-600/80 rounded-xl text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-md">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-amber-300">Active Story Context Notice</p>
                  {showMissingTranscriptWarning && (
                    <p className="text-[11px] text-amber-300/90">
                      • The imported conversation transcript appears empty (0 parsed messages).
                    </p>
                  )}
                  {showMissingStoryBibleWarning && (
                    <p className="text-[11px] text-amber-300/90">
                      • This book requires a Story Bible, but none is currently attached. Attach a canon document or set its Story Bible policy to Optional.
                    </p>
                  )}
                </div>
              </div>
              {showMissingStoryBibleWarning && (
                <button
                  type="button"
                  onClick={() => setIsStoryBibleOpen(true)}
                  className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 font-semibold text-xs rounded-lg transition-colors shrink-0 cursor-pointer self-end sm:self-auto"
                >
                  Attach Story Bible / Policy
                </button>
              )}
            </div>
          )}

          {/* Collapsible Active Story Context Diagnostic Section */}
          {isContextInspectorOpen && (
            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 shadow-xl space-y-4 animate-in fade-in duration-200">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-cyan-400" />
                  <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
                    Active Story Context Inspector
                  </h4>
                </div>
                <span className="text-[11px] text-slate-400">
                  Provider: <strong className="text-amber-400">{aiConfig.provider.toUpperCase()}</strong> ({aiConfig.provider === 'deepseek' ? (aiConfig.deepseekModel || 'deepseek-chat') : 'gemini-4-hydrogen'})
                </span>
              </div>

              {!activeStory ? (
                <p className="text-xs text-slate-400 italic">
                  No imported story is currently active. Showing default scene session.
                </p>
              ) : (
                <div className="space-y-3 text-xs">
                  {/* Story Title & ID */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                    <span className="font-bold text-amber-300 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                      {activeStory.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      Story ID: {activeStory.id} · Updated: {new Date(activeStory.updatedAt).toLocaleTimeString()}
                    </span>
                  </div>

                  {/* Status Badges */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Transcript Saved</span>
                      <span className="font-bold text-emerald-400 text-xs mt-1 block">
                        ✓ Yes ({activeStory.parsedMessages?.length || 0} msgs)
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">
                        Story Bible ({getStoryBiblePolicyLabel(activeStoryBiblePolicy)})
                      </span>
                      <span className={`font-bold text-xs mt-1 block ${hasUsableBible && activeStoryBiblePolicy !== 'none' ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {activeStoryBiblePolicy === 'none'
                          ? 'Not Needed'
                          : hasUsableBible
                          ? `✓ Attached (${(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText || '').length} chars)`
                          : 'None Attached (Optional)'}
                      </span>
                    </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Game Bible / Rules</span>
                  <span className={`font-bold text-xs mt-1 block ${activeStory.hasGameBible ? 'text-amber-400' : 'text-slate-400'}`}>
                    {activeStory.hasGameBible
                      ? `✓ Yes (${activeStory.gameBibleConfig?.title || 'Loaded'})`
                      : 'None Attached'}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Player Protagonist</span>
                  <span className={`font-bold text-xs mt-1 block ${effectivePlayerCharacterProfile ? 'text-indigo-400' : 'text-slate-400'}`}>
                    {effectivePlayerCharacterProfile
                      ? `✓ ${effectivePlayerCharacterProfile.name}`
                      : 'Narrator Default'}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Canon Rules</span>
                  <span className="font-bold text-slate-200 text-xs mt-1 block">
                    {activeStory.extractedContinuityRules?.length || 0} continuity rules
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Storage</span>
                  <span className="font-bold text-cyan-400 text-xs mt-1 block">
                    ✓ IndexedDB Isolated
                  </span>
                </div>
              </div>

              {/* Persistent Story Memory Summary Row */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1.5">
                    <Brain className="w-3.5 h-3.5 text-emerald-400" />
                    Persistent Story Memory Ledger
                  </span>
                  <div className="text-xs text-slate-200 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
                    <span>
                      Agreements: <strong className="text-emerald-300">{activeStory.storyMemory?.agreements?.length || 0}</strong>
                    </span>
                    <span>
                      Facts/Secrets: <strong className="text-cyan-300">{activeStory.storyMemory?.facts?.length || 0}</strong>
                    </span>
                    <span>
                      Events/Tasks: <strong className="text-amber-300">{activeStory.storyMemory?.events?.length || 0}</strong>
                    </span>
                    <span>
                      Relationships: <strong className="text-pink-300">{activeStory.storyMemory?.relationships?.length || 0}</strong>
                    </span>
                    <span>
                      Char Scopes: <strong className="text-indigo-300">{Object.keys(activeStory.storyMemory?.characterKnowledge || {}).length}</strong>
                    </span>
                    {(memoryAudit?.unprocessedTurnCount || 0) > 0 && (
                      <span className="text-amber-300 font-semibold">
                        Unscanned History: {memoryAudit?.unprocessedTurnCount} turns
                      </span>
                    )}
                    {(memoryAudit?.needsReviewCount || 0) > 0 && (
                      <span className="text-amber-300 font-semibold">
                        Needs Review: {memoryAudit?.needsReviewCount}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMemoryModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 font-semibold text-xs shrink-0 cursor-pointer self-end sm:self-auto"
                >
                  Open Memory Inspector
                </button>
              </div>

              {/* Canon Knowledge Summary Row (Separated from Book-Specific Story Memory) */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1.5">
                    <Library className="w-3.5 h-3.5 text-cyan-400" />
                    Universe Canon Knowledge Reference
                  </span>
                  <div className="text-xs text-slate-200 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
                    <span>
                      Collection:{' '}
                      <strong className="text-cyan-300">
                        {activeCanonInfo.collection?.name || 'None Selected'}
                      </strong>
                    </span>
                    <span>
                      Mode:{' '}
                      <strong className="text-amber-300">
                        {activeCanonInfo.config.adherenceMode}
                      </strong>
                    </span>
                    <span>
                      AU Overrides:{' '}
                      <strong className="text-purple-300">
                        {activeCanonInfo.config.deviations?.length || 0}
                      </strong>
                    </span>
                    {typeof currentTurn.diagnostics?.retrievedCanonCount === 'number' && (
                      <span>
                        Last Turn Retrieved:{' '}
                        <strong className="text-emerald-300">
                          {currentTurn.diagnostics.retrievedCanonCount}
                        </strong>
                      </span>
                    )}
                    {typeof currentTurn.diagnostics?.canonAutoCorrectedCount === 'number' &&
                      currentTurn.diagnostics.canonAutoCorrectedCount > 0 && (
                        <span className="text-amber-300 font-semibold">
                          Auto-Corrected: {currentTurn.diagnostics.canonAutoCorrectedCount}
                        </span>
                      )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCanonModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 font-semibold text-xs shrink-0 cursor-pointer self-end sm:self-auto"
                >
                  Open Canon Knowledge
                </button>
              </div>

              {/* Continuation Point & Player Action */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                    Current Continuation Point
                  </span>
                  <span className="text-amber-400 font-mono text-[10px]">
                    Location: {currentTurn.backgroundId}
                  </span>
                </div>
                <div className="text-slate-300 text-xs">
                  <strong className="text-amber-300 font-serif mr-1.5">
                    {currentTurn.dialogue ? `${currentTurn.speaker || 'Narrator'}:` : 'Narrative Beat:'}
                  </strong>
                  <span>{currentTurn.dialogue || currentTurn.narration || 'Ready'}</span>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold block">
                  Latest Player Action Loaded into Context:
                </span>
                <p className="font-mono text-cyan-300 text-xs">
                  {activeStory.lastPlayerAction || 'Session start (awaiting player input or choice)'}
                </p>
              </div>

              {/* Stage & Cast Resolution Diagnostics (Read-Only) */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    Stage &amp; Cast Resolution Diagnostics
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    Mode:{' '}
                    <span className="text-amber-300 font-semibold">
                      {stageDiagnostics.conversationMode}
                    </span>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                  <div className="p-2 rounded bg-slate-900 border border-slate-800">
                    <span className="text-slate-500 block">Active Scene ID:</span>
                    <span
                      className="font-mono text-cyan-300 font-semibold truncate block"
                      title={stageDiagnostics.activeSceneId || 'none'}
                    >
                      {stageDiagnostics.activeSceneId || 'none'} ({stageDiagnostics.activeSceneSource})
                    </span>
                  </div>
                  <div className="p-2 rounded bg-slate-900 border border-slate-800">
                    <span className="text-slate-500 block">Effective Background:</span>
                    <span
                      className="font-mono text-slate-200 truncate block"
                      title={stageDiagnostics.effectiveBackgroundId || 'none'}
                    >
                      {stageDiagnostics.effectiveBackgroundId || '(none)'}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-slate-900 border border-slate-800">
                    <span className="text-slate-500 block">Active Speaker:</span>
                    <span className="font-mono text-amber-300 font-semibold truncate block">
                      {stageDiagnostics.activeSpeaker}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-slate-900 border border-slate-800">
                    <span className="text-slate-500 block">Protagonist Expression:</span>
                    <span className="font-mono text-emerald-300 font-semibold truncate block">
                      {stageDiagnostics.protagonistResolvedExpression || '—'}
                      {stageDiagnostics.protagonistRequestedExpression
                        ? ` (req: ${stageDiagnostics.protagonistRequestedExpression})`
                        : ''}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] font-mono">
                  <div className="p-2 rounded bg-slate-900/90 border border-slate-800">
                    <span className="text-slate-500 font-sans block mb-0.5">
                      Scene Assigned ({stageDiagnostics.sceneAssignedCharacterIds.length}):
                    </span>
                    <span className="text-slate-300 break-all">
                      {stageDiagnostics.sceneAssignedCharacterIds.length > 0
                        ? stageDiagnostics.sceneAssignedCharacterIds.join(', ')
                        : '(none)'}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-slate-900/90 border border-slate-800">
                    <span className="text-slate-500 font-sans block mb-0.5">
                      Scene Present ({stageDiagnostics.scenePresentCharacterIds.length}):
                    </span>
                    <span className="text-indigo-300 break-all">
                      {stageDiagnostics.scenePresentCharacterIds.length > 0
                        ? stageDiagnostics.scenePresentCharacterIds.join(', ')
                        : '(none)'}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-slate-900/90 border border-slate-800">
                    <span className="text-slate-500 font-sans block mb-0.5">
                      Rendered On Stage ({stageDiagnostics.renderedSlots.length} / 2 max):
                    </span>
                    {stageDiagnostics.renderedSlots.length > 0 ? (
                      <div className="space-y-0.5 text-emerald-300">
                        {stageDiagnostics.renderedSlots.map((slot) => (
                          <div key={`${slot.slot}_${slot.characterId}`} className="truncate">
                            [{slot.slot} x={Math.round(slot.x)}%] {slot.characterId} · {slot.expression}
                            {slot.isProtagonist ? ' (MC)' : ''}
                            {slot.isSpeaking ? ' *' : ''}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-slate-400">(none)</span>
                    )}
                  </div>
                </div>

                {/* Beat-to-Scene Sync Verification Snapshot */}
                <div
                  data-testid="beat-scene-sync-diagnostics"
                  className="p-2.5 rounded bg-slate-900/95 border border-slate-800 space-y-2 text-[10px] font-mono"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-300 font-sans font-semibold uppercase tracking-wider">
                      Beat-to-Scene Sync (Beat {sceneSyncDiagnostics.segmentIndex + 1}/
                      {sceneSyncDiagnostics.totalSegments} · {sceneSyncDiagnostics.beatId})
                    </span>
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          sceneSyncDiagnostics.backgroundMatch ? 'text-emerald-300' : 'text-red-300'
                        }
                      >
                        BG: {sceneSyncDiagnostics.backgroundMatch ? 'SYNCED' : 'MISMATCH'}
                      </span>
                      <span
                        className={
                          sceneSyncDiagnostics.charactersMatch ? 'text-emerald-300' : 'text-red-300'
                        }
                      >
                        CAST: {sceneSyncDiagnostics.charactersMatch ? 'SYNCED' : 'MISMATCH'}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="p-1.5 rounded bg-slate-950/90 border border-slate-800/80 space-y-0.5">
                      <span className="text-slate-500 font-sans block">Authoritative Location State:</span>
                      <span className="text-cyan-300 break-all block">
                        Authoritative: {sceneSyncDiagnostics.authoritativeLocationName || 'Unnamed'} (
                        {sceneSyncDiagnostics.authoritativeLocationId || '(none)'})
                      </span>
                      <span className="text-slate-300 block">
                        Rendered BG: {sceneSyncDiagnostics.renderedBackgroundId || '(none)'} [
                        {sceneSyncDiagnostics.renderedBackgroundStatus}]
                      </span>
                      <span className="text-slate-300 block">
                        Source:{' '}
                        <span className="text-amber-300">
                          {sceneSyncDiagnostics.locationSource || 'initialization'}
                        </span>
                        {' · '}Override:{' '}
                        <span
                          className={
                            sceneSyncDiagnostics.overrideActive ? 'text-cyan-300' : 'text-slate-400'
                          }
                        >
                          {sceneSyncDiagnostics.overrideActive ? 'ACTIVE (manual)' : 'inactive'}
                        </span>
                      </span>
                      {sceneSyncDiagnostics.journeyPending && (
                        <span className="text-amber-300 block">
                          Journey Pending → {sceneSyncDiagnostics.pendingDestinationName || 'destination'}
                        </span>
                      )}
                      {sceneSyncDiagnostics.lastConfirmedTransition && (
                        <span className="text-slate-400 block">
                          Last Confirmed:{' '}
                          {sceneSyncDiagnostics.lastConfirmedTransition.fromLocationName
                            ? `${sceneSyncDiagnostics.lastConfirmedTransition.fromLocationName} → `
                            : ''}
                          {sceneSyncDiagnostics.lastConfirmedTransition.toLocationName} (
                          {sceneSyncDiagnostics.lastConfirmedTransition.source})
                        </span>
                      )}
                      <span className="text-slate-400 block">
                        AI Proposed:{' '}
                        {sceneSyncDiagnostics.aiProposedLocationName
                          ? `${sceneSyncDiagnostics.aiProposedLocationName} (${sceneSyncDiagnostics.aiProposedLocationId || '?'})`
                          : '(none)'}
                        {' → '}Accepted: {sceneSyncDiagnostics.acceptedLocationName || '(none)'}
                      </span>
                      {sceneSyncDiagnostics.transitionDecisionReason && (
                        <span className="text-slate-300 font-sans block pt-0.5">
                          Decision: {sceneSyncDiagnostics.transitionDecisionReason}
                        </span>
                      )}
                    </div>
                    <div className="p-1.5 rounded bg-slate-950/90 border border-slate-800/80">
                      <span className="text-slate-500 font-sans block">Beat Transitions &amp; Mentions:</span>
                      <span className="text-emerald-300 block">
                        Entering: {sceneSyncDiagnostics.enteringCharacterIds.join(', ') || 'none'}
                      </span>
                      <span className="text-amber-300 block">
                        Leaving: {sceneSyncDiagnostics.leavingCharacterIds.join(', ') || 'none'}
                      </span>
                      <span className="text-slate-400 block">
                        Mentioned-Only: {sceneSyncDiagnostics.mentionedOnlyCharacterIds.join(', ') || 'none'}
                      </span>
                    </div>
                  </div>
                  {sceneSyncDiagnostics.skippedOrFailedUpdates.length > 0 && (
                    <div className="p-1.5 rounded bg-amber-950/40 border border-amber-700/50 text-amber-200 font-sans">
                      {sceneSyncDiagnostics.skippedOrFailedUpdates.map((msg, i) => (
                        <div key={i}>• {msg}</div>
                      ))}
                    </div>
                  )}
                </div>

                {stageDiagnostics.protagonistAvailableExpressions.length > 0 && (
                  <div className="text-[10px] text-slate-400 font-mono">
                    Protagonist ({stageDiagnostics.protagonistId}) available expressions:{' '}
                    <span className="text-slate-300">
                      {stageDiagnostics.protagonistAvailableExpressions.join(', ')}
                    </span>
                  </div>
                )}

                {stageDiagnostics.expressionDiagnostics.length > 0 && (
                  <div className="p-2 rounded bg-slate-900/90 border border-slate-800 space-y-1.5">
                    <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider block">
                      Expression Selection Diagnostics ({stageDiagnostics.expressionDiagnostics.length})
                    </span>
                    <div className="space-y-1.5 text-[10px] font-mono">
                      {stageDiagnostics.expressionDiagnostics.map((ed) => (
                        <div
                          key={ed.characterId}
                          className="p-2 rounded bg-slate-950/90 border border-slate-800/80 space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-amber-300 font-semibold">
                              {ed.characterName}
                              {ed.isProtagonist ? ' (MC)' : ''}
                              {ed.isSpeaking ? ' · Speaking' : ''}
                            </span>
                            <span className="text-emerald-300">
                              Selected: <strong>{ed.selectedExpression}</strong>
                              {ed.usedFallback ? ' (fallback)' : ''} · {ed.reason}
                            </span>
                          </div>
                          <div className="text-slate-400">
                            AI Req: emotion={ed.aiRequestedEmotion || '—'} · expr={ed.aiRequestedExpression || '—'} · Asset={ed.resolvedAssetId || '—'} · Available=[{ed.availableExpressions.join(', ') || 'none'}]
                          </div>
                          {ed.dialogueBeat && (
                            <div className="text-slate-300 truncate" title={ed.dialogueBeat}>
                              Beat: &ldquo;{ed.dialogueBeat}&rdquo;
                            </div>
                          )}
                          <div className="text-cyan-300/90 font-sans">
                            Reason: {ed.explanation}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Interaction Detection Diagnostics */}
              <div
                data-testid="interaction-detection-diagnostics"
                className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    Interaction Detection Diagnostics
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                    <span
                      className={`px-2 py-0.5 rounded border ${
                        activeSegmentInteraction
                          ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                          : activeInteractionDecision?.action === 'end'
                          ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      Action: {activeInteractionDecision?.action || (activeSegmentInteraction ? 'active' : 'none')}
                      {activeInteractionDecision?.source ? ` (${activeInteractionDecision.source})` : ''}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border ${
                        interactionRenderStatus.status === 'rendered'
                          ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                          : interactionRenderStatus.status === 'failed'
                          ? 'bg-red-950/60 border-red-700/60 text-red-300'
                          : interactionRenderStatus.status === 'loading'
                          ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      Render: {interactionRenderStatus.status}
                    </span>
                  </div>
                </div>

                {(() => {
                  const interDiag = activeInteractionDecision;
                  const liveBeatDisplay =
                    interDiag?.currentBeatText ||
                    [
                      effectiveNarration,
                      effectiveDialogue ? `${effectiveSpeaker ? `${effectiveSpeaker}: ` : ''}"${effectiveDialogue}"` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') ||
                    '(none)';
                  const matchedId =
                    activeSegmentInteraction?.interactionId || interDiag?.interactionId || null;
                  const matchedType =
                    activeSegmentInteraction?.interactionType || interDiag?.interactionType || null;
                  const matchedAssetObj = matchedId
                    ? interactions.find((i) => i.id === matchedId)
                    : undefined;
                  const matchedName =
                    activeSegmentInteraction?.interactionName ||
                    interDiag?.interactionName ||
                    matchedAssetObj?.name ||
                    'None';
                  const matchedDesc =
                    interDiag?.matchedAssetDescription || matchedAssetObj?.description || '—';
                  const activationSucceeded = Boolean(
                    interDiag?.activationSucceeded ?? Boolean(activeSegmentInteraction)
                  );
                  const renderSucceeded =
                    interactionRenderStatus.status === 'rendered' &&
                    (!matchedId || interactionRenderStatus.interactionId === matchedId);

                  return (
                    <div className="space-y-2 text-[10px]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block mb-0.5">Current Location &amp; Selection Source:</span>
                          <div className="flex flex-wrap items-center gap-2 font-mono">
                            <span className="text-slate-200 font-semibold">
                              {interDiag?.currentSceneLocation || effectiveLocationName || effectiveBackgroundId || '(unknown)'}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">
                              Source: {resolvedInteractionState.selectionSource}
                            </span>
                          </div>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block mb-0.5">Manual Override Status:</span>
                          {resolvedInteractionState.overrideActive ? (
                            <div className="space-y-0.5">
                              <span className="font-mono text-amber-300 font-semibold block">
                                Active ({resolvedInteractionState.overrideMode === 'none' ? 'Suppressed · No asset' : 'Manual asset'})
                              </span>
                              <span className="text-slate-400 block">
                                Release: {resolvedInteractionState.overrideReleaseCondition}
                              </span>
                            </div>
                          ) : (
                            <span className="font-mono text-slate-400 block">
                              Inactive (automatic detection active)
                            </span>
                          )}
                        </div>
                      </div>

                      {(interDiag?.aiDirectionConsidered || interDiag?.aiSceneInterpretation) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="p-2 rounded bg-slate-900 border border-slate-800">
                            <span className="text-slate-500 block mb-0.5">AI Direction Considered:</span>
                            <p className="text-slate-300 whitespace-pre-wrap break-words">
                              {interDiag?.aiDirectionConsidered || '(none active)'}
                            </p>
                          </div>
                          <div className="p-2 rounded bg-slate-900 border border-slate-800">
                            <span className="text-slate-500 block mb-0.5">
                              AI Scene Interpretation{interDiag?.aiConfidence ? ` (confidence: ${interDiag.aiConfidence})` : ''}:
                            </span>
                            <p className="text-slate-200 break-words">
                              {interDiag?.aiSceneInterpretation || '(no AI interpretation reported)'}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="p-2 rounded bg-slate-900 border border-slate-800">
                        <span className="text-slate-500 block mb-0.5">Current Narrative Beat:</span>
                        <p className="text-slate-200 leading-relaxed break-words">{liveBeatDisplay}</p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Detected Action:</span>
                          <span className="font-mono text-amber-300 font-semibold block">
                            {interDiag?.detectedAction || 'none'}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Active Participant IDs:</span>
                          <span className="font-mono text-cyan-300 break-all block">
                            {interDiag?.detectedParticipantIds && interDiag.detectedParticipantIds.length > 0
                              ? interDiag.detectedParticipantIds.join(', ')
                              : '(none)'}
                          </span>
                          {interDiag?.mentionedCharacterIds && interDiag.mentionedCharacterIds.length > 0 && (
                            <span className="text-amber-300/90 font-mono block mt-0.5">
                              Mentioned-only: {interDiag.mentionedCharacterIds.join(', ')}
                            </span>
                          )}
                          {interDiag?.passiveParticipantIds && interDiag.passiveParticipantIds.length > 0 && (
                            <span className="text-slate-400 font-mono block mt-0.5">
                              Passive / Observer: {interDiag.passiveParticipantIds.join(', ')}
                            </span>
                          )}
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Matched Asset:</span>
                          <span className="font-mono text-indigo-300 font-semibold break-all block">
                            {matchedId ? `${matchedName} (${matchedId})` : 'None'}
                          </span>
                          {matchedType && (
                            <span className="text-slate-400 block">
                              {matchedType === 'full_scene' ? 'Type B · Full Scene' : 'Type A · Character Sprite'}
                            </span>
                          )}
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Activation &amp; Render Status:</span>
                          <span
                            className={`font-mono font-semibold block ${
                              activationSucceeded ? 'text-emerald-300' : 'text-slate-300'
                            }`}
                          >
                            Activation: {activationSucceeded ? 'Succeeded' : 'Inactive / Rejected'}
                          </span>
                          <span
                            className={`font-mono block ${
                              renderSucceeded
                                ? 'text-emerald-300'
                                : interactionRenderStatus.status === 'failed'
                                ? 'text-red-300'
                                : 'text-slate-400'
                            }`}
                          >
                            Render: {interactionRenderStatus.status}
                            {interactionRenderStatus.reason ? ` (${interactionRenderStatus.reason})` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="p-2 rounded bg-slate-900 border border-slate-800 space-y-1">
                          <span className="text-slate-500 block">Matched Asset Description:</span>
                          <p className="text-slate-300">{matchedDesc}</p>
                          <div className="pt-1 border-t border-slate-800/80">
                            <span className="text-slate-500">Match Score: </span>
                            <span className="font-mono text-amber-300 font-semibold">
                              {typeof interDiag?.matchScore === 'number' ? interDiag.matchScore : '—'}
                            </span>
                          </div>
                          {interDiag?.matchingEvidence && interDiag.matchingEvidence.length > 0 && (
                            <div className="text-emerald-300/90 font-mono space-y-0.5">
                              {interDiag.matchingEvidence.map((ev, i) => (
                                <div key={i}>• {ev}</div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="p-2 rounded bg-slate-900 border border-slate-800 space-y-1">
                          <span className="text-slate-500 block">Activation / Rejection Decision:</span>
                          <p className="text-slate-200">
                            {interDiag?.reason || 'No interaction assets evaluated in this beat.'}
                          </p>
                          {interDiag?.aiProposalRejectionReason && (
                            <p className="text-amber-300 font-mono">
                              AI Proposal Rejected: {interDiag.aiProposalRejectionReason}
                            </p>
                          )}
                        </div>
                      </div>

                      {interDiag?.candidateEvaluations && interDiag.candidateEvaluations.length > 0 && (
                        <div className="p-2 rounded bg-slate-900/90 border border-slate-800 space-y-1.5">
                          <span className="text-slate-400 font-semibold uppercase tracking-wider block">
                            Candidate Asset Evaluations ({interDiag.candidateEvaluations.length})
                          </span>
                          <div className="space-y-1.5 font-mono">
                            {interDiag.candidateEvaluations.map((cand) => (
                              <div
                                key={cand.interactionId}
                                className={`p-2 rounded border space-y-0.5 ${
                                  cand.accepted
                                    ? 'bg-emerald-950/25 border-emerald-700/50'
                                    : 'bg-slate-950/90 border-slate-800/80'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-slate-200 font-semibold">
                                    {cand.interactionName} ({cand.interactionId}) ·{' '}
                                    {cand.interactionType === 'full_scene' ? 'Type B' : 'Type A'}
                                  </span>
                                  <span
                                    className={
                                      cand.accepted ? 'text-emerald-300 font-semibold' : 'text-red-300'
                                    }
                                  >
                                    {cand.accepted ? 'ACCEPTED' : 'REJECTED'} · score={cand.score}
                                  </span>
                                </div>
                                <div className="text-slate-400 font-sans">
                                  {cand.description}
                                  {cand.location ? ` · Location: "${cand.location}"` : ''}
                                </div>
                                <div className="text-slate-400">
                                  Participants: [{cand.assetParticipantIds.join(', ')}] · participantOk=
                                  {String(cand.participantMatchOk)} · timingOk={String(cand.timingMatchOk)}
                                  {cand.locationMatchOk !== undefined
                                    ? ` · locationOk=${String(cand.locationMatchOk)}`
                                    : ''}
                                </div>
                                {cand.evidence.length > 0 && (
                                  <div className="text-cyan-300/90">
                                    Evidence: {cand.evidence.join(' | ')}
                                  </div>
                                )}
                                {cand.rejectionReason && (
                                  <div className="text-amber-300 font-sans">
                                    Reason: {cand.rejectionReason}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Section 6: Real Generation Diagnostics */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-cyan-400" />
                    AI Execution &amp; Generation Diagnostics
                  </span>
                  {(currentTurn.diagnostics || activeStory.lastAiRequestDiagnostics) && (
                    <span className="text-[10px] text-slate-500 font-mono">
                      Timestamp: {new Date((currentTurn.diagnostics || activeStory.lastAiRequestDiagnostics)!.timestamp).toLocaleTimeString()}
                    </span>
                  )}
                </div>

                {(() => {
                  const diag =
                    lastFailedDiagnostics ||
                    currentTurn.diagnostics ||
                    activeStory.lastAiRequestDiagnostics;
                  const reqId = diag?.requestId || 'req_init_pending';
                  const bookIdentifier = diag?.bookId || activeBook?.id || activeStory.id;
                  const prov = (diag?.provider || aiConfig.provider || 'deepseek').toUpperCase();
                  const mdl = diag?.model || aiConfig.deepseekModel || aiConfig.model || 'deepseek-chat';
                  const realApi = diag?.realApiCalled ? 'Yes (Live Provider Executed)' : (diag ? 'Yes' : 'Awaiting first action');
                  const statusText = diag?.failureCategory
                    ? `${formatFailureCategoryLabel(diag.failureCategory)} (${diag.apiStatus || 'ERR'})`
                    : diag?.apiStatus
                    ? `${diag.apiStatus} OK`
                    : diag?.realApiCalled
                    ? '200 OK'
                    : 'Ready';
                  const elapsedText =
                    typeof diag?.elapsedMs === 'number'
                      ? `${(diag.elapsedMs / 1000).toFixed(2)}s`
                      : '—';
                  const timeoutText = diag?.timeoutLimitMs
                    ? `${Math.round(diag.timeoutLimitMs / 1000)}s (Stall ${Math.round(
                        (diag.inactivityLimitMs || 60_000) / 1000
                      )}s)`
                    : `${aiConfig.requestTimeoutSeconds || 180}s (Stall ${
                        aiConfig.streamInactivityTimeoutSeconds || 60
                      }s)`;
                  const streamingText = diag?.streamingActive
                    ? `Yes (${diag.chunksReceived || 0} chunks)`
                    : diag
                    ? 'Buffered JSON'
                    : 'SSE Ready';
                  const startTimeText = diag?.startedAt
                    ? new Date(diag.startedAt).toLocaleTimeString()
                    : '—';
                  const previewText = diag?.providerResponsePreview || (currentTurn.dialogue ? currentTurn.dialogue.slice(0, 100) : 'None');

                  return (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Request ID:</span>
                          <span className="font-mono text-cyan-300 font-semibold truncate block" title={reqId}>
                            {reqId}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Active Book ID:</span>
                          <span className="font-mono text-indigo-300 font-semibold truncate block" title={bookIdentifier}>
                            {bookIdentifier}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Active Provider:</span>
                          <span className="font-bold text-amber-300 block">{prov}</span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Model:</span>
                          <span className="font-mono text-emerald-300 truncate block">{mdl}</span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Request Start / Elapsed:</span>
                          <span className="font-mono text-cyan-300 font-semibold block">
                            {startTimeText} · {elapsedText}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Timeout Limits:</span>
                          <span className="font-mono text-slate-200 font-semibold block">
                            {timeoutText}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Streaming Active:</span>
                          <span className={`font-semibold block ${diag?.streamingActive ? 'text-emerald-400' : 'text-slate-300'}`}>
                            {streamingText}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Outcome / Status:</span>
                          <span className={`font-mono font-semibold block ${diag?.failureCategory ? 'text-red-300' : 'text-emerald-300'}`}>
                            {statusText} ({realApi.startsWith('Yes') ? 'Live' : 'Idle'})
                          </span>
                        </div>
                      </div>

                      {/* First-Token, Chunk Timing & Failure State Breakdown */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Prep / Opened / 1st Chunk:</span>
                          <span className="font-mono text-cyan-300 block">
                            {diag?.requestPrepDurationMs ?? '—'}ms / {diag?.responseEstablishedMs ?? '—'}ms /{' '}
                            {diag?.timeToFirstChunkMs ?? '—'}ms
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Chunks (Text + Thought):</span>
                          <span className="font-mono text-slate-200 block">
                            {diag?.chunksReceived ?? 0} + {diag?.thoughtChunksReceived ?? 0} ({diag?.charsReceived ?? 0} chars)
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Chunk Gaps (avg / max):</span>
                          <span className="font-mono text-slate-200 block">
                            {diag?.chunkTimings
                              ? `${diag.chunkTimings.avgGapMs}ms / ${diag.chunkTimings.maxGapMs}ms`
                              : '—'}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Lifecycle State:</span>
                          <span
                            className={`font-mono font-semibold truncate block ${
                              diag?.failureState ? 'text-red-300' : 'text-emerald-300'
                            }`}
                          >
                            {diag?.failureState ? formatFailureStateLabel(diag.failureState) : 'OK · Completed'}
                          </span>
                        </div>
                      </div>

                      {diag?.promptBreakdown && (
                        <div className="p-2 rounded bg-slate-900/90 border border-slate-800 text-[10px]">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-slate-400 font-semibold">
                              Prompt Size Audit ({diag.promptBreakdown.totalPromptChars.toLocaleString()} total chars
                              {typeof diag.providerUsage?.promptTokens === 'number'
                                ? ` · ${diag.providerUsage.promptTokens.toLocaleString()} prompt tok`
                                : typeof diag.promptBreakdown.estimatedTotalPromptTokens === 'number'
                                ? ` · ~${diag.promptBreakdown.estimatedTotalPromptTokens.toLocaleString()} est. tok`
                                : ''}
                              {typeof diag.providerUsage?.cachedPromptTokens === 'number' &&
                              diag.providerUsage.cachedPromptTokens > 0
                                ? ` · ${diag.providerUsage.cachedPromptTokens.toLocaleString()} cached`
                                : ''}
                              ):
                            </span>
                            <button
                              type="button"
                              data-testid="diagnostics-prompt-inspector-btn"
                              onClick={() => setIsPromptInspectorOpen(true)}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] text-cyan-300 flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Prompt Inspector</span>
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-slate-300">
                            <span>Sys: {diag.promptBreakdown.systemChars}</span>
                            <span>GameBible: {diag.promptBreakdown.gameBibleChars}</span>
                            <span>StoryBible: {diag.promptBreakdown.storyBibleChars}</span>
                            <span>Player: {diag.promptBreakdown.playerProfileChars}</span>
                            <span>Profiles: {diag.promptBreakdown.characterProfilesChars}</span>
                            <span>Summary: {diag.promptBreakdown.summaryChars}</span>
                            <span>Memory: {diag.promptBreakdown.storyMemoryChars ?? 0}</span>
                            {typeof diag.promptBreakdown.canonKnowledgeChars === 'number' && (
                              <span>Canon: {diag.promptBreakdown.canonKnowledgeChars}</span>
                            )}
                            {typeof diag.promptBreakdown.continuityContextChars === 'number' && (
                              <span className="text-cyan-300">
                                Continuity/Choices: {diag.promptBreakdown.continuityContextChars}
                              </span>
                            )}
                            <span>History: {diag.promptBreakdown.historyChars}</span>
                            <span>Scene: {diag.promptBreakdown.sceneChars}</span>
                            <span>Action: {diag.promptBreakdown.playerActionChars}</span>
                            {Boolean(diag.promptBreakdown.aiDirectionChars) && (
                              <span className="text-amber-300">
                                Direction: {diag.promptBreakdown.aiDirectionChars}
                                {typeof diag.promptBreakdown.aiDirectionCoreChars === 'number' ||
                                typeof diag.promptBreakdown.aiDirectionDynamicChars === 'number'
                                  ? ` (Core ${diag.promptBreakdown.aiDirectionCoreChars ?? 0} / Dyn ${
                                      diag.promptBreakdown.aiDirectionDynamicChars ?? 0
                                    })`
                                  : ''}
                              </span>
                            )}
                          </div>
                          {typeof diag.retrievedMemoryCount === 'number' && (
                            <div className="mt-1.5 pt-1.5 border-t border-slate-800/80 text-emerald-300/90 font-mono">
                              Memory Injected: {diag.retrievedMemoryCount} items ({diag.memorySectionChars || 0} chars)
                              {typeof diag.omittedMemoriesCount === 'number'
                                ? ` · Omitted: ${diag.omittedMemoriesCount}`
                                : ''}
                              {diag.memorySummaryPreview ? ` · ${diag.memorySummaryPreview}` : ''}
                              {diag.memoryCharactersScoped && diag.memoryCharactersScoped.length > 0
                                ? ` · Scoped NPCs: ${diag.memoryCharactersScoped.join(', ')}`
                                : ''}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Timeline, Choice Grounding, Continuity Validation, Retrieved & Omitted Memories Audit */}
                      {(() => {
                        const liveMemorySnapshot = activeStory?.storyMemory
                          ? retrieveRelevantMemoryForPrompt({
                              storyMemory: activeStory.storyMemory,
                              currentScene: {
                                id: currentTurn.sceneId || 'runtime_scene',
                                name:
                                  currentTurn.locationName ||
                                  prettifyAssetName(currentTurn.backgroundId || 'Scene'),
                                backgroundId: currentTurn.backgroundId || 'default',
                                characters: currentTurn.characters || [],
                                createdAt: activeStory.updatedAt || Date.now(),
                                updatedAt: activeStory.updatedAt || Date.now(),
                              },
                              playerAction: activeStory.lastPlayerAction,
                              history,
                              ctx: {
                                characters,
                                characterProfiles: activeStory.extractedCharacterProfiles,
                                detectedCharacters: activeStory.detectedCharacters,
                                playerCharacterProfile: effectivePlayerCharacterProfile,
                              },
                              activeBook,
                              story: activeStory,
                            })
                          : null;

                        const timelineSnap =
                          diag?.continuityTimelineSnapshot ||
                          liveMemorySnapshot?.timelineSnapshot ||
                          resolveAuthoritativeStoryTimeline({
                            book: activeBook,
                            story: activeStory,
                            storyMemory: activeStory?.storyMemory,
                            recentHistory: history,
                            currentTurn,
                          });
                        const choiceGrounding =
                          diag?.dialogueSuggestionContext || liveMemorySnapshot?.dialogueSuggestionContext;
                        const retrievedItems =
                          diag?.retrievedMemoryItems || liveMemorySnapshot?.retrievedItemsMetadata || [];
                        const omittedItems =
                          diag?.omittedMemories || liveMemorySnapshot?.omittedMemories || [];
                        const epistemicScopes = liveMemorySnapshot?.knowledgeBoundariesApplied || [];
                        const completedActivities = Object.values(
                          activeStory?.storyMemory?.completedActivities || {}
                        );

                        return (
                          <div className="space-y-2 text-[10px]">
                            {/* Chronological Timeline & Continuity Validation */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div className="p-2 rounded bg-slate-900/90 border border-slate-800 space-y-1">
                                <span className="text-slate-400 font-semibold uppercase tracking-wider block">
                                  In-Book Timeline &amp; Milestones
                                </span>
                                <div className="font-mono text-cyan-300">
                                  {[
                                    timelineSnap.currentYearLabel,
                                    timelineSnap.currentStoryDate
                                      ? `${timelineSnap.currentStoryDate}${
                                          timelineSnap.weekday ? ` (${timelineSnap.weekday})` : ''
                                        }`
                                      : 'Date unset',
                                    timelineSnap.currentTimeOfDay,
                                    timelineSnap.schoolDayLabel,
                                    timelineSnap.chapterLabel ? `Ch: ${timelineSnap.chapterLabel}` : undefined,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </div>
                                <div className="text-slate-400 font-mono">
                                  First Day Completed:{' '}
                                  <span className={timelineSnap.firstDayCompleted ? 'text-emerald-300' : 'text-slate-300'}>
                                    {timelineSnap.firstDayCompleted ? 'Yes' : 'Not recorded'}
                                  </span>
                                  {completedActivities.length > 0 && (
                                    <span className="ml-2 text-indigo-300">
                                      · Tracked Classes/Milestones:{' '}
                                      {completedActivities
                                        .map((a) => {
                                          const occDates =
                                            Array.isArray(a.occurrences) && a.occurrences.length > 0
                                              ? a.occurrences
                                                  .map((o) =>
                                                    o.inBookDate
                                                      ? `${o.inBookDate}${
                                                          o.inBookTimeOfDay ? ` ${o.inBookTimeOfDay}` : ''
                                                        }`
                                                      : 'Date unknown'
                                                  )
                                                  .join(', ')
                                              : '';
                                          return `${a.displayName} (×${a.occurrenceCount}${
                                            occDates ? `: ${occDates}` : ''
                                          })`;
                                        })
                                        .join('; ')}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="p-2 rounded bg-slate-900/90 border border-slate-800 space-y-1">
                                <span className="text-slate-400 font-semibold uppercase tracking-wider block">
                                  Dialogue Choice Grounding &amp; Continuity Guard
                                </span>
                                {choiceGrounding && (
                                  <div className="font-mono text-slate-300">
                                    MC: <strong className="text-amber-300">{choiceGrounding.protagonistName}</strong>
                                    {choiceGrounding.house ? ` (${choiceGrounding.house})` : ''}
                                    {choiceGrounding.location ? ` @ ${choiceGrounding.location}` : ''}
                                    {' · '}
                                    {choiceGrounding.activeAgreementsCount} active deals · {choiceGrounding.settledFactsCount} settled facts · {choiceGrounding.knownRelationshipsCount} rels
                                  </div>
                                )}
                                {diag?.continuityValidation ? (
                                  <div
                                    className={`font-mono ${
                                      diag.continuityValidation.passed ? 'text-emerald-300' : 'text-amber-300'
                                    }`}
                                  >
                                    Continuity Guard:{' '}
                                    {diag.continuityValidation.passed ? 'Passed' : 'Issues Detected'}
                                    {diag.continuityValidation.regenerated ? ' (Auto-Regenerated Once)' : ''}
                                    {diag.continuityValidation.issues.length > 0 && (
                                      <div className="text-[9px] text-amber-200 mt-0.5">
                                        {diag.continuityValidation.issues.join(' | ')}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="font-mono text-slate-400">
                                    Continuity Guard: Armed for next turn
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Time & Schedule Engine Diagnostics */}
                            {(() => {
                              const tsDiag = diag?.timeAndScheduleDiagnostics;
                              const te = activeBook?.timeEngine;
                              const liveSched = liveMemorySnapshot?.scheduleContext;
                              const liveLedger = activeStory?.storyMemory?.eventLedger || [];
                              const clockDate =
                                tsDiag?.authoritativeClock.displayDate ||
                                tsDiag?.authoritativeClock.currentDate ||
                                te?.currentDate ||
                                timelineSnap.currentStoryDate ||
                                'Unset';
                              const clockWeekday =
                                tsDiag?.authoritativeClock.currentWeekday ||
                                te?.currentWeekday ||
                                timelineSnap.weekday ||
                                '—';
                              const clockTime =
                                tsDiag?.authoritativeClock.currentTime ||
                                te?.currentTime ||
                                timelineSnap.currentTime ||
                                '—';
                              const clockPeriod =
                                tsDiag?.authoritativeClock.timeOfDay ||
                                te?.timeOfDay ||
                                timelineSnap.currentTimeOfDay ||
                                '—';
                              const clockStatus =
                                tsDiag?.authoritativeClock.timelineStatus ||
                                te?.timelineStatus ||
                                'confirmed';
                              const anchorDate = te?.lastConfirmedUpdate?.currentDate;
                              const recentChanges =
                                tsDiag?.timelineChanges && tsDiag.timelineChanges.length > 0
                                  ? tsDiag.timelineChanges
                                  : (te?.timelineHistory || []).slice(-3);

                              return (
                                <details className="rounded bg-slate-900/90 border border-slate-800 p-2">
                                  <summary className="cursor-pointer font-semibold text-cyan-300 select-none">
                                    Time &amp; Schedule Diagnostics ({clockDate} · {clockTime} · {clockStatus})
                                  </summary>
                                  <div className="mt-2 space-y-2 font-mono text-[10px]">
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                      <div className="p-2 rounded bg-slate-950 border border-slate-800 space-y-0.5">
                                        <span className="text-slate-400 font-semibold block">Authoritative Clock</span>
                                        <div className="text-cyan-300 tabular-nums">
                                          {clockDate} ({clockWeekday}) · {clockTime} ({clockPeriod})
                                        </div>
                                        <div className="text-slate-400">
                                          Status:{' '}
                                          <span className={clockStatus === 'uncertain' ? 'text-amber-300' : 'text-emerald-300'}>
                                            {clockStatus}
                                          </span>
                                          {anchorDate && ` · Anchor: ${anchorDate}`}
                                        </div>
                                      </div>

                                      <div className="p-2 rounded bg-slate-950 border border-slate-800 space-y-0.5">
                                        <span className="text-slate-400 font-semibold block">Schedule Resolver</span>
                                        <div className="text-slate-200">
                                          House: {tsDiag?.scheduleSummary.protagonistHouse || liveSched?.protagonistHouse || 'Unset'}
                                          {(tsDiag?.scheduleSummary.protagonistYear || liveSched?.protagonistYear)
                                            ? ` · Y${tsDiag?.scheduleSummary.protagonistYear || liveSched?.protagonistYear}`
                                            : ''}
                                        </div>
                                        <div className="text-emerald-300">
                                          Current:{' '}
                                          {tsDiag?.scheduleSummary.currentLessonLabel ||
                                            (liveSched?.currentLesson
                                              ? `${liveSched.currentLesson.subject} (${liveSched.currentLesson.startTime}–${liveSched.currentLesson.endTime})`
                                              : 'Free period')}
                                        </div>
                                        <div className="text-amber-300">
                                          Next:{' '}
                                          {tsDiag?.scheduleSummary.nextLessonTodayLabel ||
                                            tsDiag?.scheduleSummary.nextChronologicalLessonLabel ||
                                            (liveSched?.nextLessonToday
                                              ? `${liveSched.nextLessonToday.subject} @ ${liveSched.nextLessonToday.startTime}`
                                              : liveSched?.nextChronologicalLesson
                                              ? `${liveSched.nextChronologicalLesson.subject} (${liveSched.nextChronologicalLesson.weekday} ${liveSched.nextChronologicalLesson.startTime})`
                                              : 'None scheduled')}
                                        </div>
                                      </div>

                                      <div className="p-2 rounded bg-slate-950 border border-slate-800 space-y-0.5">
                                        <span className="text-slate-400 font-semibold block">Event Ledger Summary</span>
                                        <div className="text-slate-200 tabular-nums">
                                          Total: {tsDiag?.eventLedgerSummary.totalEntries ?? liveLedger.length} · Attended:{' '}
                                          <span className="text-emerald-300">
                                            {tsDiag?.eventLedgerSummary.attendedCount ??
                                              liveLedger.filter((e) => e.status === 'attended').length}
                                          </span>{' '}
                                          · Missed:{' '}
                                          <span className="text-amber-300">
                                            {tsDiag?.eventLedgerSummary.missedCount ??
                                              liveLedger.filter((e) => e.status === 'missed').length}
                                          </span>
                                        </div>
                                        <div className="text-slate-400">
                                          Other-House Isolated: {liveSched?.otherHouseLessonsToday?.length ?? 0}
                                          {(tsDiag?.scheduleSummary.otherCharacterScheduleNotice ||
                                            liveSched?.otherCharacterScheduleNotice) && (
                                            <span className="block text-slate-300 truncate">
                                              {tsDiag?.scheduleSummary.otherCharacterScheduleNotice ||
                                                liveSched?.otherCharacterScheduleNotice}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>

                                    {recentChanges.length > 0 && (
                                      <div className="p-2 rounded bg-slate-950 border border-slate-800 space-y-1">
                                        <span className="text-slate-400 font-semibold block">Timeline Changes Log</span>
                                        {recentChanges.map((ch) => (
                                          <div key={ch.id} className="text-slate-300">
                                            [{ch.status}] {ch.previousDate || '—'} {ch.previousTime || '—'} → {ch.newDate || '—'}{' '}
                                            {ch.newTime || '—'} — {ch.reason}
                                            {ch.note ? ` (${ch.note})` : ''}
                                          </div>
                                        ))}
                                      </div>
                                    )}

                                    {(tsDiag?.aiRequestTemporalContext || liveMemorySnapshot?.promptSection) && (
                                      <details className="rounded bg-slate-950 border border-slate-800 p-2">
                                        <summary className="cursor-pointer text-slate-400 select-none">
                                          AI Request Temporal Context Preview
                                        </summary>
                                        <pre className="mt-1 text-[9px] text-slate-300 whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
                                          {tsDiag?.aiRequestTemporalContext ||
                                            liveMemorySnapshot?.promptSection.slice(0, 2000)}
                                        </pre>
                                      </details>
                                    )}
                                  </div>
                                </details>
                              );
                            })()}

                            {/* Epistemic Knowledge Boundaries */}
                            {epistemicScopes.length > 0 && (
                              <div className="p-2 rounded bg-slate-900/90 border border-slate-800 space-y-1">
                                <span className="text-slate-400 font-semibold uppercase tracking-wider block">
                                  Character Epistemic Knowledge Boundaries ({epistemicScopes.length})
                                </span>
                                <div className="flex flex-wrap gap-1.5 font-mono">
                                  {epistemicScopes.map((ks) => (
                                    <span
                                      key={ks.characterName}
                                      className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300"
                                    >
                                      {ks.characterName}: <span className="text-emerald-300">{ks.knowsCount} knows</span> /{' '}
                                      <span className="text-rose-300">{ks.unawareCount} unaware</span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Retrieved Memory Provenance & Omitted Memories */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <details className="rounded bg-slate-900/90 border border-slate-800 p-2">
                                <summary className="cursor-pointer font-semibold text-emerald-300 select-none">
                                  Retrieved Memory Items ({retrievedItems.length})
                                </summary>
                                <div className="mt-1.5 space-y-1 max-h-40 overflow-y-auto pr-1 font-mono">
                                  {retrievedItems.length === 0 ? (
                                    <span className="text-slate-400">No items retrieved yet.</span>
                                  ) : (
                                    retrievedItems.map((item) => (
                                      <div
                                        key={`${item.kind}_${item.id}`}
                                        className="p-1.5 rounded bg-slate-950 border border-slate-800/80 text-slate-300 space-y-0.5"
                                      >
                                        <div className="flex flex-wrap items-center gap-1">
                                          <span className="text-cyan-300 uppercase">[{item.kind}]</span>
                                          {item.retrievalScope && (
                                            <span
                                              className={`px-1 py-0.2 rounded text-[9px] uppercase border ${
                                                item.retrievalScope === 'historical'
                                                  ? 'bg-slate-900 border-slate-700 text-slate-300'
                                                  : 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                                              }`}
                                            >
                                              {item.retrievalScope}
                                            </span>
                                          )}
                                          <span className="text-slate-500">({item.confidence})</span>
                                          <span className="text-amber-300">
                                            Occurred:{' '}
                                            {item.occurredAtLabel || item.inBookDate || 'Date unknown'}
                                          </span>
                                          {item.temporalConfidence && (
                                            <span className="text-[9px] text-cyan-200/80">
                                              [{item.temporalConfidence}]
                                            </span>
                                          )}
                                        </div>
                                        <div>{item.summary}</div>
                                        {item.occurrenceDates && item.occurrenceDates.length > 0 && (
                                          <div className="text-[9px] text-indigo-300">
                                            Occurrences ({item.occurrenceDates.length}):{' '}
                                            {item.occurrenceDates
                                              .map((occ) =>
                                                `#${occ.occurrenceNumber} ${occ.dateLabel}${
                                                  occ.timeOfDay ? ` ${occ.timeOfDay}` : ''
                                                }`
                                              )
                                              .join(' · ')}
                                          </div>
                                        )}
                                        {(item.recordedAt ||
                                          (item.recalledAtLabels && item.recalledAtLabels.length > 0) ||
                                          item.sourceTurnIds.length > 0) && (
                                          <div className="text-[9px] text-slate-500 flex flex-wrap gap-x-2">
                                            {typeof item.recordedAt === 'number' && (
                                              <span>
                                                Recorded: {new Date(item.recordedAt).toLocaleDateString()}
                                              </span>
                                            )}
                                            {item.recalledAtLabels && item.recalledAtLabels.length > 0 && (
                                              <span className="text-emerald-300/80">
                                                Recalled: {item.recalledAtLabels.join(', ')}
                                              </span>
                                            )}
                                            {item.sourceTurnIds.length > 0 && (
                                              <span>Turns: {item.sourceTurnIds.join(', ')}</span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    ))
                                  )}
                                </div>
                              </details>

                              <details className="rounded bg-slate-900/90 border border-slate-800 p-2">
                                <summary className="cursor-pointer font-semibold text-amber-300 select-none">
                                  Omitted Memories Due to Limits ({omittedItems.length})
                                </summary>
                                <div className="mt-1.5 space-y-1 max-h-40 overflow-y-auto pr-1 font-mono">
                                  {omittedItems.length === 0 ? (
                                    <span className="text-slate-400">
                                      0 omitted — all stored memories fit within active retrieval slices.
                                    </span>
                                  ) : (
                                    omittedItems.map((item) => (
                                      <div
                                        key={`${item.kind}_${item.id}`}
                                        className="p-1.5 rounded bg-slate-950 border border-slate-800/80 text-slate-300"
                                      >
                                        <span className="text-amber-300 uppercase">[{item.kind}]</span>{' '}
                                        {item.summary}
                                        <div className="text-[9px] text-slate-400">Reason: {item.reason}</div>
                                      </div>
                                    ))
                                  )}
                                </div>
                              </details>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Continuity, Idempotency & Redacted Request/Response Audit */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Player Action ID:</span>
                          <span className="font-mono text-cyan-300 truncate block" title={diag?.playerActionId || '—'}>
                            {diag?.playerActionId || '—'}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Provider Response ID:</span>
                          <span className="font-mono text-indigo-300 truncate block" title={diag?.providerResponseId || '—'}>
                            {diag?.providerResponseId || '—'}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Messages / History Turns:</span>
                          <span className="font-mono text-slate-200 block">
                            {diag?.messagesSentCount ?? '—'} msgs · {diag?.historyTurnsCount ?? diag?.includedRecentTurnsCount ?? 0} beats
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Retry / Commit / Dup:</span>
                          <span className="font-mono block">
                            <span className={diag?.isRetry ? 'text-amber-300' : 'text-slate-300'}>
                              {diag?.isRetry ? 'Retry' : 'Fresh'}
                            </span>{' '}
                            ·{' '}
                            <span className={diag?.responseCommitted ? 'text-emerald-300' : 'text-slate-400'}>
                              {diag?.responseCommitted ? 'Committed' : 'Uncommitted'}
                            </span>{' '}
                            ·{' '}
                            <span className={diag?.duplicateDetected ? 'text-red-300 font-bold' : 'text-emerald-300'}>
                              {diag?.duplicateDetected ? 'DUP BLOCKED' : 'No Dup'}
                            </span>
                          </span>
                        </div>
                      </div>

                      {diag?.includedTurnIds && diag.includedTurnIds.length > 0 && (
                        <div className="p-2 rounded bg-slate-900/90 border border-slate-800 text-[10px]">
                          <span className="text-slate-400 font-semibold">Included Turn / Message IDs ({diag.includedTurnIds.length}): </span>
                          <span className="font-mono text-slate-300 break-all">
                            {diag.includedTurnIds.join(', ')}
                          </span>
                        </div>
                      )}

                      {diag?.duplicateDetected && diag.duplicateReason && (
                        <div className="p-2 rounded bg-amber-950/60 border border-amber-700/60 text-[10px] text-amber-200 font-mono break-words">
                          Duplicate Guard Triggered: {diag.duplicateReason}
                        </div>
                      )}

                      {diag?.errorDetails && (
                        <div className="p-2 rounded bg-red-950/60 border border-red-800/60 text-[10px] text-red-200 font-mono break-words">
                          Last Error Detail: {diag.errorDetails}
                        </div>
                      )}

                      {/* Provider response preview */}
                      <div className="p-2 rounded bg-slate-900/90 border border-slate-800 text-[10px]">
                        <span className="text-slate-400 block font-semibold mb-0.5">
                          Provider Response (First 100 characters):
                        </span>
                        <p className="font-mono text-emerald-200/90 break-words leading-relaxed">
                          &quot;{previewText}...&quot;
                        </p>
                      </div>

                      {diag?.rawResponsePreview && (
                        <details className="rounded bg-slate-900/90 border border-slate-800 text-[10px] p-2">
                          <summary className="cursor-pointer font-semibold text-slate-300 select-none">
                            Inspect Redacted Raw Provider Response Preview
                          </summary>
                          <pre className="mt-1.5 p-2 rounded bg-slate-950 border border-slate-800 text-[10px] font-mono text-emerald-200/85 max-h-36 overflow-y-auto whitespace-pre-wrap break-words leading-relaxed">
                            {diag.rawResponsePreview}
                          </pre>
                        </details>
                      )}

                      {diag?.redactedRequestPreview && (
                        <details className="rounded bg-slate-900/90 border border-slate-800 text-[10px] p-2">
                          <summary className="cursor-pointer font-semibold text-cyan-300 select-none">
                            Inspect Redacted {prov} Request History ({diag.redactedRequestPreview.messageCount} messages sent)
                          </summary>
                          <div className="mt-2 space-y-1.5 max-h-56 overflow-y-auto pr-1">
                            {diag.redactedRequestPreview.messages.map((m, mIdx) => (
                              <div key={mIdx} className="p-2 rounded bg-slate-950 border border-slate-800/80 space-y-1">
                                <span className="font-mono text-[10px] font-bold uppercase text-amber-300">
                                  [{mIdx + 1}] {m.role}
                                </span>
                                <pre className="text-[10px] font-mono text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                                  {m.content}
                                </pre>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}

                      {/* Prompt preview */}
                      {diag?.promptPreview && (
                        <div>
                          <span className="text-[10px] text-slate-400 block font-semibold mb-1">
                            Prompt Construction Preview:
                          </span>
                          <pre className="p-2.5 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                            {diag.promptPreview}
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Visible Repair Banner if DeepSeek JSON fragment is detected in active story */}
      {isHistoryPolluted && (
        <div className="p-3.5 bg-amber-950/80 border border-amber-600/80 rounded-xl text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-300">
                DeepSeek Metadata Detected in Stored History
              </p>
              <p className="text-[11px] text-amber-300/80 mt-0.5">
                The stored conversation contains raw DeepSeek response wrappers or metadata (e.g. stage_id, elapsed_secs). Inspect the clean prose or repair now.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => setIsPreviewRepairOpen(true)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-medium text-xs rounded-lg transition-all border border-amber-500/40 cursor-pointer shadow-sm"
            >
              Preview Repaired Text
            </button>
            <button
              type="button"
              onClick={handleRepairStoryHistory}
              disabled={isRepairing}
              className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-md disabled:opacity-50"
            >
              <Wrench className="w-3.5 h-3.5 text-slate-950" />
              {isRepairing ? 'Repairing...' : 'Repair Now'}
            </button>
          </div>
        </div>
      )}

      {/* Repair Confirmation Notice */}
      {repairNotice && (
        <div className="p-3 bg-emerald-950/70 border border-emerald-600/70 rounded-xl text-emerald-200 text-xs flex items-center justify-between shadow-md">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {repairNotice}
          </span>
          <button
            onClick={() => setRepairNotice(null)}
            className="text-emerald-400 hover:text-emerald-200 text-sm font-bold ml-2"
          >
            &times;
          </button>
        </div>
      )}

      {/* Non-Disruptive Dynamic Missing Scene / Character Detection Notification */}
      {(unskippedMissingScene || unskippedMissingCharacters.length > 0) && (
        <div className="p-3.5 bg-slate-900/90 border border-amber-500/50 rounded-xl text-xs space-y-2.5 shadow-lg">
          {unskippedMissingScene && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <ImageIcon className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-amber-300">
                    New location detected: {unskippedMissingScene.name}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    No background asset is initialized yet for this scene. Continue playing or initialize artwork now.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setInitializingScene(unskippedMissingScene)}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg cursor-pointer shadow-sm"
                >
                  Initialize Scene
                </button>
                <button
                  type="button"
                  onClick={() => handleSkipScene(unskippedMissingScene.id)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                >
                  Skip for now
                </button>
              </div>
            </div>
          )}

          {unskippedMissingCharacters.length > 0 && (
            <div className="space-y-2 pt-1 border-t border-slate-800/80 first:border-t-0 first:pt-0">
              {unskippedMissingCharacters.map((mc) => (
                <div
                  key={mc.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="flex items-start gap-2.5">
                    <UserPlus className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-indigo-300">
                        New character detected: {mc.name}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Rendering neutral silhouette placeholder until sprite is initialized.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setInitializingCharacter(mc)}
                      className="px-3 py-1.5 bg-indigo-500 hover:bg-indigo-400 text-white font-bold text-xs rounded-lg cursor-pointer shadow-sm"
                    >
                      Initialize Character
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSkipCharacter(mc.id)}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                    >
                      Skip for now
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Non-Disruptive Age Progression Appearance Notifications */}
      {pendingAgedCharacters.length > 0 && (
        <div className="p-3.5 bg-indigo-950/75 border border-indigo-500/60 rounded-xl text-xs space-y-2.5 shadow-lg">
          {pendingAgedCharacters.map((agedChar) => {
            const charBookState = getBookCharacterAgeState(activeBook, agedChar, allBooks);
            const isAmbiguous = charBookState.ageStatus === 'ambiguous_review';
            const modalTargetAge =
              charBookState.pendingAppearanceAge ??
              charBookState.currentAge ??
              agedChar.pendingAppearanceAge ??
              agedChar.currentAge ??
              12;

            return (
              <div key={agedChar.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5">
                  <Calendar className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-indigo-200">
                      {formatAgeAppearanceNotification(agedChar, activeBook, allBooks)}
                    </p>
                    <p className="text-[11px] text-slate-300/80">
                      {isAmbiguous
                        ? 'Showing neutral silhouette until you confirm which age applies in this book.'
                        : 'Showing neutral silhouette until updated. Story generation continues uninterrupted.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setAppearanceModalChar({
                        char: agedChar,
                        targetAge: modalTargetAge,
                      })
                    }
                    className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg cursor-pointer shadow-sm"
                  >
                    {isAmbiguous ? 'Confirm Age / Appearance' : 'Initialize New Appearance'}
                  </button>
                  {!isAmbiguous && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleAgePolicyDecision(agedChar, 'keep_previous')}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg border border-slate-700 cursor-pointer"
                      >
                        Keep Previous Appearance
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAgePolicyDecision(agedChar, 'decide_later')}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-400 text-xs rounded-lg border border-slate-800 cursor-pointer"
                      >
                        Decide Later
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Optional Confirm-Only Detected Age Suggestion Banner */}
      {optionalAgeSuggestions.length > 0 && activeBook && (
        <div className="p-3 bg-slate-900/90 border border-slate-700 rounded-xl text-xs space-y-2 shadow">
          {optionalAgeSuggestions.map((s) => (
            <div key={s.key} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-slate-300">
                <span className="font-semibold text-amber-300">Age check ({activeBook.title}):</span>{' '}
                Story context mentions <strong>{s.char.name}</strong> at{' '}
                <strong className="text-indigo-300">Age {s.suggestedAge}</strong>{' '}
                <span className="text-slate-400">(&ldquo;{s.reason}&rdquo;)</span>.
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await setBookCharacterAge(activeBook, s.char, s.suggestedAge);
                    await onUpdateActiveBook?.(res.book);
                    await onRefreshAssets?.();
                    setDismissedAgeSuggestionKeys((prev) => ({ ...prev, [s.key]: true }));
                    setRepairNotice(
                      `Updated ${s.char.name}'s age to ${s.suggestedAge} in "${activeBook.title}".`
                    );
                  }}
                  className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold rounded-lg cursor-pointer"
                >
                  Apply Age {s.suggestedAge} to Book
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDismissedAgeSuggestionKeys((prev) => ({ ...prev, [s.key]: true }))
                  }
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
        </>
      )}

      {generationError && (
        <div
          className={
            isFocusMode
              ? 'mx-3 mt-3 p-3 bg-red-950/95 border border-red-700/80 rounded-xl text-red-200 text-xs shadow-2xl space-y-2 z-[55] shrink-0 max-h-[38vh] overflow-y-auto'
              : 'p-4 bg-red-950/90 border border-red-700/80 rounded-2xl text-red-200 text-xs shadow-2xl space-y-3'
          }
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-red-100 text-sm">
                    {generationFailure?.isInsufficientBalance ||
                    generationError.toLowerCase().includes('insufficient balance') ||
                    generationError.toLowerCase().includes('prepayment credits') ||
                    generationError.includes('402')
                      ? generationFailure?.diagnostics?.provider === 'gemini' ||
                        generationError.toLowerCase().includes('gemini') ||
                        generationError.toLowerCase().includes('prepayment credits')
                        ? 'Gemini Prepayment Credits Depleted (HTTP 402)'
                        : 'DeepSeek Balance Depleted (HTTP 402)'
                      : generationFailure
                      ? `AI Story Generation Paused — ${formatFailureCategoryLabel(
                          generationFailure.category
                        )}`
                      : 'AI Story Generation Paused'}
                  </p>
                  {generationFailure?.failureState && (
                    <span className="px-2 py-0.5 rounded bg-amber-950/80 border border-amber-700/70 font-mono text-[10px] text-amber-200">
                      {formatFailureStateLabel(generationFailure.failureState)}
                    </span>
                  )}
                  {generationFailure?.diagnostics && (
                    <span className="px-2 py-0.5 rounded bg-red-900/70 border border-red-700/70 font-mono text-[10px] text-red-200">
                      {generationFailure.diagnostics.provider.toUpperCase()} ·{' '}
                      {generationFailure.diagnostics.model}
                    </span>
                  )}
                </div>
                <p className="text-red-200/95 leading-relaxed">{generationError}</p>
                {generationFailure?.pendingAction && (
                  <p className="text-[11px] text-amber-200/90 font-mono bg-slate-950/60 border border-red-900/60 rounded-lg px-2.5 py-1.5 break-words">
                    Pending action preserved: &quot;{generationFailure.pendingAction}&quot;
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setGenerationError(null);
                setGenerationFailure(null);
                setMinimalDiagnostic(null);
              }}
              className="text-red-400 hover:text-red-200 p-1 text-base leading-none cursor-pointer shrink-0"
              title="Dismiss error"
            >
              &times;
            </button>
          </div>

          {/* Performance & First-Token Failure Diagnostics Summary (No secrets or API keys) */}
          {generationFailure?.diagnostics && (
            <div className="space-y-2 p-2.5 rounded-xl bg-slate-950/75 border border-red-900/60 text-[10px]">
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                <div>
                  <span className="text-slate-400 block">Provider / Model</span>
                  <span className="font-mono text-amber-300 font-semibold truncate block">
                    {generationFailure.diagnostics.provider.toUpperCase()} /{' '}
                    {generationFailure.diagnostics.model}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Prep / Opened</span>
                  <span className="font-mono text-slate-200 block">
                    {generationFailure.diagnostics.requestPrepDurationMs ?? '—'}ms /{' '}
                    {generationFailure.diagnostics.responseEstablishedMs ?? '—'}ms
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">1st Chunk Latency</span>
                  <span className="font-mono text-cyan-300 block">
                    {generationFailure.diagnostics.timeToFirstChunkMs !== undefined
                      ? `${generationFailure.diagnostics.timeToFirstChunkMs}ms`
                      : '0 chunks (none)'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Elapsed / Limit</span>
                  <span className="font-mono text-cyan-300 font-semibold block">
                    {typeof generationFailure.diagnostics.elapsedMs === 'number'
                      ? `${(generationFailure.diagnostics.elapsedMs / 1000).toFixed(1)}s`
                      : '—'}{' '}
                    /{' '}
                    {generationFailure.diagnostics.timeoutLimitMs
                      ? `${Math.round(generationFailure.diagnostics.timeoutLimitMs / 1000)}s`
                      : '180s'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Stream / Chunks</span>
                  <span className="font-mono text-slate-200 block">
                    {generationFailure.diagnostics.streamingActive
                      ? `Yes (${generationFailure.diagnostics.chunksReceived || 0} + ${
                          generationFailure.diagnostics.thoughtChunksReceived || 0
                        }t)`
                      : 'No (0 chunks)'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Failure State</span>
                  <span className="font-mono text-red-300 font-semibold truncate block">
                    {formatFailureStateLabel(generationFailure.failureState)}
                  </span>
                </div>
              </div>

              {generationFailure.diagnostics.promptBreakdown && (
                <div className="pt-1.5 border-t border-red-900/40 font-mono text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span className="text-slate-300 font-semibold">
                    Prompt ({generationFailure.diagnostics.promptBreakdown.totalPromptChars.toLocaleString()} chars):
                  </span>
                  <span>Sys {generationFailure.diagnostics.promptBreakdown.systemChars}</span>
                  <span>Bible {generationFailure.diagnostics.promptBreakdown.storyBibleChars}</span>
                  <span>Game {generationFailure.diagnostics.promptBreakdown.gameBibleChars}</span>
                  <span>Player {generationFailure.diagnostics.promptBreakdown.playerProfileChars}</span>
                  <span>History {generationFailure.diagnostics.promptBreakdown.historyChars}</span>
                </div>
              )}
            </div>
          )}

          {/* Inline Minimal Gemini Diagnostic Result (independent of active story/book) */}
          {minimalDiagnostic && (
            <div
              className={`p-2.5 rounded-xl border text-[11px] space-y-1 ${
                minimalDiagnostic.success
                  ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-200'
                  : 'bg-slate-950/80 border-red-800/70 text-red-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                <span className="font-bold">
                  {minimalDiagnostic.success
                    ? '✓ Minimal Gemini Health Check Passed'
                    : '✗ Minimal Gemini Health Check Failed'}
                </span>
                <span>
                  {minimalDiagnostic.model} · Prep {minimalDiagnostic.requestPrepDurationMs ?? 0}ms · Opened{' '}
                  {minimalDiagnostic.responseEstablishedMs ?? '—'}ms · 1st Chunk{' '}
                  {minimalDiagnostic.timeToFirstChunkMs ?? '—'}ms · Chunks {minimalDiagnostic.chunksReceived} ·
                  Total {minimalDiagnostic.totalDurationMs}ms
                </span>
              </div>
              {minimalDiagnostic.sampleResponseText && (
                <p className="italic text-emerald-100/90">
                  &quot;{minimalDiagnostic.sampleResponseText}&quot;
                </p>
              )}
              {minimalDiagnostic.error && (
                <p className="text-red-200">
                  {formatFailureStateLabel(minimalDiagnostic.failureState)}: {minimalDiagnostic.error}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-red-900/60">
            {/* Explicit 1-Click Switch to Built-in Gemini & Continue */}
            {generationFailure?.diagnostics?.provider !== 'gemini' && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() =>
                  handleSwitchToGeminiAndContinue(
                    pendingSubmissionRef.current?.canonicalAction ||
                      generationFailure?.pendingAction ||
                      (playerInputValueRef.current.trim()
                        ? createManualPlayerAction(playerInputValueRef.current.trim())
                        : createContinueSceneAction())
                  )
                }
                className="px-3.5 py-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-lg transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-slate-950" />
                Switch to Built-in Gemini &amp; Continue
              </button>
            )}

            <button
              type="button"
              disabled={isGenerating}
              onClick={() =>
                handleAdvanceStory(
                  pendingSubmissionRef.current?.canonicalAction ||
                    generationFailure?.pendingAction ||
                    (playerInputValueRef.current.trim()
                      ? createManualPlayerAction(playerInputValueRef.current.trim())
                      : createContinueSceneAction()),
                  undefined,
                  {
                    streamOverride: false,
                    isRetry: true,
                    playerActionId:
                      generationFailure?.pendingPlayerActionId ||
                      pendingSubmissionRef.current?.playerActionId,
                    aiDirectionOverride: hasActiveAiDirection(getCombinedAiDirectionSnapshot())
                      ? undefined
                      : generationFailure?.pendingAiDirection,
                  }
                )
              }
              className="px-3 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 text-amber-200 font-semibold text-xs rounded-lg transition-all border border-amber-500/40 cursor-pointer shadow-sm"
            >
              Retry Non-Streaming (Fallback)
            </button>

            <button
              type="button"
              disabled={isMinimalDiagnosticRunning}
              onClick={handleRunMinimalDiagnostic}
              className="px-3 py-1.5 bg-cyan-950/60 hover:bg-cyan-900/60 disabled:opacity-50 text-cyan-200 font-medium text-xs rounded-lg transition-all border border-cyan-700/50 cursor-pointer shadow-sm flex items-center gap-1.5"
            >
              <Activity className="w-3.5 h-3.5 text-cyan-300" />
              {isMinimalDiagnosticRunning ? 'Testing Gemini...' : 'Run Minimal Gemini Test'}
            </button>

            {onOpenAiSettings && (
              <button
                type="button"
                onClick={onOpenAiSettings}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-medium text-xs rounded-lg transition-all border border-amber-500/40 cursor-pointer shadow-sm flex items-center gap-1.5"
              >
                <Settings2 className="w-3.5 h-3.5 text-amber-400" />
                Configure AI Settings
              </button>
            )}

            <button
              type="button"
              onClick={() => handleSimulate('scene_moment')}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 font-medium text-xs rounded-lg transition-all border border-slate-700 cursor-pointer shadow-sm flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 text-slate-400" />
              Simulate Beat (Offline)
            </button>

            <button
              type="button"
              disabled={isGenerating}
              onClick={() =>
                handleAdvanceStory(
                  pendingSubmissionRef.current?.canonicalAction ||
                    generationFailure?.pendingAction ||
                    (playerInputValueRef.current.trim()
                      ? createManualPlayerAction(playerInputValueRef.current.trim())
                      : createContinueSceneAction()),
                  undefined,
                  {
                    streamOverride: true,
                    isRetry: true,
                    playerActionId:
                      generationFailure?.pendingPlayerActionId ||
                      pendingSubmissionRef.current?.playerActionId,
                    aiDirectionOverride: hasActiveAiDirection(getCombinedAiDirectionSnapshot())
                      ? undefined
                      : generationFailure?.pendingAiDirection,
                  }
                )
              }
              className="px-3.5 py-1.5 bg-red-800 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer shadow-sm transition-all ml-auto"
            >
              Retry Streaming
            </button>
          </div>
        </div>
      )}

      {/* Live Automatic Story Playback Status Bar (Normal Play — compact, non-intrusive, always visible while active) */}
      {!isFocusMode && autoPlaybackState.isActive && (
        <div
          data-testid="normal-auto-playback-bar"
          className="rounded-xl bg-slate-900/90 border border-slate-700/85 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5 shadow-md"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <button
              type="button"
              data-testid="auto-playback-stop-btn"
              {...AUDIO_CONTROL_BUTTON_PROPS}
              onClick={(e) => {
                blurAudioControlElement(e.currentTarget);
                handleStopAutoPlayback();
              }}
              title="Stop automatic story playback immediately"
              aria-label="Stop automatic story playback"
              className="h-7 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 border border-rose-400/75 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer shrink-0"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>

            {(autoPlaybackState.status === 'playing' || autoPlaybackState.status === 'paused') && (
              <button
                type="button"
                data-testid="auto-playback-pause-btn"
                {...AUDIO_CONTROL_BUTTON_PROPS}
                onClick={(e) => {
                  blurAudioControlElement(e.currentTarget);
                  handleTogglePauseAutoPlayback();
                }}
                title={
                  autoPlaybackState.status === 'paused'
                    ? 'Resume automatic story playback from current segment'
                    : 'Pause automatic story playback'
                }
                aria-label={
                  autoPlaybackState.status === 'paused'
                    ? 'Resume automatic story playback'
                    : 'Pause automatic story playback'
                }
                className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600/80 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                {autoPlaybackState.status === 'paused' ? (
                  <>
                    <Play className="w-3 h-3 fill-current text-emerald-300" />
                    <span>Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3 h-3 text-amber-300" />
                    <span>Pause</span>
                  </>
                )}
              </button>
            )}

            <div
              data-testid="auto-playback-status-indicator"
              data-status={autoPlaybackState.status}
              className="inline-flex items-center gap-2 text-xs font-medium min-w-0"
            >
              {autoPlaybackState.status === 'waiting_for_player_input' ? (
                <span
                  data-testid="auto-playback-your-turn-indicator"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/50 text-indigo-200 font-semibold"
                >
                  <User className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                  <span>
                    Your turn
                    {autoPlaybackState.boundaryReason === 'player_dialogue'
                      ? ' — press Space or click to advance, or reply below'
                      : ' — select a choice or type your response to resume'}
                  </span>
                </span>
              ) : autoPlaybackState.status === 'waiting_for_manual_progression' ? (
                <span
                  data-testid="auto-playback-manual-wait-indicator"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-200 font-semibold"
                >
                  <VolumeX className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>
                    {autoPlaybackState.boundaryReason === 'voice_disabled'
                      ? `Voice disabled${autoPlaybackState.activeLabel ? ` for ${autoPlaybackState.activeLabel}` : ''} — paused until you continue or reply`
                      : `No registered voice${autoPlaybackState.activeLabel ? ` for ${autoPlaybackState.activeLabel}` : ''} — paused until you continue or reply`}
                  </span>
                </span>
              ) : autoPlaybackState.status === 'paused' ? (
                <span className="inline-flex items-center gap-1.5 text-amber-200">
                  <Pause className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    Paused {autoPlaybackState.activeLabel || 'Story'}
                    {autoPlaybackState.activePerformanceSegmentCount > 1 &&
                    autoPlaybackState.activePerformanceSegmentIndex !== null
                      ? ` (Segment ${autoPlaybackState.activePerformanceSegmentIndex + 1}/${autoPlaybackState.activePerformanceSegmentCount})`
                      : ''}
                  </span>
                </span>
              ) : autoPlaybackState.status === 'generating_next' ? (
                <span className="inline-flex items-center gap-1.5 text-cyan-200">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
                  <span>Generating next story beat...</span>
                </span>
              ) : autoPlaybackState.status === 'preparing' ? (
                <span className="inline-flex items-center gap-1.5 text-amber-200">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                  <span>Preparing {autoPlaybackState.activeLabel || 'audio'}...</span>
                </span>
              ) : autoPlaybackState.status === 'error' ? (
                <span className="inline-flex items-center gap-1.5 text-rose-300">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span className="truncate max-w-[420px]">
                    {autoPlaybackState.errorMessage || 'Audio playback error'} — paused for manual continue
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-emerald-200">
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>
                    Playing {autoPlaybackState.activeLabel || 'Story'}
                    {autoPlaybackState.activePerformanceSegmentCount > 1 &&
                    autoPlaybackState.activePerformanceSegmentIndex !== null
                      ? ` (Segment ${autoPlaybackState.activePerformanceSegmentIndex + 1}/${autoPlaybackState.activePerformanceSegmentCount})`
                      : ''}
                  </span>
                </span>
              )}
            </div>
          </div>

          {isWaitingForManualAutoAdvance &&
            (isNarrativeStage || canAdvanceDialogueBox) && (
              <button
                type="button"
                data-testid="auto-playback-continue-btn"
                {...AUDIO_CONTROL_BUTTON_PROPS}
                onClick={(e) => {
                  blurAudioControlElement(e.currentTarget);
                  if (isNarrativeStage) {
                    triggerNarrativeDismissal();
                  } else {
                    advanceDialogueBox();
                  }
                }}
                className="h-7 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <span>Continue</span>
              </button>
            )}

          {autoPlaybackState.status !== 'waiting_for_player_input' &&
            autoPlaybackState.status !== 'waiting_for_manual_progression' &&
            autoPlaybackState.status !== 'error' && (
            <div className="flex items-center gap-2 shrink-0">
              <span
                data-testid="auto-playback-preload-status"
                data-next-status={autoPlaybackState.nextAudioStatus}
                className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                  autoPlaybackState.nextAudioStatus === 'ready'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : autoPlaybackState.nextAudioStatus === 'preparing' ||
                      autoPlaybackState.nextAudioStatus === 'queued'
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-400'
                }`}
              >
                {autoPlaybackState.nextAudioStatus === 'ready'
                  ? `Next audio ready${
                      autoPlaybackState.nextAudioLabel ? `: ${autoPlaybackState.nextAudioLabel}` : ''
                    }${autoPlaybackState.readyAheadCount > 1 ? ` (+${autoPlaybackState.readyAheadCount - 1})` : ''}`
                  : autoPlaybackState.nextAudioStatus === 'preparing' ||
                    autoPlaybackState.nextAudioStatus === 'queued'
                  ? `Preparing next${
                      autoPlaybackState.nextAudioLabel ? `: ${autoPlaybackState.nextAudioLabel}` : '...'
                    }`
                  : 'Next audio unavailable'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Main Visual Novel Presentation Viewport (Single Shared Stage Instance for Normal & Focus Mode) */}
      <div
        className={
          isFocusMode
            ? 'flex-1 min-h-0 w-full flex items-center justify-center p-1 sm:p-2 overflow-y-auto sm:overflow-hidden'
            : ''
        }
      >
        <div
          style={
            isFocusMode
              ? { width: 'min(100%, calc((100dvh - 68px) * 16 / 9))' }
              : undefined
          }
          className={
            isFocusMode
              ? 'relative w-full aspect-[16/9] rounded-xl sm:rounded-2xl overflow-visible sm:overflow-hidden shadow-2xl border border-slate-800/80 bg-slate-950'
              : 'relative rounded-2xl overflow-hidden shadow-2xl border border-slate-800 bg-slate-950'
          }
        >
          {/* Isolated stage context (z-0 isolate) ensures character sprites can never render in front of dialogue HUD */}
          <div className="relative z-0 isolate">
            <StageRenderer
            background={currentBackground}
            backgroundId={effectiveBackgroundId}
            locationName={effectiveLocationName || missingForCurrentTurn.missingScene?.name}
            locationDescription={
              effectiveLocationDescription || missingForCurrentTurn.missingScene?.description
            }
            characters={stagedCharacters}
            allCharacters={characters}
            activeBook={activeBook}
            allBooks={allBooks}
            lighting={authoritativeScene?.lighting || currentTurn.lighting || 'day'}
            aspectRatioClass="aspect-[16/9]"
            onInitializeBackground={() => {
              setInitializingScene(
                missingForCurrentTurn.missingScene || {
                  id: effectiveBackgroundId || currentTurn.backgroundId,
                  name:
                    effectiveLocationName ||
                    prettifyAssetName(effectiveBackgroundId || currentTurn.backgroundId),
                  aliases: [],
                  description: effectiveLocationDescription || '',
                  detectedAt: Date.now(),
                  skipped: false,
                }
              );
            }}
            onInitializeCharacter={openInitializeCharacterForPlacement}
            activeInteractionRender={stageDirection.activeInteractionRender}
            sceneEnvironment={authoritativeScene?.environment}
            timeOfDay={storyPlayClock.timeOfDay}
            visualSettings={visualSettings}
            onRenderSnapshotChange={setStageRenderSnapshot}
            onInteractionRenderStatusChange={setInteractionRenderStatus}
          />

          {/* Unobtrusive In-Game Clock & Subtle Upcoming Planned Event Indicator (Shared across Normal & Focus Mode) */}
          {((visualSettings.showInGameClock && storyPlayClock.formattedLabel) ||
            nextUpcomingPlannedEvent) && (
            <div className="absolute top-3 left-3 z-[35] pointer-events-none flex flex-col items-start gap-1.5 max-w-[min(22rem,70vw)]">
              {visualSettings.showInGameClock && storyPlayClock.formattedLabel && (
                <div
                  data-testid="in-game-clock"
                  aria-label={`In-game fictional time: ${storyPlayClock.formattedLabel}`}
                  className="select-none px-2.5 py-1 rounded-lg bg-slate-950/75 backdrop-blur-sm border border-slate-700/50 text-[11px] font-mono tabular-nums font-medium tracking-wide text-slate-100 shadow-md"
                >
                  {storyPlayClock.formattedLabel}
                </div>
              )}

              {nextUpcomingPlannedEvent && (
                <button
                  type="button"
                  data-testid="story-play-upcoming-event"
                  onClick={() => {
                    if (isFocusMode && onExitFocusMode) {
                      onExitFocusMode();
                    }
                    onOpenPlannedEvents?.();
                  }}
                  title={[
                    `Planned Event: ${nextUpcomingPlannedEvent.event.title}`,
                    `${nextUpcomingPlannedEvent.info.weekday ? `${nextUpcomingPlannedEvent.info.weekday}, ` : ''}${nextUpcomingPlannedEvent.info.displayDate}${
                      nextUpcomingPlannedEvent.event.startTime
                        ? ` at ${nextUpcomingPlannedEvent.event.startTime}`
                        : ''
                    } (${nextUpcomingPlannedEvent.info.relativeLabel})`,
                    nextUpcomingPlannedEvent.event.location
                      ? `Location: ${nextUpcomingPlannedEvent.event.location}`
                      : '',
                    nextUpcomingPlannedEvent.event.participants?.length
                      ? `With: ${nextUpcomingPlannedEvent.event.participants.join(', ')}`
                      : '',
                    'Click to open Planned Events',
                  ]
                    .filter(Boolean)
                    .join('\n')}
                  className="pointer-events-auto inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg bg-slate-950/70 hover:bg-slate-900/90 backdrop-blur-sm border border-amber-500/30 hover:border-amber-400/60 text-[11px] font-medium text-slate-200 hover:text-amber-200 shadow-md transition-colors cursor-pointer"
                >
                  <Calendar className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate">
                    {formatCompactUpcomingIndicator(nextUpcomingPlannedEvent)}
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Unobtrusive Manual Scene Correction Control (Normal Play top-right corner; Focus Mode uses overlay bar) */}
          {!isFocusMode && (
            <div className="absolute top-3 right-3 z-[45]">
              <InteractionSceneCorrectionControl
                availableInteractions={bookAvailableInteractions}
                allCharacters={characters}
                protagonistChar={protagonistAssetForControl}
                playerCharacterProfile={effectivePlayerCharacterProfile}
                activeInteraction={activeSegmentInteraction}
                manualOverride={
                  resolvedInteractionState.overrideActive ? manualInteractionOverride : null
                }
                selectionSource={resolvedInteractionState.selectionSource}
                aiProviderLabel={aiConfig.provider === 'deepseek' ? 'DeepSeek' : 'Gemini'}
                redetectFeedback={redetectFeedback}
                isFocusMode={false}
                onDetectAgain={handleRedetectInteractionScene}
                onSelectManualAsset={handleSelectManualInteractionAsset}
                onSelectNoInteraction={handleSelectNoInteractionAsset}
                onDisableManualOverride={handleDisableManualInteractionOverride}
                resolvedLocationLabel={sceneLocationDisplayMeta.resolvedLocationLabel}
                locationVariantLabel={sceneLocationDisplayMeta.locationVariantLabel}
                isManualLocationOverride={sceneLocationDisplayMeta.isManualLocationOverride}
                isMissingLocationBackground={sceneLocationDisplayMeta.isMissingLocationBackground}
                unmatchedDestinationName={sceneLocationDisplayMeta.unmatchedDestinationName}
                pendingConfirmationDestinationName={
                  sceneLocationDisplayMeta.pendingConfirmationDestinationName
                }
                pendingJourneyDestinationName={sceneLocationDisplayMeta.pendingJourneyDestinationName}
                onOpenLocationModal={() => setIsLocationModalOpen(true)}
              />
            </div>
          )}
        </div>

        {/* Stage 1: Centered Cinematic Narrative Overlay (z-40; unmounted outside NARRATIVE stage) */}
        {isNarrativeStage && effectiveNarration && (
          <StageNarrationOverlay
            key={`narrative_card_${
              viewedHistoricalBeat ? viewedHistoricalBeat.id : `${turnAudioKey}_${currentSegmentIndex}`
            }`}
            testId="narrative-stage-overlay"
            narrationText={effectiveNarration}
            isFadingOut={isNarrativeFadingOut}
            interactive={true}
            onMouseDown={(e) => {
              e.stopPropagation();
              narrativePointerDownRef.current = { x: e.clientX, y: e.clientY };
            }}
            onClick={handleNarrativeOverlayClick}
            narrativeScrollRef={narrativeScrollRef}
            onNarrativeScroll={() => {
              lastNarrativeScrollTimeRef.current = Date.now();
              if (narrativeScrollRef.current && isViewActiveRef.current) {
                savedNarrativeScrollTopRef.current = narrativeScrollRef.current.scrollTop;
              }
              updateNarrativeScrollMeta();
            }}
            onNarrativeWheel={(e) => {
              lastNarrativeScrollTimeRef.current = Date.now();
              if (narrativeScrollMeta.canScroll) {
                e.stopPropagation();
              }
            }}
            canScroll={narrativeScrollMeta.canScroll}
            isAtBottom={narrativeScrollMeta.isAtBottom}
            navigationControls={
              beatNavState.beats.length > 1 ? (
                <BeatNavigationBar
                  variant="narration"
                  navState={beatNavState}
                  onSelectBeat={handleSelectBeatDot}
                  onReturnToLatest={handleReturnToLatestBeat}
                />
              ) : undefined
            }
            beatLabel={
              isViewingHistoricalBeat && viewedHistoricalBeat
                ? `Beat ${viewedHistoricalBeat.beatNumber} of ${beatNavState.beats.length} (History)`
                : currentTurn.segments && currentTurn.segments.length > 1
                ? `Scene beat ${currentSegmentIndex + 1} of ${currentTurn.segments.length}`
                : undefined
            }
            audioControls={
              narrativeTtsPreview.length > 0 ? (() => {
                const isLoadingNarr = ttsState.loadingMessageId === activeNarrativeAudioId;
                const isPlayingNarr = ttsState.playingMessageId === activeNarrativeAudioId;
                const isPausedNarr = ttsState.pausedMessageId === activeNarrativeAudioId;
                return (
                  <div
                    data-testid="narrative-audio-controls"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/75 backdrop-blur-sm border border-slate-700/60 shadow-lg"
                  >
                    {fishNarrativeTtsEnabled ? (
                      <>
                        <button
                          type="button"
                          {...AUDIO_CONTROL_BUTTON_PROPS}
                          onClick={(e) => {
                            e.stopPropagation();
                            blurAudioControlElement(e.currentTarget);
                            if (isPlayingNarr) {
                              fishAudioService.pause();
                            } else if (isPausedNarr) {
                              void fishAudioService.resume();
                            } else if (!isLoadingNarr) {
                              void handlePlayNarrativeAudio({
                                messageId: activeNarrativeAudioId,
                                narrationText: effectiveNarration,
                              });
                            }
                          }}
                          aria-label={
                            isLoadingNarr
                              ? 'Generating narrator speech'
                              : isPlayingNarr
                              ? 'Pause narrative audio'
                              : isPausedNarr
                              ? 'Resume narrative audio'
                              : 'Play narrative audio'
                          }
                          title={
                            isLoadingNarr
                              ? 'Generating narrator audio...'
                              : isPlayingNarr
                              ? 'Pause narration'
                              : isPausedNarr
                              ? 'Resume narration'
                              : 'Read narration aloud (Narrator voice)'
                          }
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                            isPlayingNarr
                              ? 'bg-amber-500/25 text-amber-200 hover:bg-amber-500/35'
                              : isPausedNarr
                              ? 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                              : isLoadingNarr
                              ? 'bg-slate-800/90 text-amber-300'
                              : 'text-slate-200 hover:text-amber-200 hover:bg-slate-800/70'
                          }`}
                        >
                          {isLoadingNarr ? (
                            <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                          ) : isPlayingNarr ? (
                            <Pause className="w-3 h-3 text-amber-300" />
                          ) : isPausedNarr ? (
                            <Play className="w-3 h-3 fill-current text-emerald-300" />
                          ) : (
                            <Volume2 className="w-3 h-3 text-amber-400" />
                          )}
                          <span>
                            {isLoadingNarr
                              ? 'Loading'
                              : isPlayingNarr
                              ? 'Pause'
                              : isPausedNarr
                              ? 'Resume'
                              : 'Narrate'}
                          </span>
                        </button>

                        {(isLoadingNarr || isPlayingNarr || isPausedNarr) && (
                          <button
                            type="button"
                            {...AUDIO_CONTROL_BUTTON_PROPS}
                            onClick={(e) => {
                              e.stopPropagation();
                              blurAudioControlElement(e.currentTarget);
                              fishAudioService.stop();
                            }}
                            aria-label="Stop narrative audio"
                            title="Stop narration"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-slate-200 hover:text-red-300 hover:bg-slate-800/70 transition-colors cursor-pointer"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            <span>Stop</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        {...AUDIO_CONTROL_BUTTON_PROPS}
                        onClick={(e) => {
                          e.stopPropagation();
                          blurAudioControlElement(e.currentTarget);
                          handleToggleNarrativeTtsEnabled();
                        }}
                        title="Narrative voice playback is disabled. Click to enable."
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] text-slate-400 hover:text-amber-200 transition-colors cursor-pointer"
                      >
                        <VolumeX className="w-3 h-3 text-slate-500" />
                        <span>Narrator Off · Enable</span>
                      </button>
                    )}
                  </div>
                );
              })() : undefined
            }
          />
        )}

        {/* Stage 0: AI Generation Progress Bar (shown only while GENERATING; dialogue/choices hidden) */}
        {presentationStage === 'GENERATING' && (
          <div
            data-testid="generating-stage-bar"
            className="relative sm:absolute sm:bottom-2.5 sm:left-3 sm:right-3 md:bottom-3 md:left-4 md:right-4 z-50"
          >
            <div className="w-full mx-auto px-3.5 py-2.5 sm:px-5 sm:py-3 rounded-none sm:rounded-xl bg-slate-950/90 backdrop-blur-md border-t sm:border border-slate-700/80 shadow-2xl flex items-center justify-between gap-3 text-xs text-amber-300">
              <div className="flex items-center gap-2.5 min-w-0">
                <Sparkles className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                <span className="truncate">
                  {generationPhase === 'saving'
                    ? 'Saving updated scene and story progress...'
                    : generationPhase === 'parsing'
                    ? 'Processing narrative and dialogue...'
                    : liveTelemetry?.statusNote
                    ? liveTelemetry.statusNote
                    : liveTelemetry?.phase === 'thinking'
                    ? `${liveTelemetry.provider.toUpperCase()} (${liveTelemetry.model}) reasoning (${liveTelemetry.thoughtChunksReceived || 0} thought chunks)...`
                    : liveTelemetry?.streamingActive && (liveTelemetry.chunksReceived > 0 || (liveTelemetry.thoughtChunksReceived || 0) > 0)
                    ? `Streaming story (${liveTelemetry.chunksReceived} chunks, ${liveTelemetry.charsReceived} chars)...`
                    : liveTelemetry && !liveTelemetry.streamingActive
                    ? `Generating buffered response via ${liveTelemetry.provider.toUpperCase()} (${liveTelemetry.model})...`
                    : liveTelemetry?.phase === 'connecting'
                    ? `Connecting to ${liveTelemetry.provider.toUpperCase()} (${liveTelemetry.model})...`
                    : `Waiting for first streamed chunk from ${liveTelemetry?.model || 'AI'}...`}
                </span>
              </div>
              {liveTelemetry && (
                <span className="font-mono text-[10px] text-cyan-300 shrink-0 whitespace-nowrap">
                  {(elapsedTickerMs / 1000).toFixed(1)}s /{' '}
                  {Math.round(liveTelemetry.timeoutLimitMs / 1000)}s
                  {liveTelemetry.timeToFirstChunkMs !== undefined
                    ? ` · 1st chunk ${liveTelemetry.timeToFirstChunkMs}ms`
                    : liveTelemetry.streamingActive
                    ? ' · Stream Live'
                    : ' · Buffered'}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Stage 2: Spoken Dialogue & Player Choices Dock (completely unmounted during NARRATIVE and GENERATING stages) */}
        {isConversationStage && (
          <StageDialogueBox
            testId="dialogue-stage-box"
            className="novelcraft-stage-fade-in"
            speaker={effectiveSpeaker}
            dialogueText={displayedText}
            hasSpokenDialogue={hasSpokenDialogue}
            isTyping={isTyping}
            interactive={true}
            onMouseDown={(e) => {
              pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
            }}
            onClick={handleDialogueBoxClick}
            dialogueScrollRef={dialogueScrollRef}
            onDialogueScroll={() => {
              lastScrollTimeRef.current = Date.now();
              if (dialogueScrollRef.current && isViewActiveRef.current) {
                savedDialogueScrollTopRef.current = dialogueScrollRef.current.scrollTop;
              }
              updateScrollMeta();
            }}
            onDialogueWheel={(e) => {
              lastScrollTimeRef.current = Date.now();
              if (scrollMeta.canScroll) {
                e.stopPropagation();
              }
            }}
            canScroll={scrollMeta.canScroll}
            isAtBottom={scrollMeta.isAtBottom}
            speakerControls={
              isActiveSpeakerProtagonist ? (
                autoPlaybackState.isActive &&
                autoPlaybackState.status === 'waiting_for_player_input' ? (
                  <span
                    data-testid="dialogue-your-turn-badge"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-indigo-400/50 bg-indigo-500/20 text-[11px] font-semibold text-indigo-200 shrink-0"
                  >
                    <User className="w-3 h-3 text-indigo-300" />
                    <span>Your turn</span>
                  </span>
                ) : null
              ) : spokenTtsPreview.length > 0 ? (() => {
                const isLoadingAudio = ttsState.loadingMessageId === activeAudioMessageId;
                const isPlayingAudio = ttsState.playingMessageId === activeAudioMessageId;
                const isPausedAudio = ttsState.pausedMessageId === activeAudioMessageId;
                const isLoadingNarr = ttsState.loadingMessageId === activeNarrativeAudioId;
                const isPlayingNarr = ttsState.playingMessageId === activeNarrativeAudioId;
                const isPausedNarr = ttsState.pausedMessageId === activeNarrativeAudioId;
                const isSequenceBeatActive =
                  ttsState.sequenceActive && (isPlayingAudio || isPlayingNarr || isPausedAudio || isPausedNarr || isLoadingAudio || isLoadingNarr);
                const autoLabel = !fishAutoToneEnabled
                  ? 'Auto (Off)'
                  : autoTonePreview &&
                    autoTonePreview.toneKey !== 'neutral' &&
                    autoTonePreview.toneKey !== 'disabled'
                  ? `Auto: ${autoTonePreview.voiceDirectionSummary || autoTonePreview.toneKey}`
                  : 'Auto (Natural)';
                const autoDirectionTooltip = autoTonePreview
                  ? `Voice direction — Emotion: ${autoTonePreview.emotion}, Delivery: ${autoTonePreview.delivery}${
                      autoTonePreview.instructionTag ? ` | Fish Audio: ${autoTonePreview.instructionTag}` : ''
                    }`
                  : 'Voice emotional delivery for this line (applied only to TTS audio)';
                return (
                  <div
                    className="inline-flex items-center gap-1.5 shrink-0 min-w-0"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={!fishDialogueTtsEnabled && !isPlayingAudio && !isPausedAudio && !isLoadingAudio}
                      {...AUDIO_CONTROL_BUTTON_PROPS}
                      onClick={(e) => {
                        e.stopPropagation();
                        blurAudioControlElement(e.currentTarget);
                        if (isPlayingAudio) {
                          fishAudioService.pause();
                        } else if (isPausedAudio) {
                          void fishAudioService.resume();
                        } else if (!isLoadingAudio) {
                          void handleToggleDialogueAudio({
                            messageId: activeAudioMessageId,
                            speaker: effectiveSpeaker,
                            dialogueText: effectiveDialogue,
                            narrationText: effectiveNarration,
                            toneOverride: effectiveManualToneOverride,
                            isCurrentStageBeat: true,
                          });
                        }
                      }}
                      aria-label={
                        !fishDialogueTtsEnabled
                          ? 'Character dialogue voice disabled'
                          : isLoadingAudio
                          ? 'Generating Fish Audio speech'
                          : isPlayingAudio
                          ? 'Pause dialogue audio'
                          : isPausedAudio
                          ? 'Resume dialogue audio'
                          : 'Play dialogue audio'
                      }
                      title={
                        !fishDialogueTtsEnabled
                          ? 'Character dialogue voice playback is disabled in AI Settings'
                          : isLoadingAudio
                          ? 'Generating audio...'
                          : isPlayingAudio
                          ? 'Pause dialogue'
                          : isPausedAudio
                          ? 'Resume dialogue'
                          : 'Listen to dialogue (Fish Audio TTS)'
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        isPlayingAudio
                          ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 hover:bg-amber-500/30'
                          : isPausedAudio
                          ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200 hover:bg-emerald-500/30'
                          : isLoadingAudio
                          ? 'bg-slate-800/90 border-amber-500/50 text-amber-300'
                          : 'bg-slate-900/90 border-slate-700/90 text-slate-300 hover:text-amber-200 hover:border-amber-500/50'
                      }`}
                    >
                      {isLoadingAudio ? (
                        <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                      ) : isPlayingAudio ? (
                        <Pause className="w-3 h-3 text-amber-300" />
                      ) : isPausedAudio ? (
                        <Play className="w-3 h-3 fill-current text-emerald-300" />
                      ) : (
                        <Volume2 className="w-3 h-3 text-amber-400" />
                      )}
                      <span>
                        {!fishDialogueTtsEnabled
                          ? 'Voice Off'
                          : isLoadingAudio
                          ? 'Loading'
                          : isPlayingAudio
                          ? 'Pause'
                          : isPausedAudio
                          ? 'Resume'
                          : 'Play'}
                      </span>
                    </button>

                    {(isPlayingAudio || isPausedAudio || isLoadingAudio || isPlayingNarr || isPausedNarr || isLoadingNarr) && (
                      <button
                        type="button"
                        {...AUDIO_CONTROL_BUTTON_PROPS}
                        onClick={(e) => {
                          e.stopPropagation();
                          blurAudioControlElement(e.currentTarget);
                          fishAudioService.stop();
                        }}
                        aria-label="Stop audio"
                        title="Stop playback"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700/90 bg-slate-900/90 text-[11px] font-medium text-slate-300 hover:text-red-300 hover:border-red-500/50 transition-colors shrink-0 cursor-pointer"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                        <span>Stop</span>
                      </button>
                    )}

                    {narrativeTtsPreview.length > 0 && fishNarrativeTtsEnabled && (
                      <button
                        type="button"
                        {...AUDIO_CONTROL_BUTTON_PROPS}
                        onClick={(e) => {
                          e.stopPropagation();
                          blurAudioControlElement(e.currentTarget);
                          if (isSequenceBeatActive && isPlayingNarr) {
                            fishAudioService.pause();
                          } else if (isSequenceBeatActive && isPausedNarr) {
                            void fishAudioService.resume();
                          } else {
                            void handlePlayBeatSequence({
                              baseMessageId: activeAudioMessageId,
                              narrationText: effectiveNarration,
                              dialogueText: effectiveDialogue,
                              speaker: effectiveSpeaker,
                              toneOverride: effectiveManualToneOverride,
                              isCurrentStageBeat: true,
                            });
                          }
                        }}
                        title="Play narration first, then dialogue in sequence"
                        aria-label="Play narration and dialogue sequence"
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-medium transition-colors shrink-0 cursor-pointer ${
                          isSequenceBeatActive
                            ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
                            : 'bg-slate-900/90 border-slate-700/90 text-slate-300 hover:text-cyan-200 hover:border-cyan-500/50'
                        }`}
                      >
                        <ScrollText className="w-3 h-3 text-cyan-400" />
                        <span>{isSequenceBeatActive ? 'Playing Beat' : 'Narrator + Line'}</span>
                      </button>
                    )}

                    <select
                      value={activeToneSelection}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setMessageToneOverrides((prev) => ({
                          ...prev,
                          [activeAudioMessageId]: nextVal,
                        }));
                        if (
                          ttsState.playingMessageId === activeAudioMessageId ||
                          ttsState.loadingMessageId === activeAudioMessageId ||
                          ttsState.pausedMessageId === activeAudioMessageId
                        ) {
                          fishAudioService.stop();
                        }
                      }}
                      aria-label="TTS delivery tone override"
                      title={autoDirectionTooltip}
                      className="h-6 max-w-[164px] sm:max-w-[196px] px-1.5 rounded border border-slate-700/90 bg-slate-900/90 text-[11px] text-slate-300 hover:border-amber-500/50 focus:outline-none focus:border-amber-400 cursor-pointer shrink-0"
                    >
                      <option value="auto">{autoLabel}</option>
                      {TTS_TONE_PRESET_OPTIONS.filter((opt) => opt.value !== 'auto').map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      <option value="custom">Custom tone...</option>
                    </select>

                    {(() => {
                      // Show subtle Drama 3 performance diagnostic button ONLY when a Drama 3
                      // performance diagnostic record exists for this line
                      void drama3DiagnosticsVersion;
                      const activeDiag = fishAudioService.getPerformanceDiagnostic(activeAudioMessageId);
                      if (!activeDiag) return null;
                      return (
                        <button
                          type="button"
                          data-testid="drama3-performance-inspector-btn"
                          {...AUDIO_CONTROL_BUTTON_PROPS}
                          onClick={(e) => {
                            e.stopPropagation();
                            blurAudioControlElement(e.currentTarget);
                            setSelectedDrama3DiagnosticId(activeDiag.messageId);
                            setIsDrama3InspectorOpen(true);
                          }}
                          title={`Inspect Drama 3 performance (${activeDiag.segments.length} segment${
                            activeDiag.segments.length === 1 ? '' : 's'
                          })`}
                          className="h-6 px-1.5 rounded border border-amber-500/45 bg-amber-500/12 hover:bg-amber-500/22 text-[10px] font-medium text-amber-200 inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                        >
                          <span>
                            Drama 3 · {activeDiag.segments.length} seg{activeDiag.segments.length === 1 ? '' : 's'}
                          </span>
                        </button>
                      );
                    })()}

                    {activeToneSelection === 'custom' && (
                      <CustomTtsToneInput
                        messageId={activeAudioMessageId}
                        initialValue={customToneInputs[activeAudioMessageId] || ''}
                        onSyncRef={handleSyncCustomToneRef}
                        onCommit={handleCommitCustomTone}
                        onSubmitEnter={(toneOverride) => {
                          handleToggleDialogueAudio({
                            messageId: activeAudioMessageId,
                            speaker: effectiveSpeaker,
                            dialogueText: effectiveDialogue,
                            narrationText: effectiveNarration,
                            toneOverride,
                            isCurrentStageBeat: true,
                          });
                        }}
                      />
                    )}
                  </div>
                );
              })() : undefined
            }
            beatBadge={
              currentTurn.segments && currentTurn.segments.length > 1 ? (
                <span className="text-[10px] font-mono tabular-nums text-amber-300/85 whitespace-nowrap shrink-0">
                  Beat {currentSegmentIndex + 1}/{currentTurn.segments.length}
                </span>
              ) : undefined
            }
            headerRight={
              <span className="text-[10px] text-slate-400 whitespace-nowrap">
                {isViewingHistoricalBeat
                  ? 'Click or Space to advance beat ▶'
                  : isTyping
                  ? 'Click or Space to skip...'
                  : !isLastSegment
                  ? 'Click or Space to advance beat ▶'
                  : canAdvancePlayerTurnDialogue
                  ? 'Click or Space to continue ▶'
                  : 'Choose an action or enter input'}
              </span>
            }
            nonSpokenHeader={
              (currentTurn.segments && currentTurn.segments.length > 1) ||
              (narrativeTtsPreview.length > 0 && fishNarrativeTtsEnabled) ? (
                <div className="shrink-0 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {currentTurn.segments && currentTurn.segments.length > 1 && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 text-[10px] font-mono text-amber-300/90 border border-slate-700 whitespace-nowrap">
                        Beat {currentSegmentIndex + 1} of {currentTurn.segments.length}
                      </span>
                    )}
                    {narrativeTtsPreview.length > 0 && fishNarrativeTtsEnabled && (() => {
                      const isLoadingNarr = ttsState.loadingMessageId === activeNarrativeAudioId;
                      const isPlayingNarr = ttsState.playingMessageId === activeNarrativeAudioId;
                      const isPausedNarr = ttsState.pausedMessageId === activeNarrativeAudioId;
                      return (
                        <div
                          className="inline-flex items-center gap-1"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            {...AUDIO_CONTROL_BUTTON_PROPS}
                            onClick={(e) => {
                              e.stopPropagation();
                              blurAudioControlElement(e.currentTarget);
                              if (isPlayingNarr) {
                                fishAudioService.pause();
                              } else if (isPausedNarr) {
                                void fishAudioService.resume();
                              } else if (!isLoadingNarr) {
                                void handlePlayNarrativeAudio({
                                  messageId: activeNarrativeAudioId,
                                  narrationText: effectiveNarration,
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-700 bg-slate-900 text-[11px] font-medium text-slate-200 hover:text-amber-200 hover:border-amber-500/50 cursor-pointer"
                          >
                            {isLoadingNarr ? (
                              <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                            ) : isPlayingNarr ? (
                              <Pause className="w-3 h-3 text-amber-300" />
                            ) : isPausedNarr ? (
                              <Play className="w-3 h-3 fill-current text-emerald-300" />
                            ) : (
                              <Volume2 className="w-3 h-3 text-amber-400" />
                            )}
                            <span>
                              {isLoadingNarr
                                ? 'Loading'
                                : isPlayingNarr
                                ? 'Pause Narration'
                                : isPausedNarr
                                ? 'Resume Narration'
                                : 'Replay Narration'}
                            </span>
                          </button>
                          {(isPlayingNarr || isPausedNarr || isLoadingNarr) && (
                            <button
                              type="button"
                              {...AUDIO_CONTROL_BUTTON_PROPS}
                              onClick={(e) => {
                                e.stopPropagation();
                                blurAudioControlElement(e.currentTarget);
                                fishAudioService.stop();
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-[11px] text-slate-300 hover:text-red-300 cursor-pointer"
                            >
                              <Square className="w-2.5 h-2.5 fill-current" />
                              <span>Stop</span>
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  {!isViewingHistoricalBeat &&
                    currentTurn.segments &&
                    currentTurn.segments.length > 1 &&
                    !isLastSegment && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          fishAudioService.stop();
                          resetNarrativePresentation();
                          setCurrentSegmentIndex((prev) => prev + 1);
                        }}
                        className="px-2.5 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[11px] font-medium cursor-pointer"
                      >
                        Next Beat ▶
                      </button>
                    )}
                </div>
              ) : undefined
            }
            footer={
              beatNavState.beats.length > 1 || isInteractiveLatestBeat ? (
                <div className="shrink-0 flex flex-col gap-1.5">
                  {/* Clickable Beat Navigation Dots (read-only historical review; never rolls back story state) */}
                  {beatNavState.beats.length > 1 && (
                    <BeatNavigationBar
                      navState={beatNavState}
                      onSelectBeat={handleSelectBeatDot}
                      onReturnToLatest={handleReturnToLatestBeat}
                    />
                  )}

                  {/* Interactive Choices (Pinned outside scrollable text area; strictly active ONLY on authoritative latest beat) */}
                  {isInteractiveLatestBeat &&
                    currentTurn.choices &&
                    currentTurn.choices.length > 0 && (
                      <StageDialogueChoicesArea
                        hasSpokenDialogue={hasSpokenDialogue}
                        interactive={!isGenerating}
                        choices={currentTurn.choices.map((choice) => {
                          const canonicalChoiceAction = createChoicePlayerAction(choice);
                          return {
                            id: choice.id,
                            text: canonicalChoiceAction.text,
                            onSelect: () => handleAdvanceStory(canonicalChoiceAction),
                          };
                        })}
                      />
                    )}

                  {/* Continue button when no explicit choices exist (strictly active ONLY on authoritative latest beat) */}
                  {isInteractiveLatestBeat &&
                    (!currentTurn.choices || currentTurn.choices.length === 0) && (
                      <div
                        className={`${
                          hasSpokenDialogue ? 'pt-2 border-t border-slate-800/80' : ''
                        } flex items-center justify-between gap-2 text-xs text-slate-400`}
                      >
                        <span className="italic text-[11px] text-slate-400 truncate">
                          Enter your action below or continue the scene.
                        </span>
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAdvanceStory(createContinueSceneAction());
                          }}
                          className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3 text-amber-400" />
                          {CONTINUE_SCENE_CANONICAL_TEXT}
                        </button>
                      </div>
                    )}
                </div>
              ) : undefined
            }
          />
        )}
        </div>
      </div>

      {/* Custom Player Action Input Bar (Single Instance Preserved Across Focus Toggle; inactive while NARRATIVE overlay is open or inspecting a historical beat) */}
      <div
        className={`${
          isFocusMode
            ? 'shrink-0 w-full bg-slate-950/95 border-t border-slate-800/80 px-3 py-2 sm:px-6 sm:py-2.5 z-50'
            : ''
        } ${
          isNarrativeStage || isNarrativeFadingOut
            ? 'opacity-55 pointer-events-none select-none'
            : ''
        }`}
      >
        <div
          className={
            isFocusMode
              ? 'max-w-5xl mx-auto space-y-1.5'
              : 'p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2'
          }
        >
          {isViewingHistoricalBeat && viewedHistoricalBeat && (
            <div
              data-testid="historical-view-input-notice"
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200"
            >
              <span>
                Read-only history view (Beat {viewedHistoricalBeat.beatNumber} of{' '}
                {beatNavState.beats.length}). Return to the latest beat to choose an option or send
                an action.
              </span>
              <button
                type="button"
                onClick={handleReturnToLatestBeat}
                className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-[11px] font-semibold cursor-pointer shrink-0"
              >
                Return to Latest Beat
              </button>
            </div>
          )}
          <div
            className={
              isViewingHistoricalBeat ? 'opacity-50 pointer-events-none select-none' : ''
            }
          >
            <PlayerActionInputBar
              ref={playerActionBarRef}
              isFocusMode={isFocusMode}
              isGenerating={isGenerating || isViewingHistoricalBeat}
              isNarrativeStage={isNarrativeStage || isViewingHistoricalBeat}
              isNarrativeFadingOut={isNarrativeFadingOut}
              isDictationListening={dictationSnapshot.state === 'listening'}
              onInterruptDictationIfActive={interruptDictationIfActive}
              onSyncValueRef={syncPlayerInputRef}
              onSubmitAction={(trimmedText) => {
                if (isViewingHistoricalBeat) return;
                handleAdvanceStory(createManualPlayerAction(trimmedText));
              }}
              voiceDictationSlot={
                <VoiceDictationControl
                  snapshot={dictationSnapshot}
                  disabled={
                    isGenerating || isNarrativeStage || isNarrativeFadingOut || isViewingHistoricalBeat
                  }
                  tabIndex={
                    isNarrativeStage || isNarrativeFadingOut || isViewingHistoricalBeat
                      ? -1
                      : undefined
                  }
                  isFocusMode={isFocusMode}
                  onStartOrToggle={handleToggleVoiceDictation}
                  onPause={handlePauseVoiceDictation}
                  onResume={handleResumeVoiceDictation}
                  onStop={handleStopVoiceDictation}
                  onChangeLanguage={handleChangeDictationLanguage}
                  onChangePreferLocal={handleChangeDictationPreferLocal}
                  onDismissMessage={handleDismissDictationMessage}
                />
              }
              middleControlsSlot={
                <>
                  <AiDirectionSelector
                    persistent={persistentAiDirection}
                    temporary={temporaryAiDirection}
                    onChangePersistent={handlePersistentAiDirectionChange}
                    onChangeTemporary={handleTemporaryAiDirectionChange}
                    characters={characters}
                    liveReport={liveAiDirectionReport}
                    onOpenPromptInspector={() => setIsPromptInspectorOpen(true)}
                    onOpenStateChange={setIsAiDirectionDrawerOpen}
                    disabled={
                      isGenerating ||
                      isNarrativeStage ||
                      isNarrativeFadingOut ||
                      isViewingHistoricalBeat
                    }
                    tabIndex={
                      isNarrativeStage || isNarrativeFadingOut || isViewingHistoricalBeat
                        ? -1
                        : undefined
                    }
                    isFocusMode={isFocusMode}
                  />
                  <button
                    type="button"
                    data-testid="go-to-location-button"
                    tabIndex={
                      isNarrativeStage || isNarrativeFadingOut || isViewingHistoricalBeat
                        ? -1
                        : undefined
                    }
                    onClick={() => {
                      if (
                        !isGenerating &&
                        !isNarrativeStage &&
                        !isNarrativeFadingOut &&
                        !isViewingHistoricalBeat
                      ) {
                        setIsGoToLocationOpen(true);
                      }
                    }}
                    disabled={
                      isGenerating ||
                      isNarrativeStage ||
                      isNarrativeFadingOut ||
                      isViewingHistoricalBeat
                    }
                    title="Choose a destination from saved scenes, recent places, or a custom location"
                    className={`w-full sm:w-auto px-3 py-2.5 rounded-xl border text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${
                      isGoToLocationOpen
                        ? 'bg-slate-800 border-amber-400/60 text-amber-200'
                        : 'bg-slate-950 border-slate-700 text-slate-200 hover:border-amber-500/50 hover:text-amber-200'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>Go to location</span>
                  </button>
                  {activeBook && (
                    <button
                      type="button"
                      data-testid="open-world-map-button"
                      tabIndex={
                        isNarrativeStage || isNarrativeFadingOut || isViewingHistoricalBeat
                          ? -1
                          : undefined
                      }
                      onClick={() => {
                        if (!isNarrativeStage && !isNarrativeFadingOut && !isViewingHistoricalBeat) {
                          setIsWorldMapOpen(true);
                        }
                      }}
                      disabled={isNarrativeStage || isNarrativeFadingOut || isViewingHistoricalBeat}
                      title="Open the book's interactive World Map to see locations, character positions, routes, and travel"
                      className={`w-full sm:w-auto px-3 py-2.5 rounded-xl border text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${
                        isWorldMapOpen
                          ? 'bg-slate-800 border-amber-400/60 text-amber-200'
                          : 'bg-slate-950 border-slate-700 text-slate-200 hover:border-amber-500/50 hover:text-amber-200'
                      }`}
                    >
                      <MapIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>World Map</span>
                    </button>
                  )}
                </>
              }
            />
          </div>

          <VoiceDictationStatusStrip
            snapshot={dictationSnapshot}
            onDismiss={handleDismissDictationMessage}
            onUseStandardFallback={() => handleChangeDictationPreferLocal(false)}
          />
        </div>
      </div>

      {/* Dialogue Backlog Modal */}
      {isBacklogOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <History className="w-5 h-5 text-cyan-400" />
                Dialogue Backlog
              </h3>
              <button
                onClick={() => setIsBacklogOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
              >
                &times;
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 pr-2">
              {history.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-8">
                  No previous dialogue in this session yet.
                </p>
              ) : (
                history.map((item, idx) => {
                  const backlogKey = `backlog_${activeStory?.id || 'session'}_${item.id || idx}`;
                  const backlogNarrKey = `${backlogKey}__narr`;
                  const backlogSpeakable = item.dialogue ? stripStageDirectionsForTts(item.dialogue) : '';
                  const backlogNarrSpeakable = item.narration
                    ? stripMarkdownForNarrationTts(item.narration)
                    : '';
                  const isBacklogLoading = ttsState.loadingMessageId === backlogKey;
                  const isBacklogPlaying = ttsState.playingMessageId === backlogKey;
                  const isBacklogPaused = ttsState.pausedMessageId === backlogKey;
                  const isNarrLoading = ttsState.loadingMessageId === backlogNarrKey;
                  const isNarrPlaying = ttsState.playingMessageId === backlogNarrKey;
                  const isNarrPaused = ttsState.pausedMessageId === backlogNarrKey;
                  const recentBacklogHist = history
                    .slice(Math.max(0, idx - 4), idx)
                    .map((h) => ({
                      speaker: h.speaker,
                      dialogue: h.dialogue,
                      narration: h.narration,
                    }));
                  return (
                    <div key={item.id || idx} className="p-3 rounded-lg bg-slate-950/60 border border-slate-800/80 space-y-1.5">
                      {item.narration && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                              Narrator
                            </span>
                            <div className="flex items-center gap-1">
                              {backlogNarrSpeakable && fishNarrativeTtsEnabled && (
                                <button
                                  type="button"
                                  {...AUDIO_CONTROL_BUTTON_PROPS}
                                  onClick={(e) => {
                                    blurAudioControlElement(e.currentTarget);
                                    if (isNarrPlaying) {
                                      fishAudioService.pause();
                                    } else if (isNarrPaused) {
                                      void fishAudioService.resume();
                                    } else if (!isNarrLoading) {
                                      void handlePlayNarrativeAudio({
                                        messageId: backlogNarrKey,
                                        narrationText: item.narration || '',
                                      });
                                    }
                                  }}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-medium transition-colors cursor-pointer ${
                                    isNarrPlaying
                                      ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                                      : isNarrPaused
                                      ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-amber-200 hover:border-amber-500/50'
                                  }`}
                                >
                                  {isNarrLoading ? (
                                    <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                                  ) : isNarrPlaying ? (
                                    <Pause className="w-3 h-3 text-amber-300" />
                                  ) : isNarrPaused ? (
                                    <Play className="w-3 h-3 fill-current text-emerald-300" />
                                  ) : (
                                    <Volume2 className="w-3 h-3 text-amber-400" />
                                  )}
                                  <span>
                                    {isNarrLoading
                                      ? 'Loading'
                                      : isNarrPlaying
                                      ? 'Pause'
                                      : isNarrPaused
                                      ? 'Resume'
                                      : 'Narrate'}
                                  </span>
                                </button>
                              )}
                              {(isNarrPlaying || isNarrPaused || isNarrLoading) && (
                                <button
                                  type="button"
                                  {...AUDIO_CONTROL_BUTTON_PROPS}
                                  onClick={(e) => {
                                    blurAudioControlElement(e.currentTarget);
                                    fishAudioService.stop();
                                  }}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-[10px] text-slate-300 hover:text-red-300 cursor-pointer"
                                >
                                  <Square className="w-2.5 h-2.5 fill-current" />
                                  <span>Stop</span>
                                </button>
                              )}
                              {backlogNarrSpeakable &&
                                backlogSpeakable &&
                                fishNarrativeTtsEnabled &&
                                fishDialogueTtsEnabled && (
                                  <button
                                    type="button"
                                    {...AUDIO_CONTROL_BUTTON_PROPS}
                                    onClick={(e) => {
                                      blurAudioControlElement(e.currentTarget);
                                      void handlePlayBeatSequence({
                                        baseMessageId: backlogKey,
                                        narrationText: item.narration,
                                        dialogueText: item.dialogue,
                                        speaker: item.speaker,
                                        recentHistoryOverride: recentBacklogHist,
                                      });
                                    }}
                                    title="Play narration then dialogue in order"
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-700 bg-slate-900 text-[10px] font-medium text-cyan-300 hover:border-cyan-500/50 cursor-pointer"
                                  >
                                    <Play className="w-2.5 h-2.5 fill-current" />
                                    <span>Play Turn</span>
                                  </button>
                                )}
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-300 italic font-serif leading-relaxed border-l-2 border-slate-700 pl-2.5">
                            {item.narration}
                          </p>
                        </div>
                      )}
                      {item.dialogue && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            {item.speaker ? (
                              <span className="text-xs font-bold font-serif text-amber-300">
                                {item.speaker}
                              </span>
                            ) : (
                              <span />
                            )}
                            {backlogSpeakable && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={!fishDialogueTtsEnabled && !isBacklogPlaying && !isBacklogPaused && !isBacklogLoading}
                                  {...AUDIO_CONTROL_BUTTON_PROPS}
                                  onClick={(e) => {
                                    blurAudioControlElement(e.currentTarget);
                                    if (isBacklogPlaying) {
                                      fishAudioService.pause();
                                    } else if (isBacklogPaused) {
                                      void fishAudioService.resume();
                                    } else if (!isBacklogLoading) {
                                      void handleToggleDialogueAudio({
                                        messageId: backlogKey,
                                        speaker: item.speaker,
                                        dialogueText: item.dialogue,
                                        narrationText: item.narration,
                                        recentHistoryOverride: recentBacklogHist,
                                      });
                                    }
                                  }}
                                  aria-label={
                                    isBacklogLoading
                                      ? 'Generating audio'
                                      : isBacklogPlaying
                                      ? 'Pause dialogue audio'
                                      : isBacklogPaused
                                      ? 'Resume dialogue audio'
                                      : 'Play dialogue audio'
                                  }
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                                    isBacklogPlaying
                                      ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                                      : isBacklogPaused
                                      ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-amber-200 hover:border-amber-500/50'
                                  }`}
                                >
                                  {isBacklogLoading ? (
                                    <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                                  ) : isBacklogPlaying ? (
                                    <Pause className="w-3 h-3 text-amber-300" />
                                  ) : isBacklogPaused ? (
                                    <Play className="w-3 h-3 fill-current text-emerald-300" />
                                  ) : (
                                    <Volume2 className="w-3 h-3 text-amber-400" />
                                  )}
                                  <span>
                                    {!fishDialogueTtsEnabled
                                      ? 'Voice Off'
                                      : isBacklogLoading
                                      ? 'Loading'
                                      : isBacklogPlaying
                                      ? 'Pause'
                                      : isBacklogPaused
                                      ? 'Resume'
                                      : 'Play'}
                                  </span>
                                </button>
                                {(isBacklogPlaying || isBacklogPaused || isBacklogLoading) && (
                                  <button
                                    type="button"
                                    {...AUDIO_CONTROL_BUTTON_PROPS}
                                    onClick={(e) => {
                                      blurAudioControlElement(e.currentTarget);
                                      fishAudioService.stop();
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-[10px] text-slate-300 hover:text-red-300 cursor-pointer"
                                  >
                                    <Square className="w-2.5 h-2.5 fill-current" />
                                    <span>Stop</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <p className="text-xs text-slate-100 whitespace-pre-line">{item.dialogue}</p>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-3 border-t border-slate-800 flex justify-end">
              <button
                onClick={() => setIsBacklogOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
              >
                Close Backlog
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authoritative Story Bible Modal */}
      {isStoryBibleOpen && activeStory && (
        <StoryBibleModal
          story={activeStory}
          activeBook={activeBook}
          onUpdateStory={(updated) => onUpdateActiveStory?.(updated)}
          onUpdateBook={(updatedBook) => onUpdateActiveBook?.(updatedBook)}
          onClose={() => setIsStoryBibleOpen(false)}
        />
      )}

      {/* Persistent Story Memory & Continuity Modal */}
      {isMemoryModalOpen && activeStory && (
        <StoryMemoryModal
          story={activeStory}
          activeBook={activeBook}
          characters={characters}
          playerCharacterProfile={effectivePlayerCharacterProfile}
          aiConfig={aiConfig}
          isGenerating={isGenerating}
          onUpdateStory={(updated) => {
            lastSyncedStoryRef.current = `${updated.id}_${updated.updatedAt}`;
            onUpdateActiveStory?.(updated);
          }}
          onClose={() => setIsMemoryModalOpen(false)}
        />
      )}

      {/* Repair Preview & Diff Modal */}
      {isPreviewRepairOpen && activeStory && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-slate-100">
                  Repair Preview: DeepSeek Story History
                </h3>
              </div>
              <button
                onClick={() => setIsPreviewRepairOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-xl leading-none p-1"
              >
                &times;
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 text-xs">
              <div className="p-3 bg-amber-950/40 border border-amber-800/40 rounded-xl text-amber-200 space-y-1">
                <p className="font-semibold text-amber-300">
                  Authoritative Story Bible &amp; Continuity Preserved
                </p>
                <p className="text-[11px] text-amber-300/80">
                  Repairing strips internal reasoning (THINK blocks) and API response wrappers (id, elapsed_secs, stage_id) while preserving 100% of your Story Bible rules and character facts.
                </p>
              </div>

              {/* Side by side comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-950 border border-red-900/40 space-y-1.5">
                  <span className="font-mono text-[11px] text-red-400 font-bold uppercase tracking-wider">
                    Raw Polluted Input (Before)
                  </span>
                  <pre className="p-2.5 rounded bg-slate-900 font-mono text-[10px] text-red-300/80 max-h-48 overflow-y-auto whitespace-pre-wrap break-all leading-tight">
                    {activeStory.continuationPoint.lastDialogue}
                  </pre>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-emerald-900/40 space-y-1.5">
                  <span className="font-mono text-[11px] text-emerald-400 font-bold uppercase tracking-wider">
                    Repaired User-Facing Prose (After)
                  </span>
                  <div className="p-2.5 rounded bg-slate-900 text-xs text-slate-100 max-h-48 overflow-y-auto whitespace-pre-line leading-relaxed font-sans">
                    {DeepSeekParser.cleanProse(activeStory.continuationPoint.lastDialogue)}
                  </div>
                </div>
              </div>

              {/* Choices preview */}
              {(() => {
                const { choices } = DeepSeekParser.extractChoices(
                  DeepSeekParser.cleanProse(activeStory.continuationPoint.lastDialogue)
                );
                if (choices.length === 0) return null;
                return (
                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2">
                    <span className="font-semibold text-slate-300">
                      Extracted Interactive Choices:
                    </span>
                    <div className="space-y-1">
                      {choices.map((c, i) => (
                        <div
                          key={i}
                          className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-amber-300 flex items-center gap-2"
                        >
                          <ChevronRight className="w-3 h-3 text-amber-400 shrink-0" />
                          <span>{c.text}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsPreviewRepairOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setIsPreviewRepairOpen(false);
                  await handleRepairStoryHistory();
                }}
                disabled={isRepairing}
                className="px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-lg text-xs flex items-center gap-1.5 shadow"
              >
                <CheckCircle2 className="w-4 h-4 text-slate-950" />
                Confirm &amp; Apply Repair
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Scene Initialization Modal */}
      {initializingScene && (
        <SceneInitModal
          pendingScene={initializingScene}
          activeBook={activeBook}
          allLibraryBackgrounds={allLibraryBackgrounds || backgrounds}
          onSaved={handleSceneInitialized}
          onSkip={handleSkipScene}
          onClose={() => setInitializingScene(null)}
        />
      )}

      {/* Manual Scene & Physical Location Inspector Modal */}
      {isLocationModalOpen && (
        <SceneLocationModal
          currentTurn={currentTurn}
          effectiveBackgroundId={effectiveBackgroundId}
          effectiveLocationName={effectiveLocationName}
          effectiveLocationDescription={effectiveLocationDescription}
          currentBackground={currentBackground}
          authoritativeScene={authoritativeScene}
          authoritativeLocation={authoritativeLocation}
          backgrounds={backgrounds}
          allLibraryBackgrounds={allLibraryBackgrounds || backgrounds}
          savedScenes={savedScenes}
          activeBook={activeBook}
          activeStory={activeStory}
          onApplyLocation={handleApplyManualLocation}
          onDismissPendingConfirmation={handleDismissPendingLocationConfirmation}
          onOpenInitializeBackground={(target) => {
            setIsLocationModalOpen(false);
            setInitializingScene({
              id: target.id,
              name: target.name,
              aliases: [],
              description: target.description || '',
              detectedAt: Date.now(),
              skipped: false,
            });
          }}
          onClose={() => setIsLocationModalOpen(false)}
        />
      )}

      {/* Explicit Go To Location Destination Selector (Normal StoryPlay & Focus Mode) */}
      {isGoToLocationOpen && (
        <LocationSelectorModal
          activeBook={activeBook}
          activeStory={activeStory}
          savedScenes={savedScenes}
          backgrounds={backgrounds}
          mapLocations={bookMapLocations}
          currentBackgroundId={effectiveBackgroundId}
          currentLocationName={effectiveLocationName}
          currentSceneId={authoritativeScene?.id}
          currentBackground={currentBackground}
          isGenerating={isGenerating}
          onSelectDestination={handleSelectGoToLocation}
          onOpenWorldMap={activeBook ? () => setIsWorldMapOpen(true) : undefined}
          onClose={() => setIsGoToLocationOpen(false)}
        />
      )}

      {/* Interactive Player-Facing Gameplay World Map Modal */}
      {isWorldMapOpen && activeBook && (
        <GameplayMapModal
          book={activeBook}
          maps={bookWorldMaps}
          locations={bookMapLocations}
          markers={bookMapMarkers}
          bookBackgrounds={backgrounds}
          bookCharacters={characters}
          savedScenes={savedScenes}
          authoritativeLocation={authoritativeLocation}
          currentBackgroundId={effectiveBackgroundId}
          currentLocationName={effectiveLocationName}
          playerName={effectivePlayerCharacterProfile?.name || 'Protagonist'}
          isGenerating={isGenerating}
          onInitiateTravel={handleSelectGoToLocation}
          onOpenGoToLocationList={() => setIsGoToLocationOpen(true)}
          onOpenMapEditor={onOpenMapEditor}
          onClose={() => setIsWorldMapOpen(false)}
        />
      )}

      {/* Dynamic Character Initialization Modal */}
      {initializingCharacter && (
        <CharacterInitModal
          pendingCharacter={initializingCharacter}
          activeBook={activeBook}
          allLibraryCharacters={allLibraryCharacters || characters}
          onSaved={handleCharacterInitialized}
          onSkip={handleSkipCharacter}
          onClose={() => setInitializingCharacter(null)}
        />
      )}

      {/* Pending Missing Assets Modal */}
      {isPendingModalOpen && (
        <PendingAssetsModal
          pendingAssets={effectivePendingRegistry}
          onInitializeScene={(sc) => {
            setIsPendingModalOpen(false);
            setInitializingScene(sc);
          }}
          onInitializeCharacter={(ch) => {
            setIsPendingModalOpen(false);
            setInitializingCharacter(ch);
          }}
          onDismissScene={handleDismissPendingScene}
          onDismissCharacter={handleDismissPendingCharacter}
          onClose={() => setIsPendingModalOpen(false)}
        />
      )}

      {/* Age-Based Appearance Initialization / Update Modal */}
      {appearanceModalChar && (
        <CharacterAppearanceModal
          character={appearanceModalChar.char}
          activeBook={activeBook}
          allBooks={allBooks}
          initialTargetAge={appearanceModalChar.targetAge}
          onBookUpdated={onUpdateActiveBook}
          onSaved={async (updatedChar, updatedBook) => {
            if (updatedBook) {
              await onUpdateActiveBook?.(updatedBook);
            }
            await onRefreshAssets?.();
            setAppearanceModalChar(null);
            setRepairNotice(
              `Saved Age ${
                (updatedBook &&
                  getBookCharacterAgeState(updatedBook, updatedChar, allBooks).currentAge) ??
                updatedChar.currentAppearanceAge ??
                ''
              } appearance for ${updatedChar.name}.`
            );
          }}
          onClose={() => setAppearanceModalChar(null)}
        />
      )}

      {/* Story Timeline & Multi-Character Aging Modal */}
      {isTimelineModalOpen && activeBook && (
        <TimelineProgressionModal
          book={activeBook}
          characters={characters}
          onApplied={async (updatedBook, updatedChars) => {
            await assetRepository.saveBook(updatedBook);
            await onUpdateActiveBook?.(updatedBook);
            await onRefreshAssets?.();
            setIsTimelineModalOpen(false);
            setRepairNotice(
              `Timeline updated (${updatedBook.storyTimeline?.currentYearLabel || 'Next Event'}): ${updatedChars.length} character(s) aged.`
            );
          }}
          onClose={() => setIsTimelineModalOpen(false)}
        />
      )}

      {/* Player Character Profile (.txt) Editor Modal */}
      {isPlayerProfileModalOpen && activeStory && activeBook && (
        <CharacterCreationStudio
          isModal
          book={activeBook}
          story={activeStory}
          onUpdateStory={async (updatedStory, updatedBook) => {
            if (onUpdateActiveStory) {
              onUpdateActiveStory(updatedStory);
            }
            await assetRepository.saveImportedStory(updatedStory);
            await assetRepository.saveBook(updatedBook);
            await onUpdateActiveBook?.(updatedBook);
          }}
          onComplete={() => {
            setIsPlayerProfileModalOpen(false);
            setRepairNotice('Player character profile saved and injected into active AI story context.');
          }}
          onClose={() => setIsPlayerProfileModalOpen(false)}
        />
      )}

      {/* Canon Knowledge Base & Character Codex Modal */}
      {isCanonModalOpen && (
        <CanonKnowledgeModal
          collections={canonCollections}
          activeBook={activeBook}
          activeStory={activeStory}
          characters={characters}
          bookConfig={activeCanonInfo.config}
          selectedCollection={activeCanonInfo.collection}
          onUpdateCollections={(next) => setCanonCollections(next)}
          onUpdateBookCanonConfig={persistBookCanonConfig}
          onUpdateStoryMemory={async (nextMemory) => {
            if (!activeStory) return;
            const updatedStory: ImportedStoryRecord = {
              ...activeStory,
              storyMemory: nextMemory,
              updatedAt: Date.now(),
            };
            markStorySynced(activeBook?.id, updatedStory);
            await assetRepository.saveImportedStory(updatedStory);
            onUpdateActiveStory?.(updatedStory);
          }}
          onClose={() => setIsCanonModalOpen(false)}
        />
      )}

      {/* Pre-Commit Canon Contradiction Confirmation Modal */}
      {pendingCanonReview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="canon-review-modal-title"
          className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-amber-500/60 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
              </div>
              <div className="space-y-1">
                <h3
                  id="canon-review-modal-title"
                  className="text-sm font-bold text-amber-200"
                >
                  Canon Contradiction Detected Before Commit
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  The generated response conflicts with established{' '}
                  <strong>{pendingCanonReview.collectionName || 'Universe Canon'}</strong> facts. Review before saving to your story history:
                </p>
              </div>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {pendingCanonReview.canonReport.contradictions.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-100">
                      {item.entityName} ({item.attributeKey})
                    </span>
                    <span className="text-[11px] font-mono">
                      <span className="text-red-300">Generated: {item.detectedValue}</span>
                      {' · '}
                      <span className="text-emerald-300">Canon: {item.canonicalValue}</span>
                    </span>
                  </div>
                  <p className="text-slate-300">{item.reason}</p>
                  {item.detectedExcerpt && (
                    <p className="text-[11px] font-mono text-amber-200/90 bg-slate-900 px-2 py-1 rounded">
                      "{item.detectedExcerpt}"
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => handleResolvePendingCanonReview('discard')}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-xl cursor-pointer"
              >
                Discard Turn
              </button>
              <button
                type="button"
                onClick={() => handleResolvePendingCanonReview('allow_once')}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-cyan-200 border border-slate-700 text-xs font-medium rounded-xl cursor-pointer"
              >
                Allow This Turn Only
              </button>
              <button
                type="button"
                onClick={() => handleResolvePendingCanonReview('keep_au')}
                className="px-3.5 py-2 bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/50 text-purple-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                Keep as Book AU Deviation
              </button>
              <button
                type="button"
                onClick={() => handleResolvePendingCanonReview('apply_canon')}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Apply Canonical Correction
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fish Audio TTS Error / Insufficient Balance Pop-up Modal */}
      {ttsErrorModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="fish-audio-error-title"
          className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-red-800/70 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-950/80 border border-red-700/60 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5 text-red-400" />
              </div>
              <div className="space-y-1">
                <h3
                  id="fish-audio-error-title"
                  className="text-sm font-bold text-red-200"
                >
                  {ttsErrorModal.isAuthOrCreditError
                    ? 'Fish Audio Credits or API Key Required'
                    : ttsErrorModal.model === 's3-pro'
                    ? 'Fish Audio S3 Pro Request Failed'
                    : ttsErrorModal.isPremiumModelFailure
                    ? 'Fish Audio Drama 3 Request Failed'
                    : 'Audio Playback Unavailable'}
                </h3>
                <p className="text-xs text-slate-200 leading-relaxed">
                  {ttsErrorModal.message}
                </p>
                {ttsErrorModal.model === 's3-pro' && !ttsErrorModal.isAuthOrCreditError && (
                  <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                    NovelCraft does not silently switch S3 Pro characters to another voice model. You can retry or change the character&apos;s model in Voice Settings.
                  </p>
                )}
                {ttsErrorModal.isPremiumModelFailure &&
                  ttsErrorModal.model !== 's3-pro' &&
                  !ttsErrorModal.isAuthOrCreditError && (
                    <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                      NovelCraft does not silently downgrade Drama 3 characters to Standard TTS. You can enable optional Standard TTS fallback in Voice Settings if desired.
                    </p>
                  )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTtsErrorModal(null)}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-xl cursor-pointer"
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => {
                  setTtsErrorModal(null);
                  onOpenAiSettings();
                }}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <Sliders className="w-3.5 h-3.5" />
                Open Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {isDrama3InspectorOpen && (
        <Drama3PerformanceInspectorModal
          isOpen={isDrama3InspectorOpen}
          onClose={() => setIsDrama3InspectorOpen(false)}
          record={
            selectedDrama3DiagnosticId
              ? fishAudioService.getPerformanceDiagnostic(selectedDrama3DiagnosticId)
              : fishAudioService.getPerformanceDiagnostic(activeAudioMessageId)
          }
          recentRecords={fishAudioService.getRecentPerformanceDiagnostics()}
          onSelectRecord={(msgId) => setSelectedDrama3DiagnosticId(msgId)}
        />
      )}

      {isPromptInspectorOpen && liveAiDirectionReport && (
        <PromptInspectorModal
          isOpen={isPromptInspectorOpen}
          onClose={() => setIsPromptInspectorOpen(false)}
          activeProvider={aiConfig.provider === 'deepseek' ? 'deepseek' : 'gemini'}
          activeModel={
            aiConfig.provider === 'deepseek'
              ? aiConfig.deepseekModel || 'deepseek-chat'
              : aiConfig.geminiModel || 'gemini-2.5-flash'
          }
          liveReport={liveAiDirectionReport}
          liveCanonFactsReport={liveCanonFactsReport}
          lastDiagnostics={
            currentTurn.diagnostics ||
            lastFailedDiagnostics ||
            activeStory?.lastAiRequestDiagnostics ||
            null
          }
        />
      )}
    </div>
  );
};
