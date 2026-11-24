import { BookRecord, CharacterAsset, SceneCharacterPlacement, SceneConfig } from '../types/vn';
import { normalizeAssetSlug, normalizeComparisonKey, resolveCharacterAsset } from './assetMatcher';
import { assetRepository, IAssetRepository } from './storage/assetRepository';

export const STARTER_SCENE_IDS = new Set([
  'scene_confrontation_night',
  'scene_great_hall_feast',
]);

/**
 * Determines whether a SceneConfig belongs to / should be shown for the given book.
 * - Book-owned scenes (`scene.bookId === book.id`) always belong to that book.
 * - Scenes explicitly owned by a DIFFERENT book (`scene.bookId && scene.bookId !== book.id`) are excluded.
 * - Shared starter templates (`!scene.bookId && STARTER_SCENE_IDS.has(scene.id)`) remain available
 *   unless this book already has its own customized copy (`sourceSceneId === scene.id`).
 */
export function isSceneAccessibleToBook(
  scene: SceneConfig,
  book?: BookRecord | null,
  bookCustomizedStarterIds?: Set<string>
): boolean {
  if (!book) return true;
  if (scene.bookId === book.id) return true;
  if (scene.bookId && scene.bookId !== book.id) return false;

  if (book.sceneIds && book.sceneIds.includes(scene.id)) {
    return true;
  }

  if (STARTER_SCENE_IDS.has(scene.id)) {
    if (bookCustomizedStarterIds && bookCustomizedStarterIds.has(scene.id)) {
      return false;
    }
    return true;
  }

  // Legacy custom scenes saved before bookId scoping remain accessible unless claimed elsewhere
  return true;
}

/**
 * Filters scenes for the active book while preventing duplicate starter templates once customized.
 */
export function filterScenesForBook(
  allScenes: SceneConfig[],
  book?: BookRecord | null
): SceneConfig[] {
  if (!book) return allScenes;

  const bookCustomizedStarterIds = new Set<string>();
  for (const s of allScenes) {
    if (s.bookId === book.id && s.sourceSceneId) {
      bookCustomizedStarterIds.add(s.sourceSceneId);
    }
  }

  return allScenes.filter((s) => isSceneAccessibleToBook(s, book, bookCustomizedStarterIds));
}

/**
 * Resolves a deterministic, book-scoped storage target for a scene so editing a starter
 * template inside one book clones-on-write without mutating other books' scenes.
 */
export function resolveSceneStorageTarget(
  scene: SceneConfig,
  activeBook?: BookRecord | null
): {
  targetScene: SceneConfig;
  clonedFromStarterId: string | null;
} {
  const normalizedId =
    scene.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || `scene_${Date.now()}`;

  const clonedPlacements: SceneCharacterPlacement[] = (scene.characters || []).map((placement) => ({
    ...placement,
  }));

  const clonedOverrides = scene.characterOverrides
    ? Object.fromEntries(
        Object.entries(scene.characterOverrides).map(([k, v]) => [k, { ...v }])
      )
    : undefined;

  if (!activeBook) {
    return {
      targetScene: {
        ...scene,
        id: normalizedId,
        characters: clonedPlacements,
        ...(clonedOverrides !== undefined ? { characterOverrides: clonedOverrides } : {}),
      },
      clonedFromStarterId: null,
    };
  }

  if (scene.bookId === activeBook.id) {
    return {
      targetScene: {
        ...scene,
        id: normalizedId,
        bookId: activeBook.id,
        characters: clonedPlacements,
        ...(clonedOverrides !== undefined ? { characterOverrides: clonedOverrides } : {}),
      },
      clonedFromStarterId: null,
    };
  }

  // Clone-on-write when editing an unowned starter scene or a scene from another book
  const isUnownedStarter = !scene.bookId && STARTER_SCENE_IDS.has(normalizedId);
  const belongsToOtherBook = Boolean(scene.bookId && scene.bookId !== activeBook.id);

  if (isUnownedStarter || belongsToOtherBook) {
    const bookSuffix = normalizeAssetSlug(activeBook.id).slice(-16) || 'book';
    const baseId = scene.sourceSceneId || normalizedId;
    const scopedId = `${baseId}__${bookSuffix}`;
    return {
      targetScene: {
        ...scene,
        id: scopedId,
        bookId: activeBook.id,
        sourceSceneId: baseId,
        characters: clonedPlacements,
        ...(clonedOverrides !== undefined ? { characterOverrides: clonedOverrides } : {}),
      },
      clonedFromStarterId: isUnownedStarter ? normalizedId : null,
    };
  }

  return {
    targetScene: {
      ...scene,
      id: normalizedId,
      bookId: activeBook.id,
      characters: clonedPlacements,
      ...(clonedOverrides !== undefined ? { characterOverrides: clonedOverrides } : {}),
    },
    clonedFromStarterId: null,
  };
}

/**
 * Persists a scene configuration (including every character's customX, customY, scale, flip, etc.)
 * to IndexedDB scoped to the active book, updates BookRecord.sceneIds and BookRecord.lastEditedSceneId.
 */
export async function persistSceneForBook(
  scene: SceneConfig,
  activeBook?: BookRecord | null,
  repo: IAssetRepository = assetRepository
): Promise<{
  savedScene: SceneConfig;
  updatedBook: BookRecord | null;
}> {
  const now = Date.now();
  const { targetScene, clonedFromStarterId } = resolveSceneStorageTarget(scene, activeBook);

  const savedScene: SceneConfig = {
    ...targetScene,
    name: targetScene.name.trim() || 'Untitled Scene',
    createdAt: targetScene.createdAt || now,
    updatedAt: now,
  };

  await repo.saveScene(savedScene);

  if (!activeBook) {
    return { savedScene, updatedBook: null };
  }

  const latestBook = (await repo.getBook(activeBook.id)) || activeBook;
  const currentSceneIds = (latestBook.sceneIds || []).filter(
    (id) => !clonedFromStarterId || id !== clonedFromStarterId
  );
  if (!currentSceneIds.includes(savedScene.id)) {
    currentSceneIds.push(savedScene.id);
  }

  const updatedBook: BookRecord = {
    ...latestBook,
    sceneIds: currentSceneIds,
    lastEditedSceneId: savedScene.id,
    updatedAt: now,
  };

  await repo.saveBook(updatedBook);

  return { savedScene, updatedBook };
}

/**
 * Deletes a scene and cleanly detaches it from the active book metadata.
 */
export async function deleteSceneForBook(
  sceneId: string,
  activeBook?: BookRecord | null,
  repo: IAssetRepository = assetRepository
): Promise<BookRecord | null> {
  await repo.deleteScene(sceneId);

  if (!activeBook) return null;

  const latestBook = (await repo.getBook(activeBook.id)) || activeBook;
  const nextSceneIds = (latestBook.sceneIds || []).filter((id) => id !== sceneId);
  const nextLastEdited =
    latestBook.lastEditedSceneId === sceneId ? nextSceneIds[0] : latestBook.lastEditedSceneId;

  const updatedBook: BookRecord = {
    ...latestBook,
    sceneIds: nextSceneIds,
    lastEditedSceneId: nextLastEdited,
    updatedAt: Date.now(),
  };

  await repo.saveBook(updatedBook);
  return updatedBook;
}

/**
 * Resolves the authoritative initial scene when opening Scene Editor:
 * - Prefers the persisted copy from `bookScenes` (matching explicitInitialScene by id/sourceSceneId,
 *   then activeBook.lastEditedSceneId, then first scene in bookScenes).
 * - Never overwrites saved customX/customY values with defaults.
 */
export function resolveInitialSceneForBook(
  bookScenes: SceneConfig[],
  explicitInitialScene?: SceneConfig | null,
  activeBook?: BookRecord | null
): SceneConfig | null {
  if (explicitInitialScene) {
    const persistedMatch =
      bookScenes.find((s) => s.id === explicitInitialScene.id) ||
      bookScenes.find((s) => s.sourceSceneId && s.sourceSceneId === explicitInitialScene.id);
    if (persistedMatch) return persistedMatch;
    return explicitInitialScene;
  }

  if (activeBook?.lastEditedSceneId) {
    const lastEdited =
      bookScenes.find((s) => s.id === activeBook.lastEditedSceneId) ||
      bookScenes.find(
        (s) => s.sourceSceneId && s.sourceSceneId === activeBook.lastEditedSceneId
      );
    if (lastEdited) return lastEdited;
  }

  if (bookScenes.length > 0) {
    return bookScenes[0];
  }

  return null;
}

/**
 * Determines whether an unowned starter scene template is explicitly associated with a book.
 * Prevents Hogwarts starter scenes (with Draco & Hermione) from silently leaking into
 * independent user books on fresh local IndexedDB origins when a turn has an empty or generic background.
 */
export function isStarterSceneEligibleForAutoPlay(
  scene: SceneConfig,
  activeBook?: BookRecord | null,
  explicitSceneId?: string
): boolean {
  if (!STARTER_SCENE_IDS.has(scene.id) || Boolean(scene.bookId)) {
    return true;
  }
  if (!activeBook) {
    return true;
  }
  if (explicitSceneId && (scene.id === explicitSceneId || scene.sourceSceneId === explicitSceneId)) {
    return true;
  }
  if (activeBook.lastEditedSceneId === scene.id) {
    return true;
  }
  if (Array.isArray(activeBook.sceneIds) && activeBook.sceneIds.includes(scene.id)) {
    return true;
  }
  // Allow starter scenes if the book explicitly links at least one character from that starter scene
  const bookCharIds = new Set((activeBook.characterIds || []).map((id) => id.toLowerCase().trim()));
  const starterCharIds = (scene.characters || []).map((c) => c.characterId.toLowerCase().trim());
  if (bookCharIds.size > 0 && starterCharIds.some((id) => bookCharIds.has(id))) {
    return true;
  }
  // If this book already defines its own characters/backgrounds/scenes unrelated to the starter template,
  // do NOT silently adopt the unowned starter scene.
  const hasBookOwnAssets =
    bookCharIds.size > 0 ||
    (activeBook.backgroundIds?.length || 0) > 0 ||
    (activeBook.sceneIds?.length || 0) > 0;
  if (hasBookOwnAssets) {
    return false;
  }
  return false;
}

/**
 * Finds the authoritative saved SceneConfig for StoryPlay given the current turn's sceneId / backgroundId
 * and the active book's scoped scenes.
 * Priority:
 * 1. Exact sceneId (or sourceSceneId) match
 * 2. Book's lastEditedSceneId if it matches the current backgroundId
 * 3. Most recently updated book-owned or explicitly linked scene matching backgroundId
 */
export function findAuthoritativeSceneForPlay(
  bookScenes: SceneConfig[],
  activeBook?: BookRecord | null,
  criteria?: {
    explicitSceneId?: string;
    backgroundId?: string;
    locationName?: string;
  }
): SceneConfig | null {
  if (!bookScenes || bookScenes.length === 0) return null;

  const byRecencyAndOwnership = (a: SceneConfig, b: SceneConfig) => {
    const aOwned = activeBook && a.bookId === activeBook.id ? 1 : 0;
    const bOwned = activeBook && b.bookId === activeBook.id ? 1 : 0;
    if (aOwned !== bOwned) return bOwned - aOwned;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  };

  const rawBg = (criteria?.backgroundId || '').trim();
  const normalizedBgKey = normalizeComparisonKey(rawBg);
  const normalizedBgSlug = normalizeAssetSlug(rawBg);
  const rawLocName = (criteria?.locationName || '').trim();
  const normalizedLocKey = normalizeComparisonKey(rawLocName);
  const normalizedLocSlug = normalizeAssetSlug(rawLocName);

  const isRealRequestedBg = Boolean(
    rawBg && rawBg !== 'default_bg' && rawBg !== 'none' && rawBg !== 'unknown' && rawBg !== 'unknown_location'
  );

  const sceneMatchesBackground = (s: SceneConfig): boolean => {
    if (!isRealRequestedBg) return false;
    if (s.backgroundId === rawBg) return true;
    if (normalizedBgSlug && normalizeAssetSlug(s.backgroundId) === normalizedBgSlug) return true;
    if (normalizedBgKey && normalizeComparisonKey(s.backgroundId) === normalizedBgKey) return true;
    return false;
  };

  const sceneMatchesLocationName = (s: SceneConfig): boolean => {
    if (!rawLocName) return false;
    if (normalizedLocSlug && normalizeAssetSlug(s.name) === normalizedLocSlug) return true;
    if (normalizedLocKey && normalizeComparisonKey(s.name) === normalizedLocKey) return true;
    if (normalizedLocSlug && normalizeAssetSlug(s.backgroundId) === normalizedLocSlug) return true;
    return false;
  };

  if (criteria?.explicitSceneId) {
    const targetId = criteria.explicitSceneId.trim();
    const idMatches = bookScenes
      .filter((s) => s.id === targetId || s.sourceSceneId === targetId)
      .sort(byRecencyAndOwnership);
    if (idMatches.length > 0) {
      const candidate = idMatches[0];
      // CRITICAL: Never let a stale explicitSceneId (e.g. previous corridor scene) overwrite a
      // genuine transition to a different requested backgroundId / locationName!
      if (!isRealRequestedBg || sceneMatchesBackground(candidate) || sceneMatchesLocationName(candidate)) {
        return candidate;
      }
    }
  }

  if (isRealRequestedBg || rawLocName) {
    if (activeBook?.lastEditedSceneId) {
      const lastEdited = bookScenes.find(
        (s) =>
          s.id === activeBook.lastEditedSceneId ||
          s.sourceSceneId === activeBook.lastEditedSceneId
      );
      if (lastEdited && (sceneMatchesBackground(lastEdited) || sceneMatchesLocationName(lastEdited))) {
        return lastEdited;
      }
    }

    const bgMatches = bookScenes
      .filter(
        (s) =>
          isStarterSceneEligibleForAutoPlay(s, activeBook, criteria?.explicitSceneId) &&
          (sceneMatchesBackground(s) || sceneMatchesLocationName(s))
      )
      .sort(byRecencyAndOwnership);

    if (bgMatches.length > 0) {
      return bgMatches[0];
    }

    return null;
  }

  // Generic placeholder turn without an explicit background yet:
  // ONLY fall back to scenes owned by or explicitly linked to activeBook (never unowned starter templates!)
  const eligibleFallbackScenes = activeBook
    ? bookScenes.filter((s) => isStarterSceneEligibleForAutoPlay(s, activeBook, criteria?.explicitSceneId))
    : bookScenes;

  if (eligibleFallbackScenes.length === 0) {
    return null;
  }

  return resolveInitialSceneForBook(eligibleFallbackScenes, null, activeBook);
}

/**
 * Merges a StoryPlay turn's characters with the authoritative SceneConfig staging data so
 * StoryPlay and Scene Editor always render identical position, scale, flip, outfit, and layer order.
 */
export function resolveAuthoritativeStagingForPlay(params: {
  turnCharacters: SceneCharacterPlacement[];
  authoritativeScene: SceneConfig | null;
  allCharacters: CharacterAsset[];
  storyUpdatedAt?: number;
  activeSpeaker?: string;
  explicitSceneMatch?: boolean;
}): SceneCharacterPlacement[] {
  const {
    turnCharacters,
    authoritativeScene,
    allCharacters,
    storyUpdatedAt,
    activeSpeaker,
    explicitSceneMatch = false,
  } = params;

  const getCanonicalCharKey = (placement: SceneCharacterPlacement): string => {
    const resolved = resolveCharacterAsset(
      placement.characterId,
      placement.characterName,
      allCharacters
    );
    return resolved?.id || normalizeAssetSlug(placement.characterId || placement.characterName || '');
  };

  const resolveSpeakingState = (
    placement: SceneCharacterPlacement,
    fallbackSpeaking?: boolean
  ): boolean => {
    if (activeSpeaker && activeSpeaker.trim()) {
      const charObj = resolveCharacterAsset(
        placement.characterId,
        placement.characterName,
        allCharacters
      );
      const speakerLower = activeSpeaker.toLowerCase().trim();
      const charNameLower = (charObj?.name || placement.characterName || placement.characterId)
        .toLowerCase()
        .trim();
      if (
        charNameLower === speakerLower ||
        placement.characterId.toLowerCase().trim() === speakerLower ||
        (speakerLower.length > 2 && charNameLower.includes(speakerLower))
      ) {
        return true;
      }
      return false;
    }
    return Boolean(fallbackSpeaking);
  };

  if (!authoritativeScene) {
    return (turnCharacters || []).map((c) => {
      const charObj = resolveCharacterAsset(c.characterId, c.characterName, allCharacters);
      return {
        ...c,
        characterName: c.characterName || charObj?.name,
        scale: c.scale ?? 1.0,
        yOffset: c.yOffset ?? 0,
        isSpeaking: resolveSpeakingState(c, c.isSpeaking),
      };
    });
  }

  const scenePlacements = authoritativeScene.characters || [];
  const sceneIsNewerThanStory =
    explicitSceneMatch ||
    (Boolean(authoritativeScene.bookId) &&
      (authoritativeScene.updatedAt || 0) > (storyUpdatedAt || 0));

  if (sceneIsNewerThanStory) {
    return scenePlacements.map((sp) => {
      const charObj = resolveCharacterAsset(sp.characterId, sp.characterName, allCharacters);
      return {
        characterId: sp.characterId,
        characterName: sp.characterName || charObj?.name,
        expression: sp.expression,
        outfitId: sp.outfitId,
        position: sp.position,
        customX: sp.customX,
        customY: sp.customY,
        scale: sp.scale ?? 1.0,
        yOffset: sp.yOffset ?? 0,
        flipped: sp.flipped,
        isSpeaking: activeSpeaker ? resolveSpeakingState(sp, sp.isSpeaking) : Boolean(sp.isSpeaking),
      };
    });
  }

  // Story turn ran after scene edit: preserve turn roster/expressions while applying
  // authoritative scene staging transforms (position, customX/Y, scale, flipped, outfit, layer order)
  const sceneByKey = new Map<string, { placement: SceneCharacterPlacement; layerIndex: number }>();
  scenePlacements.forEach((sp, idx) => {
    const key = getCanonicalCharKey(sp);
    if (key && !sceneByKey.has(key)) {
      sceneByKey.set(key, { placement: sp, layerIndex: idx });
    }
  });

  const mergedWithOrder = (turnCharacters || []).map((tc, originalIdx) => {
    const charObj = resolveCharacterAsset(tc.characterId, tc.characterName, allCharacters);
    const key = getCanonicalCharKey(tc);
    const match = key ? sceneByKey.get(key) : undefined;

    if (!match) {
      return {
        originalIdx,
        layerOrder: 1000 + originalIdx,
        placement: {
          ...tc,
          characterName: tc.characterName || charObj?.name,
          scale: tc.scale ?? 1.0,
          yOffset: tc.yOffset ?? 0,
          isSpeaking: resolveSpeakingState(tc, tc.isSpeaking),
        },
      };
    }

    const sp = match.placement;
    return {
      originalIdx,
      layerOrder: match.layerIndex,
      placement: {
        ...tc,
        characterName: tc.characterName || sp.characterName || charObj?.name,
        outfitId: sp.outfitId ?? tc.outfitId,
        position: sp.position,
        customX: sp.customX,
        customY: sp.customY,
        scale: sp.scale ?? tc.scale ?? 1.0,
        yOffset: sp.yOffset ?? tc.yOffset ?? 0,
        flipped: sp.flipped,
        isSpeaking: resolveSpeakingState(tc, tc.isSpeaking ?? sp.isSpeaking),
      },
    };
  });

  mergedWithOrder.sort((a, b) => a.layerOrder - b.layerOrder);
  return mergedWithOrder.map((item) => item.placement);
}
