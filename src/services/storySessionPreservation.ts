import type { BookRecord, ImportedStoryRecord } from '../types/vn';

export type AppWorkspaceView =
  | 'books'
  | 'play'
  | 'editor'
  | 'assets'
  | 'diary'
  | 'timeline'
  | 'maps';

/**
 * Canonical story-sync key used consistently across StoryEngine's sync effect,
 * commit handlers, metadata save handlers, and pre-dispatch diagnostics.
 */
export function buildStorySyncKey(
  bookId: string | null | undefined,
  storyId: string | null | undefined,
  updatedAt: number | null | undefined
): string {
  if (!storyId) return '';
  return `${bookId || 'no_book'}_${storyId}_${updatedAt ?? 0}`;
}

/**
 * Fingerprints ONLY the turn-bearing fields of an ImportedStoryRecord
 * (conversation messages and continuationPoint beat state).
 * Metadata-only updates (storyMemory, canonSettings, pendingAssets, updatedAt)
 * produce the exact same signature so they never reset the player's active beat.
 */
export function buildStoryTurnContentSignature(
  story: ImportedStoryRecord | null | undefined
): string {
  if (!story) return '';
  const messages = Array.isArray(story.parsedMessages) ? story.parsedMessages : [];
  const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const cp = story.continuationPoint;
  const segCount = Array.isArray(cp?.segments) ? cp.segments.length : 0;
  const lastSegText =
    segCount > 0
      ? String(cp?.segments?.[segCount - 1]?.text || cp?.segments?.[segCount - 1]?.narration || '').slice(0, 64)
      : '';

  return [
    story.id,
    messages.length,
    lastMsg?.id || '',
    String(lastMsg?.content || '').length,
    cp?.lastRequestId || '',
    cp?.lastPlayerActionId || '',
    cp?.sceneId || '',
    cp?.backgroundId || '',
    String(cp?.lastDialogue || '').slice(0, 80),
    String(cp?.narration || '').slice(0, 80),
    segCount,
    lastSegText,
  ].join('|');
}

export interface StorySyncDecisionInput {
  previousSyncKey: string;
  nextSyncKey: string;
  previousBookId: string | null | undefined;
  nextBookId: string | null | undefined;
  previousStoryId: string | null | undefined;
  nextStoryId: string | null | undefined;
  previousTurnSignature: string;
  nextTurnSignature: string;
  isHistoryPolluted: boolean;
  alreadyRepairedStory: boolean;
}

/**
 * Decides whether an incoming activeBook/activeStory prop change represents a real
 * story/turn reload (book switch, transcript import, cloud sync new turns, backup restore)
 * versus a metadata/asset refresh that must preserve the user's current beat & playback state.
 */
export function shouldResetStoryBeatOnSync(input: StorySyncDecisionInput): boolean {
  if (!input.nextSyncKey) return false;

  // First sync after mount or book/story identity change always syncs cleanly
  if (
    !input.previousSyncKey ||
    (input.previousBookId || 'no_book') !== (input.nextBookId || 'no_book') ||
    (input.previousStoryId || '') !== (input.nextStoryId || '')
  ) {
    return true;
  }

  // Exact same sync key -> fast-path no-op (e.g., AssetManager reloadData)
  if (input.previousSyncKey === input.nextSyncKey) {
    return false;
  }

  // Polluted history that hasn't been repaired yet still needs sanitization pass
  if (input.isHistoryPolluted && !input.alreadyRepairedStory) {
    return true;
  }

  // Only reset active beat if actual messages or continuationPoint turn content changed
  return input.previousTurnSignature !== input.nextTurnSignature;
}

/**
 * Keeps StoryEngine mounted once the player has entered Story Mode so switching
 * to Assets, Maps, Timeline, Diary, Scene Editor, or Library preserves the full
 * in-memory session (beat index, dialogue/narrative stage, choices, unsent draft,
 * in-flight AI generation, and audio playback state).
 */
export function shouldKeepStoryEngineMounted(
  hasVisitedPlayView: boolean,
  activeView: AppWorkspaceView
): boolean {
  return hasVisitedPlayView || activeView === 'play';
}

/**
 * Prevents hidden StoryEngine keyboard listeners (Space / Enter) from intercepting
 * keypresses while the user is working in Assets, Maps, Timeline, Diary, or Editor.
 */
export function shouldHandleStoryPlayKeyShortcuts(isViewActive: boolean): boolean {
  return Boolean(isViewActive);
}

/**
 * Returns true when selecting a book in My Library targets the ALREADY active
 * book and linked story, allowing navigation back to Play without touching
 * activeStory.updatedAt or resetting the active beat.
 */
export function shouldPreserveSessionOnBookSelect(
  targetBookId: string,
  activeBook: BookRecord | null | undefined,
  activeStory: ImportedStoryRecord | null | undefined
): boolean {
  if (!targetBookId || !activeBook || !activeStory) return false;
  return activeBook.id === targetBookId && activeBook.activeStoryId === activeStory.id;
}
