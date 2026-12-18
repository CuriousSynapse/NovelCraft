/**
 * Read-Only Beat Navigation Service for Story Mode
 *
 * Maintains a strict architectural separation between:
 *  1. The AUTHORITATIVE story position (`authoritativeBeatId`, `currentTurn`, `currentSegmentIndex`)
 *  2. The CURRENTLY VIEWED beat (`viewingBeatId`)
 *
 * Navigating to an earlier beat is strictly read-only inspection:
 *  - Never mutates Story Memory, relationships, character knowledge, locations, timeline, or Planned Events.
 *  - Never rewrites or regenerates stored beat narration, dialogue, speaker, or presentation metadata.
 *  - Never moves the authoritative story pointer backwards or triggers AI generation.
 *  - Disables choices and player submission while viewing any historical beat, and restores
 *    full interactivity as soon as the player returns to the authoritative latest beat.
 */

import type {
  ImportedMessage,
  ImportedStoryRecord,
  SceneCharacterPlacement,
  StoryTurn,
} from '../types/vn';

export type NavigableBeatSource = 'history_message' | 'current_turn_segment';

export interface NavigableBeatEntry {
  /** Stable beat identifier (never a fragile array index alone) */
  id: string;
  /** 0-based index within the navigable beat list */
  index: number;
  /** 1-based user-facing beat number */
  beatNumber: number;
  source: NavigableBeatSource;
  /** Segment index within currentTurn.segments when source === 'current_turn_segment' */
  segmentIndex?: number;
  turnId?: string;
  messageId?: string;
  speaker: string;
  dialogue: string;
  narration: string;
  /** True only for the authoritative latest beat of the active story */
  isLatest: boolean;
  /** True if this beat belongs to the active currentTurn */
  isCurrentTurn: boolean;
  /** Optional stored presentation state for faithful read-only display */
  backgroundId?: string;
  locationName?: string;
  locationDescription?: string;
  characters?: SceneCharacterPlacement[];
  expression?: string;
  emotion?: string;
  vocalDelivery?: string;
  timestamp?: number | string;
}

export interface BeatNavigationStateResult {
  beats: NavigableBeatEntry[];
  /** Stable ID of the authoritative live story position */
  authoritativeBeatId: string | null;
  /** Stable ID of the final/latest generated beat */
  latestBeatId: string | null;
  /** The beat currently being displayed on stage */
  activeBeat: NavigableBeatEntry | null;
  /** The authoritative beat the story will continue from */
  authoritativeBeat: NavigableBeatEntry | null;
  /** 0-based index of the currently displayed beat */
  viewedIndex: number;
  /** 0-based index of the authoritative beat */
  authoritativeIndex: number;
  /** 0-based index of the latest beat */
  latestIndex: number;
  /** True whenever the player is inspecting an earlier beat in read-only history mode */
  isViewingHistoricalBeat: boolean;
  /** True when the player can jump back to the authoritative latest beat */
  canReturnToLatest: boolean;
  /** True ONLY when viewing the authoritative latest beat (enables choices & player input) */
  isInteractiveLatestBeat: boolean;
}

export interface BeatDotClickDecision {
  /** Next `viewingBeatId` state (`null` means live authoritative beat) */
  nextViewingBeatId: string | null;
  /** Optional new `currentSegmentIndex` ONLY when advancing forward within the already-generated currentTurn */
  nextCurrentSegmentIndex?: number;
  /** Always false: beat navigation NEVER triggers AI generation */
  shouldTriggerAiGeneration: false;
  /** True when entering or staying in read-only historical inspection */
  enteredHistoricalView: boolean;
}

const EXCLUDED_CLASSIFICATIONS = new Set([
  'system_instruction',
  'story_bible',
  'prompt_context',
]);

function normalizeCompareText(value?: string): string {
  return (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function buildBeatSignature(speaker?: string, dialogue?: string, narration?: string): string {
  return `${normalizeCompareText(speaker)}|${normalizeCompareText(dialogue)}|${normalizeCompareText(
    narration
  )}`;
}

/**
 * Extracts original stored dialogue & narration from an ImportedMessage without rewriting it.
 */
function extractStoredMessageBeatFields(msg: ImportedMessage): {
  speaker: string;
  dialogue: string;
  narration: string;
} {
  const isNarrationOnly =
    msg.classification === 'narration' ||
    (!msg.speaker || msg.speaker.toLowerCase() === 'narrator');
  if (isNarrationOnly && !msg.narrative) {
    return {
      speaker: '',
      dialogue: '',
      narration: msg.content || '',
    };
  }
  if (isNarrationOnly && msg.narrative) {
    return {
      speaker: '',
      dialogue: '',
      narration: msg.narrative,
    };
  }
  return {
    speaker: msg.speaker || '',
    dialogue: msg.content || '',
    narration: msg.narrative || '',
  };
}

/**
 * Builds the chronological list of navigable beats combining:
 *  - previously stored assistant beats from `activeStory.parsedMessages` (read-only), and
 *  - the active `currentTurn` beats (`currentTurn.segments` or the single `currentTurn` beat).
 *
 * Uses stable beat IDs so navigating between beats never depends on mutable indices alone
 * and preserves original stored narration, dialogue, speaker, and presentation metadata.
 */
export function buildNavigableBeatList(params: {
  activeStory?: ImportedStoryRecord | null;
  currentTurn: StoryTurn;
  turnKey: string;
  /** Authoritative segment index in currentTurn (highest/current live position in currentTurn) */
  authoritativeSegmentIndex: number;
  /** Maximum number of prior historical beats to include alongside currentTurn beats */
  maxHistoryBeats?: number;
}): {
  beats: NavigableBeatEntry[];
  authoritativeBeatId: string | null;
  latestBeatId: string | null;
} {
  const { activeStory, currentTurn, turnKey } = params;
  const maxHistoryBeats = Math.max(0, params.maxHistoryBeats ?? 20);
  const currentTurnSegments =
    currentTurn.segments && currentTurn.segments.length > 0 ? currentTurn.segments : null;

  // Build current turn beats first so we can cleanly deduplicate matching trailing messages in parsedMessages
  const currentTurnEntries: Array<Omit<NavigableBeatEntry, 'index' | 'beatNumber' | 'isLatest'>> =
    currentTurnSegments
      ? currentTurnSegments.map((seg, sIdx) => ({
          id: `${turnKey}::${seg.id || `seg_${sIdx}`}`,
          source: 'current_turn_segment' as const,
          segmentIndex: sIdx,
          speaker: seg.text && seg.text.trim().length > 0 ? seg.speaker || '' : '',
          dialogue: seg.text || '',
          narration: seg.narration || '',
          isCurrentTurn: true,
          backgroundId: seg.backgroundId || seg.sceneUpdate?.locationId || currentTurn.backgroundId,
          locationName: seg.locationName || seg.sceneUpdate?.location || currentTurn.locationName,
          locationDescription:
            seg.locationDescription ||
            seg.sceneUpdate?.sceneDescription ||
            currentTurn.locationDescription,
          characters: seg.characters || currentTurn.characters,
          expression: seg.expression,
          emotion: seg.emotion,
          vocalDelivery: seg.vocalDelivery,
        }))
      : [
          {
            id: `${turnKey}::seg_0`,
            source: 'current_turn_segment' as const,
            segmentIndex: 0,
            speaker:
              currentTurn.dialogue && currentTurn.dialogue.trim().length > 0
                ? currentTurn.speaker || ''
                : '',
            dialogue: currentTurn.dialogue || '',
            narration: currentTurn.narration || '',
            isCurrentTurn: true,
            backgroundId: currentTurn.backgroundId,
            locationName: currentTurn.locationName,
            locationDescription: currentTurn.locationDescription,
            characters: currentTurn.characters,
          },
        ];

  // Collect historical assistant beats from activeStory.parsedMessages
  const rawAssistantHistory = (activeStory?.parsedMessages || []).filter((m) => {
    if (!m || m.role !== 'assistant') return false;
    if (m.classification && EXCLUDED_CLASSIFICATIONS.has(m.classification)) return false;
    const hasText = Boolean((m.content || '').trim() || (m.narrative || '').trim());
    return hasText;
  });

  // Avoid duplicating the active currentTurn's own messages at the tail of parsedMessages
  const currentTurnSignatures = new Set(
    currentTurnEntries.map((entry) =>
      buildBeatSignature(entry.speaker, entry.dialogue, entry.narration)
    )
  );
  const lastTurnId = activeStory?.continuationPoint?.turnId;

  let trimmedHistory = [...rawAssistantHistory];
  // Strip trailing messages that belong to the active currentTurn (already represented in currentTurnEntries)
  if (trimmedHistory.length > 0) {
    let stripCount = 0;
    const maxCheck = Math.min(trimmedHistory.length, currentTurnEntries.length);
    for (let i = 0; i < maxCheck; i++) {
      const candidate = trimmedHistory[trimmedHistory.length - 1 - i];
      const fields = extractStoredMessageBeatFields(candidate);
      const sig = buildBeatSignature(fields.speaker, fields.dialogue, fields.narration);
      const sameLastTurn = Boolean(lastTurnId && candidate.turnId && candidate.turnId === lastTurnId);
      if (sameLastTurn || currentTurnSignatures.has(sig)) {
        stripCount++;
      } else {
        break;
      }
    }
    if (stripCount > 0) {
      trimmedHistory = trimmedHistory.slice(0, trimmedHistory.length - stripCount);
    }
  }

  const slicedHistory =
    maxHistoryBeats > 0 ? trimmedHistory.slice(-maxHistoryBeats) : [];

  const historyEntries: Array<Omit<NavigableBeatEntry, 'index' | 'beatNumber' | 'isLatest'>> =
    slicedHistory.map((msg, idx) => {
      const fields = extractStoredMessageBeatFields(msg);
      const snap = msg.presentationSnapshot;
      return {
        id: msg.id || `hist_${idx}`,
        source: 'history_message' as const,
        turnId: msg.turnId,
        messageId: msg.id,
        speaker: fields.speaker,
        dialogue: fields.dialogue,
        narration: fields.narration,
        isCurrentTurn: false,
        backgroundId: snap?.backgroundId,
        locationName: snap?.locationName,
        locationDescription: snap?.locationDescription,
        characters: snap?.characters,
        expression: snap?.expression,
        emotion: snap?.emotion,
        vocalDelivery: snap?.vocalDelivery,
        timestamp: msg.timestamp,
      };
    });

  const combined = [...historyEntries, ...currentTurnEntries];
  const latestIndex = combined.length - 1;

  const beats: NavigableBeatEntry[] = combined.map((entry, idx) => ({
    ...entry,
    index: idx,
    beatNumber: idx + 1,
    isLatest: idx === latestIndex,
  }));

  const clampedAuthSegIdx = Math.max(
    0,
    Math.min(params.authoritativeSegmentIndex, Math.max(0, currentTurnEntries.length - 1))
  );
  const authGlobalIndex = historyEntries.length + clampedAuthSegIdx;
  const authoritativeBeatId = beats[authGlobalIndex]?.id ?? beats[latestIndex]?.id ?? null;
  const latestBeatId = beats[latestIndex]?.id ?? null;

  return {
    beats,
    authoritativeBeatId,
    latestBeatId,
  };
}

/**
 * Resolves the read-only vs. interactive view state for Story Mode without mutating
 * any authoritative story progression state.
 */
export function resolveBeatNavigationViewState(params: {
  beats: NavigableBeatEntry[];
  authoritativeBeatId: string | null;
  latestBeatId: string | null;
  viewingBeatId: string | null;
}): BeatNavigationStateResult {
  const { beats, authoritativeBeatId, latestBeatId, viewingBeatId } = params;
  if (beats.length === 0) {
    return {
      beats: [],
      authoritativeBeatId: null,
      latestBeatId: null,
      activeBeat: null,
      authoritativeBeat: null,
      viewedIndex: -1,
      authoritativeIndex: -1,
      latestIndex: -1,
      isViewingHistoricalBeat: false,
      canReturnToLatest: false,
      isInteractiveLatestBeat: true,
    };
  }

  const latestIndex = Math.max(
    0,
    latestBeatId ? beats.findIndex((b) => b.id === latestBeatId) : beats.length - 1
  );
  const resolvedAuthIdx = authoritativeBeatId
    ? beats.findIndex((b) => b.id === authoritativeBeatId)
    : latestIndex;
  const authoritativeIndex = resolvedAuthIdx >= 0 ? resolvedAuthIdx : latestIndex;
  const authoritativeBeat = beats[authoritativeIndex] || beats[latestIndex] || null;

  const requestedViewedIdx = viewingBeatId
    ? beats.findIndex((b) => b.id === viewingBeatId)
    : -1;
  const viewedIndex = requestedViewedIdx >= 0 ? requestedViewedIdx : authoritativeIndex;
  const activeBeat = beats[viewedIndex] || authoritativeBeat;

  const isViewingHistoricalBeat = Boolean(
    viewingBeatId &&
      requestedViewedIdx >= 0 &&
      requestedViewedIdx < authoritativeIndex
  );
  const canReturnToLatest = isViewingHistoricalBeat;
  const isInteractiveLatestBeat = !isViewingHistoricalBeat && viewedIndex === latestIndex;

  return {
    beats,
    authoritativeBeatId: authoritativeBeat?.id ?? null,
    latestBeatId: beats[latestIndex]?.id ?? null,
    activeBeat,
    authoritativeBeat,
    viewedIndex,
    authoritativeIndex,
    latestIndex,
    isViewingHistoricalBeat,
    canReturnToLatest,
    isInteractiveLatestBeat,
  };
}

/**
 * Pure transition handler when the player clicks a beat dot.
 *
 * Rules:
 * - Clicking any earlier beat (< authoritativeIndex) sets `viewingBeatId` ONLY (read-only history view).
 *   It NEVER moves `currentSegmentIndex` backwards and NEVER triggers AI generation.
 * - Clicking the authoritative beat returns to live mode (`viewingBeatId = null`).
 * - Clicking a later segment within the already-generated `currentTurn` advances `currentSegmentIndex`
 *   cleanly and exits historical view (`viewingBeatId = null`), still with zero AI calls.
 */
export function selectBeatDot(params: {
  beats: NavigableBeatEntry[];
  authoritativeBeatId: string | null;
  targetBeatId: string;
}): BeatDotClickDecision {
  const { beats, authoritativeBeatId, targetBeatId } = params;
  const targetIdx = beats.findIndex((b) => b.id === targetBeatId);
  if (targetIdx < 0) {
    return {
      nextViewingBeatId: null,
      shouldTriggerAiGeneration: false,
      enteredHistoricalView: false,
    };
  }
  const targetBeat = beats[targetIdx];
  const authIdx = authoritativeBeatId
    ? beats.findIndex((b) => b.id === authoritativeBeatId)
    : beats.length - 1;
  const effectiveAuthIdx = authIdx >= 0 ? authIdx : beats.length - 1;

  if (targetIdx < effectiveAuthIdx) {
    return {
      nextViewingBeatId: targetBeat.id,
      shouldTriggerAiGeneration: false,
      enteredHistoricalView: true,
    };
  }

  if (targetIdx === effectiveAuthIdx) {
    return {
      nextViewingBeatId: null,
      shouldTriggerAiGeneration: false,
      enteredHistoricalView: false,
    };
  }

  // Target is a later already-generated segment within the current turn
  if (
    targetBeat.source === 'current_turn_segment' &&
    typeof targetBeat.segmentIndex === 'number'
  ) {
    return {
      nextViewingBeatId: null,
      nextCurrentSegmentIndex: targetBeat.segmentIndex,
      shouldTriggerAiGeneration: false,
      enteredHistoricalView: false,
    };
  }

  return {
    nextViewingBeatId: null,
    shouldTriggerAiGeneration: false,
    enteredHistoricalView: false,
  };
}

export interface AdvanceHistoricalBeatDecision {
  /** Whether a read-only historical forward step occurred */
  didAdvance: boolean;
  /** Next `viewingBeatId` (`null` once the authoritative beat is reached, restoring normal mode) */
  nextViewingBeatId: string | null;
  /** The beat that will now be displayed (or null if no advance) */
  targetBeat: NavigableBeatEntry | null;
  /** True once stepping forward lands on the authoritative beat (normal Story Mode restored) */
  reachedAuthoritativeBeat: boolean;
  /** True once stepping forward lands on the final latest generated beat */
  reachedLatestBeat: boolean;
  /** Always false: historical navigation NEVER triggers AI generation */
  shouldTriggerAiGeneration: false;
  /** Always false: historical navigation NEVER submits player input or executes choices */
  shouldSubmitPlayerInput: false;
  /** Always false: historical navigation NEVER mutates Story Memory, timeline, or authoritative pointers */
  shouldMutateAuthoritativeState: false;
}

/**
 * Pure forward-step handler used by click-to-advance and Spacebar when reviewing
 * an earlier historical beat (`viewedIndex < authoritativeIndex`).
 *
 * Rules:
 * - Advances one stored beat forward (`viewedIndex + 1`) without regenerating anything.
 * - While still before the authoritative beat, stays in read-only historical view.
 * - Upon reaching the authoritative beat, clears `viewingBeatId` (`null`) so normal
 *   Story Mode interaction is restored immediately (without triggering AI generation,
 *   submitting player input, or executing choices).
 * - When already on the authoritative/latest beat, returns `didAdvance: false` so the
 *   caller uses normal Story Mode progression rules.
 */
export function advanceHistoricalBeatView(params: {
  beats: NavigableBeatEntry[];
  authoritativeBeatId: string | null;
  viewingBeatId: string | null;
}): AdvanceHistoricalBeatDecision {
  const { beats, authoritativeBeatId, viewingBeatId } = params;
  const viewState = resolveBeatNavigationViewState({
    beats,
    authoritativeBeatId,
    latestBeatId: beats[beats.length - 1]?.id ?? null,
    viewingBeatId,
  });

  if (!viewState.isViewingHistoricalBeat) {
    return {
      didAdvance: false,
      nextViewingBeatId: null,
      targetBeat: null,
      reachedAuthoritativeBeat: false,
      reachedLatestBeat: false,
      shouldTriggerAiGeneration: false,
      shouldSubmitPlayerInput: false,
      shouldMutateAuthoritativeState: false,
    };
  }

  const nextIndex = viewState.viewedIndex + 1;
  if (nextIndex >= beats.length) {
    return {
      didAdvance: true,
      nextViewingBeatId: null,
      targetBeat: viewState.authoritativeBeat,
      reachedAuthoritativeBeat: true,
      reachedLatestBeat: true,
      shouldTriggerAiGeneration: false,
      shouldSubmitPlayerInput: false,
      shouldMutateAuthoritativeState: false,
    };
  }

  const targetBeat = beats[nextIndex];
  const reachedAuthoritativeBeat = nextIndex >= viewState.authoritativeIndex;
  const reachedLatestBeat = nextIndex >= viewState.latestIndex;

  return {
    didAdvance: true,
    nextViewingBeatId: reachedAuthoritativeBeat ? null : targetBeat.id,
    targetBeat,
    reachedAuthoritativeBeat,
    reachedLatestBeat,
    shouldTriggerAiGeneration: false,
    shouldSubmitPlayerInput: false,
    shouldMutateAuthoritativeState: false,
  };
}

/**
 * Pure helper to return immediately to the authoritative latest beat.
 */
export function returnToLatestBeat(): {
  nextViewingBeatId: null;
  shouldTriggerAiGeneration: false;
} {
  return {
    nextViewingBeatId: null,
    shouldTriggerAiGeneration: false,
  };
}

/**
 * Formats a concise, informative tooltip label for a beat dot.
 */
export function formatBeatDotTooltip(
  beat: NavigableBeatEntry,
  isAuthoritative: boolean,
  isViewed: boolean
): string {
  const speakerLabel = beat.speaker ? beat.speaker : 'Narration';
  const tags: string[] = [];
  if (beat.isLatest) tags.push('Latest');
  else if (isAuthoritative) tags.push('Current');
  if (isViewed && !beat.isLatest) tags.push('Viewing');
  const suffix = tags.length > 0 ? ` (${tags.join(' · ')})` : '';
  return `Beat ${beat.beatNumber} · ${speakerLabel}${suffix}`;
}
