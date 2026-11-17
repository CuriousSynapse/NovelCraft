import React, { useState, useEffect, useRef } from 'react';
import {
  BackgroundAsset,
  CharacterAsset,
  StoryTurn,
  SceneConfig,
  AiProviderConfig,
  ImportedStoryRecord,
  ImportedMessage,
  BookRecord,
  NarrativeMode,
  PendingSceneAsset,
  PendingCharacterAsset,
  PendingAssetsRegistry,
  SceneCharacterPlacement,
} from '../../types/vn';
import { StageRenderer } from '../Stage/StageRenderer';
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
  createDemoDeepSeekStoryRecord,
  ensureHospitalWingBackgroundExists,
} from '../../services/seedData';
import { findAuthoritativeSceneForPlay } from '../../services/scenePersistenceService';
import { resolveStagePlacementsForPlay } from '../../services/characterStagingService';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  fishAudioService,
  FishAudioPlaybackState,
  FishAudioTtsError,
  stripStageDirectionsForTts,
} from '../../services/fishAudioService';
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
  Calendar,
  Pencil,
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
  onRefreshAssets?: () => Promise<void>;
  onOpenStoryImport: () => void;
  onOpenManageSources?: () => void;
  aiConfig: AiProviderConfig;
  onSaveAiConfig?: (config: AiProviderConfig) => Promise<void>;
  onOpenAiSettings: () => void;
  onOpenSceneEditor?: (scene: SceneConfig) => void;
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
  onRefreshAssets,
  onOpenStoryImport,
  onOpenManageSources,
  aiConfig,
  onSaveAiConfig,
  onOpenAiSettings,
  onOpenSceneEditor,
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

  // Current Story Beat State - immediately initializes clean dialogue & links authoritative SceneConfig
  const [currentTurn, setCurrentTurn] = useState<StoryTurn>(() => {
    if (initialScene && (playSceneTrigger > 0 || !activeStory)) {
      const rawText =
        initialScene.dialogue?.text ||
        activeStory?.continuationPoint?.lastDialogue ||
        'The corridor is silent, save for the faint crackle of torchlight against damp stone.';
      const cleanDialogue = DeepSeekParser.cleanProse(rawText);

      return {
        sceneId: initialScene.id,
        backgroundId: initialScene.backgroundId,
        lighting: initialScene.lighting,
        characters: (initialScene.characters || []).map((c) => ({ ...c })),
        speaker:
          initialScene.dialogue?.speaker ||
          activeStory?.continuationPoint?.lastSpeaker ||
          'Narrator',
        dialogue: cleanDialogue,
        narration:
          initialScene.dialogue?.narration || activeStory?.continuationPoint?.narration,
        choices:
          activeStory?.continuationPoint?.choices && activeStory.continuationPoint.choices.length > 0
            ? activeStory.continuationPoint.choices
            : [
                { id: 'c1', text: 'Step forward cautiously', promptHint: 'Approach with care' },
                { id: 'c2', text: 'Demand to know who is there', promptHint: 'Speak out boldly' },
              ],
      };
    }

    if (activeStory) {
      const { repairedStory } = DeepSeekParser.sanitizeStoryRecord(activeStory);
      const cp = repairedStory.continuationPoint;
      const restoredSegments =
        Array.isArray(cp.segments) && cp.segments.length > 0
          ? cp.segments.map((seg, idx) => ({
              ...seg,
              id: seg.id || `seg_${idx}`,
              speaker: seg.speaker || '',
              text: seg.text ? DeepSeekParser.cleanProse(seg.text).trim() : '',
              narration: seg.narration ? DeepSeekParser.cleanProse(seg.narration).trim() : undefined,
            }))
          : undefined;

      const rawCpDialogue = cp.lastDialogue ? DeepSeekParser.cleanProse(cp.lastDialogue) : '';
      const { cleanDialogue: finalDialogue, choices: extractedChoices } = rawCpDialogue
        ? DeepSeekParser.extractChoices(rawCpDialogue)
        : { cleanDialogue: '', choices: [] };
      const cleanNarration = cp.narration ? DeepSeekParser.cleanProse(cp.narration).trim() : undefined;
      const isNarrationOnlyCp =
        !finalDialogue &&
        !rawCpDialogue &&
        Boolean(cleanNarration || (restoredSegments && restoredSegments.length > 0));

      const dialogue = restoredSegments
        ? restoredSegments[0].text
        : isNarrationOnlyCp
        ? ''
        : finalDialogue || rawCpDialogue || '...';

      const choices =
        cp.choices && cp.choices.length > 0
          ? cp.choices
          : extractedChoices.length > 0
          ? extractedChoices
          : [
              { id: 'c1', text: 'Continue the scene', promptHint: 'Proceed with the next event' },
              { id: 'c2', text: 'Observe the surroundings', promptHint: 'Examine details closely' },
            ];

      let speaker = restoredSegments ? restoredSegments[0].speaker : cp.lastSpeaker || (isNarrationOnlyCp ? '' : 'Narrator');
      const invalidSpeakers = ['assistant', 'user', 'system', 'model', 'deepseek', 'deepseek-chat', 'deepseek-reasoner'];
      if (dialogue && (!speaker || invalidSpeakers.includes(speaker.toLowerCase().trim()))) {
        const det = DeepSeekParser.determineSpeaker(undefined, 'assistant', dialogue, repairedStory.detectedCharacters || []);
        speaker = det.speaker;
      }

      const hasExplicitOrClearedLocation =
        cp.backgroundId !== undefined || Boolean(cp.locationName);
      const initialBgId = hasExplicitOrClearedLocation
        ? cp.backgroundId || ''
        : backgrounds[0]?.id || '';

      return {
        sceneId: cp.sceneId,
        backgroundId: initialBgId,
        lighting: cp.lighting,
        locationName: cp.locationName,
        locationDescription: cp.locationDescription,
        characters: cp.characters || [],
        speaker: dialogue ? speaker : '',
        dialogue,
        narration: restoredSegments ? restoredSegments[0].narration : cleanNarration,
        segments: restoredSegments && restoredSegments.length > 1 ? restoredSegments : undefined,
        choices,
      };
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
  const [history, setHistory] = useState<{ id?: string; speaker: string; dialogue: string; narration?: string }[]>(() => {
    if (activeStory?.parsedMessages && activeStory.parsedMessages.length > 0) {
      return activeStory.parsedMessages.slice(-12).map((m) => {
        if (m.classification === 'narration' && m.narrative) {
          return {
            id: m.id,
            speaker: '',
            dialogue: '',
            narration: DeepSeekParser.cleanProse(m.narrative),
          };
        }
        return {
          id: m.id,
          speaker: m.speaker,
          dialogue: m.content ? DeepSeekParser.cleanProse(m.content) : '',
          ...(m.narrative ? { narration: DeepSeekParser.cleanProse(m.narrative) } : {}),
        };
      });
    }
    return [];
  });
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

  useEffect(() => {
    const unsubscribe = fishAudioService.subscribe(setTtsState);
    return () => {
      unsubscribe();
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

  // User input & AI generation
  const [playerInput, setPlayerInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  // Active scene beat segment — strictly separated into top narrative and bottom spoken dialogue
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
  }, [initialScene, playSceneTrigger]);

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

    const cp = effectiveStory.continuationPoint;

    const restoredSegments =
      Array.isArray(cp.segments) && cp.segments.length > 0
        ? cp.segments.map((seg, idx) => ({
            ...seg,
            id: seg.id || `seg_${idx}`,
            speaker: seg.speaker || '',
            text: seg.text ? DeepSeekParser.cleanProse(seg.text).trim() : '',
            narration: seg.narration ? DeepSeekParser.cleanProse(seg.narration).trim() : undefined,
          }))
        : undefined;

    // Extract and sanitize dialogue unconditionally while keeping narration-only turns free of fake speech
    const rawCpDialogue = cp.lastDialogue ? DeepSeekParser.cleanProse(cp.lastDialogue) : '';
    const { cleanDialogue: finalDialogue, choices: extractedChoices } = rawCpDialogue
      ? DeepSeekParser.extractChoices(rawCpDialogue)
      : { cleanDialogue: '', choices: [] };
    const cleanNarration = cp.narration ? DeepSeekParser.cleanProse(cp.narration).trim() : undefined;
    const isNarrationOnlyCp =
      !finalDialogue &&
      !rawCpDialogue &&
      Boolean(cleanNarration || (restoredSegments && restoredSegments.length > 0));
    const dialogue = restoredSegments
      ? restoredSegments[0].text
      : isNarrationOnlyCp
      ? ''
      : finalDialogue || rawCpDialogue || '...';

    // Ensure speaker is valid (not ASSISTANT) and empty on narration-only turns
    let speaker = restoredSegments
      ? restoredSegments[0].speaker
      : cp.lastSpeaker || (isNarrationOnlyCp ? '' : 'Narrator');
    const invalidSpeakers = ['assistant', 'user', 'system', 'model', 'deepseek', 'deepseek-chat', 'deepseek-reasoner'];
    if (dialogue && (!speaker || invalidSpeakers.includes(speaker.toLowerCase().trim()))) {
      const det = DeepSeekParser.determineSpeaker(undefined, 'assistant', dialogue, effectiveStory.detectedCharacters || []);
      speaker = det.speaker;
    }

    const choices =
      cp.choices && cp.choices.length > 0
        ? cp.choices
        : extractedChoices.length > 0
        ? extractedChoices
        : [
            { id: 'c1', text: 'Continue the scene', promptHint: 'Proceed with the next event' },
            { id: 'c2', text: 'Observe the surroundings', promptHint: 'Examine details closely' },
          ];

    const hasExplicitOrClearedLocation =
      cp.backgroundId !== undefined || Boolean(cp.locationName);
    const resolvedBgId = hasExplicitOrClearedLocation
      ? cp.backgroundId || ''
      : backgrounds[0]?.id || '';

    fishAudioService.stop();
    setTurnAudioKey(`story_${effectiveStory.id}_${effectiveStory.updatedAt}`);
    setCurrentTurn({
      sceneId: cp.sceneId,
      backgroundId: resolvedBgId,
      lighting: cp.lighting,
      locationName: cp.locationName,
      locationDescription: cp.locationDescription,
      characters: cp.characters || [],
      speaker: dialogue ? speaker : '',
      dialogue,
      narration: restoredSegments ? restoredSegments[0].narration : cleanNarration,
      segments: restoredSegments && restoredSegments.length > 1 ? restoredSegments : undefined,
      choices,
    });
    setCurrentSegmentIndex(0);

    if (effectiveStory.parsedMessages && effectiveStory.parsedMessages.length > 0) {
      const recent = effectiveStory.parsedMessages.slice(-12).map((m) => {
        if (m.classification === 'narration' && m.narrative) {
          return {
            id: m.id,
            speaker: '',
            dialogue: '',
            narration: DeepSeekParser.cleanProse(m.narrative),
          };
        }
        return {
          id: m.id,
          speaker: m.speaker,
          dialogue: m.content ? DeepSeekParser.cleanProse(m.content) : '',
          ...(m.narrative ? { narration: DeepSeekParser.cleanProse(m.narrative) } : {}),
        };
      });
      setHistory(recent);
    }
  }, [activeStory?.id, activeStory?.updatedAt, isHistoryPolluted]);

  // Compute staged characters using exact Global Default -> Sparse Scene Override pipeline
  const stagedCharacters = React.useMemo(
    () =>
      resolveStagePlacementsForPlay({
        turnCharacters: currentTurn.characters || [],
        authoritativeScene,
        allCharacters: characters,
        activeBook,
        storyUpdatedAt: activeStory?.updatedAt,
        activeSpeaker: hasSpokenDialogue && effectiveSpeaker ? effectiveSpeaker : '__none__',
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
      hasSpokenDialogue,
      effectiveSpeaker,
    ]
  );

  // Typewriter animation on current segment spoken dialogue
  useEffect(() => {
    const fullText = effectiveDialogue;
    if (!fullText) {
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
  }, [effectiveDialogue]);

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

  // Click on dialogue box finishes typewriter or advances to next beat
  // Ignores wheel/scrollbar interactions, drag gestures, and text selection
  const handleDialogueBoxClick = (e: React.MouseEvent<HTMLDivElement>) => {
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

  // Load the test/demo Hospital Wing DeepSeek story with 1 click
  const handleLoadHospitalWingDemo = async () => {
    setIsGenerating(true);
    setRepairNotice(null);
    try {
      await ensureHospitalWingBackgroundExists();
      const demoStory = createDemoDeepSeekStoryRecord();
      await assetRepository.saveImportedStory(demoStory);
      await assetRepository.setActiveStoryId(demoStory.id);
      onUpdateActiveStory?.(demoStory);
      setRepairNotice('Loaded Draco Malfoy Hospital Wing roleplay with Story Bible canon.');
    } catch (err: any) {
      console.error('Failed to load demo story:', err);
      setGenerationError(`Failed to load demo story: ${err.message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  // Switch provider to built-in Gemini and retry continuation immediately
  const handleSwitchToGeminiAndContinue = async (actionText: string) => {
    const geminiConfig: AiProviderConfig = {
      ...aiConfig,
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    };
    if (onSaveAiConfig) {
      await onSaveAiConfig(geminiConfig);
    }
    setGenerationError(null);
    await handleAdvanceStory(actionText, geminiConfig);
  };

  // Advance story turn
  const handleAdvanceStory = async (actionText: string, configOverride?: AiProviderConfig) => {
    setIsGenerating(true);
    setGenerationError(null);

    const activeAiConfig = configOverride || aiConfig;

    // Build synchronous history including current beat(s) if not already recorded + user action
    const currentTurnBeats =
      currentTurn.segments && currentTurn.segments.length > 0
        ? currentTurn.segments.map((seg) => ({
            speaker: seg.speaker,
            dialogue: seg.text,
            narration: seg.narration,
          }))
        : [
            {
              speaker: currentTurn.speaker,
              dialogue: currentTurn.dialogue,
              narration: currentTurn.narration,
            },
          ];

    const lastRecorded = history[history.length - 1];
    const lastCurrentBeat = currentTurnBeats[currentTurnBeats.length - 1];
    const currentAlreadyInHistory = Boolean(
      lastRecorded &&
        lastCurrentBeat &&
        lastRecorded.dialogue === lastCurrentBeat.dialogue &&
        (lastRecorded.narration || '') === (lastCurrentBeat.narration || '')
    );

    const playerBeat = {
      speaker: 'Player',
      dialogue: actionText,
    };
    const synchronousHistory = [
      ...history,
      ...(currentAlreadyInHistory ? [] : currentTurnBeats),
      playerBeat,
    ];
    setHistory(synchronousHistory.slice(-16));

    try {
      const nextTurn = await AiOrchestrator.advanceStory({
        backgrounds,
        characters,
        currentScene: {
          id: authoritativeScene?.id || currentTurn.sceneId || 'runtime_scene',
          name: authoritativeScene?.name || 'Runtime Scene',
          backgroundId: effectiveBackgroundId,
          characters: stagedCharacters.map((c) => ({ ...c })),
          lighting: authoritativeScene?.lighting || currentTurn.lighting,
          createdAt: authoritativeScene?.createdAt || Date.now(),
          updatedAt: Date.now(),
        },
        history: synchronousHistory,
        playerAction: actionText,
        aiConfig: activeAiConfig,
        storyBibleText: activeStory?.editedStoryBibleText || activeStory?.originalStoryBibleText,
        characterProfiles: activeStory?.extractedCharacterProfiles,
        storySoFarSummary: activeStory?.editableSummary,
        continuityRules: activeStory?.extractedContinuityRules,
        gameBibleText: activeStory?.gameBibleText || activeStory?.originalGameBibleText || activeBook?.gameBibleText,
        playerCharacterProfile: activeStory?.playerCharacterProfile || activeBook?.playerCharacterProfile,
      });

      const newTurnTimestamp = Date.now();
      fishAudioService.stop();
      setTurnAudioKey(`turn_${newTurnTimestamp}`);
      setCurrentTurn(nextTurn);
      setCurrentSegmentIndex(0);
      setPlayerInput('');

      // Add all chronological narrative/dialogue beats of assistant turn to local history
      const turnBeats =
        nextTurn.segments && nextTurn.segments.length > 0
          ? nextTurn.segments
          : [
              {
                id: 'seg_0',
                speaker: nextTurn.speaker,
                text: nextTurn.dialogue,
                narration: nextTurn.narration,
              },
            ];

      const assistantHistoryBeats = turnBeats.map((seg, sIdx) => ({
        id: `hist_${newTurnTimestamp}_${sIdx}`,
        speaker: seg.speaker,
        dialogue: seg.text,
        narration: seg.narration,
      }));
      setHistory([...synchronousHistory, ...assistantHistoryBeats].slice(-16));

      // Persist to active imported story in IndexedDB with separated narrative & spoken dialogue
      if (activeStory) {
        const newPlayerMessage: ImportedMessage = {
          id: `msg_${Date.now()}_player`,
          role: 'user',
          speaker: 'Player',
          content: actionText,
          classification: 'action',
          timestamp: Date.now(),
        };

        const newAssistantMessages: ImportedMessage[] = turnBeats.map((seg, sIdx) => {
          const hasSpeech = Boolean(seg.text && seg.text.trim().length > 0);
          return {
            id: `msg_${Date.now()}_assistant_${sIdx}`,
            role: 'assistant',
            speaker: hasSpeech ? seg.speaker || 'Narrator' : 'Narrator',
            content: hasSpeech ? seg.text : seg.narration || '',
            ...(seg.narration ? { narrative: seg.narration } : {}),
            classification: hasSpeech ? 'dialogue' : 'narration',
            timestamp: Date.now() + sIdx,
          };
        });

        const updatedMissing = detectMissingAssetsForTurn(
          nextTurn,
          backgrounds,
          characters,
          activeBook,
          activeStory
        );
        const nextPendingRegistry = syncPendingAssetsRegistry(
          activeBook?.pendingAssets || activeStory.pendingAssets,
          updatedMissing,
          backgrounds,
          characters
        );

        const updatedStory: ImportedStoryRecord = {
          ...activeStory,
          updatedAt: Date.now(),
          lastPlayerAction: actionText,
          parsedMessages: [
            ...(activeStory.parsedMessages || []),
            newPlayerMessage,
            ...newAssistantMessages,
          ],
          continuationPoint: {
            sceneId:
              authoritativeScene && nextTurn.backgroundId === authoritativeScene.backgroundId
                ? authoritativeScene.id
                : currentTurn.backgroundId === nextTurn.backgroundId
                ? currentTurn.sceneId
                : undefined,
            lastSpeaker: nextTurn.speaker,
            lastDialogue: nextTurn.dialogue,
            narration: nextTurn.narration,
            ...(nextTurn.segments && nextTurn.segments.length > 0
              ? { segments: nextTurn.segments }
              : {}),
            backgroundId: nextTurn.backgroundId,
            lighting:
              authoritativeScene && nextTurn.backgroundId === authoritativeScene.backgroundId
                ? authoritativeScene.lighting
                : undefined,
            characters: nextTurn.characters,
            choices: nextTurn.choices,
          },
          pendingAssets: nextPendingRegistry,
          lastAiRequestDiagnostics: nextTurn.diagnostics,
        };

        // Update ref so useEffect doesn't needlessly reset the turn
        lastSyncedStoryRef.current = `${updatedStory.id}_${updatedStory.updatedAt}`;

        await assetRepository.saveImportedStory(updatedStory);
        onUpdateActiveStory?.(updatedStory);

        if (activeBook) {
          const updatedBook: BookRecord = {
            ...activeBook,
            pendingAssets: nextPendingRegistry,
            updatedAt: Date.now(),
            lastPlayedAt: Date.now(),
          };
          await assetRepository.saveBook(updatedBook);
          await onUpdateActiveBook?.(updatedBook);
        }
      }
    } catch (err: any) {
      console.warn('[NovelCraft] Generation paused by provider error:', err.message);
      setGenerationError(err.message || 'Story generation failed. You can retry or switch provider.');
    } finally {
      setIsGenerating(false);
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

  // Get speaker color theme
  const getSpeakerBadgeStyle = (speaker: string) => {
    const s = speaker.toLowerCase();
    if (s.includes('draco') || s.includes('slytherin')) {
      return 'bg-emerald-950/90 text-emerald-300 border-emerald-500/50';
    }
    if (s.includes('hermione') || s.includes('gryffindor')) {
      return 'bg-red-950/90 text-red-300 border-red-500/50';
    }
    if (s.includes('ron')) {
      return 'bg-amber-950/90 text-amber-300 border-amber-500/50';
    }
    return 'bg-slate-900/90 text-slate-200 border-slate-600/50';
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
            const nextBg = activeStory.continuationPoint?.backgroundId || backgrounds[0]?.id || 'bedroom_night';
            setCurrentTurn({
              backgroundId: nextBg,
              characters: activeStory.continuationPoint?.characters || [],
              speaker: activeStory.continuationPoint?.lastSpeaker || 'Narrator',
              dialogue: activeStory.continuationPoint?.lastDialogue || 'The adventure begins...',
              narration: activeStory.continuationPoint?.narration,
              choices: activeStory.continuationPoint?.choices || [
                { id: 'c1', text: 'Begin Chapter 1', promptHint: 'Begin opening scene' },
              ],
            });
          }
        }}
      />
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-4">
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
              {aiConfig.provider === 'deepseek' ? 'DeepSeek API' : 'Gemini 2.5 Flash'}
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

          {/* Story Bible Button (Always accessible to view or integrate canon) */}
          <button
            type="button"
            onClick={() => setIsStoryBibleOpen(true)}
            className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer font-medium transition-colors ${
              activeStory?.hasStoryBible
                ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
            }`}
            title="View, edit, or integrate authoritative Story Bible canon"
          >
            <BookOpen className="w-3.5 h-3.5 text-amber-400" />
            <span>Story Bible {activeStory?.hasStoryBible ? '✓' : ''}</span>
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

          {/* Fallback Demo Story Button for Instant Verification */}
          <button
            type="button"
            onClick={handleLoadHospitalWingDemo}
            className="px-2.5 py-1.5 bg-cyan-950/60 hover:bg-cyan-900/80 text-cyan-300 rounded-lg border border-cyan-700/60 flex items-center gap-1.5 cursor-pointer font-medium"
            title="Load DeepSeek Draco Hospital Wing Roleplay with Story Bible"
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            Hospital Wing Demo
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

      {/* Active Story Missing Context Warning Banner */}
      {activeStory && (
        (!activeStory.parsedMessages || activeStory.parsedMessages.length === 0 || !activeStory.hasStoryBible || !(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText)?.trim()) && (
          <div className="p-3.5 bg-amber-950/70 border border-amber-600/80 rounded-xl text-amber-200 text-xs flex items-start gap-2.5 shadow-md">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-amber-300">Active Story Context Notice</p>
              {(!activeStory.parsedMessages || activeStory.parsedMessages.length === 0) && (
                <p className="text-[11px] text-amber-300/90">
                  • The conversation transcript is missing or contains 0 parsed messages.
                </p>
              )}
              {(!activeStory.hasStoryBible || !(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText)?.trim()) && (
                <p className="text-[11px] text-amber-300/90">
                  • The Story Bible is missing or empty. Canon continuity rules and character facts cannot be provided to the AI.
                </p>
              )}
            </div>
          </div>
        )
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
              Provider: <strong className="text-amber-400">{aiConfig.provider.toUpperCase()}</strong> ({aiConfig.provider === 'deepseek' ? (aiConfig.deepseekModel || 'deepseek-chat') : 'gemini-2.5-flash'})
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
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Story Bible Saved</span>
                  <span className={`font-bold text-xs mt-1 block ${activeStory.hasStoryBible ? 'text-emerald-400' : 'text-slate-400'}`}>
                    {activeStory.hasStoryBible
                      ? `✓ Yes (${(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText || '').length} chars)`
                      : 'None Attached'}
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
                  <span className={`font-bold text-xs mt-1 block ${activeStory.playerCharacterProfile ? 'text-indigo-400' : 'text-slate-400'}`}>
                    {activeStory.playerCharacterProfile
                      ? `✓ ${activeStory.playerCharacterProfile.name}`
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
                  <strong className="text-amber-300 font-serif mr-1.5">{currentTurn.speaker}:</strong>
                  <span>{currentTurn.dialogue}</span>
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
                  const diag = currentTurn.diagnostics || activeStory.lastAiRequestDiagnostics;
                  const reqId = diag?.requestId || 'req_init_pending';
                  const bookIdentifier = diag?.bookId || activeBook?.id || activeStory.id;
                  const prov = (diag?.provider || aiConfig.provider || 'deepseek').toUpperCase();
                  const mdl = diag?.model || aiConfig.deepseekModel || aiConfig.model || 'deepseek-chat';
                  const realApi = diag?.realApiCalled ? 'Yes (Live Provider Executed)' : (diag ? 'Yes' : 'Awaiting first action');
                  const statusText = diag?.apiStatus ? `${diag.apiStatus} OK` : (diag?.realApiCalled ? '200 OK' : 'Ready');
                  const fallbackUsed = diag?.isMock || diag?.isFallback ? 'Fallback Used' : 'None (Strict AI Execution)';
                  const cachedText = diag?.isCached ? 'Yes' : 'No';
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
                          <span className="text-slate-500 block">Provider:</span>
                          <span className="font-bold text-amber-300 block">{prov}</span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Model:</span>
                          <span className="font-mono text-emerald-300 truncate block">{mdl}</span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Real external API called:</span>
                          <span className={`font-semibold block ${diag?.realApiCalled ? 'text-emerald-400' : 'text-slate-400'}`}>
                            {realApi}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">API Response Status:</span>
                          <span className="font-mono text-emerald-300 font-semibold block">{statusText}</span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Mock / Fallback Used:</span>
                          <span className={`font-semibold block ${diag?.isFallback || diag?.isMock ? 'text-red-400' : 'text-slate-300'}`}>
                            {fallbackUsed}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-slate-900 border border-slate-800">
                          <span className="text-slate-500 block">Cached:</span>
                          <span className="font-mono text-slate-300 block">{cachedText}</span>
                        </div>
                      </div>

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
            <div
              key={agedChar.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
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

      {generationError && (
        <div className="p-4 bg-red-950/90 border border-red-700/80 rounded-2xl text-red-200 text-xs shadow-2xl space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-red-100 text-sm">
                  {generationError.toLowerCase().includes('insufficient balance') || generationError.includes('402')
                    ? 'DeepSeek Balance Depleted (HTTP 402)'
                    : 'AI Story Generation Paused'}
                </p>
                <p className="text-red-300/90 mt-1 leading-relaxed">
                  {generationError}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setGenerationError(null)}
              className="text-red-400 hover:text-red-200 p-1 text-base leading-none cursor-pointer"
              title="Dismiss error"
            >
              &times;
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-red-900/60">
            {/* 1-Click Switch to Built-in Gemini & Continue */}
            <button
              type="button"
              onClick={() => handleSwitchToGeminiAndContinue(playerInput || 'Continue the scene')}
              className="px-3.5 py-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs rounded-lg transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-slate-950" />
              Switch to Built-in Gemini &amp; Continue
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
              onClick={() => handleAdvanceStory(playerInput || 'Continue the scene')}
              className="px-3.5 py-1.5 bg-red-800 hover:bg-red-700 text-white rounded-lg text-xs font-semibold cursor-pointer shadow-sm transition-all ml-auto"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Main Visual Novel Presentation Viewport */}
      <div className="relative rounded-2xl overflow-hidden shadow-2xl border border-slate-800 bg-slate-950">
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

        {/* Top Narrative Panel (z-30, strictly narrative prose only; collapsed when empty) */}
        {effectiveNarration && (
          <div className="absolute top-3 sm:top-4 left-4 right-4 z-30 pointer-events-none">
            <div className="max-w-3xl mx-auto px-5 py-3 rounded-xl bg-slate-950/80 backdrop-blur-md border border-slate-700/60 text-slate-200 text-xs sm:text-[13px] leading-relaxed italic font-serif shadow-lg max-h-[28%] sm:max-h-[145px] md:max-h-[165px] overflow-y-auto novelcraft-dialogue-scroll pointer-events-auto whitespace-pre-line text-center">
              {effectiveNarration}
            </div>
          </div>
        )}

        {/* Fixed-Size, Scrollable Spoken Dialogue Window — or compact action/choice dock when narration-only */}
        <div
          onMouseDown={(e) => {
            pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
          }}
          onClick={handleDialogueBoxClick}
          className={`relative sm:absolute sm:bottom-4 sm:left-4 sm:right-4 z-50 cursor-pointer ${
            hasSpokenDialogue
              ? 'h-[220px] sm:h-[200px] md:h-[220px] lg:h-[245px] xl:h-[260px] sm:max-h-[42vh]'
              : 'h-auto max-h-[175px]'
          }`}
        >
          <div className="max-w-4xl mx-auto h-full px-4 py-3.5 sm:px-5 sm:py-4 rounded-none sm:rounded-2xl bg-slate-950/92 backdrop-blur-md border-t sm:border border-slate-700/80 shadow-2xl flex flex-col gap-2.5 overflow-hidden">
            {hasSpokenDialogue && (
              <>
                {/* Fixed Speaker Nameplate, TTS Play/Stop Control & Beat State Header */}
                <div className="shrink-0 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {effectiveSpeaker && (
                      <div
                        className={`px-3 py-1 rounded-md border font-serif font-bold text-xs uppercase tracking-wider shadow-sm whitespace-nowrap shrink-0 ${getSpeakerBadgeStyle(
                          effectiveSpeaker
                        )}`}
                      >
                        {effectiveSpeaker}
                      </div>
                    )}
                    {spokenTtsPreview.length > 0 && (() => {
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
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors shrink-0 cursor-pointer ${
                            isPlayingAudio
                              ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 hover:bg-amber-500/30'
                              : isLoadingAudio
                              ? 'bg-slate-800/90 border-amber-500/50 text-amber-300'
                              : 'bg-slate-900/90 border-slate-700/90 text-slate-300 hover:text-amber-200 hover:border-amber-500/50'
                          }`}
                        >
                          {isLoadingAudio ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                          ) : isPlayingAudio ? (
                            <Square className="w-3 h-3 fill-current text-amber-300" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          <span>
                            {isLoadingAudio ? 'Loading' : isPlayingAudio ? 'Stop' : 'Play'}
                          </span>
                        </button>
                      );
                    })()}
                    {currentTurn.segments && currentTurn.segments.length > 1 && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 text-[10px] font-mono text-amber-300/90 border border-slate-700 whitespace-nowrap shrink-0">
                        Beat {currentSegmentIndex + 1} of {currentTurn.segments.length}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {scrollMeta.canScroll && !scrollMeta.isAtBottom && (
                      <span className="text-[10px] font-medium text-amber-300/85 inline-flex items-center gap-0.5 whitespace-nowrap">
                        Scroll
                        <ChevronDown className="w-3 h-3" />
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400 whitespace-nowrap">
                      {isTyping
                        ? 'Click to skip...'
                        : !isLastSegment
                        ? 'Click to advance beat ▶'
                        : 'Click to advance scene'}
                    </span>
                  </div>
                </div>

                {/* Internally Scrollable Spoken Dialogue Text Area */}
                <div className="relative flex-1 min-h-0 flex flex-col">
                  <div
                    ref={dialogueScrollRef}
                    onScroll={() => {
                      lastScrollTimeRef.current = Date.now();
                      updateScrollMeta();
                    }}
                    onWheel={(e) => {
                      lastScrollTimeRef.current = Date.now();
                      if (scrollMeta.canScroll) {
                        e.stopPropagation();
                      }
                    }}
                    className="flex-1 min-h-0 overflow-y-auto pr-2 novelcraft-dialogue-scroll select-text cursor-auto"
                  >
                    <p className="text-sm sm:text-base lg:text-[17px] text-slate-100 font-sans leading-relaxed whitespace-pre-line break-words pb-1">
                      {displayedText}
                      {isTyping && (
                        <span className="inline-block w-1.5 h-4 bg-amber-400 ml-1 align-middle animate-pulse" />
                      )}
                    </p>
                  </div>
                  {scrollMeta.canScroll && !scrollMeta.isAtBottom && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-0 right-2 h-6 bg-gradient-to-t from-slate-950/95 via-slate-950/60 to-transparent"
                    />
                  )}
                </div>
              </>
            )}

            {!hasSpokenDialogue && currentTurn.segments && currentTurn.segments.length > 1 && (
              <div className="shrink-0 flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded-md bg-slate-800 text-[10px] font-mono text-amber-300/90 border border-slate-700 whitespace-nowrap">
                  Beat {currentSegmentIndex + 1} of {currentTurn.segments.length}
                </span>
                <span className="text-[10px] text-slate-400 whitespace-nowrap">
                  {!isLastSegment ? 'Click to advance beat ▶' : 'Scene narration'}
                </span>
              </div>
            )}

            {/* Pinned Controls Footer (Beat Dots, Choices, Continue, AI Spinner) */}
            {((currentTurn.segments && currentTurn.segments.length > 1) ||
              (isLastSegment && !isGenerating) ||
              isGenerating) && (
              <div className="shrink-0 flex flex-col gap-2">
                {/* Segment pagination indicators if multiple beats */}
                {currentTurn.segments && currentTurn.segments.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    {currentTurn.segments.map((seg, idx) => (
                      <button
                        key={seg.id || idx}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCurrentSegmentIndex(idx);
                          setDisplayedText(seg.text || '');
                          setIsTyping(false);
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
                {isLastSegment && currentTurn.choices && currentTurn.choices.length > 0 && !isGenerating && (
                  <div className={`${hasSpokenDialogue ? 'pt-2 border-t border-slate-800/80' : ''} flex flex-wrap gap-2 max-h-[68px] overflow-y-auto novelcraft-dialogue-scroll pr-1`}>
                    {currentTurn.choices.map((choice) => (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAdvanceStory(choice.promptHint || choice.text);
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-slate-900/90 hover:bg-amber-500/15 border border-slate-700 hover:border-amber-400/60 text-xs font-medium text-slate-200 hover:text-amber-300 transition-all flex items-center gap-2 cursor-pointer shadow-sm text-left"
                      >
                        <ChevronRight className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>{choice.text}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Continue button when no explicit choices exist */}
                {isLastSegment && (!currentTurn.choices || currentTurn.choices.length === 0) && !isGenerating && (
                  <div className={`${hasSpokenDialogue ? 'pt-2 border-t border-slate-800/80' : ''} flex items-center justify-between gap-2 text-xs text-slate-400`}>
                    <span className="italic text-[11px] text-slate-400 truncate">
                      {!isLastSegment
                        ? 'Click to continue to next beat.'
                        : 'Novel roleplay flowing — enter your action below or click to advance scene.'}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAdvanceStory('Continue the scene naturally, developing the interaction and atmosphere.');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3 text-amber-400" />
                      Continue Scene
                    </button>
                  </div>
                )}

                {/* AI Generation Spinner */}
                {isGenerating && (
                  <div className={`${hasSpokenDialogue ? 'pt-2 border-t border-slate-800' : ''} flex items-center gap-2 text-xs text-amber-300`}>
                    <Sparkles className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                    <span className="truncate">
                      Advancing story scene with rich roleplay dialogue and canon continuity...
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Custom Player Action Input Bar */}
      <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="flex-1 relative">
          <input
            type="text"
            value={playerInput}
            onChange={(e) => setPlayerInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && playerInput.trim() && !isGenerating) {
                handleAdvanceStory(playerInput.trim());
              }
            }}
            placeholder="Type your own action or dialogue line (e.g., 'I pull up a chair and sit quietly with him')..."
            className="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
        </div>
        <button
          onClick={() => {
            if (playerInput.trim() && !isGenerating) {
              handleAdvanceStory(playerInput.trim());
            }
          }}
          disabled={!playerInput.trim() || isGenerating}
          className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
          Take Action
        </button>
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
