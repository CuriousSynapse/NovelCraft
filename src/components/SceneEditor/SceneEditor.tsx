import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  CharacterStagingConfig,
  SceneConfig,
  SceneCharacterPlacement,
  LightingMood,
} from '../../types/vn';
import { resolveCharacterSpriteForStage } from '../../services/characterAgeService';
import {
  deleteSceneForBook,
  persistSceneForBook,
  resolveInitialSceneForBook,
  resolveSceneStorageTarget,
} from '../../services/scenePersistenceService';
import {
  formatBackgroundDisplayTitle,
  organizeBackgroundLibrary,
} from '../../services/backgroundOrganizationService';
import { CategorizedBackgroundSelector } from '../StoryEngine/CategorizedBackgroundSelector';
import {
  clearAllSceneOverrides,
  getCanonicalStagingKey,
  getCharacterGlobalDefaultStaging,
  persistGlobalCharacterStagingDefault,
  persistSceneCharacterOverride,
  resetGlobalCharacterStagingDefault,
  resolveCharacterStaging,
  revertSceneCharacterToDefault,
  stagingConfigToPlacement,
} from '../../services/characterStagingService';
import {
  clampStageCoordinate,
  clampStageScale,
  DEFAULT_CHARACTER_SCALE,
  DEFAULT_CHARACTER_X,
  DEFAULT_CHARACTER_Y,
  STAGE_COORD_MAX,
  STAGE_COORD_MIN,
} from '../../services/stagePositioning';
import { StageRenderer } from '../Stage/StageRenderer';
import { StageDialogueBox, StageDialogueChoicesArea } from '../Stage/StageDialogueBox';
import { StageNarrationOverlay } from '../Stage/StageNarrationOverlay';
import {
  Save,
  Plus,
  Trash2,
  Grid,
  MessageSquare,
  BookOpen,
  Play,
  Check,
  Move,
  ArrowUp,
  ArrowDown,
  FlipHorizontal2,
  RotateCcw,
  Globe,
  Sliders,
  ChevronDown,
  ChevronRight,
  Undo2,
} from 'lucide-react';

interface SceneEditorProps {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  savedScenes: SceneConfig[];
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  onRefreshScenes: () => Promise<void>;
  onSceneSaved?: (savedScene: SceneConfig, updatedBook?: BookRecord | null) => void;
  onSceneDeleted?: (deletedId: string, updatedBook?: BookRecord | null) => void;
  onBookUpdated?: (updatedBook: BookRecord) => void;
  onCharacterUpdated?: (updatedCharacter: CharacterAsset) => void;
  onPlayScene?: (scene: SceneConfig) => void;
  initialScene?: SceneConfig | null;
}

type EditorMode = 'global' | 'scene';

const buildFallbackDraftScene = (
  backgrounds: BackgroundAsset[],
  characters: CharacterAsset[],
  activeBook?: BookRecord | null
): SceneConfig => {
  const starterChar = characters[0];
  const initialChars: SceneCharacterPlacement[] = [];
  if (starterChar) {
    const def = getCharacterGlobalDefaultStaging(
      starterChar.id,
      starterChar.name,
      characters,
      activeBook
    );
    initialChars.push(
      stagingConfigToPlacement(
        { characterId: starterChar.id, characterName: starterChar.name, isSpeaking: true },
        def
      )
    );
  }

  return {
    id: `scene_${Date.now()}`,
    name: 'New Custom Scene',
    bookId: activeBook?.id,
    backgroundId: backgrounds[0]?.id || '',
    characters: initialChars,
    characterOverrides: {},
    lighting: 'day',
    dialogue: {
      speaker: 'Narrator',
      text: 'Enter a dialogue sample to preview the in-game dialogue box over this scene.',
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
};

export const SceneEditor: React.FC<SceneEditorProps> = ({
  backgrounds,
  characters,
  savedScenes,
  activeBook,
  allBooks,
  onRefreshScenes,
  onSceneSaved,
  onSceneDeleted,
  onBookUpdated,
  onCharacterUpdated,
  onPlayScene,
  initialScene,
}) => {
  const [editorMode, setEditorMode] = useState<EditorMode>('global');
  const [showAdvancedId, setShowAdvancedId] = useState(false);

  const initialResolved = useMemo(
    () =>
      resolveInitialSceneForBook(savedScenes, initialScene, activeBook) ||
      buildFallbackDraftScene(backgrounds, characters, activeBook),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // Global mode preview backdrop & staged preview roster
  const [previewBgId, setPreviewBgId] = useState<string>(
    initialResolved.backgroundId || backgrounds[0]?.id || ''
  );
  const [globalRosterIds, setGlobalRosterIds] = useState<string[]>(() => {
    const fromScene = (initialResolved.characters || []).map((c) => c.characterId);
    if (fromScene.length > 0) return fromScene;
    if (characters[0]) return [characters[0].id];
    return [];
  });
  const [globalStageOverridesDraft, setGlobalStageOverridesDraft] = useState<
    Record<string, CharacterStagingConfig>
  >({});

  // Scene-specific mode state
  const [sceneId, setSceneId] = useState(initialResolved.id);
  const [sceneName, setSceneName] = useState(initialResolved.name);
  const [sceneBookId, setSceneBookId] = useState<string | undefined>(
    initialResolved.bookId ?? activeBook?.id
  );
  const [sourceSceneId, setSourceSceneId] = useState<string | undefined>(
    initialResolved.sourceSceneId
  );
  const [sceneCreatedAt, setSceneCreatedAt] = useState<number>(
    initialResolved.createdAt || Date.now()
  );
  const [selectedBgId, setSelectedBgId] = useState(initialResolved.backgroundId || '');
  const [stagedCharacters, setStagedCharacters] = useState<SceneCharacterPlacement[]>(
    initialResolved.characters || []
  );
  const [sceneOverrides, setSceneOverrides] = useState<
    Record<string, Partial<CharacterStagingConfig>>
  >(initialResolved.characterOverrides || {});
  const [lighting, setLighting] = useState<LightingMood>(initialResolved.lighting || 'day');
  const [dialogueSpeaker, setDialogueSpeaker] = useState(
    initialResolved.dialogue?.speaker || 'Narrator'
  );
  const [dialogueText, setDialogueText] = useState(initialResolved.dialogue?.text || '');

  const [selectedCharIndex, setSelectedCharIndex] = useState<number | null>(
    (globalRosterIds.length > 0 || (initialResolved.characters || []).length > 0) ? 0 : null
  );
  const [expandedFineTuneIndex, setExpandedFineTuneIndex] = useState<number | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [showDialogueBox, setShowDialogueBox] = useState(true);
  const [showNarrationPreview, setShowNarrationPreview] = useState(false);
  const [narrationSampleText, setNarrationSampleText] = useState(
    'The afternoon light filtered softly through the high arched windows, casting long amber shadows across the stone floor.'
  );
  const [showPreviewChoices, setShowPreviewChoices] = useState(true);
  const [isSaved, setIsSaved] = useState(true);
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Refs for debounced saving & flush-on-leave
  const activeBookRef = useRef<BookRecord | null | undefined>(activeBook);
  activeBookRef.current = activeBook;
  const charactersRef = useRef<CharacterAsset[]>(characters);
  charactersRef.current = characters;
  const onSceneSavedRef = useRef(onSceneSaved);
  onSceneSavedRef.current = onSceneSaved;
  const onBookUpdatedRef = useRef(onBookUpdated);
  onBookUpdatedRef.current = onBookUpdated;
  const onCharacterUpdatedRef = useRef(onCharacterUpdated);
  onCharacterUpdatedRef.current = onCharacterUpdated;

  const sceneSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const globalSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingGlobalPatchesRef = useRef<Record<string, Partial<CharacterStagingConfig>>>({});
  const hasDirtySceneRef = useRef(false);
  const loadedContextKeyRef = useRef<string>(
    `${activeBook?.id || 'global'}::${initialResolved.id}`
  );

  const buildCurrentSceneConfig = useCallback((): SceneConfig => {
    return {
      id: sceneId,
      name: sceneName,
      bookId: sceneBookId ?? activeBookRef.current?.id,
      sourceSceneId,
      backgroundId: selectedBgId,
      characters: stagedCharacters.map((c) => ({ ...c })),
      characterOverrides: Object.fromEntries(
        Object.entries(sceneOverrides).map(([k, v]) => [k, { ...v }])
      ),
      lighting,
      dialogue: {
        speaker: dialogueSpeaker,
        text: dialogueText,
      },
      createdAt: sceneCreatedAt,
      updatedAt: Date.now(),
    };
  }, [
    sceneId,
    sceneName,
    sceneBookId,
    sourceSceneId,
    selectedBgId,
    stagedCharacters,
    sceneOverrides,
    lighting,
    dialogueSpeaker,
    dialogueText,
    sceneCreatedAt,
  ]);

  const draftSceneRef = useRef<SceneConfig>(buildCurrentSceneConfig());
  draftSceneRef.current = buildCurrentSceneConfig();

  const applySceneToState = useCallback(
    (scene: SceneConfig, bookForScene?: BookRecord | null) => {
      setSceneId(scene.id);
      setSceneName(scene.name);
      setSceneBookId(scene.bookId ?? bookForScene?.id);
      setSourceSceneId(scene.sourceSceneId);
      setSceneCreatedAt(scene.createdAt || Date.now());
      setSelectedBgId(scene.backgroundId);
      setStagedCharacters((scene.characters || []).map((c) => ({ ...c })));
      setSceneOverrides(
        scene.characterOverrides
          ? Object.fromEntries(
              Object.entries(scene.characterOverrides).map(([k, v]) => [k, { ...v }])
            )
          : {}
      );
      setLighting(scene.lighting || 'day');
      setDialogueSpeaker(scene.dialogue?.speaker || 'Narrator');
      setDialogueText(scene.dialogue?.text || '');
      setSelectedCharIndex((scene.characters || []).length > 0 ? 0 : null);
      hasDirtySceneRef.current = false;
      setIsSaved(true);
    },
    []
  );

  // Flush pending global default edits immediately
  const flushGlobalDefaultSaves = useCallback(async () => {
    if (globalSaveTimerRef.current) {
      clearTimeout(globalSaveTimerRef.current);
      globalSaveTimerRef.current = null;
    }

    const entries = Object.entries(pendingGlobalPatchesRef.current);
    if (entries.length === 0) return;

    pendingGlobalPatchesRef.current = {};
    setIsAutoSaving(true);

    try {
      let currentBook = activeBookRef.current;
      let currentChars = charactersRef.current;

      for (const [charId, patch] of entries) {
        const res = await persistGlobalCharacterStagingDefault(
          charId,
          patch,
          currentBook,
          currentChars
        );
        if (res.updatedBook) {
          currentBook = res.updatedBook;
          activeBookRef.current = res.updatedBook;
          onBookUpdatedRef.current?.(res.updatedBook);
        }
        if (res.updatedCharacter) {
          currentChars = currentChars.map((c) =>
            c.id === res.updatedCharacter!.id ? res.updatedCharacter! : c
          );
          charactersRef.current = currentChars;
          onCharacterUpdatedRef.current?.(res.updatedCharacter);
        }
      }
      setIsSaved(true);
    } catch (err) {
      console.error('[NovelCraft] Failed to persist global character default:', err);
      setIsSaved(false);
    } finally {
      setIsAutoSaving(false);
    }
  }, []);

  const scheduleGlobalDefaultSave = useCallback(
    (charId: string, patch: Partial<CharacterStagingConfig>) => {
      const canonicalKey = getCanonicalStagingKey(charId, undefined, charactersRef.current);

      setGlobalStageOverridesDraft((prev) => {
        const baseConfig =
          prev[canonicalKey] ||
          getCharacterGlobalDefaultStaging(
            charId,
            undefined,
            charactersRef.current,
            activeBookRef.current
          );

        const nextLocal: CharacterStagingConfig = {
          ...baseConfig,
          ...patch,
          updatedAt: Date.now(),
        };

        return {
          ...prev,
          [canonicalKey]: nextLocal,
        };
      });

      pendingGlobalPatchesRef.current[charId] = {
        ...(pendingGlobalPatchesRef.current[charId] || {}),
        ...patch,
      };
      setIsSaved(false);

      if (globalSaveTimerRef.current) {
        clearTimeout(globalSaveTimerRef.current);
      }
      globalSaveTimerRef.current = setTimeout(() => {
        globalSaveTimerRef.current = null;
        void flushGlobalDefaultSaves();
      }, 180);
    },
    [flushGlobalDefaultSaves]
  );

  // Flush pending scene override save
  const flushPendingSceneSave = useCallback(
    async (explicitDraft?: SceneConfig): Promise<SceneConfig | null> => {
      if (sceneSaveTimerRef.current) {
        clearTimeout(sceneSaveTimerRef.current);
        sceneSaveTimerRef.current = null;
      }

      const draft = explicitDraft || draftSceneRef.current;
      if (!explicitDraft && !hasDirtySceneRef.current) {
        return null;
      }

      hasDirtySceneRef.current = false;
      const bookCtx = activeBookRef.current;
      const { targetScene } = resolveSceneStorageTarget(draft, bookCtx);
      const optimisticSaved: SceneConfig = {
        ...targetScene,
        name: targetScene.name.trim() || 'Untitled Scene',
        createdAt: targetScene.createdAt || Date.now(),
        updatedAt: Date.now(),
      };

      if (optimisticSaved.id !== draft.id) {
        loadedContextKeyRef.current = `${bookCtx?.id || 'global'}::${optimisticSaved.id}`;
        setSceneId(optimisticSaved.id);
        setSceneBookId(optimisticSaved.bookId);
        setSourceSceneId(optimisticSaved.sourceSceneId);
      }

      onSceneSavedRef.current?.(optimisticSaved, bookCtx || null);
      setIsAutoSaving(true);

      try {
        const { savedScene, updatedBook } = await persistSceneForBook(draft, bookCtx);
        onSceneSavedRef.current?.(savedScene, updatedBook);
        if (updatedBook) {
          activeBookRef.current = updatedBook;
        }
        setIsSaved(true);
        return savedScene;
      } catch (err) {
        console.error('[NovelCraft] Failed to auto-save scene overrides:', err);
        hasDirtySceneRef.current = true;
        setIsSaved(false);
        return null;
      } finally {
        setIsAutoSaving(false);
      }
    },
    []
  );

  const scheduleSceneAutoSave = useCallback(
    (nextDraft: SceneConfig) => {
      draftSceneRef.current = nextDraft;
      hasDirtySceneRef.current = true;
      setIsSaved(false);

      if (sceneSaveTimerRef.current) {
        clearTimeout(sceneSaveTimerRef.current);
      }
      sceneSaveTimerRef.current = setTimeout(() => {
        sceneSaveTimerRef.current = null;
        void flushPendingSceneSave(draftSceneRef.current);
      }, 180);
    },
    [flushPendingSceneSave]
  );

  // Sync context when activeBook or external initialScene changes
  useEffect(() => {
    const resolved = resolveInitialSceneForBook(savedScenes, initialScene, activeBook);
    const targetKey = `${activeBook?.id || 'global'}::${resolved?.id || 'none'}`;

    if (
      resolved &&
      loadedContextKeyRef.current !== targetKey &&
      resolved.id !== draftSceneRef.current.id &&
      resolved.sourceSceneId !== draftSceneRef.current.id
    ) {
      if (hasDirtySceneRef.current) {
        void flushPendingSceneSave(draftSceneRef.current);
      }
      loadedContextKeyRef.current = targetKey;
      applySceneToState(resolved, activeBook);
      setPreviewBgId((prev) => prev || resolved.backgroundId || backgrounds[0]?.id || '');
      if (resolved.characters?.length) {
        setGlobalRosterIds(resolved.characters.map((c) => c.characterId));
      }
    } else if (!resolved && activeBook?.id && loadedContextKeyRef.current.split('::')[0] !== activeBook.id) {
      if (hasDirtySceneRef.current) {
        void flushPendingSceneSave(draftSceneRef.current);
      }
      const fresh = buildFallbackDraftScene(backgrounds, characters, activeBook);
      loadedContextKeyRef.current = `${activeBook.id}::${fresh.id}`;
      applySceneToState(fresh, activeBook);
    }
  }, [activeBook, initialScene, savedScenes, backgrounds, characters, applySceneToState, flushPendingSceneSave]);

  // Clear local global staging draft cache once activeBook syncs from storage
  useEffect(() => {
    if (Object.keys(pendingGlobalPatchesRef.current).length === 0) {
      setGlobalStageOverridesDraft({});
    }
  }, [activeBook?.characterStagingDefaults]);

  // Flush pending auto-saves on unmount / hide / reload
  useEffect(() => {
    const flushAll = () => {
      void flushGlobalDefaultSaves();
      if (hasDirtySceneRef.current) {
        void flushPendingSceneSave(draftSceneRef.current);
      }
    };
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        flushAll();
      }
    };

    window.addEventListener('beforeunload', flushAll);
    window.addEventListener('pagehide', flushAll);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('beforeunload', flushAll);
      window.removeEventListener('pagehide', flushAll);
      document.removeEventListener('visibilitychange', handleVisibility);
      flushAll();
    };
  }, [flushGlobalDefaultSaves, flushPendingSceneSave]);

  // Clear stale background IDs if a background asset is deleted
  useEffect(() => {
    if (selectedBgId && !backgrounds.some((b) => b.id === selectedBgId)) {
      setSelectedBgId('');
      scheduleSceneAutoSave({ ...draftSceneRef.current, backgroundId: '' });
    }
    if (previewBgId && !backgrounds.some((b) => b.id === previewBgId)) {
      setPreviewBgId(backgrounds[0]?.id || '');
    }
  }, [backgrounds, selectedBgId, previewBgId, scheduleSceneAutoSave]);

  // Resolved stage placements for GLOBAL MODE (driven strictly by Global Defaults)
  const resolvedGlobalPlacements: SceneCharacterPlacement[] = useMemo(() => {
    return globalRosterIds.map((charId, idx) => {
      const charDef = characters.find((c) => c.id === charId);
      const canonicalKey = getCanonicalStagingKey(charId, charDef?.name, characters);
      const localDraft = globalStageOverridesDraft[canonicalKey];
      const baseGlobal =
        localDraft ||
        getCharacterGlobalDefaultStaging(charId, charDef?.name, characters, activeBook);

      return stagingConfigToPlacement(
        {
          characterId: charId,
          characterName: charDef?.name,
          isSpeaking: idx === (selectedCharIndex ?? 0),
        },
        baseGlobal
      );
    });
  }, [globalRosterIds, characters, activeBook, globalStageOverridesDraft, selectedCharIndex]);

  // Resolved stage placements for SCENE OVERRIDE MODE (Global Default -> Sparse Override)
  const resolvedSceneEntries = useMemo(() => {
    const sceneCtx: SceneConfig = {
      id: sceneId,
      name: sceneName,
      bookId: sceneBookId ?? activeBook?.id,
      sourceSceneId,
      backgroundId: selectedBgId,
      characters: stagedCharacters,
      characterOverrides: sceneOverrides,
      lighting,
      createdAt: sceneCreatedAt,
      updatedAt: Date.now(),
    };

    return stagedCharacters.map((placement) => {
      const resolution = resolveCharacterStaging({
        characterId: placement.characterId,
        characterName: placement.characterName,
        authoritativeScene: sceneCtx,
        allCharacters: characters,
        activeBook,
      });

      const resolvedPlacement = stagingConfigToPlacement(
        {
          ...placement,
        },
        resolution.config
      );
      if (placement.expression && !resolution.overriddenFields.includes('expression')) {
        resolvedPlacement.expression = resolution.config.expression || placement.expression;
      }

      return {
        rawPlacement: placement,
        resolvedPlacement,
        hasSceneOverride: resolution.hasSceneOverride,
        overriddenFields: resolution.overriddenFields,
      };
    });
  }, [
    sceneId,
    sceneName,
    sceneBookId,
    sourceSceneId,
    selectedBgId,
    stagedCharacters,
    sceneOverrides,
    lighting,
    sceneCreatedAt,
    characters,
    activeBook,
  ]);

  const resolvedScenePlacements = useMemo(
    () => resolvedSceneEntries.map((entry) => entry.resolvedPlacement),
    [resolvedSceneEntries]
  );

  const stagePlacementsForViewport =
    editorMode === 'global' ? resolvedGlobalPlacements : resolvedScenePlacements;

  const activeViewportBg = useMemo(() => {
    const bgId = editorMode === 'global' ? previewBgId : selectedBgId;
    return bgId ? backgrounds.find((b) => b.id === bgId) || null : null;
  }, [editorMode, previewBgId, selectedBgId, backgrounds]);

  // Handle direct canvas / card edits depending on mode
  const handleUpdateViewportPlacement = useCallback(
    (index: number, updates: Partial<SceneCharacterPlacement>) => {
      if (editorMode === 'global') {
        const targetId = globalRosterIds[index];
        if (!targetId) return;

        const patch: Partial<CharacterStagingConfig> = {};
        if (typeof updates.x === 'number') patch.x = updates.x;
        if (typeof updates.y === 'number') patch.y = updates.y;
        if (typeof updates.scale === 'number') patch.scale = updates.scale;
        if (typeof updates.flipped === 'boolean') patch.flipped = updates.flipped;
        if (typeof updates.expression === 'string') patch.expression = updates.expression;
        if ('outfitId' in updates) patch.outfitId = updates.outfitId;

        if (Object.keys(patch).length > 0) {
          scheduleGlobalDefaultSave(targetId, patch);
        }
        return;
      }

      // Scene-Specific Override Mode: ONLY write explicit sparse overrides, never touching Global Defaults!
      const currentChars = draftSceneRef.current.characters || [];
      const target = currentChars[index];
      if (!target) return;

      const canonicalKey = getCanonicalStagingKey(
        target.characterId,
        target.characterName,
        charactersRef.current
      );

      const sparsePatch: Partial<CharacterStagingConfig> = {};
      if (typeof updates.x === 'number') sparsePatch.x = clampStageCoordinate(updates.x);
      if (typeof updates.y === 'number') sparsePatch.y = clampStageCoordinate(updates.y);
      if (typeof updates.scale === 'number') sparsePatch.scale = clampStageScale(updates.scale);
      if (typeof updates.flipped === 'boolean') sparsePatch.flipped = updates.flipped;
      if (typeof updates.expression === 'string') sparsePatch.expression = updates.expression;
      if ('outfitId' in updates) sparsePatch.outfitId = updates.outfitId;

      const currentOverrides = draftSceneRef.current.characterOverrides || sceneOverrides;
      let nextOverrides = currentOverrides;
      if (Object.keys(sparsePatch).length > 0) {
        const nextSparseForChar: Partial<CharacterStagingConfig> = {
          ...(currentOverrides[canonicalKey] || {}),
          ...sparsePatch,
        };
        if ('outfitId' in sparsePatch && !sparsePatch.outfitId) {
          delete nextSparseForChar.outfitId;
        }
        nextOverrides = {
          ...currentOverrides,
          [canonicalKey]: nextSparseForChar,
        };
        setSceneOverrides(nextOverrides);
      }

      const nextChars = currentChars.map((item, i) =>
        i === index ? { ...item, ...updates } : item
      );
      setStagedCharacters(nextChars);

      scheduleSceneAutoSave({
        ...draftSceneRef.current,
        characters: nextChars.map((c) => ({ ...c })),
        characterOverrides: nextOverrides,
      });
    },
    [editorMode, globalRosterIds, sceneOverrides, scheduleGlobalDefaultSave, scheduleSceneAutoSave]
  );

  // Add character in active mode
  const handleAddCharacter = (charId: string) => {
    const charDef = characters.find((c) => c.id === charId);
    if (!charDef) return;

    if (editorMode === 'global') {
      if (globalRosterIds.includes(charId)) {
        setSelectedCharIndex(globalRosterIds.indexOf(charId));
        return;
      }
      const nextRoster = [...globalRosterIds, charId];
      setGlobalRosterIds(nextRoster);
      setSelectedCharIndex(nextRoster.length - 1);
      return;
    }

    const globalDef = getCharacterGlobalDefaultStaging(
      charDef.id,
      charDef.name,
      characters,
      activeBook
    );
    const newPlacement = stagingConfigToPlacement(
      {
        characterId: charId,
        characterName: charDef.name,
        isSpeaking: false,
      },
      globalDef
    );
    const nextChars = [...stagedCharacters, newPlacement];
    setStagedCharacters(nextChars);
    setSelectedCharIndex(stagedCharacters.length);
    scheduleSceneAutoSave({
      ...draftSceneRef.current,
      characters: nextChars.map((c) => ({ ...c })),
    });
  };

  const handleRemoveCharacter = (index: number) => {
    if (editorMode === 'global') {
      const updated = globalRosterIds.filter((_, i) => i !== index);
      setGlobalRosterIds(updated);
      if (selectedCharIndex === index) {
        setSelectedCharIndex(updated.length > 0 ? 0 : null);
      } else if (selectedCharIndex !== null && selectedCharIndex > index) {
        setSelectedCharIndex(selectedCharIndex - 1);
      }
      return;
    }

    const removed = stagedCharacters[index];
    const updated = stagedCharacters.filter((_, i) => i !== index);
    let nextOverrides = { ...sceneOverrides };
    if (removed) {
      const key = getCanonicalStagingKey(removed.characterId, removed.characterName, characters);
      delete nextOverrides[key];
      setSceneOverrides(nextOverrides);
    }

    setStagedCharacters(updated);
    if (selectedCharIndex === index) {
      setSelectedCharIndex(updated.length > 0 ? 0 : null);
    } else if (selectedCharIndex !== null && selectedCharIndex > index) {
      setSelectedCharIndex(selectedCharIndex - 1);
    }
    scheduleSceneAutoSave({
      ...draftSceneRef.current,
      characters: updated.map((c) => ({ ...c })),
      characterOverrides: nextOverrides,
    });
  };

  const handleMoveLayer = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (editorMode === 'global') {
      const nextRoster = [...globalRosterIds];
      if (targetIndex < 0 || targetIndex >= nextRoster.length) return;
      const [moved] = nextRoster.splice(index, 1);
      nextRoster.splice(targetIndex, 0, moved);
      setGlobalRosterIds(nextRoster);
      setSelectedCharIndex(targetIndex);
      return;
    }

    const currentChars = [...stagedCharacters];
    if (targetIndex < 0 || targetIndex >= currentChars.length) return;
    const [moved] = currentChars.splice(index, 1);
    currentChars.splice(targetIndex, 0, moved);
    setStagedCharacters(currentChars);
    setSelectedCharIndex(targetIndex);
    scheduleSceneAutoSave({
      ...draftSceneRef.current,
      characters: currentChars.map((c) => ({ ...c })),
    });
  };

  const handleRevertSelectedCharacterToGlobalDefault = async (index: number) => {
    const target = stagedCharacters[index];
    if (!target) return;

    if (editorMode === 'global') {
      const res = await resetGlobalCharacterStagingDefault(
        target.characterId,
        activeBookRef.current,
        charactersRef.current
      );
      const canonicalKey = getCanonicalStagingKey(target.characterId, target.characterName, characters);
      setGlobalStageOverridesDraft((prev) => {
        const next = { ...prev };
        delete next[canonicalKey];
        return next;
      });
      if (res.updatedBook) {
        activeBookRef.current = res.updatedBook;
        onBookUpdatedRef.current?.(res.updatedBook);
      }
      if (res.updatedCharacter) {
        onCharacterUpdatedRef.current?.(res.updatedCharacter);
      }
      setStatusMessage('Reset character global default to right-side baseline (78%, 61%, 100%).');
      setTimeout(() => setStatusMessage(null), 2500);
      return;
    }

    const { savedScene, updatedBook } = await revertSceneCharacterToDefault(
      draftSceneRef.current,
      target.characterId,
      activeBookRef.current,
      charactersRef.current
    );
    applySceneToState(savedScene, updatedBook);
    setSelectedCharIndex(index);
    onSceneSavedRef.current?.(savedScene, updatedBook);
    setStatusMessage('Reverted character in this scene to their Global Default.');
    setTimeout(() => setStatusMessage(null), 2500);
  };

  const handleResetGlobalAtIndex = async (index: number) => {
    const charId = globalRosterIds[index];
    if (!charId) return;
    const res = await resetGlobalCharacterStagingDefault(
      charId,
      activeBookRef.current,
      charactersRef.current
    );
    const canonicalKey = getCanonicalStagingKey(charId, undefined, characters);
    setGlobalStageOverridesDraft((prev) => {
      const next = { ...prev };
      delete next[canonicalKey];
      return next;
    });
    if (res.updatedBook) {
      activeBookRef.current = res.updatedBook;
      onBookUpdatedRef.current?.(res.updatedBook);
    }
    if (res.updatedCharacter) {
      onCharacterUpdatedRef.current?.(res.updatedCharacter);
    }
    setIsSaved(true);
    setStatusMessage('Reset character Global Default to right-side baseline (78%, 61%, 100%).');
    setTimeout(() => setStatusMessage(null), 2500);
  };

  const handleClearAllOverridesForCurrentScene = async () => {
    const { savedScene, updatedBook } = await clearAllSceneOverrides(
      draftSceneRef.current,
      activeBookRef.current,
      charactersRef.current
    );
    applySceneToState(savedScene, updatedBook);
    onSceneSavedRef.current?.(savedScene, updatedBook);
    setStatusMessage(`Removed all scene-specific overrides for "${savedScene.name}".`);
    setTimeout(() => setStatusMessage(null), 2800);
  };

  const handleLoadSavedScene = async (scene: SceneConfig) => {
    if (hasDirtySceneRef.current) {
      await flushPendingSceneSave(draftSceneRef.current);
    }
    loadedContextKeyRef.current = `${activeBookRef.current?.id || 'global'}::${scene.id}`;
    applySceneToState(scene, activeBookRef.current);
    setStatusMessage(`Loaded scene "${scene.name}".`);
    setTimeout(() => setStatusMessage(null), 2500);
  };

  const handleDeleteSavedScene = async (id: string) => {
    const updatedBook = await deleteSceneForBook(id, activeBookRef.current);
    onSceneDeleted?.(id, updatedBook);
    await onRefreshScenes();
    if (sceneId === id) {
      const remaining = savedScenes.filter((s) => s.id !== id);
      if (remaining.length > 0) {
        loadedContextKeyRef.current = `${activeBookRef.current?.id || 'global'}::${remaining[0].id}`;
        applySceneToState(remaining[0], updatedBook || activeBookRef.current);
      } else {
        const fresh = buildFallbackDraftScene(
          backgrounds,
          characters,
          updatedBook || activeBookRef.current
        );
        loadedContextKeyRef.current = `${activeBookRef.current?.id || 'global'}::${fresh.id}`;
        applySceneToState(fresh, updatedBook || activeBookRef.current);
      }
    }
  };

  const handleExplicitSave = async () => {
    if (editorMode === 'global') {
      await flushGlobalDefaultSaves();
      setStatusMessage('Global character staging defaults saved across all non-overridden scenes.');
      setTimeout(() => setStatusMessage(null), 2800);
      return;
    }
    const saved = await flushPendingSceneSave(draftSceneRef.current);
    await onRefreshScenes();
    setStatusMessage(`Scene overrides for "${saved?.name || sceneName}" saved!`);
    setTimeout(() => setStatusMessage(null), 2800);
  };

  const totalSceneOverrideCount = Object.values(sceneOverrides || {}).filter(
    (ov) => ov && Object.keys(ov).length > 0
  ).length;

  const selectedViewportPlacement =
    selectedCharIndex !== null ? stagePlacementsForViewport[selectedCharIndex] : null;
  const selectedSceneEntry =
    editorMode === 'scene' && selectedCharIndex !== null
      ? resolvedSceneEntries[selectedCharIndex]
      : null;

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Mode Switcher Header: Clean Default Global Mode vs Optional Scene-Specific Overrides */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-xl bg-slate-900/75 border border-slate-800">
        <div className="flex items-center gap-2 p-1 rounded-xl bg-slate-950/80 border border-slate-800 self-start">
          <button
            type="button"
            onClick={async () => {
              if (hasDirtySceneRef.current) {
                await flushPendingSceneSave(draftSceneRef.current);
              }
              setEditorMode('global');
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
              editorMode === 'global'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            Global Character Defaults
          </button>
          <button
            type="button"
            onClick={async () => {
              await flushGlobalDefaultSaves();
              setEditorMode('scene');
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
              editorMode === 'scene'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Scene-Specific Overrides
            {totalSceneOverrideCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                  editorMode === 'scene'
                    ? 'bg-slate-950/20 text-slate-950'
                    : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                {totalSceneOverrideCount}
              </span>
            )}
          </button>
        </div>

        {/* View Toggles & Explicit Save / Play Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-800 rounded-lg p-1 border border-slate-700">
            {(['day', 'sunset', 'night', 'dungeon'] as LightingMood[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setLighting(mode);
                  if (editorMode === 'scene') {
                    scheduleSceneAutoSave({ ...draftSceneRef.current, lighting: mode });
                  }
                }}
                className={`px-2.5 py-1 text-[11px] font-medium rounded capitalize cursor-pointer transition-colors ${
                  lighting === mode
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowGrid(!showGrid)}
            className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer ${
              showGrid
                ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle Rule-of-Thirds Grid"
          >
            <Grid className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !showDialogueBox;
              setShowDialogueBox(next);
              if (next) setShowNarrationPreview(false);
            }}
            className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer ${
              showDialogueBox && !showNarrationPreview
                ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle Dialogue Box Layer Preview"
          >
            <MessageSquare className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !showNarrationPreview;
              setShowNarrationPreview(next);
              if (next) setShowDialogueBox(false);
            }}
            className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer ${
              showNarrationPreview
                ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle Narration Overlay Preview"
          >
            <BookOpen className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleExplicitSave}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            {isSaved ? <Check className="w-4 h-4 text-emerald-950" /> : <Save className="w-4 h-4" />}
            {isAutoSaving
              ? 'Saving...'
              : isSaved
              ? 'Auto-Saved'
              : editorMode === 'global'
              ? 'Save Global Defaults'
              : 'Save Override'}
          </button>

          {onPlayScene && (
            <button
              type="button"
              onClick={async () => {
                await flushGlobalDefaultSaves();
                if (editorMode === 'scene') {
                  const latestScene =
                    (await flushPendingSceneSave(draftSceneRef.current)) || draftSceneRef.current;
                  onPlayScene(latestScene);
                } else {
                  const previewScene: SceneConfig = {
                    ...draftSceneRef.current,
                    backgroundId: previewBgId || selectedBgId,
                  };
                  onPlayScene(previewScene);
                }
              }}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
            >
              <Play className="w-4 h-4 fill-white" />
              Play in Story Mode
            </button>
          )}
        </div>
      </div>

      {/* Mode-Specific Context Strip */}
      {editorMode === 'global' ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-900/60 border border-slate-800/90 text-xs">
          <div className="space-y-0.5">
            <p className="font-semibold text-slate-200 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              Editing Global Default Positions
            </p>
            <p className="text-[11px] text-slate-400">
              Changes made here automatically apply to every scene in this book unless a scene has its own override.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label className="text-[11px] text-slate-400 whitespace-nowrap">Preview Backdrop:</label>
            <select
              value={previewBgId}
              onChange={(e) => setPreviewBgId(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
            >
              <option value="">No Backdrop (Canvas Grid)</option>
              {organizeBackgroundLibrary(backgrounds, {
                activeBook,
                sortBy: 'location',
              }).categories.map((catGroup) => (
                <optgroup key={catGroup.category} label={catGroup.category}>
                  {catGroup.items.map((item) => (
                    <option key={item.asset.id} value={item.asset.id}>
                      {formatBackgroundDisplayTitle(item)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Select Scene to Override
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={sceneId}
                    onChange={(e) => {
                      const found = savedScenes.find((s) => s.id === e.target.value);
                      if (found) void handleLoadSavedScene(found);
                    }}
                    className="flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-medium"
                  >
                    {!savedScenes.some((s) => s.id === sceneId) && (
                      <option value={sceneId}>{sceneName || 'Unsaved Scene'}</option>
                    )}
                    {savedScenes.map((s) => {
                      const ovCount = Object.keys(s.characterOverrides || {}).length;
                      return (
                        <option key={s.id} value={s.id}>
                          {s.name} {ovCount > 0 ? `(${ovCount} override${ovCount > 1 ? 's' : ''})` : '(Using Global)'}
                        </option>
                      );
                    })}
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      if (hasDirtySceneRef.current) {
                        await flushPendingSceneSave(draftSceneRef.current);
                      }
                      const fresh = buildFallbackDraftScene(
                        backgrounds,
                        characters,
                        activeBookRef.current
                      );
                      loadedContextKeyRef.current = `${activeBookRef.current?.id || 'global'}::${fresh.id}`;
                      applySceneToState(fresh, activeBookRef.current);
                      scheduleSceneAutoSave(fresh);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-amber-300 flex items-center gap-1 cursor-pointer shrink-0"
                    title="Create a new scene override layout"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Scene
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Scene Name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={sceneName}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setSceneName(nextName);
                      scheduleSceneAutoSave({ ...draftSceneRef.current, name: nextName });
                    }}
                    placeholder="e.g. Great Hall Feast"
                    className="flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-semibold"
                  />
                  {savedScenes.some((s) => s.id === sceneId) && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteSavedScene(sceneId)}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-red-950/70 border border-slate-700 text-slate-400 hover:text-red-400 cursor-pointer"
                      title="Delete this saved scene"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {totalSceneOverrideCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearAllOverridesForCurrentScene()}
                  className="px-3 py-1.5 rounded-lg bg-red-950/40 hover:bg-red-950/70 border border-red-800/60 text-xs text-red-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Remove Scene Override
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAdvancedId(!showAdvancedId)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800/80 border border-slate-700 text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                {showAdvancedId ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                Advanced
              </button>
            </div>
          </div>

          {showAdvancedId && (
            <div className="pt-2 border-t border-slate-800/90 flex flex-col sm:flex-row sm:items-center gap-2">
              <label className="text-[11px] text-slate-400 whitespace-nowrap">
                Technical Scene ID:
              </label>
              <input
                type="text"
                value={sceneId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSceneId(nextId);
                  scheduleSceneAutoSave({ ...draftSceneRef.current, id: nextId });
                }}
                className="sm:max-w-xs w-full px-2.5 py-1 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 font-mono"
              />
            </div>
          )}
        </div>
      )}

      {statusMessage && (
        <div className="p-3 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs rounded-lg flex items-center justify-between">
          <span>{statusMessage}</span>
          <button onClick={() => setStatusMessage(null)} className="font-bold ml-2 cursor-pointer">
            &times;
          </button>
        </div>
      )}

      {/* Quick Transform Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-slate-900/70 border border-slate-800/90 text-xs">
        <div className="flex items-center gap-2 text-slate-300">
          <Move className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            Drag sprite to move X/Y independently · Drag corner handles to resize scale cleanly
          </span>
        </div>

        {selectedCharIndex !== null && selectedViewportPlacement ? (
          (() => {
            const selDef = characters.find((c) => c.id === selectedViewportPlacement.characterId);
            const xVal = selectedViewportPlacement.x ?? DEFAULT_CHARACTER_X;
            const yVal = selectedViewportPlacement.y ?? DEFAULT_CHARACTER_Y;
            const scalePct = Math.round((selectedViewportPlacement.scale ?? DEFAULT_CHARACTER_SCALE) * 100);

            return (
              <div className="flex items-center flex-wrap gap-2">
                {editorMode === 'scene' && selectedSceneEntry && (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                      selectedSceneEntry.hasSceneOverride
                        ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    }`}
                  >
                    {selectedSceneEntry.hasSceneOverride ? 'Scene Override Active' : 'Using Global Default'}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-amber-300">
                  {selDef?.name || selectedViewportPlacement.characterId} · X {xVal.toFixed(0)}% · Y{' '}
                  {yVal.toFixed(0)}% · {scalePct}%
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateViewportPlacement(selectedCharIndex, {
                      flipped: !selectedViewportPlacement.flipped,
                    })
                  }
                  className={`px-2 py-0.5 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${
                    selectedViewportPlacement.flipped
                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  <FlipHorizontal2 className="w-3 h-3" />
                  Flip
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveLayer(selectedCharIndex, -1)}
                  disabled={selectedCharIndex === 0}
                  className="p-1 rounded bg-slate-800 border border-slate-700 text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  title="Send Backward"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveLayer(selectedCharIndex, 1)}
                  disabled={selectedCharIndex >= stagePlacementsForViewport.length - 1}
                  className="p-1 rounded bg-slate-800 border border-slate-700 text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  title="Bring Forward"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                {editorMode === 'scene' ? (
                  selectedSceneEntry?.hasSceneOverride && (
                    <button
                      type="button"
                      onClick={() => void handleRevertSelectedCharacterToGlobalDefault(selectedCharIndex)}
                      className="px-2 py-0.5 rounded bg-slate-800 border border-amber-600/50 text-amber-300 hover:bg-amber-500/15 text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Revert to Default
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleResetGlobalAtIndex(selectedCharIndex)}
                    className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 hover:text-amber-300 text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Baseline
                  </button>
                )}
              </div>
            );
          })()
        ) : (
          <span className="text-[11px] text-slate-500">Click any sprite on stage to inspect controls</span>
        )}
      </div>

      {/* Main Interactive Visual Stage (Strict z-0 isolate stage container; Dialogue Box sits cleanly on top at z-50) */}
      <div className="relative rounded-2xl overflow-hidden">
        <div className="relative z-0 isolate">
          <StageRenderer
            background={activeViewportBg}
            backgroundId={editorMode === 'global' ? previewBgId : selectedBgId}
            characters={stagePlacementsForViewport}
            allCharacters={characters}
            activeBook={activeBook}
            allBooks={allBooks}
            lighting={lighting}
            editable={true}
            interactiveSelect={(idx) => setSelectedCharIndex(idx)}
            onDeselect={() => setSelectedCharIndex(null)}
            onUpdateCharacterPlacement={handleUpdateViewportPlacement}
            onInteractionEnd={() => {
              if (editorMode === 'global') {
                void flushGlobalDefaultSaves();
              } else {
                void flushPendingSceneSave(draftSceneRef.current);
              }
            }}
            selectedCharIndex={selectedCharIndex}
            showGrid={showGrid}
          />
        </div>

        {/* Optional Narration Overlay Preview (Shared StageNarrationOverlay at z-40 identical to StoryPlay) */}
        {showNarrationPreview && (
          <StageNarrationOverlay
            testId="scene-editor-narration-preview"
            narrationText={
              narrationSampleText ||
              'The afternoon light filtered softly through the high arched windows, casting long amber shadows across the stone floor.'
            }
            interactive={false}
          />
        )}

        {/* Optional Dialogue Box Layer Preview (Shared StageDialogueBox at z-50 identical to StoryPlay) */}
        {showDialogueBox && !showNarrationPreview && (
          <StageDialogueBox
            testId="scene-editor-dialogue-preview"
            speaker={dialogueSpeaker || 'Speaker Name'}
            dialogueText={
              dialogueText ||
              'Dialogue preview stays permanently above every character sprite at any X, Y, or scale.'
            }
            hasSpokenDialogue={true}
            interactive={false}
            headerRight={
              <span className="text-[10px] text-slate-400 whitespace-nowrap">
                StoryPlay Dialogue Preview
              </span>
            }
            footer={
              showPreviewChoices ? (
                <div className="shrink-0 flex flex-col gap-1.5">
                  <StageDialogueChoicesArea
                    interactive={false}
                    hasSpokenDialogue={true}
                    choices={[
                      { id: 'preview_choice_1', text: 'Sample Choice Option A' },
                      { id: 'preview_choice_2', text: 'Sample Choice Option B' },
                    ]}
                  />
                </div>
              ) : undefined
            }
          />
        )}
      </div>

      {/* Lower Controls Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-5">
          {/* Background Picker (Scene Mode only; Global Mode uses top preview selector cleanly) */}
          {editorMode === 'scene' && (
            <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                  Scene Backdrop
                </h4>
                <span className="text-[11px] text-slate-400">
                  {activeViewportBg?.name || 'No backdrop selected'}
                </span>
              </div>
              <CategorizedBackgroundSelector
                backgrounds={backgrounds}
                activeBook={activeBook}
                selectedBackgroundId={selectedBgId}
                activeStageBackgroundId={selectedBgId}
                onSelect={(bg) => {
                  setSelectedBgId(bg.id);
                  scheduleSceneAutoSave({ ...draftSceneRef.current, backgroundId: bg.id });
                }}
                showScopeFilter={true}
                showThumbnails={false}
                maxHeightClass="max-h-64"
                testIdPrefix="scene-editor-backdrop"
              />
            </div>
          )}

          {/* Characters List (Global Default Staging Cards OR Scene Override Cards) */}
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                {editorMode === 'global'
                  ? `Global Character Staging (${stagePlacementsForViewport.length})`
                  : `Scene Character Staging (${stagePlacementsForViewport.length})`}
              </h4>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">
                  {editorMode === 'global' ? 'Edit Character:' : 'Add to Scene:'}
                </span>
                <select
                  onChange={(e) => {
                    if (e.target.value) {
                      handleAddCharacter(e.target.value);
                      e.target.value = '';
                    }
                  }}
                  className="px-2.5 py-1 bg-slate-800 border border-slate-700 rounded-lg text-xs text-amber-400 font-medium"
                >
                  <option value="">+ Choose Character...</option>
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {stagePlacementsForViewport.length === 0 ? (
              <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center text-xs text-slate-400">
                Choose a character above to preview and configure their visual staging.
              </div>
            ) : (
              <div className="space-y-3">
                {stagePlacementsForViewport.map((placement, index) => {
                  const charDef = characters.find((c) => c.id === placement.characterId);
                  const isSelected = selectedCharIndex === index;
                  const resolvedStage = resolveCharacterSpriteForStage(
                    charDef,
                    placement.expression,
                    placement.outfitId,
                    { book: activeBook, allBooks }
                  );
                  const availableExpressions =
                    resolvedStage.availableExpressionsForActiveAge.length > 0
                      ? resolvedStage.availableExpressionsForActiveAge
                      : charDef
                      ? Object.keys(charDef.expressions)
                      : [];
                  const availableOutfits = resolvedStage.availableOutfitsForActiveAge;

                  const sceneEntry =
                    editorMode === 'scene' ? resolvedSceneEntries[index] : null;
                  const hasOverride = Boolean(sceneEntry?.hasSceneOverride);
                  const xVal = placement.x ?? DEFAULT_CHARACTER_X;
                  const yVal = placement.y ?? DEFAULT_CHARACTER_Y;
                  const scaleVal = placement.scale ?? DEFAULT_CHARACTER_SCALE;

                  return (
                    <div
                      key={`${placement.characterId}_${index}`}
                      onClick={() => setSelectedCharIndex(index)}
                      className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'border-amber-400 bg-slate-900 shadow-md ring-1 ring-amber-400/40'
                          : 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 text-xs flex items-center justify-center font-bold">
                            {index + 1}
                          </span>
                          <span className="text-sm font-semibold text-slate-200">
                            {charDef?.name || placement.characterId}
                          </span>

                          {editorMode === 'scene' ? (
                            hasOverride ? (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300">
                                Scene Override ({sceneEntry?.overriddenFields.join(', ')})
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                                Using Global Default
                              </span>
                            )
                          ) : (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/35 text-indigo-300">
                              Global Default
                            </span>
                          )}

                          {resolvedStage.displayAppearanceAge !== null && (
                            <span className="text-[10px] text-indigo-300 bg-indigo-950/70 border border-indigo-700/50 px-1.5 py-0.5 rounded">
                              Age {resolvedStage.displayAppearanceAge}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMoveLayer(index, -1);
                            }}
                            disabled={index === 0}
                            className="p-1 rounded bg-slate-800 text-slate-300 hover:text-white disabled:opacity-35 cursor-pointer"
                            title="Send Backward"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMoveLayer(index, 1);
                            }}
                            disabled={index >= stagePlacementsForViewport.length - 1}
                            className="p-1 rounded bg-slate-800 text-slate-300 hover:text-white disabled:opacity-35 cursor-pointer"
                            title="Bring Forward"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>

                          {editorMode === 'scene' && hasOverride && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleRevertSelectedCharacterToGlobalDefault(index);
                              }}
                              className="px-2 py-0.5 rounded bg-slate-800 border border-amber-500/40 text-amber-300 hover:bg-amber-500/15 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Revert to Default
                            </button>
                          )}

                          {editorMode === 'scene' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleUpdateViewportPlacement(index, {
                                  isSpeaking: !placement.isSpeaking,
                                });
                              }}
                              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                                placement.isSpeaking
                                  ? 'bg-amber-500 text-slate-950 font-bold'
                                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {placement.isSpeaking ? 'Speaking Focus' : 'Background'}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveCharacter(index);
                            }}
                            className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                            title={editorMode === 'global' ? 'Remove from preview' : 'Remove from scene'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Clean Control Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-start">
                        {/* Default Expression & Outfit */}
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            {editorMode === 'global' ? 'Default Expression' : 'Expression'}
                          </label>
                          <select
                            value={placement.expression}
                            onChange={(e) =>
                              handleUpdateViewportPlacement(index, { expression: e.target.value })
                            }
                            className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-slate-200 text-xs"
                          >
                            {availableExpressions.map((expr) => (
                              <option key={expr} value={expr}>
                                {expr}
                              </option>
                            ))}
                          </select>
                          {availableOutfits.length > 0 && (
                            <select
                              value={placement.outfitId || ''}
                              onChange={(e) =>
                                handleUpdateViewportPlacement(index, {
                                  outfitId: e.target.value || undefined,
                                })
                              }
                              className="w-full mt-1.5 px-2 py-1 bg-slate-800 border border-slate-700 rounded text-indigo-300 text-[11px]"
                            >
                              <option value="">Default Outfit</option>
                              {availableOutfits.map((outfit) => (
                                <option key={outfit.id} value={outfit.id}>
                                  Outfit: {outfit.name}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        {/* Canvas Position & Scale Readout + Numeric Fine-Tune Toggle */}
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Position &amp; Scale
                          </label>
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1 bg-slate-800/80 border border-slate-700 rounded text-[11px] font-mono text-amber-300">
                            <span>
                              X {xVal.toFixed(0)}% · Y {yVal.toFixed(0)}% · {Math.round(scaleVal * 100)}%
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedFineTuneIndex(
                                  expandedFineTuneIndex === index ? null : index
                                );
                              }}
                              className="text-slate-300 hover:text-amber-200 font-sans underline text-[10px] cursor-pointer"
                            >
                              {expandedFineTuneIndex === index ? 'Hide' : 'Fine-Tune'}
                            </button>
                          </div>
                        </div>

                        {/* Horizontal Flip & Reset */}
                        <div className="flex items-center justify-between pt-5 gap-2">
                          <label className="flex items-center gap-1.5 text-slate-300 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(placement.flipped)}
                              onChange={(e) =>
                                handleUpdateViewportPlacement(index, {
                                  flipped: e.target.checked,
                                })
                              }
                              className="accent-amber-500 rounded"
                            />
                            Flip Horizontal
                          </label>
                          {editorMode === 'global' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleResetGlobalAtIndex(index);
                              }}
                              className="text-[11px] text-slate-400 hover:text-amber-300 cursor-pointer"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Secondary Numeric Fine-Tune Inputs (each updates ONLY its own sparse property) */}
                      {expandedFineTuneIndex === index && (
                        <div className="mt-3 pt-2.5 border-t border-slate-800 grid grid-cols-3 gap-3 text-xs">
                          <div>
                            <label
                              htmlFor={`custom-x-${index}`}
                              className="block text-[10px] text-slate-400 mb-1"
                            >
                              X Position (%)
                            </label>
                            <input
                              id={`custom-x-${index}`}
                              type="number"
                              min={STAGE_COORD_MIN}
                              max={STAGE_COORD_MAX}
                              step="0.5"
                              value={xVal}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                if (Number.isFinite(parsed)) {
                                  handleUpdateViewportPlacement(index, {
                                    position: 'custom',
                                    coordinateVersion: 2,
                                    x: clampStageCoordinate(parsed),
                                  });
                                }
                              }}
                              className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-amber-300 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`custom-y-${index}`}
                              className="block text-[10px] text-slate-400 mb-1"
                            >
                              Y Position (%)
                            </label>
                            <input
                              id={`custom-y-${index}`}
                              type="number"
                              min={STAGE_COORD_MIN}
                              max={STAGE_COORD_MAX}
                              step="0.5"
                              value={yVal}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                if (Number.isFinite(parsed)) {
                                  handleUpdateViewportPlacement(index, {
                                    position: 'custom',
                                    coordinateVersion: 2,
                                    y: clampStageCoordinate(parsed),
                                  });
                                }
                              }}
                              className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-amber-300 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`scale-pct-${index}`}
                              className="block text-[10px] text-slate-400 mb-1"
                            >
                              Scale (%)
                            </label>
                            <input
                              id={`scale-pct-${index}`}
                              type="number"
                              min="40"
                              max="180"
                              step="5"
                              value={Math.round(scaleVal * 100)}
                              onChange={(e) => {
                                const pct = parseFloat(e.target.value);
                                if (Number.isFinite(pct)) {
                                  handleUpdateViewportPlacement(index, {
                                    scale: clampStageScale(pct / 100),
                                  });
                                }
                              }}
                              className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-amber-300 font-mono text-xs"
                            />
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

        {/* Right Sidebar: Context Summary & Dialogue Overlay Sample */}
        <div className="lg:col-span-4 space-y-4">
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3">
            <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
              {editorMode === 'global' ? 'Global Staging Summary' : 'Active Scene Override Info'}
            </h4>
            {editorMode === 'global' ? (
              <div className="space-y-2 text-xs text-slate-300 leading-relaxed">
                <p>
                  Every character&apos;s Global Default defines their standard size, horizontal flip, and placement across <span className="text-amber-300 font-semibold">every scene</span> in this book.
                </p>
                <p className="text-slate-400 text-[11px]">
                  Need one specific location (like the Great Hall) to stand closer or farther away? Switch to{' '}
                  <button
                    type="button"
                    onClick={async () => {
                      await flushGlobalDefaultSaves();
                      setEditorMode('scene');
                    }}
                    className="text-amber-400 underline hover:text-amber-300 cursor-pointer"
                  >
                    Scene-Specific Overrides
                  </button>
                  .
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 text-xs text-slate-300">
                <p className="text-slate-400 text-[11px] leading-relaxed">
                  Only the properties you change here are stored as sparse overrides on this scene. Unmodified properties automatically inherit Global Default updates.
                </p>
                <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 text-[11px] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Active Overrides:</span>
                    <span className="font-mono text-amber-300">{totalSceneOverrideCount}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Scene Name:</span>
                    <span className="text-slate-200 truncate max-w-[160px]">{sceneName}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                Stage Overlay Preview
              </h4>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setShowDialogueBox(true);
                    setShowNarrationPreview(false);
                  }}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    showDialogueBox && !showNarrationPreview
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Dialogue
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNarrationPreview(true);
                    setShowDialogueBox(false);
                  }}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    showNarrationPreview
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Narration
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDialogueBox(false);
                    setShowNarrationPreview(false);
                  }}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    !showDialogueBox && !showNarrationPreview
                      ? 'bg-slate-700 text-slate-100 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Off
                </button>
              </div>
            </div>

            {showNarrationPreview ? (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Sample Narration Text
                </label>
                <textarea
                  rows={3}
                  value={narrationSampleText}
                  onChange={(e) => setNarrationSampleText(e.target.value)}
                  placeholder="Type sample narration..."
                  className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 leading-relaxed resize-none"
                />
              </div>
            ) : (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Speaker Name</label>
                  <input
                    type="text"
                    value={dialogueSpeaker}
                    onChange={(e) => {
                      const nextSpeaker = e.target.value;
                      setDialogueSpeaker(nextSpeaker);
                      if (editorMode === 'scene') {
                        scheduleSceneAutoSave({
                          ...draftSceneRef.current,
                          dialogue: { speaker: nextSpeaker, text: dialogueText },
                        });
                      }
                    }}
                    placeholder="e.g. Elena"
                    className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-serif font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Preview Line</label>
                  <input
                    type="text"
                    value={dialogueText}
                    onChange={(e) => {
                      const nextText = e.target.value;
                      setDialogueText(nextText);
                      if (editorMode === 'scene') {
                        scheduleSceneAutoSave({
                          ...draftSceneRef.current,
                          dialogue: { speaker: dialogueSpeaker, text: nextText },
                        });
                      }
                    }}
                    placeholder="Type sample line..."
                    className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={showPreviewChoices}
                    onChange={(e) => setShowPreviewChoices(e.target.checked)}
                    className="accent-amber-500 rounded"
                  />
                  <span>Include sample choice buttons in preview</span>
                </label>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
