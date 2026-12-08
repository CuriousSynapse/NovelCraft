import {
  BookRecord,
  ImportedStoryRecord,
  PendingAssetsRegistry,
} from '../types/vn';
import { IAssetRepository, assetRepository } from './storage/assetRepository';
import {
  dismissPendingCharacterFromRegistry,
  dismissPendingSceneFromRegistry,
  isCharacterDismissedInPending,
  isSceneDismissedInPending,
  matchesPendingEntry,
} from './assetMatcher';

export interface PersistPendingAssetsResult {
  nextRegistry: PendingAssetsRegistry;
  updatedStory: ImportedStoryRecord | null;
  updatedBook: BookRecord | null;
}

function mergeDismissedIds(a?: string[], b?: string[]): string[] {
  return Array.from(new Set([...(a || []), ...(b || [])].filter(Boolean)));
}

function buildSafeRegistryBase(
  currentRegistry?: PendingAssetsRegistry | null,
  persistedRegistry?: PendingAssetsRegistry | null
): PendingAssetsRegistry {
  const dismissedSceneIds = mergeDismissedIds(
    currentRegistry?.dismissedSceneIds,
    persistedRegistry?.dismissedSceneIds
  );
  const dismissedCharacterIds = mergeDismissedIds(
    currentRegistry?.dismissedCharacterIds,
    persistedRegistry?.dismissedCharacterIds
  );

  const sourceScenes = currentRegistry?.scenes ?? persistedRegistry?.scenes ?? [];
  const sourceChars = currentRegistry?.characters ?? persistedRegistry?.characters ?? [];

  const preliminary: PendingAssetsRegistry = {
    scenes: [...sourceScenes],
    characters: [...sourceChars],
    ...(dismissedSceneIds.length > 0 ? { dismissedSceneIds } : {}),
    ...(dismissedCharacterIds.length > 0 ? { dismissedCharacterIds } : {}),
  };

  // Ensure anything previously dismissed stays excluded
  return {
    scenes: preliminary.scenes.filter(
      (s) => !isSceneDismissedInPending(preliminary, s.id, s.name)
    ),
    characters: preliminary.characters.filter(
      (c) => !isCharacterDismissedInPending(preliminary, c.id, c.name)
    ),
    ...(dismissedSceneIds.length > 0 ? { dismissedSceneIds } : {}),
    ...(dismissedCharacterIds.length > 0 ? { dismissedCharacterIds } : {}),
  };
}

/**
 * Persists an updated PendingAssetsRegistry to both the active ImportedStoryRecord
 * and BookRecord in IndexedDB using fresh reads so concurrent updates cannot
 * overwrite pendingAssets or accidentally alter characterIds/backgroundIds/history.
 */
export async function persistPendingAssetsRegistryUpdate(params: {
  nextRegistry: PendingAssetsRegistry;
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  repo?: IAssetRepository;
}): Promise<PersistPendingAssetsResult> {
  const { nextRegistry, activeBook, activeStory, repo = assetRepository } = params;
  const now = Date.now();

  let updatedStory: ImportedStoryRecord | null = null;
  let updatedBook: BookRecord | null = null;

  if (activeStory) {
    const latestStory = (await repo.getImportedStory(activeStory.id)) || activeStory;
    updatedStory = {
      ...latestStory,
      pendingAssets: nextRegistry,
      updatedAt: now,
    };
    await repo.saveImportedStory(updatedStory);
  }

  if (activeBook) {
    const latestBook = (await repo.getBook(activeBook.id)) || activeBook;
    updatedBook = {
      ...latestBook,
      pendingAssets: nextRegistry,
      updatedAt: now,
    };
    await repo.saveBook(updatedBook);
  }

  return {
    nextRegistry,
    updatedStory,
    updatedBook,
  };
}

/**
 * Dismisses a pending (uninitialized) scene entry without deleting any initialized
 * BackgroundAsset, SceneConfig, book.backgroundIds reference, or story history.
 */
export async function dismissPendingSceneAndPersist(params: {
  sceneId: string;
  sceneName?: string | null;
  currentRegistry?: PendingAssetsRegistry | null;
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  repo?: IAssetRepository;
}): Promise<PersistPendingAssetsResult> {
  const {
    sceneId,
    sceneName,
    currentRegistry,
    activeBook,
    activeStory,
    repo = assetRepository,
  } = params;

  const latestBook = activeBook ? await repo.getBook(activeBook.id) : null;
  const latestStory = activeStory ? await repo.getImportedStory(activeStory.id) : null;
  const persistedRegistry = latestBook?.pendingAssets || latestStory?.pendingAssets || null;

  const baseRegistry = buildSafeRegistryBase(currentRegistry, persistedRegistry);
  const matchedEntry = baseRegistry.scenes.find((s) =>
    matchesPendingEntry(s, sceneId, sceneName)
  );

  const nextRegistry = dismissPendingSceneFromRegistry(
    baseRegistry,
    sceneId,
    matchedEntry?.name || sceneName
  );

  return persistPendingAssetsRegistryUpdate({
    nextRegistry,
    activeBook: latestBook || activeBook,
    activeStory: latestStory || activeStory,
    repo,
  });
}

/**
 * Dismisses a pending (uninitialized) character entry without deleting any initialized
 * CharacterAsset, book.characterIds reference, or story history.
 */
export async function dismissPendingCharacterAndPersist(params: {
  characterId: string;
  characterName?: string | null;
  currentRegistry?: PendingAssetsRegistry | null;
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  repo?: IAssetRepository;
}): Promise<PersistPendingAssetsResult> {
  const {
    characterId,
    characterName,
    currentRegistry,
    activeBook,
    activeStory,
    repo = assetRepository,
  } = params;

  const latestBook = activeBook ? await repo.getBook(activeBook.id) : null;
  const latestStory = activeStory ? await repo.getImportedStory(activeStory.id) : null;
  const persistedRegistry = latestBook?.pendingAssets || latestStory?.pendingAssets || null;

  const baseRegistry = buildSafeRegistryBase(currentRegistry, persistedRegistry);
  const matchedEntry = baseRegistry.characters.find((c) =>
    matchesPendingEntry(c, characterId, characterName)
  );

  const nextRegistry = dismissPendingCharacterFromRegistry(
    baseRegistry,
    characterId,
    matchedEntry?.name || characterName
  );

  return persistPendingAssetsRegistryUpdate({
    nextRegistry,
    activeBook: latestBook || activeBook,
    activeStory: latestStory || activeStory,
    repo,
  });
}
