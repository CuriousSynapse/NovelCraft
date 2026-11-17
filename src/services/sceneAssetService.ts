import {
  BackgroundAsset,
  BookRecord,
  ImportedStoryRecord,
  PendingSceneAsset,
  SceneConfig,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import { normalizeAssetSlug } from './assetMatcher';

export interface DeleteSceneBackgroundResult {
  deletedId: string;
  deletedName: string;
  affectedBooksCount: number;
  affectedStoriesCount: number;
  affectedScenesCount: number;
}

function matchesDeletedBackground(
  candidateId: string | undefined | null,
  deletedBg: BackgroundAsset
): boolean {
  const trimmed = (candidateId || '').trim();
  if (!trimmed) return false;
  if (trimmed === deletedBg.id || trimmed.toLowerCase() === deletedBg.id.toLowerCase()) {
    return true;
  }
  const candidateSlug = normalizeAssetSlug(trimmed);
  const deletedSlug = normalizeAssetSlug(deletedBg.id);
  return Boolean(candidateSlug && deletedSlug && candidateSlug === deletedSlug);
}

function appendPendingSceneIfMissing(
  existing: PendingSceneAsset[] | undefined,
  deletedBg: BackgroundAsset,
  locationName: string,
  locationDescription: string,
  timestamp: number
): PendingSceneAsset[] {
  const list = [...(existing || [])];
  const targetSlug = normalizeAssetSlug(deletedBg.id || locationName);
  const alreadyPresent = list.some(
    (s) =>
      normalizeAssetSlug(s.id || s.name) === targetSlug ||
      normalizeAssetSlug(s.name) === normalizeAssetSlug(locationName)
  );
  if (alreadyPresent) {
    return list.map((s) =>
      normalizeAssetSlug(s.id || s.name) === targetSlug ? { ...s, skipped: false } : s
    );
  }
  return [
    ...list,
    {
      id: deletedBg.id,
      name: locationName,
      aliases: deletedBg.aliases ? [...deletedBg.aliases] : [],
      description: locationDescription,
      detectedAt: timestamp,
      skipped: false,
    },
  ];
}

/**
 * Permanently deletes a scene background asset from storage and safely reconciles
 * references across all books, story continuation points, and saved scenes:
 * - Verifies asset existence and deletes it from IndexedDB first (fails safely on error).
 * - Preserves shared/unrelated books and assets.
 * - Clears deleted backgroundId references on affected stories/books/scenes without
 *   substituting an unrelated background.
 * - Adds the missing scene location to pendingAssets so Story Play shows the missing
 *   placeholder and allows re-initialization.
 * - Leaves all existing story conversation history (parsedMessages) untouched.
 */
export async function deleteSceneBackgroundAsset(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<DeleteSceneBackgroundResult> {
  const targetId = (id || '').trim();
  if (!targetId) {
    throw new Error('Scene background ID is required for deletion.');
  }

  const existingBg = await repo.getBackground(targetId);
  if (!existingBg) {
    throw new Error(`Scene background "${targetId}" was not found in storage.`);
  }

  // Step 1: Delete the background record and its unshared blob from storage first.
  // If IndexedDB fails, an error is thrown before any book/story/scene references are modified.
  await repo.deleteBackground(existingBg.id);

  // Confirm permanent removal from storage
  const verifyGone = await repo.getBackground(existingBg.id);
  if (verifyGone) {
    throw new Error(`Storage failed to remove scene background "${existingBg.name}".`);
  }

  const now = Date.now();
  const [allBooks, allStories, allScenes] = await Promise.all([
    repo.getBooks(),
    repo.getImportedStories(),
    repo.getScenes(),
  ]);

  const storyMap = new Map<string, ImportedStoryRecord>(
    allStories.map((s) => [s.id, s])
  );
  const updatedStoryIds = new Set<string>();
  let affectedBooksCount = 0;
  let affectedStoriesCount = 0;
  let affectedScenesCount = 0;

  // Step 2: Reconcile Book records & their linked active stories
  for (const book of allBooks) {
    let bookModified = false;
    let nextBook: BookRecord = { ...book };

    if (
      Array.isArray(book.backgroundIds) &&
      book.backgroundIds.some((bid) => matchesDeletedBackground(bid, existingBg))
    ) {
      nextBook.backgroundIds = book.backgroundIds.filter(
        (bid) => !matchesDeletedBackground(bid, existingBg)
      );
      bookModified = true;
    }

    const linkedStory = book.activeStoryId ? storyMap.get(book.activeStoryId) : undefined;
    if (
      linkedStory &&
      linkedStory.continuationPoint &&
      matchesDeletedBackground(linkedStory.continuationPoint.backgroundId, existingBg) &&
      (existingBg.isShared !== false ||
        existingBg.bookId === book.id ||
        (book.backgroundIds || []).some((bid) => matchesDeletedBackground(bid, existingBg)))
    ) {
      const preservedLocationName =
        linkedStory.continuationPoint.locationName || existingBg.name;
      const preservedDescription =
        linkedStory.continuationPoint.locationDescription || existingBg.description || '';

      const nextStoryPendingScenes = appendPendingSceneIfMissing(
        linkedStory.pendingAssets?.scenes,
        existingBg,
        preservedLocationName,
        preservedDescription,
        now
      );

      const updatedStory: ImportedStoryRecord = {
        ...linkedStory,
        updatedAt: now,
        continuationPoint: {
          ...linkedStory.continuationPoint,
          backgroundId: '',
          locationName: preservedLocationName,
          locationDescription: preservedDescription || undefined,
        },
        pendingAssets: {
          scenes: nextStoryPendingScenes,
          characters: [...(linkedStory.pendingAssets?.characters || [])],
        },
      };

      await repo.saveImportedStory(updatedStory);
      storyMap.set(updatedStory.id, updatedStory);
      updatedStoryIds.add(updatedStory.id);
      affectedStoriesCount++;

      nextBook.pendingAssets = {
        scenes: appendPendingSceneIfMissing(
          book.pendingAssets?.scenes,
          existingBg,
          preservedLocationName,
          preservedDescription,
          now
        ),
        characters: [...(book.pendingAssets?.characters || [])],
      };
      bookModified = true;
    }

    if (bookModified) {
      nextBook.updatedAt = now;
      await repo.saveBook(nextBook);
      affectedBooksCount++;
    }
  }

  // Step 3: Reconcile any remaining unlinked stories referencing the deleted background
  for (const story of allStories) {
    if (updatedStoryIds.has(story.id)) continue;
    if (
      story.continuationPoint &&
      matchesDeletedBackground(story.continuationPoint.backgroundId, existingBg)
    ) {
      const preservedLocationName =
        story.continuationPoint.locationName || existingBg.name;
      const preservedDescription =
        story.continuationPoint.locationDescription || existingBg.description || '';

      const updatedStory: ImportedStoryRecord = {
        ...story,
        updatedAt: now,
        continuationPoint: {
          ...story.continuationPoint,
          backgroundId: '',
          locationName: preservedLocationName,
          locationDescription: preservedDescription || undefined,
        },
        pendingAssets: {
          scenes: appendPendingSceneIfMissing(
            story.pendingAssets?.scenes,
            existingBg,
            preservedLocationName,
            preservedDescription,
            now
          ),
          characters: [...(story.pendingAssets?.characters || [])],
        },
      };

      await repo.saveImportedStory(updatedStory);
      affectedStoriesCount++;
    }
  }

  // Step 4: Clear deleted background references in saved SceneConfigs without substituting another background
  for (const scene of allScenes) {
    if (matchesDeletedBackground(scene.backgroundId, existingBg)) {
      const updatedScene: SceneConfig = {
        ...scene,
        backgroundId: '',
        updatedAt: now,
      };
      await repo.saveScene(updatedScene);
      affectedScenesCount++;
    }
  }

  return {
    deletedId: existingBg.id,
    deletedName: existingBg.name,
    affectedBooksCount,
    affectedStoriesCount,
    affectedScenesCount,
  };
}
