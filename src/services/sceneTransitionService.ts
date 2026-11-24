import {
  BackgroundAsset,
  BookRecord,
  SceneConfig,
  SceneTransitionReason,
  SceneTransitionUpdate,
  StoryBeatSegment,
  StoryTurn,
} from '../types/vn';
import {
  normalizeAssetSlug,
  normalizeComparisonKey,
  prettifyAssetName,
  resolveBackgroundAsset,
} from './assetMatcher';
import { findAuthoritativeSceneForPlay } from './scenePersistenceService';

const GENERIC_PLACEHOLDER_SLUGS = new Set([
  '',
  'default_bg',
  'none',
  'unknown',
  'unknown_location',
  'runtime_scene',
]);

const NON_PHYSICAL_TRANSITION_REASONS = new Set<SceneTransitionReason>([
  'within_same_location',
  'dialogue_mention',
  'memory_recall',
]);

const VALID_REASONS = new Set<SceneTransitionReason>([
  'physical_arrival',
  'within_same_location',
  'dialogue_mention',
  'memory_recall',
  'manual_override',
  'scene_continuity',
]);

export function isGenericLocationPlaceholder(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return true;
  const trimmed = value.trim().toLowerCase();
  if (GENERIC_PLACEHOLDER_SLUGS.has(trimmed)) return true;
  return GENERIC_PLACEHOLDER_SLUGS.has(normalizeAssetSlug(trimmed));
}

/**
 * Strict location identity check that preserves specificity between sub-locations and
 * parent regions (e.g. "Hogwarts Castle" != "Hogwarts Corridor" != "Great Hall",
 * "Platform 9¾" != "King's Cross Station").
 */
export function areLocationsEquivalent(a?: string | null, b?: string | null): boolean {
  const cleanA = typeof a === 'string' ? a.trim() : '';
  const cleanB = typeof b === 'string' ? b.trim() : '';
  if (!cleanA || !cleanB) return false;
  if (cleanA.toLowerCase() === cleanB.toLowerCase()) return true;

  const slugA = normalizeAssetSlug(cleanA);
  const slugB = normalizeAssetSlug(cleanB);
  if (slugA && slugB && slugA === slugB) return true;

  const keyA = normalizeComparisonKey(cleanA);
  const keyB = normalizeComparisonKey(cleanB);
  if (keyA && keyB && keyA === keyB) return true;

  return false;
}

export function parseRawSceneUpdate(raw: any): SceneTransitionUpdate | undefined {
  if (!raw || typeof raw !== 'object') return undefined;

  let transition: boolean | undefined;
  if (typeof raw.transition === 'boolean') {
    transition = raw.transition;
  } else if (typeof raw.transition === 'string') {
    const low = raw.transition.trim().toLowerCase();
    if (low === 'true' || low === 'yes') transition = true;
    else if (low === 'false' || low === 'no') transition = false;
  }

  const location =
    (typeof raw.location === 'string' && raw.location.trim()) ||
    (typeof raw.locationName === 'string' && raw.locationName.trim()) ||
    '';
  const locationId =
    (typeof raw.locationId === 'string' && raw.locationId.trim()) ||
    (typeof raw.backgroundId === 'string' && raw.backgroundId.trim()) ||
    undefined;
  const previousLocation =
    typeof raw.previousLocation === 'string' && raw.previousLocation.trim()
      ? raw.previousLocation.trim()
      : undefined;
  const sceneDescription =
    (typeof raw.sceneDescription === 'string' && raw.sceneDescription.trim()) ||
    (typeof raw.locationDescription === 'string' && raw.locationDescription.trim()) ||
    undefined;

  const rawReason =
    typeof raw.reason === 'string' ? (raw.reason.trim().toLowerCase() as SceneTransitionReason) : undefined;
  const reason = rawReason && VALID_REASONS.has(rawReason) ? rawReason : undefined;

  const arrivalSegmentIndex =
    typeof raw.arrivalSegmentIndex === 'number' &&
    Number.isInteger(raw.arrivalSegmentIndex) &&
    raw.arrivalSegmentIndex >= 0
      ? raw.arrivalSegmentIndex
      : undefined;

  if (
    transition === undefined &&
    !location &&
    (!locationId || isGenericLocationPlaceholder(locationId))
  ) {
    return undefined;
  }

  return {
    transition: Boolean(transition),
    location: location || (locationId ? prettifyAssetName(locationId) : ''),
    ...(previousLocation ? { previousLocation } : {}),
    ...(locationId && !isGenericLocationPlaceholder(locationId) ? { locationId } : {}),
    ...(sceneDescription ? { sceneDescription } : {}),
    ...(reason ? { reason } : {}),
    ...(arrivalSegmentIndex !== undefined ? { arrivalSegmentIndex } : {}),
  };
}

function resolveLocationCandidate(params: {
  idCandidate?: string;
  nameCandidate?: string;
  descriptionCandidate?: string;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
}): {
  backgroundId: string;
  locationName: string;
  locationDescription?: string;
  sceneId?: string;
  matchedBackground: BackgroundAsset | null;
} {
  const {
    idCandidate,
    nameCandidate,
    descriptionCandidate,
    backgrounds,
    savedScenes = [],
    activeBook,
  } = params;

  const cleanId =
    idCandidate && !isGenericLocationPlaceholder(idCandidate) ? idCandidate.trim() : '';
  const cleanName =
    nameCandidate && !isGenericLocationPlaceholder(nameCandidate) ? nameCandidate.trim() : '';

  const matchedBg = resolveBackgroundAsset(cleanId, cleanName, backgrounds);
  const resolvedBgId = matchedBg
    ? matchedBg.id
    : normalizeAssetSlug(cleanId || cleanName) || cleanId || 'unknown_location';
  const resolvedName = matchedBg
    ? matchedBg.name
    : cleanName || prettifyAssetName(resolvedBgId);
  const resolvedDesc = descriptionCandidate?.trim() || matchedBg?.description || undefined;

  const matchedScene =
    savedScenes.length > 0
      ? findAuthoritativeSceneForPlay(savedScenes, activeBook, {
          backgroundId: resolvedBgId,
          locationName: resolvedName,
        })
      : null;

  return {
    backgroundId: resolvedBgId,
    locationName: resolvedName,
    ...(resolvedDesc ? { locationDescription: resolvedDesc } : {}),
    ...(matchedScene ? { sceneId: matchedScene.id } : {}),
    matchedBackground: matchedBg,
  };
}

/**
 * When a multi-segment response includes a genuine location transition without explicit per-segment
 * `sceneUpdate` tags or `arrivalSegmentIndex`, conservatively detects which segment narrates
 * physically arriving at `destinationName` (ignoring quoted dialogue). Defaults to 0 when arrival
 * happens immediately in the opening narration.
 */
function inferArrivalSegmentIndex(
  segments: StoryBeatSegment[],
  destinationName: string,
  destinationBgId: string
): number {
  if (!segments || segments.length <= 1) return 0;

  const destTerms = Array.from(
    new Set([
      normalizeComparisonKey(destinationName),
      normalizeComparisonKey(prettifyAssetName(destinationBgId)),
    ])
  ).filter((t) => t.length >= 3);

  const arrivalVerbPattern =
    /\b(?:enter(?:s|ed|ing)?|step(?:s|ped|ping)?\s+into|walk(?:s|ed|ing)?\s+into|arrive(?:s|d)?\s+(?:at|in)|reach(?:es|ed)?|cross(?:es|ed)?\s+(?:into|onto|the\s+threshold)|push(?:es|ed)?\s+open.*?(?:into|doors?\s+to)|find(?:s)?\s+(?:yourself|themselves)\s+in(?:side)?|emerg(?:es|ed)\s+into)\b/i;

  for (let i = 0; i < segments.length; i++) {
    const segNar = (segments[i].narration || '').trim();
    if (!segNar) continue;
    // Strip quoted dialogue before scanning arrival verbs
    const outsideQuotes = segNar.replace(/["“”][^"“”]*["“”]/g, ' ');
    if (!arrivalVerbPattern.test(outsideQuotes)) continue;
    const normOutside = normalizeComparisonKey(outsideQuotes);
    if (destTerms.some((term) => normOutside.includes(term))) {
      return i;
    }
  }

  return 0;
}

export interface ResolveTurnSceneTransitionResult {
  backgroundId: string;
  locationName?: string;
  locationDescription?: string;
  sceneId?: string;
  sceneUpdate: SceneTransitionUpdate;
  didTransition: boolean;
  manualLocationOverride: boolean;
  segments?: StoryBeatSegment[];
}

/**
 * Resolves explicit `sceneUpdate` metadata, legacy flat location fields, manual override locks,
 * and chronological per-segment location transitions into a synchronized location result.
 */
export function resolveTurnSceneTransition(params: {
  rawTurn: any;
  currentScene?: SceneConfig | null;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
  manualLocationOverride?: boolean;
  currentLocationName?: string;
  currentLocationDescription?: string;
}): ResolveTurnSceneTransitionResult {
  const {
    rawTurn,
    currentScene,
    backgrounds,
    savedScenes = [],
    activeBook,
    manualLocationOverride = false,
    currentLocationName,
    currentLocationDescription,
  } = params;

  const prevBgIdRaw = (currentScene?.backgroundId || '').trim();
  const hasValidPrev = Boolean(prevBgIdRaw && !isGenericLocationPlaceholder(prevBgIdRaw));
  const prevMatchedBg = hasValidPrev
    ? resolveBackgroundAsset(prevBgIdRaw, currentLocationName || currentScene?.name, backgrounds)
    : null;
  const prevBgId = prevMatchedBg?.id || prevBgIdRaw;
  const prevLocName = (
    currentLocationName ||
    prevMatchedBg?.name ||
    (currentScene?.name &&
    currentScene.name !== 'Runtime Scene' &&
    currentScene.name !== 'Current Story Scene'
      ? currentScene.name
      : '') ||
    (prevBgId && !isGenericLocationPlaceholder(prevBgId) ? prettifyAssetName(prevBgId) : '')
  ).trim();
  const prevDesc = currentLocationDescription || prevMatchedBg?.description || undefined;
  const prevSceneId =
    currentScene?.id && currentScene.id !== 'runtime_scene' ? currentScene.id : undefined;

  const rawSceneUpdate = parseRawSceneUpdate(rawTurn?.sceneUpdate);
  const rawBgId = typeof rawTurn?.backgroundId === 'string' ? rawTurn.backgroundId.trim() : '';
  const rawLocName =
    (typeof rawTurn?.locationName === 'string' && rawTurn.locationName.trim()) ||
    (typeof rawTurn?.backgroundName === 'string' && rawTurn.backgroundName.trim()) ||
    '';
  const rawLocDesc =
    (typeof rawTurn?.locationDescription === 'string' && rawTurn.locationDescription.trim()) ||
    rawSceneUpdate?.sceneDescription ||
    undefined;

  const rawSegments: any[] = Array.isArray(rawTurn?.segments) ? rawTurn.segments : [];
  const segmentTransitions = rawSegments
    .map((s) => parseRawSceneUpdate(s?.sceneUpdate))
    .filter((su): su is SceneTransitionUpdate => Boolean(su && su.transition));
  const lastSegmentTransition =
    segmentTransitions.length > 0 ? segmentTransitions[segmentTransitions.length - 1] : undefined;

  let resolvedBgId = '';
  let resolvedName = '';
  let resolvedDesc: string | undefined;
  let resolvedSceneId: string | undefined;
  let didTransition = false;
  let transitionReason: SceneTransitionReason = 'scene_continuity';
  let nextManualOverride = manualLocationOverride;

  if (rawSceneUpdate) {
    const blockedByReason = Boolean(
      rawSceneUpdate.reason && NON_PHYSICAL_TRANSITION_REASONS.has(rawSceneUpdate.reason)
    );

    if (rawSceneUpdate.transition && !blockedByReason) {
      // Genuine explicit physical transition
      const suId = rawSceneUpdate.locationId;
      const suName = rawSceneUpdate.location;

      // Prefer sceneUpdate locationId/location if rawBgId still echoes the old location
      const preferTopBg =
        rawBgId &&
        !isGenericLocationPlaceholder(rawBgId) &&
        (!hasValidPrev || !areLocationsEquivalent(rawBgId, prevBgId));

      const destCandidate = resolveLocationCandidate({
        idCandidate: suId || (preferTopBg ? rawBgId : normalizeAssetSlug(suName)),
        nameCandidate: suName || rawLocName,
        descriptionCandidate: rawSceneUpdate.sceneDescription || rawLocDesc,
        backgrounds,
        savedScenes,
        activeBook,
      });

      resolvedBgId = destCandidate.backgroundId;
      resolvedName = destCandidate.locationName;
      resolvedDesc = destCandidate.locationDescription;
      resolvedSceneId = destCandidate.sceneId;

      didTransition = hasValidPrev
        ? !areLocationsEquivalent(prevBgId, resolvedBgId) ||
          !areLocationsEquivalent(prevLocName, resolvedName)
        : Boolean(resolvedBgId && !isGenericLocationPlaceholder(resolvedBgId));
      transitionReason = didTransition ? 'physical_arrival' : 'scene_continuity';
      if (didTransition) {
        nextManualOverride = false;
      }
    } else if (hasValidPrev) {
      // Explicit non-transition (within room, dialogue mention, memory recall, or unchanged)
      resolvedBgId = prevBgId;
      resolvedName = prevLocName;
      resolvedDesc = prevDesc || rawLocDesc;
      resolvedSceneId = prevSceneId;
      didTransition = false;
      transitionReason =
        rawSceneUpdate.reason || (manualLocationOverride ? 'manual_override' : 'scene_continuity');
    } else {
      // Initial scene establishment with transition: false
      const initCandidate = resolveLocationCandidate({
        idCandidate: rawSceneUpdate.locationId || rawBgId,
        nameCandidate: rawSceneUpdate.location || rawLocName,
        descriptionCandidate: rawSceneUpdate.sceneDescription || rawLocDesc,
        backgrounds,
        savedScenes,
        activeBook,
      });
      resolvedBgId = initCandidate.backgroundId;
      resolvedName = initCandidate.locationName;
      resolvedDesc = initCandidate.locationDescription;
      resolvedSceneId = initCandidate.sceneId;
      didTransition = false;
      transitionReason = rawSceneUpdate.reason || 'scene_continuity';
    }
  } else if (lastSegmentTransition) {
    // No top-level sceneUpdate, but a chronological segment declared a transition
    const segDest = resolveLocationCandidate({
      idCandidate: lastSegmentTransition.locationId || rawBgId,
      nameCandidate: lastSegmentTransition.location || rawLocName,
      descriptionCandidate: lastSegmentTransition.sceneDescription || rawLocDesc,
      backgrounds,
      savedScenes,
      activeBook,
    });
    resolvedBgId = segDest.backgroundId;
    resolvedName = segDest.locationName;
    resolvedDesc = segDest.locationDescription;
    resolvedSceneId = segDest.sceneId;
    didTransition = hasValidPrev
      ? !areLocationsEquivalent(prevBgId, resolvedBgId) ||
        !areLocationsEquivalent(prevLocName, resolvedName)
      : true;
    transitionReason = didTransition ? 'physical_arrival' : 'scene_continuity';
    if (didTransition) {
      nextManualOverride = false;
    }
  } else if (!rawBgId && !rawLocName) {
    // AI omitted background metadata completely -> keep current location cleanly
    if (hasValidPrev) {
      resolvedBgId = prevBgId;
      resolvedName = prevLocName;
      resolvedDesc = prevDesc || rawLocDesc;
      resolvedSceneId = prevSceneId;
    } else {
      const firstBg = backgrounds[0];
      resolvedBgId = firstBg?.id || 'default_bg';
      resolvedName = firstBg?.name || '';
      resolvedDesc = firstBg?.description;
    }
    didTransition = false;
    transitionReason = manualLocationOverride ? 'manual_override' : 'scene_continuity';
  } else if (manualLocationOverride && hasValidPrev) {
    // Protect manual user location correction against silent AI drift when no explicit transition:true is present
    resolvedBgId = prevBgId;
    resolvedName = prevLocName;
    resolvedDesc = prevDesc;
    resolvedSceneId = prevSceneId;
    didTransition = false;
    transitionReason = 'manual_override';
  } else {
    // Legacy turn without sceneUpdate: honor explicit rawBgId / rawLocName without unrelated substitution
    const candidate = resolveLocationCandidate({
      idCandidate: rawBgId,
      nameCandidate: rawLocName,
      descriptionCandidate: rawLocDesc,
      backgrounds,
      savedScenes,
      activeBook,
    });
    resolvedBgId = candidate.backgroundId;
    resolvedName = candidate.locationName;
    resolvedDesc = candidate.locationDescription;
    resolvedSceneId = candidate.sceneId;
    didTransition = hasValidPrev
      ? !areLocationsEquivalent(prevBgId, resolvedBgId) &&
        !isGenericLocationPlaceholder(resolvedBgId)
      : false;
    transitionReason = didTransition ? 'physical_arrival' : 'scene_continuity';
  }

  const effectiveSceneUpdate: SceneTransitionUpdate = {
    transition: didTransition,
    location: resolvedName || prettifyAssetName(resolvedBgId),
    ...(didTransition && prevLocName ? { previousLocation: prevLocName } : {}),
    ...(resolvedBgId && !isGenericLocationPlaceholder(resolvedBgId)
      ? { locationId: resolvedBgId }
      : {}),
    ...(resolvedDesc ? { sceneDescription: resolvedDesc } : {}),
    reason: transitionReason,
    ...(rawSceneUpdate?.arrivalSegmentIndex !== undefined
      ? { arrivalSegmentIndex: rawSceneUpdate.arrivalSegmentIndex }
      : {}),
  };

  // Propagate chronological location state across multi-segment turns
  let processedSegments: StoryBeatSegment[] | undefined;
  if (rawSegments.length > 0) {
    const startState = {
      backgroundId: hasValidPrev ? prevBgId : resolvedBgId,
      locationName: hasValidPrev ? prevLocName : resolvedName,
      locationDescription: hasValidPrev ? prevDesc : resolvedDesc,
      sceneId: hasValidPrev ? prevSceneId : resolvedSceneId,
    };

    const destState = {
      backgroundId: resolvedBgId,
      locationName: resolvedName,
      locationDescription: resolvedDesc,
      sceneId: resolvedSceneId,
    };

    const hasExplicitPerSegmentLoc = rawSegments.some(
      (s) =>
        Boolean(s?.sceneUpdate) ||
        Boolean(s?.backgroundId && !isGenericLocationPlaceholder(s.backgroundId)) ||
        Boolean(s?.locationName) ||
        Boolean(s?.location)
    );

    const arrivalIdx =
      didTransition && !hasExplicitPerSegmentLoc
        ? typeof rawSceneUpdate?.arrivalSegmentIndex === 'number'
          ? rawSceneUpdate.arrivalSegmentIndex
          : inferArrivalSegmentIndex(rawSegments, resolvedName, resolvedBgId)
        : -1;

    let cursor = { ...startState };
    processedSegments = rawSegments.map((seg: StoryBeatSegment, idx: number) => {
      const segRawSu = parseRawSceneUpdate((seg as any).sceneUpdate);
      let segSceneUpdate: SceneTransitionUpdate | undefined = segRawSu;

      if (segRawSu) {
        const segBlocked = Boolean(
          segRawSu.reason && NON_PHYSICAL_TRANSITION_REASONS.has(segRawSu.reason)
        );
        if (segRawSu.transition && !segBlocked) {
          const segDest = resolveLocationCandidate({
            idCandidate: segRawSu.locationId || (seg as any).backgroundId || (seg as any).locationId,
            nameCandidate: segRawSu.location || (seg as any).locationName,
            descriptionCandidate: segRawSu.sceneDescription || (seg as any).locationDescription,
            backgrounds,
            savedScenes,
            activeBook,
          });
          const prevSegLocName = cursor.locationName;
          const segDidChange =
            !areLocationsEquivalent(cursor.backgroundId, segDest.backgroundId) ||
            !areLocationsEquivalent(cursor.locationName, segDest.locationName);
          cursor = {
            backgroundId: segDest.backgroundId,
            locationName: segDest.locationName,
            locationDescription: segDest.locationDescription,
            sceneId: segDest.sceneId,
          };
          segSceneUpdate = {
            ...segRawSu,
            transition: segDidChange,
            location: segDest.locationName,
            ...(segDidChange && prevSegLocName ? { previousLocation: prevSegLocName } : {}),
            locationId: segDest.backgroundId,
          };
        }
      } else if (
        (seg.backgroundId && !isGenericLocationPlaceholder(seg.backgroundId)) ||
        seg.locationName ||
        (seg as any).location
      ) {
        const segResolved = resolveLocationCandidate({
          idCandidate: seg.backgroundId || (seg as any).locationId,
          nameCandidate: seg.locationName || (seg as any).location,
          descriptionCandidate: seg.locationDescription,
          backgrounds,
          savedScenes,
          activeBook,
        });
        cursor = {
          backgroundId: segResolved.backgroundId,
          locationName: segResolved.locationName,
          locationDescription: segResolved.locationDescription,
          sceneId: segResolved.sceneId,
        };
      } else if (didTransition && arrivalIdx >= 0) {
        if (idx >= arrivalIdx) {
          const wasBefore = !areLocationsEquivalent(cursor.backgroundId, destState.backgroundId);
          const prevLabel = cursor.locationName;
          cursor = { ...destState };
          if (idx === arrivalIdx && wasBefore) {
            segSceneUpdate = {
              transition: true,
              location: destState.locationName,
              ...(prevLabel ? { previousLocation: prevLabel } : {}),
              locationId: destState.backgroundId,
              ...(destState.locationDescription
                ? { sceneDescription: destState.locationDescription }
                : {}),
              reason: 'physical_arrival',
            };
          }
        }
      } else {
        // Default: turn-level destination applies
        cursor = { ...destState };
      }

      return {
        ...seg,
        ...(cursor.sceneId ? { sceneId: cursor.sceneId } : {}),
        ...(cursor.backgroundId ? { backgroundId: cursor.backgroundId } : {}),
        ...(cursor.locationName ? { locationName: cursor.locationName } : {}),
        ...(cursor.locationDescription
          ? { locationDescription: cursor.locationDescription }
          : {}),
        ...(segSceneUpdate ? { sceneUpdate: segSceneUpdate } : {}),
      };
    });

    if (didTransition && arrivalIdx >= 0 && arrivalIdx < processedSegments.length) {
      effectiveSceneUpdate.arrivalSegmentIndex = arrivalIdx;
    }
  }

  return {
    backgroundId: resolvedBgId,
    ...(resolvedName ? { locationName: resolvedName } : {}),
    ...(resolvedDesc ? { locationDescription: resolvedDesc } : {}),
    ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}),
    sceneUpdate: effectiveSceneUpdate,
    didTransition,
    manualLocationOverride: nextManualOverride,
    ...(processedSegments ? { segments: processedSegments } : {}),
  };
}

export interface ActiveSegmentSceneState {
  sceneId?: string;
  backgroundId: string;
  locationName?: string;
  locationDescription?: string;
  sceneUpdate?: SceneTransitionUpdate;
}

/**
 * Computes the exact physical scene/location displayed for the currently active segment beat
 * in StoryPlay (keeping both NARRATIVE and DIALOGUE stages strictly synchronized).
 */
export function resolveActiveSegmentSceneState(params: {
  turn: StoryTurn;
  activeSegment: StoryBeatSegment | null;
  segmentIndex: number;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
}): ActiveSegmentSceneState {
  const { turn, activeSegment, segmentIndex, backgrounds, savedScenes = [], activeBook } = params;

  // Walk chronologically up to segmentIndex in case later segments inherited an earlier segment's transition
  let resolvedBgId = turn.backgroundId;
  let resolvedLocName = turn.locationName;
  let resolvedLocDesc = turn.locationDescription;
  let resolvedSceneId = turn.sceneId;
  let resolvedSceneUpdate = turn.sceneUpdate;

  if (Array.isArray(turn.segments) && turn.segments.length > 0 && segmentIndex >= 0) {
    const clampedIdx = Math.min(segmentIndex, turn.segments.length - 1);
    const arrivalIdx = turn.sceneUpdate?.arrivalSegmentIndex;

    if (
      turn.sceneUpdate?.transition &&
      typeof arrivalIdx === 'number' &&
      clampedIdx < arrivalIdx &&
      !turn.segments[clampedIdx]?.backgroundId &&
      turn.sceneUpdate.previousLocation
    ) {
      const prevMatch = resolveBackgroundAsset(
        undefined,
        turn.sceneUpdate.previousLocation,
        backgrounds
      );
      resolvedBgId = prevMatch?.id || normalizeAssetSlug(turn.sceneUpdate.previousLocation);
      resolvedLocName = prevMatch?.name || turn.sceneUpdate.previousLocation;
      resolvedLocDesc = prevMatch?.description;
      resolvedSceneId = undefined;
    } else {
      let cursorBg = activeSegment?.backgroundId ? '' : turn.backgroundId;
      let cursorName = activeSegment?.locationName ? '' : turn.locationName;
      let cursorDesc = activeSegment?.locationDescription ? undefined : turn.locationDescription;
      let cursorSceneId = activeSegment?.sceneId ? undefined : turn.sceneId;
      let cursorSu = activeSegment?.sceneUpdate || turn.sceneUpdate;

      for (let i = 0; i <= clampedIdx; i++) {
        const seg = turn.segments[i];
        if (!seg) continue;
        if (seg.backgroundId && !isGenericLocationPlaceholder(seg.backgroundId)) {
          cursorBg = seg.backgroundId;
          cursorName = seg.locationName || prettifyAssetName(seg.backgroundId);
          cursorDesc = seg.locationDescription;
          cursorSceneId = seg.sceneId;
        } else if (seg.locationName && !isGenericLocationPlaceholder(seg.locationName)) {
          const match = resolveBackgroundAsset(undefined, seg.locationName, backgrounds);
          cursorBg = match?.id || normalizeAssetSlug(seg.locationName);
          cursorName = match?.name || seg.locationName;
          cursorDesc = seg.locationDescription || match?.description;
          cursorSceneId = seg.sceneId;
        }
        if (i === clampedIdx && seg.sceneUpdate) {
          cursorSu = seg.sceneUpdate;
        }
      }

      if (cursorBg) resolvedBgId = cursorBg;
      if (cursorName) resolvedLocName = cursorName;
      if (cursorDesc !== undefined) resolvedLocDesc = cursorDesc;
      resolvedSceneId = cursorSceneId;
      resolvedSceneUpdate = cursorSu;
    }
  } else if (activeSegment) {
    if (activeSegment.backgroundId && !isGenericLocationPlaceholder(activeSegment.backgroundId)) {
      resolvedBgId = activeSegment.backgroundId;
    }
    if (activeSegment.locationName) resolvedLocName = activeSegment.locationName;
    if (activeSegment.locationDescription) resolvedLocDesc = activeSegment.locationDescription;
    if (activeSegment.sceneId) resolvedSceneId = activeSegment.sceneId;
    if (activeSegment.sceneUpdate) resolvedSceneUpdate = activeSegment.sceneUpdate;
  }

  // Ensure matching SceneConfig lookup respects resolvedBgId strictly
  if (!resolvedSceneId && savedScenes.length > 0 && resolvedBgId) {
    const matchedScene = findAuthoritativeSceneForPlay(savedScenes, activeBook, {
      backgroundId: resolvedBgId,
      locationName: resolvedLocName,
    });
    if (matchedScene) {
      resolvedSceneId = matchedScene.id;
    }
  }

  return {
    ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}),
    backgroundId: resolvedBgId,
    ...(resolvedLocName ? { locationName: resolvedLocName } : {}),
    ...(resolvedLocDesc ? { locationDescription: resolvedLocDesc } : {}),
    ...(resolvedSceneUpdate ? { sceneUpdate: resolvedSceneUpdate } : {}),
  };
}
