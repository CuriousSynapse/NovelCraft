import {
  ActiveInteractionState,
  InteractionAsset,
  InteractionPreviousSceneSnapshot,
  ManualInteractionOverrideState,
  TurnInteractionDecisionRecord,
} from '../types/vn';
import { normalizeComparisonKey } from './assetMatcher';
import { isInteractionCompatibleWithAuthoritativeLocation } from './interactionDetectionService';

export const MANUAL_INTERACTION_OVERRIDE_STORAGE_KEY =
  'novelcraft_interaction_manual_overrides_v1';

const GENERIC_SCENE_LABELS = new Set([
  '',
  'default',
  'none',
  'runtime scene',
  'current story scene',
  'unknown',
]);

function normalizeSceneToken(value?: string | null): string {
  const norm = normalizeComparisonKey(value || '');
  if (!norm || GENERIC_SCENE_LABELS.has(norm)) return '';
  return norm;
}

export function getOverrideScopeKey(bookId: string, storyId?: string | null): string {
  const safeBook = (bookId || 'default_book').trim();
  const safeStory = (storyId || 'default_story').trim();
  return `${safeBook}::${safeStory}`;
}

/**
 * Builds a stable, deterministic scene identity key so manual overrides persist across
 * same-scene dialogue beats, speaker/expression updates, and rerenders, while releasing
 * cleanly on genuine physical scene/location changes.
 */
export function buildInteractionSceneKey(params: {
  sceneId?: string | null;
  backgroundId?: string | null;
  locationName?: string | null;
}): string {
  const bg = normalizeSceneToken(params.backgroundId);
  const loc = normalizeSceneToken(params.locationName);
  const sid = normalizeSceneToken(params.sceneId);
  if (bg && loc) return `bg:${bg}|loc:${loc}`;
  if (bg) return `bg:${bg}`;
  if (loc) return `loc:${loc}`;
  if (sid) return `scene:${sid}`;
  return 'scene:unknown';
}

function readAllStoredOverrides(): Record<string, ManualInteractionOverrideState> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(MANUAL_INTERACTION_OVERRIDE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, ManualInteractionOverrideState>;
  } catch {
    return {};
  }
}

function writeAllStoredOverrides(map: Record<string, ManualInteractionOverrideState>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(MANUAL_INTERACTION_OVERRIDE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or restricted-environment errors without breaking gameplay
  }
}

export function loadManualInteractionOverride(
  bookId: string,
  storyId?: string | null
): ManualInteractionOverrideState | null {
  if (!bookId) return null;
  const all = readAllStoredOverrides();
  const found = all[getOverrideScopeKey(bookId, storyId)];
  if (!found || found.bookId !== bookId) return null;
  if (storyId && found.storyId && found.storyId !== storyId) return null;
  return found;
}

export function saveManualInteractionOverride(
  override: ManualInteractionOverrideState
): ManualInteractionOverrideState {
  const all = readAllStoredOverrides();
  all[getOverrideScopeKey(override.bookId, override.storyId)] = override;
  writeAllStoredOverrides(all);
  return override;
}

export function clearManualInteractionOverride(
  bookId: string,
  storyId?: string | null
): void {
  if (!bookId) return;
  const all = readAllStoredOverrides();
  const key = getOverrideScopeKey(bookId, storyId);
  if (key in all) {
    delete all[key];
    writeAllStoredOverrides(all);
  }
}

export function createManualAssetOverride(params: {
  bookId: string;
  storyId?: string | null;
  interaction: InteractionAsset;
  sceneId?: string | null;
  backgroundId?: string | null;
  locationName?: string | null;
  previousSceneState?: InteractionPreviousSceneSnapshot | null;
  revision: number;
}): ManualInteractionOverrideState {
  const now = Date.now();
  const sceneKey = buildInteractionSceneKey({
    sceneId: params.sceneId,
    backgroundId: params.backgroundId,
    locationName: params.locationName,
  });

  return {
    bookId: params.bookId,
    ...(params.storyId ? { storyId: params.storyId } : {}),
    mode: 'asset',
    interactionId: params.interaction.id,
    interactionName: params.interaction.name,
    interactionType: params.interaction.type,
    participantIds: [...(params.interaction.participantIds || [])],
    sceneKey,
    ...(params.sceneId ? { sceneId: params.sceneId } : {}),
    ...(params.backgroundId ? { backgroundId: params.backgroundId } : {}),
    ...(params.locationName ? { locationName: params.locationName } : {}),
    ...(params.previousSceneState ? { previousSceneState: params.previousSceneState } : {}),
    createdAt: now,
    updatedAt: now,
    revision: params.revision,
  };
}

export function createManualSuppressionOverride(params: {
  bookId: string;
  storyId?: string | null;
  sceneId?: string | null;
  backgroundId?: string | null;
  locationName?: string | null;
  previousSceneState?: InteractionPreviousSceneSnapshot | null;
  revision: number;
}): ManualInteractionOverrideState {
  const now = Date.now();
  const sceneKey = buildInteractionSceneKey({
    sceneId: params.sceneId,
    backgroundId: params.backgroundId,
    locationName: params.locationName,
  });

  return {
    bookId: params.bookId,
    ...(params.storyId ? { storyId: params.storyId } : {}),
    mode: 'none',
    sceneKey,
    ...(params.sceneId ? { sceneId: params.sceneId } : {}),
    ...(params.backgroundId ? { backgroundId: params.backgroundId } : {}),
    ...(params.locationName ? { locationName: params.locationName } : {}),
    ...(params.previousSceneState ? { previousSceneState: params.previousSceneState } : {}),
    createdAt: now,
    updatedAt: now,
    revision: params.revision,
  };
}

/**
 * Determines whether an active manual override should be released due to a genuine
 * scene/location/book/story change. Same-scene beats, dialogue lines, speaker/expression
 * updates, and rerenders NEVER release the override.
 */
export function shouldReleaseManualOverrideForScene(params: {
  override: ManualInteractionOverrideState | null;
  currentBookId?: string | null;
  currentStoryId?: string | null;
  currentSceneId?: string | null;
  currentBackgroundId?: string | null;
  currentLocationName?: string | null;
  sceneTransition?: boolean;
  sceneTransitionReason?: string | null;
  manualLocationOverride?: boolean;
}): { release: boolean; reason?: string } {
  const {
    override,
    currentBookId,
    currentStoryId,
    currentSceneId,
    currentBackgroundId,
    currentLocationName,
    sceneTransition = false,
    sceneTransitionReason,
    manualLocationOverride = false,
  } = params;

  if (!override) return { release: false };

  if (currentBookId && override.bookId !== currentBookId) {
    return { release: true, reason: 'Switched to a different book.' };
  }
  if (currentStoryId && override.storyId && override.storyId !== currentStoryId) {
    return { release: true, reason: 'Switched to a different story.' };
  }

  const overrideBg = normalizeSceneToken(override.backgroundId);
  const overrideLoc = normalizeSceneToken(override.locationName);
  const currentBg = normalizeSceneToken(currentBackgroundId);
  const currentLoc = normalizeSceneToken(currentLocationName);

  const bgChanged = Boolean(overrideBg && currentBg && overrideBg !== currentBg);
  const locChanged = Boolean(
    overrideLoc &&
      currentLoc &&
      overrideLoc !== currentLoc &&
      !overrideLoc.includes(currentLoc) &&
      !currentLoc.includes(overrideLoc)
  );

  // Explicit user location jump ("Go to location") to a different place releases the override
  if (manualLocationOverride && (bgChanged || locChanged)) {
    return {
      release: true,
      reason: `Manual location change to "${currentLocationName || currentBackgroundId}".`,
    };
  }

  // Genuine physical arrival transition reported by story engine
  if (sceneTransition && sceneTransitionReason === 'physical_arrival' && (bgChanged || locChanged)) {
    return {
      release: true,
      reason: `Scene transitioned physically to "${currentLocationName || currentBackgroundId}".`,
    };
  }

  // Direct physical scene mismatch when both override and current beat specify distinct locations
  if (bgChanged && locChanged) {
    return {
      release: true,
      reason: `Location changed from "${override.locationName || override.backgroundId}" to "${currentLocationName || currentBackgroundId}".`,
    };
  }

  // If only backgroundId is tracked (no distinct location name) and background genuinely switched
  if (bgChanged && (!overrideLoc || !currentLoc)) {
    return {
      release: true,
      reason: `Scene background changed from "${override.backgroundId}" to "${currentBackgroundId}".`,
    };
  }

  // If only locationName is tracked and it genuinely changed
  if (locChanged && (!overrideBg || !currentBg)) {
    return {
      release: true,
      reason: `Scene location changed from "${override.locationName}" to "${currentLocationName}".`,
    };
  }

  // Also check explicit sceneKey comparison if both lack bg/loc and relied on sceneId
  if (!overrideBg && !overrideLoc && !currentBg && !currentLoc) {
    const currentKey = buildInteractionSceneKey({
      sceneId: currentSceneId,
      backgroundId: currentBackgroundId,
      locationName: currentLocationName,
    });
    if (
      override.sceneKey !== 'scene:unknown' &&
      currentKey !== 'scene:unknown' &&
      override.sceneKey !== currentKey
    ) {
      return { release: true, reason: 'Switched to a different scene.' };
    }
  }

  return { release: false };
}

/**
 * Race-condition guard: returns true if an async AI response (Detect again or story generation)
 * was started before a newer manual override or scene correction action occurred.
 */
export function isStaleAsyncInteractionUpdate(
  capturedRevision: number,
  currentRevision: number
): boolean {
  return capturedRevision < currentRevision;
}

export interface RedetectOverrideState {
  turnId: string;
  segmentIndex: number;
  revision: number;
  activeInteraction: ActiveInteractionState | null;
  decision: TurnInteractionDecisionRecord;
}

export interface ResolvedEffectiveInteractionResult {
  activeInteraction: ActiveInteractionState | null;
  decision: TurnInteractionDecisionRecord | null;
  selectionSource: 'manual_override' | 'manual_suppressed' | 'ai_redetect' | 'automatic' | 'none';
  overrideActive: boolean;
  overrideMode?: 'asset' | 'none';
  overrideReleaseCondition?: string;
  releasedOverride: ManualInteractionOverrideState | null;
  releaseReason?: string;
}

export const MANUAL_OVERRIDE_RELEASE_CONDITION =
  'Persists in this scene across dialogue beats and turns until the scene genuinely changes or you disable manual override.';

/**
 * Enforces strict deterministic priority:
 * 1. Active manual override for the current scene (selected asset OR "No interaction asset" suppression)
 * 2. Latest valid "Detect again" result for the current beat/revision
 * 3. Latest valid automatic scene detection result
 *
 * When a genuine scene change occurs, releases the override and surfaces `releasedOverride`
 * (including its `previousSceneState` snapshot) so the caller can restore cleanly.
 */
export function resolveEffectiveInteractionWithOverride(params: {
  override: ManualInteractionOverrideState | null;
  autoActiveInteraction: ActiveInteractionState | null;
  autoDecision?: TurnInteractionDecisionRecord | null;
  redetectState?: RedetectOverrideState | null;
  allInteractions: InteractionAsset[];
  currentBookId?: string | null;
  currentStoryId?: string | null;
  currentTurnId?: string | null;
  currentSegmentIndex?: number;
  currentSceneId?: string | null;
  currentSceneName?: string | null;
  currentBackgroundId?: string | null;
  currentLocationName?: string | null;
  currentNarration?: string;
  sceneTransition?: boolean;
  sceneTransitionReason?: string | null;
  manualLocationOverride?: boolean;
}): ResolvedEffectiveInteractionResult {
  const {
    override,
    autoActiveInteraction,
    autoDecision = null,
    redetectState = null,
    allInteractions,
    currentBookId,
    currentStoryId,
    currentTurnId,
    currentSegmentIndex = 0,
    currentSceneId,
    currentSceneName,
    currentBackgroundId,
    currentLocationName,
    currentNarration = '',
    sceneTransition = false,
    sceneTransitionReason,
    manualLocationOverride = false,
  } = params;

  const releaseCheck = shouldReleaseManualOverrideForScene({
    override,
    currentBookId,
    currentStoryId,
    currentSceneId,
    currentBackgroundId,
    currentLocationName,
    sceneTransition,
    sceneTransitionReason,
    manualLocationOverride,
  });

  if (override && !releaseCheck.release) {
    if (override.mode === 'none') {
      const decision: TurnInteractionDecisionRecord = {
        ...(autoDecision || {}),
        action: 'none',
        interactionId: undefined,
        interactionName: undefined,
        interactionType: undefined,
        source: 'manual_suppressed',
        reason:
          'Manual override active: "No interaction asset" selected for this scene (automatic detection suppressed).',
        currentSceneLocation:
          currentLocationName || override.locationName || currentBackgroundId || override.backgroundId,
        activationSucceeded: false,
        overrideActive: true,
        overrideMode: 'none',
        overrideReleaseCondition: MANUAL_OVERRIDE_RELEASE_CONDITION,
      };
      return {
        activeInteraction: null,
        decision,
        selectionSource: 'manual_suppressed',
        overrideActive: true,
        overrideMode: 'none',
        overrideReleaseCondition: MANUAL_OVERRIDE_RELEASE_CONDITION,
        releasedOverride: null,
      };
    }

    // Mode === 'asset': verify asset still exists in library
    const matchedAsset = override.interactionId
      ? allInteractions.find((item) => item.id === override.interactionId)
      : undefined;

    if (matchedAsset) {
      const manualActive: ActiveInteractionState = {
        interactionId: matchedAsset.id,
        interactionName: matchedAsset.name,
        interactionType: matchedAsset.type,
        participantIds: [...(matchedAsset.participantIds || [])],
        lifecycleState: 'active',
        startedAtTurnId: currentTurnId || undefined,
        startedAt: override.createdAt,
        reason: `Manually selected "${matchedAsset.name}" for this scene.`,
        source: 'manual_override',
        ...(override.previousSceneState ? { previousSceneState: override.previousSceneState } : {}),
      };
      const decision: TurnInteractionDecisionRecord = {
        ...(autoDecision || {}),
        action: 'start',
        interactionId: matchedAsset.id,
        interactionName: matchedAsset.name,
        interactionType: matchedAsset.type,
        participantIds: [...(matchedAsset.participantIds || [])],
        matchedAssetDescription: matchedAsset.description,
        source: 'manual_override',
        reason: `Manual override active: displaying "${matchedAsset.name}" (${matchedAsset.type === 'full_scene' ? 'Type B Full Scene' : 'Type A Sprite'}).`,
        currentSceneLocation:
          currentLocationName || override.locationName || currentBackgroundId || override.backgroundId,
        activationSucceeded: true,
        overrideActive: true,
        overrideMode: 'asset',
        overrideReleaseCondition: MANUAL_OVERRIDE_RELEASE_CONDITION,
      };
      return {
        activeInteraction: manualActive,
        decision,
        selectionSource: 'manual_override',
        overrideActive: true,
        overrideMode: 'asset',
        overrideReleaseCondition: MANUAL_OVERRIDE_RELEASE_CONDITION,
        releasedOverride: null,
      };
    }
  }

  const releasedOverride = override && releaseCheck.release ? override : null;

  // Check if a fresh "Detect again" result applies to this exact beat
  const redetectMatchesCurrentBeat = Boolean(
    redetectState &&
      currentTurnId &&
      redetectState.turnId === currentTurnId &&
      redetectState.segmentIndex === currentSegmentIndex
  );

  if (redetectMatchesCurrentBeat && redetectState) {
    return {
      activeInteraction: redetectState.activeInteraction,
      decision: {
        ...redetectState.decision,
        overrideActive: false,
      },
      selectionSource: 'ai_redetect',
      overrideActive: false,
      releasedOverride,
      ...(releaseCheck.reason ? { releaseReason: releaseCheck.reason } : {}),
    };
  }

  // Default: automatic detection result — enforce authoritative physical location & visual compatibility
  // on automatic Type B (full_scene) assets so a stale full-scene image can never survive an incompatible location.
  let safeAutoInteraction = autoActiveInteraction;
  let safeAutoDecision = autoDecision
    ? {
        ...autoDecision,
        overrideActive: false,
      }
    : null;

  if (safeAutoInteraction?.interactionType === 'full_scene' && safeAutoInteraction.interactionId) {
    const matchedAutoAsset = allInteractions.find(
      (item) => item.id === safeAutoInteraction!.interactionId
    );
    if (matchedAutoAsset) {
      const compat = isInteractionCompatibleWithAuthoritativeLocation({
        interaction: matchedAutoAsset,
        currentLocationName,
        currentBackgroundId,
        currentSceneName,
        narration: currentNarration,
      });
      if (!compat.compatible) {
        safeAutoInteraction = null;
        safeAutoDecision = {
          ...(safeAutoDecision || {}),
          action: 'end',
          interactionId: matchedAutoAsset.id,
          interactionName: matchedAutoAsset.name,
          interactionType: matchedAutoAsset.type,
          source: 'lifecycle_end',
          reason:
            compat.reason ||
            `Cleared Type B full-scene asset "${matchedAutoAsset.name}" because it does not match the current authoritative physical location.`,
          currentSceneLocation:
            currentLocationName || currentBackgroundId || currentSceneName || undefined,
          activationSucceeded: false,
          overrideActive: false,
        };
      }
    }
  }

  const autoSource = safeAutoInteraction ? 'automatic' : 'none';
  return {
    activeInteraction: safeAutoInteraction,
    decision: safeAutoDecision,
    selectionSource: autoSource,
    overrideActive: false,
    releasedOverride,
    ...(releaseCheck.reason ? { releaseReason: releaseCheck.reason } : {}),
  };
}
