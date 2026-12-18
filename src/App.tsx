import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import {
  BackgroundAsset,
  CharacterAsset,
  InteractionAsset,
  SceneConfig,
  AiProviderConfig,
  ImportedStoryRecord,
  BookRecord,
} from './types/vn';
import { assetRepository } from './services/storage/assetRepository';
import { Navbar } from './components/Navigation/Navbar';
import { StoryEngine } from './components/StoryEngine/StoryEngine';
import { SceneEditor } from './components/SceneEditor/SceneEditor';
import { AssetManager } from './components/AssetManager/AssetManager';
import { BookLibrary } from './components/Library/BookLibrary';
import { ManageSourcesModal } from './components/Library/ManageSourcesModal';
import { AiSettingsModal } from './components/Settings/AiSettingsModal';
import { StoryImportModal } from './components/StoryImport/StoryImportModal';
import { PersonalDiaryView } from './components/Diary/PersonalDiaryView';
import {
  TimelineScheduleWorkspace,
  TimelineWorkspaceTab,
} from './components/Timeline/TimelineScheduleWorkspace';
import { WorldMapWorkspace } from './components/Maps/WorldMapWorkspace';
import { AccountModal } from './components/Account/AccountModal';
import { CloudMigrationModal } from './components/Account/CloudMigrationModal';
import { SyncConflictModal } from './components/Account/SyncConflictModal';
import { RecoverySnapshotsModal } from './components/Account/RecoverySnapshotsModal';
import { authService, AuthState } from './services/authService';
import { syncStateStore } from './services/syncStateStore';
import { cloudSyncEngine, CloudSyncStatusSnapshot } from './services/cloudSyncEngine';
import {
  BackgroundMigrationSnapshot,
  cloudMigrationManager,
} from './services/cloudMigrationManager';
import { RefreshCw, AlertCircle, X, CloudUpload, AlertTriangle } from 'lucide-react';
import { ImportedSourceRecord } from './types/vn';
import {
  filterBackgroundsForBook,
  filterCharactersForBook,
} from './services/assetMatcher';
import {
  filterInteractionsForBook,
  listAllInteractionAssets,
} from './services/interactionAssetService';
import { filterScenesForBook } from './services/scenePersistenceService';
import {
  getCharacterGlobalDefaultStaging,
  migrateLegacyStagingData,
  stagingConfigToPlacement,
} from './services/characterStagingService';
import { SourceManagerService } from './services/sourceManager';
import { restoreAllCustomFonts } from './services/customFontService';
import {
  exitFullscreenSafe,
  getActiveFullscreenElement,
  requestFullscreenSafe,
  resolveFocusShortcutAction,
} from './services/focusModeUtils';
import { ensureBookTimeEngineInitialized } from './services/timeEngineService';
import { ensureBookScheduleInitialized } from './services/scheduleEngineService';
import { ensureStoryMemoryInitialized } from './services/storyMemoryService';
import {
  AppWorkspaceView,
  shouldKeepStoryEngineMounted,
  shouldPreserveSessionOnBookSelect,
} from './services/storySessionPreservation';

export default function App() {
  // Navigation: My Library is the default starting screen
  const [activeView, setActiveView] = useState<AppWorkspaceView>('books');
  // Preserve active Story Mode session in memory once visited so tab switches never unmount or reset StoryEngine
  const [hasMountedPlayView, setHasMountedPlayView] = useState<boolean>(false);
  const savedPlayWindowScrollYRef = useRef<number>(0);
  const prevActiveViewRef = useRef<AppWorkspaceView>('books');

  const navigateToView = useCallback((nextView: AppWorkspaceView) => {
    setActiveView((currentView) => {
      if (currentView === 'play' && nextView !== 'play' && typeof window !== 'undefined') {
        savedPlayWindowScrollYRef.current = window.scrollY;
      }
      if (nextView === 'play') {
        setHasMountedPlayView(true);
      }
      return nextView;
    });
  }, []);
  const [backgrounds, setBackgrounds] = useState<BackgroundAsset[]>([]);
  const [characters, setCharacters] = useState<CharacterAsset[]>([]);
  const [interactions, setInteractions] = useState<InteractionAsset[]>([]);
  const [savedScenes, setSavedScenes] = useState<SceneConfig[]>([]);
  const [currentSceneForPlay, setCurrentSceneForPlay] = useState<SceneConfig | null>(null);
  const [playSceneTrigger, setPlaySceneTrigger] = useState<number>(0);
  const [sceneForEditor, setSceneForEditor] = useState<SceneConfig | null>(null);
  const [timelineInitialTab, setTimelineInitialTab] = useState<TimelineWorkspaceTab>('clock');
  const [timelineTabNonce, setTimelineTabNonce] = useState<number>(0);

  // Books & Active Story
  const [books, setBooks] = useState<BookRecord[]>([]);
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [activeStory, setActiveStory] = useState<ImportedStoryRecord | null>(null);
  const [importedStories, setImportedStories] = useState<ImportedStoryRecord[]>([]);
  const [bookLoadError, setBookLoadError] = useState<string | null>(null);
  const [isManageSourcesOpen, setIsManageSourcesOpen] = useState(false);

  const [aiConfig, setAiConfig] = useState<AiProviderConfig>({
    provider: 'deepseek',
    model: 'deepseek-chat',
    deepseekBaseUrl: 'https://api.deepseek.com',
    deepseekModel: 'deepseek-chat',
    narrativeMode: 'novel_roleplay',
    thinkingMode: false,
    reasoningEffort: 'high',
    maxOutputTokens: 4096,
    requestTimeoutSeconds: 180,
    streamInactivityTimeoutSeconds: 60,
  });

  const [storagePercent, setStoragePercent] = useState(0);
  const [isAiSettingsOpen, setIsAiSettingsOpen] = useState(false);
  const [isStoryImportOpen, setIsStoryImportOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [isMigrationModalOpen, setIsMigrationModalOpen] = useState(false);
  const [isConflictModalOpen, setIsConflictModalOpen] = useState(false);
  const [isSnapshotsModalOpen, setIsSnapshotsModalOpen] = useState(false);
  const [authState, setAuthState] = useState<AuthState>(() => authService.getState());
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatusSnapshot>(() =>
    cloudSyncEngine.getStatus()
  );
  const [migrationBgState, setMigrationBgState] = useState<BackgroundMigrationSnapshot>(() =>
    cloudMigrationManager.getState()
  );
  const promptedMigrationUserRef = useRef<string | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  useEffect(() => {
    const unsubBus = cloudSyncEngine.attachToGlobalMutationBus();
    const unsubStatus = cloudSyncEngine.subscribe(setSyncStatus);
    const unsubMigration = cloudMigrationManager.subscribe(setMigrationBgState);
    const detachLifecycle = cloudSyncEngine.attachBrowserLifecycleListeners({
      pollIntervalMs: 60_000,
    });
    return () => {
      unsubBus();
      unsubStatus();
      unsubMigration();
      detachLifecycle();
    };
  }, []);

  useEffect(() => {
    const unsubscribe = authService.subscribe((nextState) => {
      setAuthState(nextState);
      if (nextState.isPasswordRecovery) {
        setIsAccountModalOpen(true);
      }
    });
    return unsubscribe;
  }, []);

  // Sync active user into CloudSyncEngine and offer First-Login Migration once per unmigrated account
  useEffect(() => {
    const activeUid =
      authState.status === 'signed_in' && authState.user ? authState.user.id : null;
    void cloudSyncEngine.setActiveUser(activeUid).then(() => {
      if (activeUid) {
        void cloudSyncEngine.syncNow();
      }
    });

    if (activeUid) {
      void cloudMigrationManager.hydratePersistedState(activeUid);
    } else {
      cloudMigrationManager.resetForSignedOut();
    }

    if (!isInitialized || !activeUid) return;
    if (promptedMigrationUserRef.current === activeUid) return;
    promptedMigrationUserRef.current = activeUid;

    let cancelled = false;
    void (async () => {
      try {
        const meta = await syncStateStore.getAccountSyncMeta(activeUid);
        if (!cancelled && !meta?.migrationCompletedAt) {
          setIsMigrationModalOpen(true);
        }
      } catch {
        // Never block local app usage if sync metadata check fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isInitialized, authState.status, authState.user]);

  // Immersive Focus Mode state (shared single StoryEngine instance)
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [mapFocusLocationId, setMapFocusLocationId] = useState<string | null>(null);
  const [mapFocusNonce, setMapFocusNonce] = useState<number>(0);
  const focusContainerRef = useRef<HTMLDivElement>(null);
  const nativeFullscreenActiveRef = useRef(false);

  const enterFocusMode = useCallback(() => {
    setIsFocusMode(true);
    requestFullscreenSafe(focusContainerRef.current).then((ok) => {
      nativeFullscreenActiveRef.current = ok;
    });
  }, []);

  const exitFocusMode = useCallback(() => {
    setIsFocusMode(false);
    if (getActiveFullscreenElement()) {
      exitFullscreenSafe().finally(() => {
        nativeFullscreenActiveRef.current = false;
      });
    } else {
      nativeFullscreenActiveRef.current = false;
    }
  }, []);

  const toggleFocusMode = useCallback(() => {
    if (isFocusMode) {
      exitFocusMode();
    } else {
      enterFocusMode();
    }
  }, [isFocusMode, enterFocusMode, exitFocusMode]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const fsEl = getActiveFullscreenElement();
      if (!fsEl && nativeFullscreenActiveRef.current) {
        nativeFullscreenActiveRef.current = false;
        setIsFocusMode(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    if (activeView !== 'play' && isFocusMode) {
      exitFocusMode();
    }
  }, [activeView, isFocusMode, exitFocusMode]);

  useLayoutEffect(() => {
    const previousView = prevActiveViewRef.current;
    prevActiveViewRef.current = activeView;
    if (activeView === 'play') {
      if (!hasMountedPlayView) {
        setHasMountedPlayView(true);
      }
      if (
        previousView !== 'play' &&
        hasMountedPlayView &&
        !isFocusMode &&
        typeof window !== 'undefined'
      ) {
        const targetY = savedPlayWindowScrollYRef.current;
        window.scrollTo({ top: targetY, behavior: 'auto' });
        const rafId = window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetY, behavior: 'auto' });
        });
        return () => window.cancelAnimationFrame(rafId);
      }
    }
    return undefined;
  }, [activeView, hasMountedPlayView, isFocusMode]);

  useEffect(() => {
    const hasAppModal =
      isAiSettingsOpen ||
      isStoryImportOpen ||
      isManageSourcesOpen ||
      isAccountModalOpen ||
      isMigrationModalOpen ||
      isConflictModalOpen ||
      isSnapshotsModalOpen;
    const handleKeyDown = (e: KeyboardEvent) => {
      const hasAnyDomModal = Boolean(
        hasAppModal || document.querySelector('[role="dialog"][aria-modal="true"]')
      );
      const action = resolveFocusShortcutAction({
        event: e,
        isFocusMode,
        activeView,
        hasOpenModal: hasAnyDomModal,
      });
      if (action === 'toggle') {
        e.preventDefault();
        toggleFocusMode();
      } else if (action === 'exit') {
        e.preventDefault();
        exitFocusMode();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isFocusMode,
    activeView,
    isAiSettingsOpen,
    isStoryImportOpen,
    isManageSourcesOpen,
    isAccountModalOpen,
    isMigrationModalOpen,
    isConflictModalOpen,
    isSnapshotsModalOpen,
    toggleFocusMode,
    exitFocusMode,
  ]);

  // Load all data from IndexedDB
  const reloadData = useCallback(async () => {
    try {
      const [
        bgs,
        chars,
        allInteractions,
        scenes,
        aiSettings,
        estimate,
        stories,
        allBooks,
        storedActiveBookId,
        storedActiveStoryId,
      ] = await Promise.all([
        assetRepository.getBackgrounds(),
        assetRepository.getCharacters(),
        listAllInteractionAssets(assetRepository),
        assetRepository.getScenes(),
        assetRepository.getAiSettings(),
        assetRepository.getStorageEstimate(),
        assetRepository.getImportedStories(),
        assetRepository.getBooks(),
        assetRepository.getActiveBookId(),
        assetRepository.getActiveStoryId(),
      ]);

      setBackgrounds(bgs);
      setCharacters(chars);
      setInteractions(allInteractions);
      setSavedScenes(scenes);
      setImportedStories(stories);
      setBooks(allBooks);
      setStoragePercent(estimate.percent);

      // Clear stale background references on active play/editor scene configs if deleted
      const validBgIds = new Set(bgs.map((b) => b.id));
      setCurrentSceneForPlay((prev) =>
        prev && prev.backgroundId && !validBgIds.has(prev.backgroundId)
          ? { ...prev, backgroundId: '' }
          : prev
      );
      setSceneForEditor((prev) =>
        prev && prev.backgroundId && !validBgIds.has(prev.backgroundId)
          ? { ...prev, backgroundId: '' }
          : prev
      );

      if (aiSettings) {
        setAiConfig(aiSettings);
      }

      // Resolve Active Book
      let resolvedBook: BookRecord | null = null;
      if (storedActiveBookId) {
        resolvedBook = allBooks.find((b) => b.id === storedActiveBookId) || null;
      }
      if (!resolvedBook && allBooks.length > 0) {
        resolvedBook = allBooks[0];
      }
      // Resolve Active Story linked to the active book
      let resolvedStory: ImportedStoryRecord | null = null;
      if (resolvedBook) {
        const linkedStory = stories.find((s) => s.id === resolvedBook.activeStoryId);
        if (linkedStory) {
          resolvedStory = linkedStory;
        } else {
          resolvedStory = await assetRepository.getImportedStory(resolvedBook.activeStoryId);
        }
        if (resolvedBook.aiConfiguration) {
          setAiConfig((prev) => ({
            ...prev,
            ...resolvedBook.aiConfiguration,
            deepseekApiKey: resolvedBook.aiConfiguration?.deepseekApiKey || prev.deepseekApiKey,
            fishAudioApiKey: resolvedBook.aiConfiguration?.fishAudioApiKey || prev.fishAudioApiKey,
          }));
        }
      } else if (storedActiveStoryId) {
        const found = stories.find((s) => s.id === storedActiveStoryId);
        resolvedStory = found || stories[0] || null;
      } else if (stories.length > 0) {
        resolvedStory = stories[0];
      }

      const recovered = await SourceManagerService.recoverLinkedStoryBible(resolvedBook, resolvedStory);
      let finalBook = recovered.book || resolvedBook;
      let finalStory = recovered.story || resolvedStory;
      let migratedBookChanged = Boolean(recovered.recovered);
      let migratedStoryChanged = Boolean(recovered.recovered);

      if (finalBook) {
        const timeRes = ensureBookTimeEngineInitialized({ book: finalBook, story: finalStory });
        const schedRes = ensureBookScheduleInitialized({ book: timeRes.book, story: finalStory });
        if (timeRes.changed || schedRes.changed) {
          finalBook = schedRes.book;
          migratedBookChanged = true;
          await assetRepository.saveBook(finalBook);
        }
      }

      if (finalStory && finalBook) {
        const memRes = ensureStoryMemoryInitialized(
          finalStory,
          {
            characters: chars,
            characterProfiles: finalStory.extractedCharacterProfiles,
            detectedCharacters: finalStory.detectedCharacters,
          },
          finalBook
        );
        if (memRes.wasInitialized && memRes.story) {
          finalStory = memRes.story;
          migratedStoryChanged = true;
          await assetRepository.saveImportedStory(finalStory);
        }
      }

      setActiveBook(finalBook);
      setActiveStory(finalStory);
      if (finalBook && migratedBookChanged) {
        setBooks((prev) => prev.map((b) => (b.id === finalBook!.id ? finalBook! : b)));
      }
      if (finalStory && migratedStoryChanged) {
        setImportedStories((prev) => prev.map((s) => (s.id === finalStory!.id ? finalStory! : s)));
      }
    } catch (err) {
      console.error('Failed to load data from IndexedDB:', err);
    }
  }, []);

  useEffect(() => {
    cloudSyncEngine.setRemoteChangesCallback(reloadData);
    cloudMigrationManager.setCallbacks({
      onWorkspaceUpdated: reloadData,
      onMigrationSettled: async () => {
        await cloudSyncEngine.refreshStatus();
      },
    });
    return () => {
      cloudSyncEngine.setRemoteChangesCallback(undefined);
      cloudMigrationManager.setCallbacks({
        onWorkspaceUpdated: null,
        onMigrationSettled: null,
      });
    };
  }, [reloadData]);

  // Initial startup: perform safe idempotent migrations for existing workspaces and load data
  useEffect(() => {
    let isMounted = true;
    const init = async () => {
      try {
        // 1. Perform safe idempotent migration only if legacy pre-library stories exist (new users start empty)
        await assetRepository.migrateExistingStoryToBook1();

        // 2. Migrate and integrate existing story transcripts into unified sources
        await assetRepository.migrateToUnifiedBookSources();

        // 4. Safe idempotent migration for legacy character staging -> global defaults & sparse scene overrides
        await migrateLegacyStagingData();

        // 5. Restore persisted user-uploaded diary fonts into document.fonts
        await restoreAllCustomFonts(assetRepository);

        if (isMounted) {
          await reloadData();
          setIsInitialized(true);
        }
      } catch (err) {
        console.error('Initialization error:', err);
        if (isMounted) setIsInitialized(true);
      }
    };

    init();
    return () => {
      isMounted = false;
    };
  }, [reloadData]);

  // Handle Book Switching with Strict Isolation & Explicit Error Reporting
  const handleSelectBook = async (bookId: string): Promise<boolean> => {
    try {
      setBookLoadError(null);

      // Re-selecting the already-active book (e.g. clicking Continue in My Library) must preserve
      // the live Story Mode session and current beat without bumping activeStory.updatedAt.
      if (shouldPreserveSessionOnBookSelect(bookId, activeBook, activeStory)) {
        return true;
      }

      // 1. If currently playing, save existing story timestamp
      if (activeStory) {
        await assetRepository.saveImportedStory({
          ...activeStory,
          updatedAt: Date.now(),
        });
      }

      // 2. Fetch the target book
      const targetBook = await assetRepository.getBook(bookId);
      if (!targetBook) {
        setBookLoadError(`Unable to load book: Book record "${bookId}" was not found in storage.`);
        return false;
      }

      // 3. Fetch the linked story record
      const linkedStory = await assetRepository.getImportedStory(targetBook.activeStoryId);
      if (!linkedStory) {
        // STRICT REQUIREMENT: Explicit error notification instead of silent fallback to demo story
        setBookLoadError(
          `Unable to load book "${targetBook.title}": Linked story context was not found. Please verify library integrity.`
        );
        return false;
      }

      // 3b. Recover any unlinked Story Bible stored in story text or imported_sources
      const recovered = await SourceManagerService.recoverLinkedStoryBible(targetBook, linkedStory);
      let effectiveBook = recovered.book || targetBook;
      let effectiveStory = recovered.story || linkedStory;

      // 3c. Idempotent non-destructive Time & Schedule & Event Ledger upgrade for selected book
      const timeInit = ensureBookTimeEngineInitialized({ book: effectiveBook, story: effectiveStory });
      const schedInit = ensureBookScheduleInitialized({ book: timeInit.book, story: effectiveStory });
      effectiveBook = schedInit.book;

      const memInit = ensureStoryMemoryInitialized(
        effectiveStory,
        {
          characters,
          characterProfiles: effectiveStory.extractedCharacterProfiles,
          detectedCharacters: effectiveStory.detectedCharacters,
        },
        effectiveBook
      );
      if (memInit.wasInitialized && memInit.story) {
        effectiveStory = memInit.story;
        await assetRepository.saveImportedStory(effectiveStory);
      }

      // 4. Update active references in storage and state
      await assetRepository.setActiveBookId(effectiveBook.id);
      await assetRepository.setActiveStoryId(effectiveStory.id);

      // 5. Update book lastPlayedAt
      const updatedBook: BookRecord = {
        ...effectiveBook,
        lastPlayedAt: Date.now(),
        updatedAt: Date.now(),
      };
      await assetRepository.saveBook(updatedBook);

      setActiveBook(updatedBook);
      setActiveStory(effectiveStory);
      setImportedStories((prev) => {
        const exists = prev.some((s) => s.id === effectiveStory.id);
        return exists
          ? prev.map((s) => (s.id === effectiveStory.id ? effectiveStory : s))
          : [effectiveStory, ...prev];
      });
      setSceneForEditor(null);
      setCurrentSceneForPlay(null);

      // 6. Sync independent AI configuration if present
      if (effectiveBook.aiConfiguration) {
        setAiConfig((prev) => ({
          ...prev,
          ...effectiveBook.aiConfiguration,
          deepseekApiKey: effectiveBook.aiConfiguration?.deepseekApiKey || prev.deepseekApiKey,
          fishAudioApiKey: effectiveBook.aiConfiguration?.fishAudioApiKey || prev.fishAudioApiKey,
        }));
      }

      // Refresh books list to reflect updated order
      const allBooks = await assetRepository.getBooks();
      setBooks(allBooks);
      return true;
    } catch (err: any) {
      console.error('Failed to switch book:', err);
      setBookLoadError(
        `Unable to load book: ${err?.message || 'An unexpected error occurred during book activation.'}`
      );
      return false;
    }
  };

  // Save AI Config (and optional per-book selective TTS voice routing) and link to active book
  const handleSaveAiConfig = async (
    newConfig: AiProviderConfig,
    bookVoiceRouting?: BookRecord['voiceRouting']
  ) => {
    setAiConfig(newConfig);
    await assetRepository.saveAiSettings(newConfig);

    if (activeBook) {
      const updatedBook: BookRecord = {
        ...activeBook,
        aiConfiguration: newConfig,
        ...(bookVoiceRouting !== undefined ? { voiceRouting: bookVoiceRouting } : {}),
        updatedAt: Date.now(),
      };
      await assetRepository.saveBook(updatedBook);
      setActiveBook(updatedBook);
      setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
    }
  };

  // Quick Export
  const handleQuickExport = async () => {
    try {
      const pkg = await assetRepository.exportPackage();
      const jsonStr = JSON.stringify(pkg, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `novelcraft_backup_${new Date().toISOString().slice(0, 10)}.novelcraft`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Export failed. See console for details.');
    }
  };

  // Switch to Play with a specific scene (also stores scene pointer in continuationPoint for refresh persistence)
  const handlePlayScene = async (scene: SceneConfig) => {
    const resolvedLatest =
      savedScenes.find((s) => s.id === scene.id) ||
      (scene.sourceSceneId
        ? savedScenes.find((s) => s.sourceSceneId === scene.sourceSceneId)
        : undefined) ||
      scene;

    setCurrentSceneForPlay(resolvedLatest);
    setPlaySceneTrigger((prev) => prev + 1);
    navigateToView('play');

    if (activeStory) {
      const updatedStory: ImportedStoryRecord = {
        ...activeStory,
        continuationPoint: {
          ...activeStory.continuationPoint,
          sceneId: resolvedLatest.id,
          backgroundId: resolvedLatest.backgroundId || activeStory.continuationPoint.backgroundId,
          lighting: resolvedLatest.lighting ?? activeStory.continuationPoint.lighting,
          characters: (resolvedLatest.characters || []).map((c) => ({ ...c })),
        },
        updatedAt: Math.max(Date.now(), resolvedLatest.updatedAt || 0),
      };
      setActiveStory(updatedStory);
      setImportedStories((prev) =>
        prev.map((s) => (s.id === updatedStory.id ? updatedStory : s))
      );
      await assetRepository.saveImportedStory(updatedStory);
    }
  };

  // Switch to Scene Editor with a chosen background or character
  const handleSelectBackgroundForScene = (bg: BackgroundAsset) => {
    setSceneForEditor({
      id: `scene_${bg.id}_${Date.now()}`,
      name: `Scene in ${bg.name}`,
      backgroundId: bg.id,
      characters: characters[0]
        ? [
            stagingConfigToPlacement(
              {
                characterId: characters[0].id,
                characterName: characters[0].name,
                expression: characters[0].defaultExpression || 'neutral',
                isSpeaking: true,
              },
              getCharacterGlobalDefaultStaging(
                characters[0].id,
                characters[0].name,
                characters,
                activeBook
              )
            ),
          ]
        : [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    navigateToView('editor');
  };

  // Handle story import complete: integrates messages into the active book's single continuous storyline
  const handleImportComplete = async (incomingStory: ImportedStoryRecord) => {
    setIsStoryImportOpen(false);

    if (activeBook && activeStory) {
      const timestamp = Date.now();
      const sourceId = `source_${timestamp}`;
      const taggedMessages = (incomingStory.parsedMessages || []).map((m, idx) => ({
        ...m,
        id: m.id || `msg_${sourceId}_${idx}`,
        sourceId,
      }));

      const unifiedMessages = [...(activeStory.parsedMessages || []), ...taggedMessages];
      const hasBible = activeStory.hasStoryBible || incomingStory.hasStoryBible;
      const bibleText =
        incomingStory.editedStoryBibleText ||
        incomingStory.originalStoryBibleText ||
        activeStory.editedStoryBibleText ||
        activeStory.originalStoryBibleText;

      const unifiedStory: ImportedStoryRecord = {
        ...activeStory,
        updatedAt: timestamp,
        parsedMessages: unifiedMessages,
        continuationPoint: incomingStory.continuationPoint || activeStory.continuationPoint,
        hasStoryBible: hasBible,
        editedStoryBibleText: bibleText,
        originalStoryBibleText: activeStory.originalStoryBibleText || incomingStory.originalStoryBibleText,
        storyBibleFileName: incomingStory.storyBibleFileName || activeStory.storyBibleFileName,
        extractedContinuityRules: Array.from(
          new Set([...(activeStory.extractedContinuityRules || []), ...(incomingStory.extractedContinuityRules || [])])
        ),
        importedSourceIds: Array.from(new Set([...(activeStory.importedSourceIds || []), sourceId])),
      };

      // Save raw source record for backup & provenance
      const newSource: ImportedSourceRecord = {
        id: sourceId,
        bookId: activeBook.id,
        fileName: incomingStory.transcriptFileName || 'imported_transcript.json',
        importedAt: timestamp,
        sourceType: incomingStory.hasStoryBible ? 'combined' : 'transcript',
        rawContent: incomingStory.originalTranscriptJson || JSON.stringify(incomingStory.parsedMessages || []),
        messageCount: taggedMessages.length,
        isIncorporated: true,
        importedMessageIds: taggedMessages.map((m) => m.id),
        summary: incomingStory.editableSummary,
        storyBibleExtracted: incomingStory.hasStoryBible,
      };

      await assetRepository.saveImportedSource(newSource);
      await assetRepository.saveImportedStory(unifiedStory);
      setActiveStory(unifiedStory);

      const updatedBook: BookRecord = {
        ...activeBook,
        updatedAt: timestamp,
        lastPlayedAt: timestamp,
      };
      await assetRepository.saveBook(updatedBook);
      setActiveBook(updatedBook);
    } else {
      await assetRepository.saveImportedStory(incomingStory);
      setActiveStory(incomingStory);
    }

    await reloadData();
  };

  // Atomic React state sync AFTER StoryEngine has already persisted once to IndexedDB
  const handleCommitStoryProgress = useCallback(
    (updatedStory: ImportedStoryRecord | null, updatedBook: BookRecord | null) => {
      if (updatedStory) {
        setActiveStory(updatedStory);
        setImportedStories((prev) => {
          const exists = prev.some((s) => s.id === updatedStory.id);
          return exists
            ? prev.map((s) => (s.id === updatedStory.id ? updatedStory : s))
            : [updatedStory, ...prev];
        });
      }
      if (updatedBook) {
        setActiveBook(updatedBook);
        setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
      }
    },
    []
  );

  // Handle updating active story (e.g. Story Bible edits or continuation points)
  const handleUpdateActiveStory = async (updated: ImportedStoryRecord) => {
    setActiveStory(updated);
    setImportedStories((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (exists) {
        return prev.map((s) => (s.id === updated.id ? updated : s));
      }
      return [updated, ...prev];
    });
    await assetRepository.saveImportedStory(updated);

    // Update active book timestamp safely using latest persisted BookRecord reference
    if (activeBook && activeBook.activeStoryId === updated.id) {
      const latestBook = (await assetRepository.getBook(activeBook.id)) || activeBook;
      const updatedBook: BookRecord = {
        ...latestBook,
        ...(updated.pendingAssets ? { pendingAssets: updated.pendingAssets } : {}),
        hasStoryBible: updated.hasStoryBible,
        ...(updated.storyBiblePolicy ? { storyBiblePolicy: updated.storyBiblePolicy } : {}),
        lastPlayedAt: Date.now(),
        updatedAt: Date.now(),
      };
      await assetRepository.saveBook(updatedBook);
      setActiveBook(updatedBook);
      setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
    }
  };

  // Update active book metadata (e.g., pendingAssets, linked assetIds, scoping)
  const handleUpdateActiveBook = async (updatedBook: BookRecord) => {
    setActiveBook(updatedBook);
    setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
    await assetRepository.saveBook(updatedBook);
  };

  // Atomically persist paired BookRecord + ImportedStoryRecord updates (e.g., recording a completed Planned Event into Event Ledger)
  const handleUpdateBookAndStory = async (
    updatedBook: BookRecord,
    updatedStory: ImportedStoryRecord
  ) => {
    await assetRepository.saveImportedStory(updatedStory);
    await assetRepository.saveBook(updatedBook);
    setActiveStory(updatedStory);
    setImportedStories((prev) =>
      prev.some((s) => s.id === updatedStory.id)
        ? prev.map((s) => (s.id === updatedStory.id ? updatedStory : s))
        : [updatedStory, ...prev]
    );
    setActiveBook(updatedBook);
    setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
  };

  // Sync saved/auto-saved scene into App state immediately without forcing a full reload
  const handleSceneSaved = useCallback(
    (savedScene: SceneConfig, updatedBook?: BookRecord | null) => {
      setSavedScenes((prev) => {
        const exists = prev.some((s) => s.id === savedScene.id);
        if (exists) {
          return prev.map((s) => (s.id === savedScene.id ? savedScene : s));
        }
        return [savedScene, ...prev];
      });
      setSceneForEditor((prev) => {
        if (!prev) return savedScene;
        if (
          prev.id === savedScene.id ||
          (savedScene.sourceSceneId && prev.id === savedScene.sourceSceneId)
        ) {
          return savedScene;
        }
        return prev;
      });
      setCurrentSceneForPlay((prev) =>
        prev &&
        (prev.id === savedScene.id ||
          (savedScene.sourceSceneId && prev.id === savedScene.sourceSceneId))
          ? savedScene
          : prev
      );
      if (updatedBook) {
        setActiveBook((prev) => (prev && prev.id === updatedBook.id ? updatedBook : prev));
        setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
      }
    },
    []
  );

  const handleSceneDeleted = useCallback(
    (deletedId: string, updatedBook?: BookRecord | null) => {
      setSavedScenes((prev) => prev.filter((s) => s.id !== deletedId));
      setSceneForEditor((prev) => (prev?.id === deletedId ? null : prev));
      setCurrentSceneForPlay((prev) => (prev?.id === deletedId ? null : prev));
      if (updatedBook) {
        setActiveBook((prev) => (prev && prev.id === updatedBook.id ? updatedBook : prev));
        setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
      }
    },
    []
  );

  const handleBookUpdatedFromEditor = useCallback((updatedBook: BookRecord) => {
    setActiveBook((prev) => (prev && prev.id === updatedBook.id ? updatedBook : prev));
    setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
  }, []);

  const handleCharacterUpdatedFromEditor = useCallback((updatedChar: CharacterAsset) => {
    setCharacters((prev) => prev.map((c) => (c.id === updatedChar.id ? updatedChar : c)));
  }, []);

  const bookScopedBackgrounds = React.useMemo(
    () => filterBackgroundsForBook(backgrounds, activeBook),
    [backgrounds, activeBook]
  );

  const bookScopedCharacters = React.useMemo(
    () => filterCharactersForBook(characters, activeBook),
    [characters, activeBook]
  );

  const bookScopedScenes = React.useMemo(
    () => filterScenesForBook(savedScenes, activeBook),
    [savedScenes, activeBook]
  );

  const bookScopedInteractions = React.useMemo(
    () => filterInteractionsForBook(interactions, activeBook),
    [interactions, activeBook]
  );

  if (!isInitialized) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-300 space-y-4">
        <RefreshCw className="w-8 h-8 text-amber-400 animate-spin" />
        <p className="text-sm font-serif tracking-wide text-slate-200">
          Loading NovelCraft Visual Novel Engine &amp; IndexedDB Assets...
        </p>
      </div>
    );
  }

  const isPlayFocusActive = isFocusMode && activeView === 'play';

  return (
    <div
      ref={focusContainerRef}
      className="min-h-screen bg-slate-950 text-slate-100 flex flex-col antialiased selection:bg-amber-500 selection:text-slate-950 font-sans"
    >
      {/* Top Navigation (hidden in immersive Focus Mode) */}
      {!isPlayFocusActive && (
        <Navbar
          activeView={activeView}
          onSelectView={navigateToView}
          onOpenAiSettings={() => setIsAiSettingsOpen(true)}
          onQuickExport={handleQuickExport}
          onOpenStoryImport={() => (activeBook ? setIsManageSourcesOpen(true) : setIsStoryImportOpen(true))}
          storageUsagePercent={storagePercent}
          activeBookTitle={activeBook?.title}
          authState={authState}
          syncStatus={syncStatus}
          onOpenAccountModal={() => setIsAccountModalOpen(true)}
          onOpenMigrationModal={() => setIsMigrationModalOpen(true)}
          onOpenConflictModal={() => setIsConflictModalOpen(true)}
          onOpenSnapshotsModal={() => setIsSnapshotsModalOpen(true)}
          onSyncNow={async () => {
            await cloudSyncEngine.syncNow();
          }}
        />
      )}

      {/* Book Load Error Banner (Visible when book loading fails, hidden in Focus Mode) */}
      {bookLoadError && !isPlayFocusActive && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 pt-4">
          <div className="p-4 bg-red-950/80 border border-red-800 rounded-2xl text-red-200 text-xs sm:text-sm flex items-start justify-between gap-3 shadow-lg">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-red-100 mb-0.5">Book Activation Error</p>
                <p className="text-red-300/90 leading-relaxed">{bookLoadError}</p>
              </div>
            </div>
            <button
              onClick={() => setBookLoadError(null)}
              className="p-1 rounded-lg text-red-400 hover:text-red-200 hover:bg-red-900/50 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Viewport */}
      <main
        className={
          isPlayFocusActive
            ? 'fixed inset-0 z-50 w-screen h-[100dvh] overflow-hidden bg-slate-950 p-0'
            : 'flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 pb-12'
        }
      >
        {/* Top-Level Section: My Library */}
        {activeView === 'books' && (
          <BookLibrary
            books={books}
            activeBookId={activeBook?.id || null}
            onSelectBook={handleSelectBook}
            onRefreshBooks={reloadData}
            onNavigateToPlay={() => navigateToView('play')}
          />
        )}

        {/* Story Play — stays mounted once entered so tab switches preserve exact beat, stage, draft, audio & generation */}
        {shouldKeepStoryEngineMounted(hasMountedPlayView, activeView) && (
          <div
            className={
              activeView === 'play'
                ? isPlayFocusActive
                  ? 'w-full h-full'
                  : undefined
                : 'hidden'
            }
            aria-hidden={activeView !== 'play'}
            data-story-view-active={activeView === 'play' ? 'true' : 'false'}
          >
            <StoryEngine
              isViewActive={activeView === 'play'}
              backgrounds={bookScopedBackgrounds}
              characters={bookScopedCharacters}
              allLibraryBackgrounds={backgrounds}
              allLibraryCharacters={characters}
              interactions={bookScopedInteractions}
              savedScenes={bookScopedScenes}
              initialScene={currentSceneForPlay}
              playSceneTrigger={playSceneTrigger}
              activeStory={activeStory}
              activeBook={activeBook}
              allBooks={books}
              onSelectBook={handleSelectBook}
              onUpdateActiveStory={handleUpdateActiveStory}
              onUpdateActiveBook={handleUpdateActiveBook}
              onCommitStoryProgress={handleCommitStoryProgress}
              onRefreshAssets={reloadData}
              onOpenStoryImport={() => setIsManageSourcesOpen(true)}
              onOpenManageSources={() => setIsManageSourcesOpen(true)}
              aiConfig={aiConfig}
              onSaveAiConfig={handleSaveAiConfig}
              onOpenAiSettings={() => setIsAiSettingsOpen(true)}
              onOpenSceneEditor={(scene) => {
                setSceneForEditor(scene);
                navigateToView('editor');
              }}
              onOpenDiary={() => navigateToView('diary')}
              onOpenPlannedEvents={() => {
                setTimelineInitialTab('planned');
                setTimelineTabNonce((n) => n + 1);
                navigateToView('timeline');
              }}
              onOpenMapEditor={() => navigateToView('maps')}
              isFocusMode={isFocusMode}
              onToggleFocusMode={toggleFocusMode}
              onExitFocusMode={exitFocusMode}
              hasExternalModalOpen={
                isStoryImportOpen ||
                isAiSettingsOpen ||
                isManageSourcesOpen ||
                isAccountModalOpen ||
                isMigrationModalOpen ||
                isConflictModalOpen ||
                isSnapshotsModalOpen
              }
            />
          </div>
        )}

        {/* Scene Editor */}
        {activeView === 'editor' && (
          <SceneEditor
            backgrounds={backgrounds}
            characters={characters}
            savedScenes={bookScopedScenes}
            activeBook={activeBook}
            allBooks={books}
            onRefreshScenes={reloadData}
            onSceneSaved={handleSceneSaved}
            onSceneDeleted={handleSceneDeleted}
            onBookUpdated={handleBookUpdatedFromEditor}
            onCharacterUpdated={handleCharacterUpdatedFromEditor}
            onPlayScene={handlePlayScene}
            initialScene={sceneForEditor}
          />
        )}

        {/* Asset Library */}
        {activeView === 'assets' && (
          <AssetManager
            backgrounds={backgrounds}
            characters={characters}
            interactions={interactions}
            books={books}
            activeBook={activeBook}
            scenes={savedScenes}
            stories={importedStories}
            onRefresh={reloadData}
            onBookUpdated={handleUpdateActiveBook}
            onSelectForScene={handleSelectBackgroundForScene}
          />
        )}

        {/* Personal Diary */}
        {activeView === 'diary' && (
          <PersonalDiaryView
            activeBook={activeBook}
            activeStory={activeStory}
            onBookUpdated={(updatedBook) => {
              setActiveBook(updatedBook);
              setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
            }}
            onNavigateToBooks={() => navigateToView('books')}
            onNavigateToPlay={() => navigateToView('play')}
          />
        )}

        {/* Timeline & Schedule Engine */}
        {activeView === 'timeline' && (
          <TimelineScheduleWorkspace
            activeBook={activeBook}
            activeStory={activeStory}
            onUpdateBook={handleUpdateActiveBook}
            onUpdateBookAndStory={handleUpdateBookAndStory}
            suggestedLocations={bookScopedBackgrounds.map((bg) => bg.name)}
            initialTab={timelineInitialTab}
            initialTabNonce={timelineTabNonce}
            onNavigateToBooks={() => navigateToView('books')}
            onNavigateToPlay={() => navigateToView('play')}
            onLocateOnMap={(locationId) => {
              setMapFocusLocationId(locationId);
              setMapFocusNonce((n) => n + 1);
              navigateToView('maps');
            }}
          />
        )}

        {/* Hierarchical World Map Workspace (Book-Scoped) */}
        {activeView === 'maps' && (
          <WorldMapWorkspace
            activeBook={activeBook}
            bookBackgrounds={bookScopedBackgrounds}
            bookCharacters={bookScopedCharacters}
            onUpdateBook={handleUpdateActiveBook}
            onRefreshAssets={reloadData}
            onNavigateToBooks={() => navigateToView('books')}
            focusLocationId={mapFocusLocationId}
            focusNonce={mapFocusNonce}
          />
        )}
      </main>

      {/* Story Import Modal */}
      {isStoryImportOpen && (
        <StoryImportModal
          backgrounds={backgrounds}
          characters={characters}
          onImportComplete={handleImportComplete}
          onClose={() => setIsStoryImportOpen(false)}
        />
      )}

      {/* AI Settings Modal */}
      {isAiSettingsOpen && (
        <AiSettingsModal
          config={aiConfig}
          activeBook={activeBook}
          backgrounds={backgrounds}
          characters={characters}
          activeStory={activeStory}
          onSave={handleSaveAiConfig}
          onClose={() => setIsAiSettingsOpen(false)}
        />
      )}

      {/* Manage Imported Sources Modal */}
      {isManageSourcesOpen && activeBook && (
        <ManageSourcesModal
          book={activeBook}
          story={activeStory}
          onStoryUpdated={async (updated) => {
            setActiveStory(updated);
            await reloadData();
          }}
          onClose={() => setIsManageSourcesOpen(false)}
        />
      )}

      {/* Personal Account & Authentication Modal */}
      {isAccountModalOpen && (
        <AccountModal
          authState={authState}
          syncStatus={syncStatus}
          onClose={() => setIsAccountModalOpen(false)}
          onOpenMigrationModal={() => setIsMigrationModalOpen(true)}
          onOpenConflictModal={() => setIsConflictModalOpen(true)}
          onOpenSnapshotsModal={() => setIsSnapshotsModalOpen(true)}
          onSyncNow={async () => {
            await cloudSyncEngine.syncNow();
          }}
        />
      )}

      {/* First-Login Cloud Workspace Migration Modal */}
      {isMigrationModalOpen && authState.status === 'signed_in' && authState.user && (
        <CloudMigrationModal
          user={authState.user}
          onClose={() => {
            setIsMigrationModalOpen(false);
            void cloudSyncEngine.refreshStatus();
          }}
          onWorkspaceUpdated={async () => {
            await reloadData();
            await cloudSyncEngine.refreshStatus();
          }}
          onOpenConflictModal={() => setIsConflictModalOpen(true)}
        />
      )}

      {/* Unobtrusive Persistent Background Migration Indicator (clickable to reopen modal) */}
      {!isMigrationModalOpen &&
        authState.status === 'signed_in' &&
        authState.user &&
        migrationBgState.userId === authState.user.id &&
        (migrationBgState.isRunning ||
          (migrationBgState.result && !migrationBgState.result.ok)) && (
          <button
            type="button"
            onClick={() => setIsMigrationModalOpen(true)}
            className={`fixed bottom-4 right-4 z-40 max-w-sm px-3.5 py-2.5 rounded-xl border shadow-2xl backdrop-blur-md text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
              migrationBgState.isRunning
                ? 'bg-slate-900/95 hover:bg-slate-800/95 border-amber-500/50 text-amber-100'
                : 'bg-amber-950/95 hover:bg-amber-900/95 border-amber-600/60 text-amber-100'
            }`}
            title="Click to inspect cloud workspace migration"
          >
            {migrationBgState.isRunning ? (
              <RefreshCw className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <span className="flex items-center gap-1.5 truncate">
                  <CloudUpload className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    {migrationBgState.isRunning
                      ? 'Cloud Migration Running'
                      : `Migration Needs Attention (${migrationBgState.result?.failures.length || 0} failed)`}
                  </span>
                </span>
                {migrationBgState.isRunning && migrationBgState.progress && (
                  <span className="font-mono text-amber-300 shrink-0">
                    {migrationBgState.progress.percent}%
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                {migrationBgState.isRunning
                  ? migrationBgState.progress?.message || 'Synchronizing workspace...'
                  : 'Click to view complete error details and retry pending items'}
              </p>
            </div>
          </button>
        )}

      {/* Non-Destructive Sync Conflict Resolution Modal */}
      {isConflictModalOpen && authState.status === 'signed_in' && (
        <SyncConflictModal
          onClose={() => setIsConflictModalOpen(false)}
          onResolved={async () => {
            await reloadData();
            await cloudSyncEngine.refreshStatus();
          }}
        />
      )}

      {/* Local Workspace Recovery Snapshots Modal */}
      {isSnapshotsModalOpen && (
        <RecoverySnapshotsModal
          userId={authState.status === 'signed_in' && authState.user ? authState.user.id : null}
          onClose={() => setIsSnapshotsModalOpen(false)}
          onWorkspaceRestored={async () => {
            await reloadData();
            await cloudSyncEngine.refreshStatus();
          }}
        />
      )}
    </div>
  );
}
