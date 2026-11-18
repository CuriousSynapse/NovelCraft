import React, { useState, useEffect, useRef } from 'react';
import {
  BackgroundAsset,
  CharacterAsset,
  StoryTurn,
  SceneConfig,
  AiProviderConfig,
  AiRequestDiagnostics,
  ImportedStoryRecord,
  ImportedMessage,
  BookRecord,
  GenerationFailureInfo,
  LiveGenerationTelemetry,
  NarrativeMode,
  PendingSceneAsset,
  PendingCharacterAsset,
  PendingAssetsRegistry,
  SceneCharacterPlacement,
  MinimalDiagnosticResult,
} from '../../types/vn';
import { StageRenderer } from '../Stage/StageRenderer';
import { StageDialogueBox, StageDialogueChoicesArea } from '../Stage/StageDialogueBox';
import { StageNarrationOverlay } from '../Stage/StageNarrationOverlay';
import { AiOrchestrator } from '../../services/aiOrchestrator';
import { StoryBibleModal } from './StoryBibleModal';
import { CharacterCreationStudio } from './CharacterCreationStudio';
import { SceneInitModal } from './SceneInitModal';
import { CharacterInitModal } from './CharacterInitModal';
import { PendingAssetsModal } from './PendingAssetsModal';
import { CharacterAppearanceModal } from '../AssetManager/CharacterAppearanceModal';
import { TimelineProgressionModal } from './TimelineProgressionModal';
import { DeepSeekParser } from '../../services/deepseekParser';
import {
  applyCharacterAgePolicyDecision,
  formatAgeAppearanceNotification,
  hasPendingAgeAppearanceNotification,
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
} from '../../services/assetMatcher';
import {
  getStoryBiblePolicyLabel,
  hasUsableStoryBibleText,
  resolveStoryBiblePolicy,
  shouldWarnMissingStoryBible,
  shouldWarnMissingTranscript,
} from '../../services/storyBiblePolicy';
import { findAuthoritativeSceneForPlay } from '../../services/scenePersistenceService';
import { resolveStagePlacementsForPlay } from '../../services/characterStagingService';
import {
  StoryPresentationStage,
  resolveStoryPresentationStage,
  computeNarrativeDismissAction,
  shouldNarrativeClickDismiss,
  shouldDismissNarrativeOnKey,
} from '../../services/storyPresentationState';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  fishAudioService,
  FishAudioPlaybackState,
  FishAudioTtsError,
  stripStageDirectionsForTts,
} from '../../services/fishAudioService';
import { loadPlayerCharacterFromLocalStorage } from '../../services/playerCharacterProfileService';
import {
  StoryGenerationPhase,
  restoreTurnStateFromStory,
  buildHistoryFromMessages,
  executeStoryProgression,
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
  Square,
  Loader2,
  RotateCcw,
  History,
  Send,
  Sliders,
  ChevronRight,
  AlertCircle,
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
  BrainCircuit,
  ScrollText,
  Settings2,
  Image as ImageIcon,
  UserPlus,
  User,
  Calendar,
  Pencil,
  Maximize2,
  Minimize2,
} from 'lucide-react';

interface StoryEngineProps {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  allLibraryBackgrounds?: BackgroundAsset[];
  allLibraryCharacters?: CharacterAsset[];
  savedScenes?: SceneConfig[];
  initialScene?: SceneConfig | null;
  playSceneTrigger?: number;
  activeStory?: ImportedStoryRecord | null;
  activeBook?: BookRecord | null;
  importedStories?: ImportedStoryRecord[];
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
  isFocusMode?: boolean;
  onToggleFocusMode?: () => void;
  onExitFocusMode?: () => void;
}

export const StoryEngine: React.FC<StoryEngineProps> = ({
  backgrounds,
  characters,
  allLibraryBackgrounds,
  allLibraryCharacters,
  savedScenes = [],
  initialScene,
  playSceneTrigger = 0,
  activeStory,
  activeBook,
  importedStories = [],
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
  isFocusMode = false,
  onToggleFocusMode,
  onExitFocusMode,
}) => {
  const [isStoryBibleOpen, setIsStoryBibleOpen] = useState(false);
  const [isContextInspectorOpen, setIsContextInspectorOpen] = useState(false);
  const [repairNotice, setRepairNotice] = useState<string | null>(null);
  const [isRepairing, setIsRepairing] = useState(false);
  const [isPreviewRepairOpen, setIsPreviewRepairOpen] = useState(false);

  // Dynamic Scene / Character Initialization Modals & Pending Assets state
  const [initializingScene, setInitializingScene] = useState<PendingSceneAsset | null>(null);
  const [initializingCharacter, setInitializingCharacter] = useState<PendingCharacterAsset | null>(null);
  const [isPendingModalOpen, setIsPendingModalOpen] = useState(false);
  const [appearanceModalChar, setAppearanceModalChar] = useState<{
    char: CharacterAsset;
    targetAge?: number;
  } | null>(null);
  const [isTimelineModalOpen, setIsTimelineModalOpen] = useState(false);
  const [isPlayerProfileModalOpen, setIsPlayerProfileModalOpen] = useState(false);

  const effectivePlayerCharacterProfile =
    activeStory?.playerCharacterProfile ||
    activeBook?.playerCharacterProfile ||
    loadPlayerCharacterFromLocalStorage(activeBook?.id);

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
      return restoreTurnStateFromStory(activeStory, backgrounds).turn;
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

    // Default starter beat
    const defaultBg = backgrounds[0]?.id || 'bedroom_night';
    return {
      backgroundId: defaultBg,
      characters: [
        {
          characterId: characters[0]?.id || 'draco',
          expression: 'uncertain',
          position: 'right',
          isSpeaking: true,
        },
        {
          characterId: characters[1]?.id || 'hermione',
          expression: 'neutral',
          position: 'left',
          isSpeaking: false,
        },
      ],
      speaker: characters[0]?.name || 'Draco',
      dialogue:
        "You shouldn't be wandering the halls past curfew. Filch has already prowled by the dungeons twice.",
      narration:
        'The ambient green glow of the fireplace flickers across the cold dungeon stone.',
      choices: [
        { id: 'c1', text: '"I was looking for you, actually."', promptHint: 'Confess you were searching for him' },
        { id: 'c2', text: '"Mind your own business, Malfoy."', promptHint: 'Dismiss him sharply' },
      ],
    };
  });

  // Story History for AI context & backlog
  const [history, setHistory] = useState<{ id?: string; speaker: string; dialogue: string; narration?: string }[]>(() =>
    buildHistoryFromMessages(activeStory?.parsedMessages, 12)
  );
  const [isBacklogOpen, setIsBacklogOpen] = useState(false);

  // Typewriter and scene beat / segment navigation state
  const [currentSegmentIndex, setCurrentSegmentIndex] = useState<number>(0);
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
  } | null>(null);
  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(() =>
    fishAudioService.getMuted()
  );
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
    const unsubscribe = fishAudioService.subscribe(setTtsState);
    const unsubscribeMute = fishAudioService.subscribeMute(setIsAudioMuted);
    return () => {
      unsubscribe();
      unsubscribeMute();
      fishAudioService.stop();
    };
  }, []);

  // Fixed dialogue box scroll container & interaction guards
  const dialogueScrollRef = useRef<HTMLDivElement | null>(null);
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
  const narrativeScrollRef = useRef<HTMLDivElement | null>(null);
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

  // User input & explicit AI generation lifecycle state machine
  const [playerInput, setPlayerInput] = useState('');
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
    setGenerationPhase('idle');
    setGenerationError(null);
    setGenerationFailure(null);
    setLiveTelemetry(null);
    resetNarrativePresentation();
  }, [activeBook?.id, activeStory?.id, resetNarrativePresentation]);

  // Active scene beat segment — strictly separated into NARRATIVE overlay stage and DIALOGUE stage
  const activeSegment =
    currentTurn.segments && currentTurn.segments[currentSegmentIndex]
      ? currentTurn.segments[currentSegmentIndex]
      : null;

  const effectiveSpeaker = (activeSegment ? activeSegment.speaker : currentTurn.speaker) || '';
  const rawEffectiveDialogue = activeSegment ? activeSegment.text : currentTurn.dialogue;
  const effectiveDialogue = rawEffectiveDialogue
    ? DeepSeekParser.cleanProse(rawEffectiveDialogue).trim()
    : '';
  const rawEffectiveNarration = activeSegment
    ? activeSegment.narration
    : currentTurn.narration;
  const effectiveNarration = rawEffectiveNarration
    ? DeepSeekParser.cleanProse(rawEffectiveNarration).trim()
    : '';
  const hasSpokenDialogue = Boolean(effectiveDialogue.length > 0);
  const spokenTtsPreview = hasSpokenDialogue ? stripStageDirectionsForTts(effectiveDialogue) : '';
  const activeAudioMessageId = `${turnAudioKey}_${activeSegment?.id || `seg_${currentSegmentIndex}`}`;
  const isLastSegment =
    !currentTurn.segments || currentSegmentIndex >= currentTurn.segments.length - 1;
  const hasChoicesForStage = Boolean(
    isLastSegment && currentTurn.choices && currentTurn.choices.length > 0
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

  // Resolve single authoritative SceneConfig from book-scoped savedScenes
  const authoritativeScene = React.useMemo(
    () =>
      findAuthoritativeSceneForPlay(savedScenes, activeBook, {
        explicitSceneId: currentTurn.sceneId || activeStory?.continuationPoint?.sceneId,
        backgroundId: currentTurn.backgroundId,
      }),
    [
      savedScenes,
      activeBook,
      currentTurn.sceneId,
      currentTurn.backgroundId,
      activeStory?.continuationPoint?.sceneId,
    ]
  );

  // Active background object lookup (strict canonical/alias match; NEVER substitute unrelated scene)
  const effectiveBackgroundId = authoritativeScene?.backgroundId || currentTurn.backgroundId;
  const currentBackground = React.useMemo(
    () => resolveBackgroundAsset(effectiveBackgroundId, currentTurn.locationName, backgrounds),
    [effectiveBackgroundId, currentTurn.locationName, backgrounds]
  );

  // Detect missing scene/characters for current turn and merge with persisted pending registry
  const missingForCurrentTurn = React.useMemo(
    () => detectMissingAssetsForTurn(currentTurn, backgrounds, characters, activeBook, activeStory),
    [currentTurn, backgrounds, characters, activeBook, activeStory]
  );

  const storedPendingRegistry: PendingAssetsRegistry = React.useMemo(
    () =>
      activeBook?.pendingAssets ||
      activeStory?.pendingAssets || {
        scenes: [],
        characters: [],
      },
    [activeBook?.pendingAssets, activeStory?.pendingAssets]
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
    const match = effectivePendingRegistry.scenes.find(
      (s) => normalizeComparisonKey(s.id) === normalizeComparisonKey(missingForCurrentTurn.missingScene!.id)
    );
    return match?.skipped ? null : (match || missingForCurrentTurn.missingScene);
  }, [missingForCurrentTurn.missingScene, effectivePendingRegistry.scenes]);

  const unskippedMissingCharacters = React.useMemo(() => {
    return missingForCurrentTurn.missingCharacters.filter((mc) => {
      const match = effectivePendingRegistry.characters.find(
        (c) => normalizeComparisonKey(c.id) === normalizeComparisonKey(mc.id)
      );
      return !match?.skipped;
    });
  }, [missingForCurrentTurn.missingCharacters, effectivePendingRegistry.characters]);

  // Detect characters in scene or active book whose age increased without an initialized appearance
  const pendingAgedCharacters = React.useMemo(() => {
    const stagedIds = new Set<string>();
    const list: CharacterAsset[] = [];
    for (const pl of currentTurn.characters || []) {
      const matched = resolveCharacterAsset(pl.characterId, pl.characterName, characters);
      if (matched && hasPendingAgeAppearanceNotification(matched) && !stagedIds.has(matched.id)) {
        stagedIds.add(matched.id);
        list.push(matched);
      }
    }
    for (const c of characters) {
      if (hasPendingAgeAppearanceNotification(c) && !stagedIds.has(c.id)) {
        stagedIds.add(c.id);
        list.push(c);
      }
    }
    return list;
  }, [currentTurn.characters, characters]);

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
  const lastHandledPlayTriggerRef = useRef<number>(playSceneTrigger);

  // Explicit "Play in Story Mode" trigger from SceneEditor always applies that exact scene
  useEffect(() => {
    if (!initialScene || !playSceneTrigger || playSceneTrigger === lastHandledPlayTriggerRef.current) {
      return;
    }
    lastHandledPlayTriggerRef.current = playSceneTrigger;
    fishAudioService.stop();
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
  }, [initialScene, playSceneTrigger, resetNarrativePresentation]);

  // Sync when active imported story changes and auto-migrate if polluted
  useEffect(() => {
    if (!activeStory) return;

    const storySyncKey = `${activeStory.id}_${activeStory.updatedAt}`;
    if (lastSyncedStoryRef.current === storySyncKey) {
      return;
    }
    lastSyncedStoryRef.current = storySyncKey;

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

    const restored = restoreTurnStateFromStory(effectiveStory, backgrounds);

    fishAudioService.stop();
    setTurnAudioKey(`story_${effectiveStory.id}_${effectiveStory.updatedAt}`);
    resetNarrativePresentation();
    setCurrentTurn(restored.turn);
    setCurrentSegmentIndex(0);

    if (effectiveStory.parsedMessages && effectiveStory.parsedMessages.length > 0) {
      setHistory(restored.history);
    }
  }, [activeStory?.id, activeStory?.updatedAt, isHistoryPolluted, resetNarrativePresentation]);

  // Compute staged characters using exact Global Default -> Sparse Scene Override pipeline
  const stagedCharacters = React.useMemo(
    () =>
      resolveStagePlacementsForPlay({
        turnCharacters: currentTurn.characters || [],
        authoritativeScene,
        allCharacters: characters,
        activeBook,
        storyUpdatedAt: activeStory?.updatedAt,
        activeSpeaker:
          isConversationStage && hasSpokenDialogue && effectiveSpeaker
            ? effectiveSpeaker
            : '__none__',
        explicitSceneMatch: Boolean(
          authoritativeScene &&
            (currentTurn.sceneId === authoritativeScene.id ||
              currentTurn.sceneId === authoritativeScene.sourceSceneId ||
              activeStory?.continuationPoint?.sceneId === authoritativeScene.id)
        ),
      }),
    [
      currentTurn.characters,
      currentTurn.sceneId,
      authoritativeScene,
      characters,
      activeBook,
      activeStory?.updatedAt,
      activeStory?.continuationPoint?.sceneId,
      isConversationStage,
      hasSpokenDialogue,
      effectiveSpeaker,
    ]
  );

  // Typewriter animation on current segment spoken dialogue (begins only in conversation stage)
  useEffect(() => {
    const fullText = effectiveDialogue;
    if (!fullText || !isConversationStage) {
      setDisplayedText('');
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
  }, [effectiveDialogue, isConversationStage]);

  const updateScrollMeta = React.useCallback(() => {
    const el = dialogueScrollRef.current;
    if (!el) return;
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
    if (!el) return;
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

  const completeNarrativeDismissal = React.useCallback(() => {
    const outcome = computeNarrativeDismissAction({
      hasSpokenDialogue,
      hasMoreSegments: !isLastSegment,
      currentSegmentIndex,
    });

    if (narrativeScrollRef.current) {
      narrativeScrollRef.current.scrollTop = 0;
    }

    if (outcome.type === 'advance_segment') {
      setCurrentSegmentIndex(outcome.nextSegmentIndex);
      setIsNarrativeDismissed(false);
    } else {
      setIsNarrativeDismissed(true);
    }
    setIsNarrativeFadingOut(false);
    narrativeDismissTimerRef.current = null;
  }, [hasSpokenDialogue, isLastSegment, currentSegmentIndex]);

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

    setIsNarrativeFadingOut(true);
    if (narrativeDismissTimerRef.current) {
      clearTimeout(narrativeDismissTimerRef.current);
    }
    narrativeDismissTimerRef.current = setTimeout(() => {
      completeNarrativeDismissal();
    }, 180);
  }, [presentationStage, isNarrativeFadingOut, completeNarrativeDismissal]);

  const hasAnyModalOpen = Boolean(
    isBacklogOpen ||
      isStoryBibleOpen ||
      isPreviewRepairOpen ||
      initializingScene ||
      initializingCharacter ||
      isPendingModalOpen ||
      appearanceModalChar ||
      isTimelineModalOpen ||
      isPlayerProfileModalOpen ||
      ttsErrorModal ||
      (typeof document !== 'undefined' &&
        document.querySelector('[role="dialog"][aria-modal="true"]'))
  );

  // Keyboard accessibility: Enter or Space dismisses active narrative overlay cleanly
  useEffect(() => {
    if (presentationStage !== 'NARRATIVE' || isNarrativeFadingOut) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const allowed = shouldDismissNarrativeOnKey({
        key: e.key,
        stage: presentationStage,
        isFadingOut: isNarrativeFadingOut,
        hasOpenModal: hasAnyModalOpen,
        defaultPrevented: e.defaultPrevented,
        repeat: e.repeat,
        hasModifier: e.metaKey || e.ctrlKey || e.altKey,
        targetTagName: target?.tagName,
        targetIsContentEditable: Boolean(target?.isContentEditable),
      });
      if (!allowed) return;
      e.preventDefault();
      e.stopPropagation();
      triggerNarrativeDismissal();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [presentationStage, isNarrativeFadingOut, hasAnyModalOpen, triggerNarrativeDismissal]);

  const handleNarrativeOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();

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

  // Click on dialogue box finishes typewriter or advances to next beat
  // Ignores wheel/scrollbar interactions, drag gestures, and text selection
  const handleDialogueBoxClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isConversationStage) {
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

    if (isTyping) {
      const clean = DeepSeekParser.cleanProse(effectiveDialogue || '');
      setDisplayedText(clean);
      setIsTyping(false);
      return;
    }

    if (currentTurn.segments && currentSegmentIndex < currentTurn.segments.length - 1) {
      resetNarrativePresentation();
      setCurrentSegmentIndex((prev) => prev + 1);
    }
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

  // Switch provider explicitly to built-in Gemini while preserving pending action, book, and history
  const handleSwitchToGeminiAndContinue = async (explicitAction?: string) => {
    if (inFlightRef.current) return;
    const preservedAction =
      (explicitAction && explicitAction.trim()) ||
      generationFailure?.pendingAction ||
      playerInput.trim() ||
      'Continue the scene naturally, developing the interaction and atmosphere.';

    const geminiConfig = buildExplicitGeminiFallbackConfig(aiConfig);
    if (onSaveAiConfig) {
      await onSaveAiConfig(geminiConfig);
    }
    setGenerationError(null);
    setGenerationFailure(null);
    await handleAdvanceStory(preservedAction, geminiConfig);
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
    actionText: string,
    configOverride?: AiProviderConfig,
    options?: { streamOverride?: boolean }
  ) => {
    const trimmedAction = (actionText || '').trim();
    if (!trimmedAction) return;
    if (inFlightRef.current) return;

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

    try {
      const result = await executeStoryProgression({
        requestId,
        isRequestActive: () =>
          isMountedRef.current && activeRequestIdRef.current === requestId,
        actionText: trimmedAction,
        currentTurn,
        history,
        backgrounds,
        characters,
        authoritativeScene,
        activeStory,
        activeBook,
        stagedCharacters,
        effectiveBackgroundId,
        aiConfig: activeAiConfig,
        playerCharacterProfile: effectivePlayerCharacterProfile,
        repository: assetRepository,
        streamOverride: options?.streamOverride,
        onPhaseChange: (phase) => {
          if (isMountedRef.current && activeRequestIdRef.current === requestId) {
            setGenerationPhase(phase);
          }
        },
        onTelemetry: (telemetry) => {
          if (isMountedRef.current && activeRequestIdRef.current === requestId) {
            setLiveTelemetry(telemetry);
          }
        },
      });

      if (result.status !== 'committed') {
        return;
      }

      if (!isMountedRef.current || activeRequestIdRef.current !== requestId) {
        return;
      }

      // Commit UI state ONLY after validation and IndexedDB persistence succeeded
      fishAudioService.stop();
      setTurnAudioKey(`turn_${result.turnTimestamp}`);
      resetNarrativePresentation();
      setCurrentTurn(result.nextTurn);
      setCurrentSegmentIndex(0);
      setPlayerInput('');
      setGenerationFailure(null);
      setLastFailedDiagnostics(null);
      setHistory(result.nextHistory);

      if (result.updatedStory) {
        lastSyncedStoryRef.current = `${result.updatedStory.id}_${result.updatedStory.updatedAt}`;
      }

      if (onCommitStoryProgress) {
        onCommitStoryProgress(result.updatedStory, result.updatedBook);
      } else {
        if (result.updatedStory) onUpdateActiveStory?.(result.updatedStory);
        if (result.updatedBook) await onUpdateActiveBook?.(result.updatedBook);
      }
      setGenerationPhase('ready');
    } catch (err: any) {
      if (!isMountedRef.current || activeRequestIdRef.current !== requestId) {
        return;
      }
      const failure = createGenerationFailureInfo(err, trimmedAction, activeAiConfig);
      console.warn('[NovelCraft] Story progression failed:', failure.category, failure.message);
      setGenerationPhase('error');
      setGenerationFailure(failure);
      setLastFailedDiagnostics(failure.diagnostics);
      setGenerationError(failure.message);
    } finally {
      if (activeRequestIdRef.current === requestId) {
        activeRequestIdRef.current = null;
        inFlightRef.current = false;
        setLiveTelemetry(null);
      }
    }
  };

  // Persist pending assets registry to both activeBook and activeStory
  const persistPendingRegistry = async (nextRegistry: PendingAssetsRegistry) => {
    if (activeStory) {
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        pendingAssets: nextRegistry,
        updatedAt: Date.now(),
      };
      lastSyncedStoryRef.current = `${updatedStory.id}_${updatedStory.updatedAt}`;
      await assetRepository.saveImportedStory(updatedStory);
      onUpdateActiveStory?.(updatedStory);
    }
    if (activeBook) {
      const updatedBook: BookRecord = {
        ...activeBook,
        pendingAssets: nextRegistry,
        updatedAt: Date.now(),
      };
      await assetRepository.saveBook(updatedBook);
      await onUpdateActiveBook?.(updatedBook);
    }
  };

  const handleSceneInitialized = async (savedBg: BackgroundAsset) => {
    const oldSceneId = initializingScene?.id || currentTurn.backgroundId;
    let nextRegistry = removeInitializedSceneFromPending(effectivePendingRegistry, savedBg.id);
    if (oldSceneId) {
      nextRegistry = removeInitializedSceneFromPending(nextRegistry, oldSceneId);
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

    // Update current turn & active story if current background matches
    const matchesCurrent =
      normalizeComparisonKey(currentTurn.backgroundId) === normalizeComparisonKey(oldSceneId) ||
      normalizeComparisonKey(currentTurn.backgroundId) === normalizeComparisonKey(savedBg.id);

    if (matchesCurrent) {
      setCurrentTurn((prev) => ({
        ...prev,
        backgroundId: savedBg.id,
        locationName: savedBg.name,
        locationDescription: savedBg.description || prev.locationDescription,
      }));
    }

    if (activeStory) {
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        pendingAssets: nextRegistry,
        continuationPoint: {
          ...activeStory.continuationPoint,
          backgroundId: matchesCurrent ? savedBg.id : activeStory.continuationPoint.backgroundId,
        },
        updatedAt: Date.now(),
      };
      lastSyncedStoryRef.current = `${updatedStory.id}_${updatedStory.updatedAt}`;
      await assetRepository.saveImportedStory(updatedStory);
      onUpdateActiveStory?.(updatedStory);
    }

    await onRefreshAssets?.();
    setInitializingScene(null);
    setRepairNotice(`Scene "${savedBg.name}" initialized and added to your active book.`);
  };

  const handleCharacterInitialized = async (savedChar: CharacterAsset) => {
    const oldCharId = initializingCharacter?.id || '';
    let nextRegistry = removeInitializedCharacterFromPending(effectivePendingRegistry, savedChar.id);
    if (oldCharId) {
      nextRegistry = removeInitializedCharacterFromPending(nextRegistry, oldCharId);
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
      lastSyncedStoryRef.current = `${updatedStory.id}_${updatedStory.updatedAt}`;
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

  const handleDismissPendingScene = async (sceneId: string) => {
    const nextRegistry = removeInitializedSceneFromPending(effectivePendingRegistry, sceneId);
    await persistPendingRegistry(nextRegistry);
  };

  const handleDismissPendingCharacter = async (charId: string) => {
    const nextRegistry = removeInitializedCharacterFromPending(effectivePendingRegistry, charId);
    await persistPendingRegistry(nextRegistry);
  };

  const openInitializeCharacterForPlacement = (placement: SceneCharacterPlacement) => {
    // If character exists and is using age-based appearance, open Appearance Modal
    const existingChar = resolveCharacterAsset(
      placement.characterId,
      placement.characterName,
      characters
    );
    const hasKnownAge = Boolean(
      existingChar &&
        (typeof existingChar.currentAge === 'number' ||
          existingChar.pendingAppearanceAge !== undefined ||
          Object.keys(existingChar.ageAppearances || {}).length > 0 ||
          (existingChar.age && /^\d+$/.test(existingChar.age.trim())))
    );
    if (existingChar && hasKnownAge) {
      setAppearanceModalChar({
        char: existingChar,
        targetAge:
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
    setGenerationError(null);
    fishAudioService.stop();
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
  };

  // Toggle Fish Audio TTS playback for a dialogue line
  const handleToggleDialogueAudio = async (opts: {
    messageId: string;
    speaker: string;
    dialogueText: string;
  }) => {
    setTtsErrorModal(null);
    try {
      await fishAudioService.togglePlayDialogue({
        messageId: opts.messageId,
        speaker: opts.speaker,
        text: opts.dialogueText,
        apiKey: aiConfig.fishAudioApiKey,
      });
    } catch (err: any) {
      const isAuthOrCreditError =
        err instanceof FishAudioTtsError ? err.isAuthOrCreditError : false;
      setTtsErrorModal({
        message:
          err?.message ||
          'Unable to generate or play Fish Audio speech. Please check your settings and try again.',
        isAuthOrCreditError,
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
            setCurrentTurn(restoreTurnStateFromStory(activeStory, backgrounds).turn);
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
          <button
            type="button"
            onClick={() => fishAudioService.toggleMute()}
            title={isAudioMuted ? 'Unmute dialogue audio' : 'Mute & stop dialogue audio'}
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
          {/* Top AI Control & Status Header */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-900/60 border border-slate-800">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-xs font-semibold text-slate-200">Interactive Story Play</span>
              </div>
              <span className="text-slate-600">|</span>
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Provider:</span>
                <span className="text-amber-400 font-mono font-medium">
                  {aiConfig.provider === 'deepseek' ? 'DeepSeek API' : 'Gemini 4 Hydrogen'}
                </span>
              </div>
              {aiConfig.provider === 'deepseek' && (aiConfig.thinkingMode || aiConfig.deepseekModel === 'deepseek-reasoner') && (
                <span className="px-2 py-0.5 rounded-full bg-purple-500/20 border border-purple-500/40 text-[10px] text-purple-300 font-mono font-semibold flex items-center gap-1">
                  <BrainCircuit className="w-3 h-3 text-purple-400" />
                  Thinking ({aiConfig.reasoningEffort || 'high'})
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* Active Book Single Storyline Indicator */}
              <div className="flex items-center gap-1.5">
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-[11px] text-amber-300 font-semibold truncate max-w-[200px]">
                  📖 {activeBook?.title || activeStory?.title || 'Unified Storyline'}
                </span>
              </div>

              {/* Focus Mode Toggle Button */}
              {onToggleFocusMode && (
                <button
                  type="button"
                  onClick={onToggleFocusMode}
                  title="Enter immersive Focus Mode (F)"
                  className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 rounded-lg border border-amber-500/40 flex items-center gap-1.5 cursor-pointer font-semibold transition-colors whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>Focus Mode</span>
                </button>
              )}

              {/* Quick Narrative Mode Switcher */}
              {onSaveAiConfig && (
                <div className="flex items-center gap-1 bg-slate-800/90 px-2 py-1 rounded-lg border border-slate-700">
                  <ScrollText className="w-3.5 h-3.5 text-amber-400" />
                  <select
                    value={aiConfig.narrativeMode || 'novel_roleplay'}
                    onChange={(e) => {
                      onSaveAiConfig({
                        ...aiConfig,
                        narrativeMode: e.target.value as NarrativeMode,
                      });
                    }}
                    className="bg-transparent text-amber-300 font-semibold text-[11px] focus:outline-none cursor-pointer"
                    title="Select Narrative Generation Mode"
                  >
                    <option value="novel_roleplay" className="bg-slate-900 text-slate-100">Novel Roleplay (Default)</option>
                    <option value="interactive_dialogue" className="bg-slate-900 text-slate-100">Interactive Dialogue</option>
                    <option value="free_flow" className="bg-slate-900 text-slate-100">Free-flow</option>
                  </select>
                </div>
              )}

              {/* Manage Sources Button */}
              {onOpenManageSources && (
                <button
                  type="button"
                  onClick={onOpenManageSources}
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 hover:text-amber-200 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer font-medium transition-colors"
                  title="Inspect, delete, or append imported sources for this book"
                >
                  <FolderArchive className="w-3.5 h-3.5 text-amber-400" />
                  <span>Manage Sources</span>
                </button>
              )}

              {/* Pending Missing Assets Indicator Badge */}
              {pendingCounts.total > 0 && (
                <button
                  type="button"
                  onClick={() => setIsPendingModalOpen(true)}
                  className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 rounded-lg border border-amber-500/50 flex items-center gap-1.5 cursor-pointer font-semibold transition-colors"
                  title="Review and initialize missing scenes and characters detected in this story"
                >
                  <Layers className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    Missing assets: {pendingCounts.scenesCount} {pendingCounts.scenesCount === 1 ? 'scene' : 'scenes'}, {pendingCounts.charactersCount} {pendingCounts.charactersCount === 1 ? 'character' : 'characters'}
                  </span>
                </button>
              )}

              {/* Story Timeline & Aging Button */}
              {activeBook && (
                <button
                  type="button"
                  onClick={() => setIsTimelineModalOpen(true)}
                  className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer font-medium transition-colors ${
                    activeBook.storyTimeline?.enabled
                      ? 'bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border-indigo-500/40'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                  title="Manage story timeline & character aging"
                >
                  <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                  <span>
                    {activeBook.storyTimeline?.currentYearLabel || 'Timeline'}
                  </span>
                </button>
              )}

              {/* Edit Active Scene in Scene Editor */}
              {onOpenSceneEditor && (
                <button
                  type="button"
                  onClick={() => {
                    const sceneToEdit: SceneConfig = authoritativeScene
                      ? authoritativeScene
                      : {
                          id: currentTurn.sceneId || `scene_${effectiveBackgroundId || Date.now()}`,
                          name:
                            currentTurn.locationName ||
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
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 hover:text-emerald-200 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer font-medium transition-colors"
                  title="Open this scene in the visual Scene Editor"
                >
                  <Pencil className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Edit Scene</span>
                </button>
              )}

              {/* Player Character Profile (.txt) Button */}
              {activeStory && activeBook && (
                <button
                  type="button"
                  onClick={() => setIsPlayerProfileModalOpen(true)}
                  className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer font-medium transition-colors ${
                    effectivePlayerCharacterProfile
                      ? 'bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border-indigo-500/40'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                  title="Upload or edit your .txt protagonist character profile"
                >
                  <User className="w-3.5 h-3.5 text-indigo-400" />
                  <span>
                    {effectivePlayerCharacterProfile?.name
                      ? `Player: ${effectivePlayerCharacterProfile.name}`
                      : 'Player Profile (.txt)'}
                  </span>
                </button>
              )}

              {/* Story Bible Button (Always accessible to view, configure policy, or integrate canon) */}
              <button
                type="button"
                onClick={() => setIsStoryBibleOpen(true)}
                className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer font-medium transition-colors ${
                  hasUsableBible
                    ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                }`}
                title="View, edit, or configure Story Bible policy"
              >
                <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                <span>Story Bible {hasUsableBible ? '✓' : ''}</span>
              </button>

              {/* Context Inspector Toggle Button */}
              <button
                type="button"
                onClick={() => setIsContextInspectorOpen(!isContextInspectorOpen)}
                className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer font-medium transition-all ${
                  isContextInspectorOpen
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                }`}
                title="Inspect Active Story Context & AI Request Payload"
              >
                <Activity className="w-3.5 h-3.5 text-cyan-400" />
                <span>Active Context</span>
                {isContextInspectorOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={onOpenStoryImport}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer"
                title="Import DeepSeek Conversation & Story Bible"
              >
                <Upload className="w-3.5 h-3.5 text-cyan-400" />
                Import Story
              </button>

              {/* Preset Simulator Quick-Test */}
              <select
                onChange={(e) => {
                  if (e.target.value) {
                    handleSimulate(e.target.value);
                    e.target.value = '';
                  }
                }}
                className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-slate-300 text-xs cursor-pointer hover:bg-slate-750"
              >
                <option value="">Simulate AI Turn...</option>
                <option value="draco_confrontation">Confrontation with Draco</option>
                <option value="great_hall_banquet">Great Hall Feast with Ron</option>
              </select>

              <button
                onClick={() => setIsBacklogOpen(!isBacklogOpen)}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer"
                title="View dialogue history"
              >
                <History className="w-3.5 h-3.5 text-cyan-400" />
                Backlog ({history.length})
              </button>

              <button
                onClick={onOpenAiSettings}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer"
                title="Configure DeepSeek / Gemini settings"
              >
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                AI Settings
              </button>
            </div>
          </div>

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
                          <span className="text-slate-400 block font-semibold mb-1">
                            Prompt Size Audit ({diag.promptBreakdown.totalPromptChars.toLocaleString()} total chars):
                          </span>
                          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-slate-300">
                            <span>Sys: {diag.promptBreakdown.systemChars}</span>
                            <span>GameBible: {diag.promptBreakdown.gameBibleChars}</span>
                            <span>StoryBible: {diag.promptBreakdown.storyBibleChars}</span>
                            <span>Player: {diag.promptBreakdown.playerProfileChars}</span>
                            <span>Profiles: {diag.promptBreakdown.characterProfilesChars}</span>
                            <span>Summary: {diag.promptBreakdown.summaryChars}</span>
                            <span>History: {diag.promptBreakdown.historyChars}</span>
                            <span>Scene: {diag.promptBreakdown.sceneChars}</span>
                            <span>Action: {diag.promptBreakdown.playerActionChars}</span>
                          </div>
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
                          "{previewText}..."
                        </p>
                      </div>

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
          {pendingAgedCharacters.map((agedChar) => (
                <div key={agedChar.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2.5">
                    <Calendar className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-indigo-200">
                        {formatAgeAppearanceNotification(agedChar)}
                      </p>
                      <p className="text-[11px] text-slate-300/80">
                        Showing neutral silhouette until updated. Story generation continues uninterrupted.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setAppearanceModalChar({
                          char: agedChar,
                          targetAge: agedChar.pendingAppearanceAge ?? agedChar.currentAge ?? 12,
                        })
                      }
                      className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg cursor-pointer shadow-sm"
                    >
                      Initialize New Appearance
                    </button>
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
                    generationError.includes('402')
                      ? 'DeepSeek Balance Depleted (HTTP 402)'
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
                    generationFailure?.pendingAction || playerInput || 'Continue the scene'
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
                  generationFailure?.pendingAction ||
                    playerInput ||
                    'Continue the scene naturally, developing the interaction and atmosphere.',
                  undefined,
                  { streamOverride: false }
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
              onClick={() => handleSimulate('draco_hesitation')}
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
                  generationFailure?.pendingAction ||
                    playerInput ||
                    'Continue the scene naturally, developing the interaction and atmosphere.',
                  undefined,
                  { streamOverride: true }
                )
              }
              className="px-3.5 py-1.5 bg-red-800 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer shadow-sm transition-all ml-auto"
            >
              Retry Streaming
            </button>
          </div>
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
            locationName={currentTurn.locationName || missingForCurrentTurn.missingScene?.name}
            locationDescription={
              currentTurn.locationDescription || missingForCurrentTurn.missingScene?.description
            }
            characters={stagedCharacters}
            allCharacters={characters}
            lighting={authoritativeScene?.lighting || currentTurn.lighting || 'day'}
            aspectRatioClass="aspect-[16/9]"
            onInitializeBackground={() => {
              setInitializingScene(
                missingForCurrentTurn.missingScene || {
                  id: currentTurn.backgroundId,
                  name:
                    currentTurn.locationName || prettifyAssetName(currentTurn.backgroundId),
                  aliases: [],
                  description: currentTurn.locationDescription || '',
                  detectedAt: Date.now(),
                  skipped: false,
                }
              );
            }}
            onInitializeCharacter={openInitializeCharacterForPlacement}
          />
        </div>

        {/* Stage 1: Centered Cinematic Narrative Overlay (z-40; unmounted outside NARRATIVE stage) */}
        {isNarrativeStage && effectiveNarration && (
          <StageNarrationOverlay
            key={`narrative_card_${turnAudioKey}_${currentSegmentIndex}`}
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
            beatLabel={
              currentTurn.segments && currentTurn.segments.length > 1
                ? `Scene beat ${currentSegmentIndex + 1} of ${currentTurn.segments.length}`
                : undefined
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
              spokenTtsPreview.length > 0 ? (() => {
                const isLoadingAudio = ttsState.loadingMessageId === activeAudioMessageId;
                const isPlayingAudio = ttsState.playingMessageId === activeAudioMessageId;
                return (
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleDialogueAudio({
                        messageId: activeAudioMessageId,
                        speaker: effectiveSpeaker,
                        dialogueText: effectiveDialogue,
                      });
                    }}
                    aria-label={
                      isLoadingAudio
                        ? 'Generating Fish Audio speech'
                        : isPlayingAudio
                        ? 'Stop dialogue audio'
                        : 'Play dialogue audio'
                    }
                    title={
                      isLoadingAudio
                        ? 'Generating audio...'
                        : isPlayingAudio
                        ? 'Stop audio'
                        : 'Listen to dialogue (Fish Audio TTS)'
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors shrink-0 cursor-pointer ${
                      isPlayingAudio
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 hover:bg-amber-500/30'
                        : isLoadingAudio
                        ? 'bg-slate-800/90 border-amber-500/50 text-amber-300'
                        : 'bg-slate-900/90 border-slate-700/90 text-slate-300 hover:text-amber-200 hover:border-amber-500/50'
                    }`}
                  >
                    {isLoadingAudio ? (
                      <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                    ) : isPlayingAudio ? (
                      <Square className="w-2.5 h-2.5 fill-current text-amber-300" />
                    ) : (
                      <Volume2 className="w-3 h-3 text-amber-400" />
                    )}
                    <span>
                      {isLoadingAudio ? 'Loading' : isPlayingAudio ? 'Stop' : 'Play'}
                    </span>
                  </button>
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
                {isTyping
                  ? 'Click to skip...'
                  : !isLastSegment
                  ? 'Click to advance beat ▶'
                  : 'Choose an action or enter input'}
              </span>
            }
            nonSpokenHeader={
              currentTurn.segments && currentTurn.segments.length > 1 ? (
                <div className="shrink-0 flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-slate-800 text-[10px] font-mono text-amber-300/90 border border-slate-700 whitespace-nowrap">
                    Beat {currentSegmentIndex + 1} of {currentTurn.segments.length}
                  </span>
                  {!isLastSegment && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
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
              (currentTurn.segments && currentTurn.segments.length > 1) || isLastSegment ? (
                <div className="shrink-0 flex flex-col gap-1.5">
                  {/* Segment pagination indicators if multiple beats */}
                  {currentTurn.segments && currentTurn.segments.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      {currentTurn.segments.map((seg, idx) => (
                        <button
                          key={seg.id || idx}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            resetNarrativePresentation();
                            setCurrentSegmentIndex(idx);
                            if (dialogueScrollRef.current) {
                              dialogueScrollRef.current.scrollTop = 0;
                            }
                          }}
                          className={`h-1.5 rounded-full transition-all cursor-pointer ${
                            idx === currentSegmentIndex
                              ? 'w-6 bg-amber-400'
                              : idx < currentSegmentIndex
                              ? 'w-2 bg-slate-500'
                              : 'w-2 bg-slate-800'
                          }`}
                          title={`Beat ${idx + 1}${seg.speaker ? `: ${seg.speaker}` : ' (Narration)'}`}
                        />
                      ))}
                    </div>
                  )}

                  {/* Interactive Choices (Pinned outside scrollable text area) */}
                  {isLastSegment && currentTurn.choices && currentTurn.choices.length > 0 && (
                    <StageDialogueChoicesArea
                      hasSpokenDialogue={hasSpokenDialogue}
                      interactive={true}
                      choices={currentTurn.choices.map((choice) => ({
                        id: choice.id,
                        text: choice.text,
                        onSelect: () => handleAdvanceStory(choice.promptHint || choice.text),
                      }))}
                    />
                  )}

                  {/* Continue button when no explicit choices exist */}
                  {isLastSegment && (!currentTurn.choices || currentTurn.choices.length === 0) && (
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
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAdvanceStory(
                            'Continue the scene naturally, developing the interaction and atmosphere.'
                          );
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3 text-amber-400" />
                        Continue Scene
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

      {/* Custom Player Action Input Bar (Single Instance Preserved Across Focus Toggle; inactive while NARRATIVE overlay is open) */}
      <div
        className={`${
          isFocusMode
            ? 'shrink-0 w-full bg-slate-950/95 border-t border-slate-800/80 px-3 py-2 sm:px-6 sm:py-2.5 z-50'
            : ''
        } ${isNarrativeStage || isNarrativeFadingOut ? 'opacity-55 pointer-events-none select-none' : ''}`}
      >
        <div
          className={
            isFocusMode
              ? 'max-w-5xl mx-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5'
              : 'p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-3'
          }
        >
          <div className="flex-1 relative">
            <input
              type="text"
              value={playerInput}
              disabled={isGenerating || isNarrativeStage || isNarrativeFadingOut}
              tabIndex={isNarrativeStage || isNarrativeFadingOut ? -1 : undefined}
              onChange={(e) => setPlayerInput(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  playerInput.trim() &&
                  !isGenerating &&
                  !isNarrativeStage &&
                  !isNarrativeFadingOut
                ) {
                  handleAdvanceStory(playerInput.trim());
                }
              }}
              placeholder={
                isGenerating
                  ? 'Advancing scene... controls will unlock as soon as the response finishes.'
                  : isNarrativeStage
                  ? 'Click anywhere on the scene to dismiss narration first...'
                  : "Type your own action or dialogue line (e.g., 'I pull up a chair and sit quietly with him')..."
              }
              className="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400 disabled:opacity-60"
            />
          </div>
          <button
            type="button"
            tabIndex={isNarrativeStage || isNarrativeFadingOut ? -1 : undefined}
            onClick={() => {
              if (
                playerInput.trim() &&
                !isGenerating &&
                !isNarrativeStage &&
                !isNarrativeFadingOut
              ) {
                handleAdvanceStory(playerInput.trim());
              }
            }}
            disabled={!playerInput.trim() || isGenerating || isNarrativeStage || isNarrativeFadingOut}
            className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer shrink-0"
          >
            <Send className="w-4 h-4" />
            Take Action
          </button>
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
                  const backlogSpeakable = item.dialogue ? stripStageDirectionsForTts(item.dialogue) : '';
                  const isBacklogLoading = ttsState.loadingMessageId === backlogKey;
                  const isBacklogPlaying = ttsState.playingMessageId === backlogKey;
                  return (
                    <div key={item.id || idx} className="p-3 rounded-lg bg-slate-950/60 border border-slate-800/80 space-y-1.5">
                      {item.narration && (
                        <p className="text-[11px] text-slate-300 italic font-serif leading-relaxed border-l-2 border-slate-700 pl-2.5">
                          {item.narration}
                        </p>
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
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleDialogueAudio({
                                    messageId: backlogKey,
                                    speaker: item.speaker,
                                    dialogueText: item.dialogue,
                                  })
                                }
                                aria-label={
                                  isBacklogLoading
                                    ? 'Generating audio'
                                    : isBacklogPlaying
                                    ? 'Stop dialogue audio'
                                    : 'Play dialogue audio'
                                }
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-medium transition-colors cursor-pointer ${
                                  isBacklogPlaying
                                    ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-amber-200 hover:border-amber-500/50'
                                }`}
                              >
                                {isBacklogLoading ? (
                                  <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                                ) : isBacklogPlaying ? (
                                  <Square className="w-2.5 h-2.5 fill-current text-amber-300" />
                                ) : (
                                  <Volume2 className="w-3 h-3 text-amber-400" />
                                )}
                                <span>{isBacklogLoading ? 'Loading' : isBacklogPlaying ? 'Stop' : 'Play'}</span>
                              </button>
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
          initialTargetAge={appearanceModalChar.targetAge}
          onSaved={async (updatedChar) => {
            await onRefreshAssets?.();
            setAppearanceModalChar(null);
            setRepairNotice(
              `Saved Age ${updatedChar.currentAppearanceAge ?? ''} appearance for ${updatedChar.name}.`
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
                    : 'Audio Playback Unavailable'}
                </h3>
                <p className="text-xs text-slate-200 leading-relaxed">
                  {ttsErrorModal.message}
                </p>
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
    </div>
  );
};
