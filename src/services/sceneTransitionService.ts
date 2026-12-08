import {
  AuthoritativeLocationSource,
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookRecord,
  ExplicitLocationTransitionTarget,
  ImportedStoryRecord,
  LocationDetectionStatus,
  LocationTransitionDecisionRecord,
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
import {
  arePhysicalLocationsEquivalent,
  resolveBackgroundOrganization,
  resolvePhysicalLocationAndVariantMatch,
} from './backgroundOrganizationService';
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
  'in_transit',
  'uncertain',
  'variant_change',
]);

const VALID_REASONS = new Set<SceneTransitionReason>([
  'physical_arrival',
  'within_same_location',
  'dialogue_mention',
  'memory_recall',
  'in_transit',
  'uncertain',
  'unmatched_destination',
  'variant_change',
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

/**
 * Selects the newest valid BookAuthoritativeLocationState using monotonic version
 * and updatedAt guards so stale beats, old memory snapshots, or out-of-order updates
 * can NEVER regress the book's authoritative location.
 */
export function pickNewestAuthoritativeLocation(
  ...candidates: Array<BookAuthoritativeLocationState | null | undefined>
): BookAuthoritativeLocationState | null {
  const valid = candidates.filter(
    (c): c is BookAuthoritativeLocationState =>
      Boolean(c && c.locationId && !isGenericLocationPlaceholder(c.locationId))
  );
  if (valid.length === 0) return null;
  return valid.reduce((best, cur) => {
    const bestVer = typeof best.version === 'number' ? best.version : 0;
    const curVer = typeof cur.version === 'number' ? cur.version : 0;
    if (curVer > bestVer) return cur;
    if (curVer < bestVer) return best;
    const bestTs = typeof best.updatedAt === 'number' ? best.updatedAt : 0;
    const curTs = typeof cur.updatedAt === 'number' ? cur.updatedAt : 0;
    if (curTs > bestTs) return cur;
    if (curTs < bestTs) return best;
    if (cur.overrideActive && !best.overrideActive) return cur;
    return best;
  });
}

/**
 * Resolves the single authoritative physical location for a book without resetting or losing
 * any existing story/book state. Gracefully initializes from legacy saved books/stories.
 */
export function resolveAuthoritativeLocationForBook(params: {
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  currentTurn?: StoryTurn | null;
  currentScene?: SceneConfig | null;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
}): BookAuthoritativeLocationState | null {
  const {
    activeBook,
    activeStory,
    currentTurn,
    currentScene,
    backgrounds,
    savedScenes = [],
  } = params;

  // Strict book isolation: never read continuation state from a story belonging to a different book
  const storyBookId = (activeStory as (ImportedStoryRecord & { bookId?: string }) | null)?.bookId;
  const isStoryMismatchedWithBook = Boolean(
    activeStory &&
      activeBook?.id &&
      ((storyBookId && storyBookId !== activeBook.id) ||
        (activeBook.activeStoryId &&
          activeStory.id !== activeBook.activeStoryId &&
          activeBook.storyId !== activeStory.id))
  );
  const scopedStory = isStoryMismatchedWithBook ? null : activeStory;

  const existing = pickNewestAuthoritativeLocation(
    activeBook?.authoritativeLocation,
    scopedStory?.continuationPoint?.authoritativeLocation,
    currentTurn?.authoritativeLocation
  );
  if (existing) {
    if (!existing.physicalLocationName && backgrounds.length > 0) {
      const matched = resolveBackgroundAsset(existing.backgroundId || existing.locationId, existing.locationName, backgrounds);
      if (matched) {
        const org = resolveBackgroundOrganization(matched);
        return {
          ...existing,
          physicalLocationName: org.physicalLocation || existing.locationName,
          physicalLocationKey: org.physicalLocationKey,
          backgroundId: existing.backgroundId || matched.id,
          ...(org.visualVariant && !existing.visualVariant ? { visualVariant: org.visualVariant } : {}),
          ...(org.category && !existing.category ? { category: org.category } : {}),
        };
      }
    }
    return existing;
  }

  const cp = scopedStory?.continuationPoint;
  const rawId = (
    currentTurn?.beatSceneState?.locationId ||
    currentTurn?.backgroundId ||
    cp?.backgroundId ||
    currentScene?.backgroundId ||
    ''
  ).trim();
  const rawName = (
    currentTurn?.beatSceneState?.locationName ||
    currentTurn?.locationName ||
    cp?.locationName ||
    (currentScene?.name &&
    currentScene.name !== 'Runtime Scene' &&
    currentScene.name !== 'Current Story Scene'
      ? currentScene.name
      : '') ||
    ''
  ).trim();

  if (isGenericLocationPlaceholder(rawId) && isGenericLocationPlaceholder(rawName)) {
    return null;
  }

  const resolved = resolveLocationCandidate({
    idCandidate: rawId,
    nameCandidate: rawName,
    descriptionCandidate:
      currentTurn?.beatSceneState?.locationDescription ||
      currentTurn?.locationDescription ||
      cp?.locationDescription,
    backgrounds,
    savedScenes,
    activeBook,
  });

  if (isGenericLocationPlaceholder(resolved.backgroundId)) {
    return null;
  }

  const isManual = Boolean(currentTurn?.manualLocationOverride || cp?.manualLocationOverride);
  const source: AuthoritativeLocationSource = isManual
    ? 'manual_override'
    : currentTurn?.locationSource || cp?.locationSource || 'initialization';
  const version = Math.max(1, currentTurn?.locationVersion || cp?.locationVersion || 1);
  const timestamp = scopedStory?.updatedAt || activeBook?.updatedAt || Date.now();
  const sceneId =
    currentTurn?.sceneId ||
    cp?.sceneId ||
    (currentScene?.id && currentScene.id !== 'runtime_scene' ? currentScene.id : undefined) ||
    resolved.sceneId;

  return {
    locationId: resolved.backgroundId,
    locationName: resolved.locationName,
    physicalLocationName: resolved.physicalLocationName,
    physicalLocationKey: resolved.physicalLocationKey,
    backgroundId: resolved.backgroundId,
    ...(resolved.visualVariant ? { visualVariant: resolved.visualVariant } : {}),
    ...(resolved.category ? { category: resolved.category } : {}),
    ...(resolved.locationDescription ? { locationDescription: resolved.locationDescription } : {}),
    ...(sceneId ? { sceneId } : {}),
    source,
    overrideActive: isManual,
    version,
    updatedAt: timestamp,
    lastConfirmedTransition: {
      toLocationId: resolved.backgroundId,
      toLocationName: resolved.physicalLocationName || resolved.locationName,
      backgroundId: resolved.backgroundId,
      ...(resolved.visualVariant ? { visualVariant: resolved.visualVariant } : {}),
      source,
      reason: isManual ? 'Restored manual location override' : 'Initial authoritative location',
      timestamp,
    },
    pendingJourney: null,
    unmatchedDestination: null,
  };
}

/**
 * Applies a persistent manual location override that immediately updates the book's
 * authoritative location and stays locked across subsequent beats until a legitimate,
 * validated physical transition occurs.
 */
export function applyManualLocationCorrection(params: {
  prevState?: BookAuthoritativeLocationState | null;
  locationId: string;
  locationName: string;
  physicalLocationName?: string;
  physicalLocationKey?: string;
  backgroundId?: string;
  visualVariant?: string;
  category?: string;
  locationDescription?: string;
  sceneId?: string;
  backgrounds?: BackgroundAsset[];
  timestamp?: number;
}): BookAuthoritativeLocationState {
  const {
    prevState,
    locationId,
    locationName,
    locationDescription,
    sceneId,
    backgrounds = [],
    timestamp = Date.now(),
  } = params;

  const cleanId = locationId.trim();
  const cleanBgId = (params.backgroundId || cleanId).trim();
  const matchedBg =
    backgrounds.length > 0 ? resolveBackgroundAsset(cleanBgId, locationName, backgrounds) : null;
  const matchedOrg = matchedBg ? resolveBackgroundOrganization(matchedBg) : null;

  const resolvedPhysicalName = (
    params.physicalLocationName ||
    matchedOrg?.physicalLocation ||
    locationName.trim() ||
    prettifyAssetName(cleanId)
  ).trim();
  const resolvedPhysicalKey =
    params.physicalLocationKey ||
    matchedOrg?.physicalLocationKey ||
    normalizeComparisonKey(resolvedPhysicalName) ||
    normalizeAssetSlug(resolvedPhysicalName);
  const resolvedVariant = params.visualVariant ?? matchedOrg?.visualVariant ?? '';
  const resolvedCategory = params.category || matchedOrg?.category || undefined;
  const cleanName = resolvedPhysicalName || locationName.trim() || prettifyAssetName(cleanId);
  const prevVersion = typeof prevState?.version === 'number' ? prevState.version : 0;
  const nextVersion = prevVersion + 1;
  const changedPhysical =
    !prevState ||
    !arePhysicalLocationsEquivalent(
      prevState.physicalLocationName || prevState.locationName || prevState.locationId,
      resolvedPhysicalName || cleanId,
      backgrounds
    );
  const changed = changedPhysical || !prevState || !areLocationsEquivalent(prevState.locationId, cleanId);

  const decision: LocationTransitionDecisionRecord = {
    timestamp,
    aiProposedTransition: false,
    acceptedLocationId: cleanId,
    acceptedLocationName: cleanName,
    accepted: true,
    didTransition: changedPhysical,
    journeyPending: false,
    detectionStatus: 'no_change',
    physicalLocationName: resolvedPhysicalName,
    physicalLocationKey: resolvedPhysicalKey,
    selectedBackgroundId: cleanBgId,
    ...(resolvedVariant ? { selectedVisualVariant: resolvedVariant } : {}),
    backgroundMatched: Boolean(matchedBg),
    unmatchedDestination: false,
    locationSource: 'manual_override',
    overrideActive: true,
    decisionReason: changed
      ? `Manual location override set to ${cleanName}${resolvedVariant ? ` (${resolvedVariant})` : ''} (persists until validated physical transition).`
      : `Manual location override confirmed for ${cleanName} (locked until validated physical transition).`,
  };

  return {
    locationId: cleanId,
    locationName: cleanName,
    physicalLocationName: resolvedPhysicalName,
    physicalLocationKey: resolvedPhysicalKey,
    backgroundId: cleanBgId,
    ...(resolvedVariant ? { visualVariant: resolvedVariant } : {}),
    ...(resolvedCategory ? { category: resolvedCategory } : {}),
    ...(locationDescription ? { locationDescription } : {}),
    ...(sceneId ? { sceneId } : {}),
    source: 'manual_override',
    overrideActive: true,
    version: nextVersion,
    updatedAt: timestamp,
    lastConfirmedTransition: changedPhysical
      ? {
          ...(prevState?.locationId ? { fromLocationId: prevState.locationId } : {}),
          ...(prevState?.physicalLocationName || prevState?.locationName
            ? { fromLocationName: prevState.physicalLocationName || prevState.locationName }
            : {}),
          toLocationId: cleanId,
          toLocationName: cleanName,
          backgroundId: cleanBgId,
          ...(resolvedVariant ? { visualVariant: resolvedVariant } : {}),
          source: 'manual_override',
          reason: 'Manual location correction by user',
          timestamp,
        }
      : prevState?.lastConfirmedTransition || {
          toLocationId: cleanId,
          toLocationName: cleanName,
          backgroundId: cleanBgId,
          ...(resolvedVariant ? { visualVariant: resolvedVariant } : {}),
          source: 'manual_override',
          reason: 'Manual location correction by user',
          timestamp,
        },
    pendingJourney: null,
    unmatchedDestination: null,
    lastDecision: decision,
  };
}

/**
 * Switches ONLY the displayed visual variant (e.g. Day -> Midnight) for the CURRENT physical
 * location without altering physical location identity or logging a fake travel transition.
 */
export function applyVisualVariantChange(params: {
  prevState?: BookAuthoritativeLocationState | null;
  background: BackgroundAsset;
  sceneId?: string;
  timestamp?: number;
}): BookAuthoritativeLocationState {
  const { prevState, background, sceneId, timestamp = Date.now() } = params;
  const org = resolveBackgroundOrganization(background);
  const physicalName =
    prevState?.physicalLocationName ||
    prevState?.locationName ||
    org.physicalLocation ||
    background.name;
  const physicalKey =
    prevState?.physicalLocationKey ||
    org.physicalLocationKey ||
    normalizeComparisonKey(physicalName);
  const nextVersion = (typeof prevState?.version === 'number' ? prevState.version : 0) + 1;
  const nextSource: AuthoritativeLocationSource = prevState?.overrideActive
    ? 'manual_override'
    : prevState?.source || 'initialization';

  const decision: LocationTransitionDecisionRecord = {
    timestamp,
    aiProposedTransition: false,
    acceptedLocationId: background.id,
    acceptedLocationName: physicalName,
    accepted: true,
    didTransition: false,
    journeyPending: Boolean(prevState?.pendingJourney),
    ...(prevState?.pendingJourney?.destinationName
      ? { pendingDestinationName: prevState.pendingJourney.destinationName }
      : {}),
    detectionStatus: 'no_change',
    physicalLocationName: physicalName,
    physicalLocationKey: physicalKey,
    selectedBackgroundId: background.id,
    ...(org.visualVariant ? { selectedVisualVariant: org.visualVariant } : {}),
    backgroundMatched: true,
    unmatchedDestination: false,
    locationSource: nextSource,
    overrideActive: Boolean(prevState?.overrideActive),
    decisionReason: `Switched visual variant to "${org.visualVariant || background.name}" while staying in physical location "${physicalName}".`,
  };

  return {
    ...(prevState || {}),
    locationId: background.id,
    locationName: physicalName,
    physicalLocationName: physicalName,
    physicalLocationKey: physicalKey,
    backgroundId: background.id,
    ...(org.visualVariant ? { visualVariant: org.visualVariant } : {}),
    category: org.category,
    ...(background.description || prevState?.locationDescription
      ? { locationDescription: background.description || prevState?.locationDescription }
      : {}),
    ...(sceneId ? { sceneId } : {}),
    source: nextSource,
    overrideActive: Boolean(prevState?.overrideActive),
    version: nextVersion,
    updatedAt: timestamp,
    lastConfirmedTransition: prevState?.lastConfirmedTransition || {
      toLocationId: background.id,
      toLocationName: physicalName,
      backgroundId: background.id,
      ...(org.visualVariant ? { visualVariant: org.visualVariant } : {}),
      source: nextSource,
      reason: 'Visual variant selected for current location',
      timestamp,
    },
    pendingJourney: prevState?.pendingJourney ?? null,
    unmatchedDestination: prevState?.unmatchedDestination ?? null,
    lastDecision: decision,
  };
}

/**
 * Protects a user's manual location selection from being overwritten by a delayed or
 * out-of-order asynchronous AI response that started BEFORE the manual change occurred.
 */
export function reconcileAsyncTurnWithAuthoritativeLocation(params: {
  requestStartAuth?: BookAuthoritativeLocationState | null;
  latestPersistedAuth?: BookAuthoritativeLocationState | null;
  resolvedTurn: StoryTurn;
  requestStartedAt: number;
  timestamp?: number;
}): {
  turn: StoryTurn;
  authoritativeLocation: BookAuthoritativeLocationState | null;
  preservedManualOverride: boolean;
} {
  const {
    requestStartAuth,
    latestPersistedAuth,
    resolvedTurn,
    requestStartedAt,
    timestamp = Date.now(),
  } = params;

  const startVersion = typeof requestStartAuth?.version === 'number' ? requestStartAuth.version : 0;
  const latestVersion =
    typeof latestPersistedAuth?.version === 'number' ? latestPersistedAuth.version : 0;
  const manualChangedDuringRequest = Boolean(
    latestPersistedAuth &&
      latestPersistedAuth.locationId &&
      !isGenericLocationPlaceholder(latestPersistedAuth.locationId) &&
      latestPersistedAuth.overrideActive &&
      (latestVersion > startVersion || latestPersistedAuth.updatedAt > requestStartedAt)
  );

  if (!manualChangedDuringRequest || !latestPersistedAuth) {
    return {
      turn: resolvedTurn,
      authoritativeLocation: resolvedTurn.authoritativeLocation || latestPersistedAuth || null,
      preservedManualOverride: false,
    };
  }

  const preservedName =
    latestPersistedAuth.physicalLocationName || latestPersistedAuth.locationName;
  const preservedBgId = latestPersistedAuth.backgroundId || latestPersistedAuth.locationId;
  const blockedDecision: LocationTransitionDecisionRecord = {
    timestamp,
    ...(resolvedTurn.locationDecision?.aiProposedLocationId
      ? { aiProposedLocationId: resolvedTurn.locationDecision.aiProposedLocationId }
      : {}),
    ...(resolvedTurn.locationDecision?.aiProposedLocationName
      ? { aiProposedLocationName: resolvedTurn.locationDecision.aiProposedLocationName }
      : {}),
    aiProposedTransition: Boolean(
      resolvedTurn.locationDecision?.aiProposedTransition || resolvedTurn.sceneUpdate?.transition
    ),
    acceptedLocationId: preservedBgId,
    acceptedLocationName: preservedName,
    accepted: false,
    didTransition: false,
    journeyPending: false,
    detectionStatus: 'no_change',
    physicalLocationName: preservedName,
    ...(latestPersistedAuth.physicalLocationKey
      ? { physicalLocationKey: latestPersistedAuth.physicalLocationKey }
      : {}),
    selectedBackgroundId: preservedBgId,
    ...(latestPersistedAuth.visualVariant
      ? { selectedVisualVariant: latestPersistedAuth.visualVariant }
      : {}),
    backgroundMatched: true,
    unmatchedDestination: false,
    blockedByManualOverride: true,
    locationSource: 'manual_override',
    overrideActive: true,
    decisionReason: `Preserved manual location selection "${preservedName}" — delayed AI response from an earlier state did not overwrite user override.`,
  };

  const preservedAuth: BookAuthoritativeLocationState = {
    ...latestPersistedAuth,
    lastDecision: blockedDecision,
  };

  const preservedSceneUpdate: SceneTransitionUpdate = {
    transition: false,
    location: preservedName,
    locationId: preservedBgId,
    ...(latestPersistedAuth.locationDescription
      ? { sceneDescription: latestPersistedAuth.locationDescription }
      : {}),
    reason: 'manual_override',
  };

  const patchedSegments = resolvedTurn.segments?.map((seg) => ({
    ...seg,
    ...(latestPersistedAuth.sceneId ? { sceneId: latestPersistedAuth.sceneId } : {}),
    backgroundId: preservedBgId,
    locationName: preservedName,
    ...(latestPersistedAuth.locationDescription
      ? { locationDescription: latestPersistedAuth.locationDescription }
      : {}),
    sceneUpdate: preservedSceneUpdate,
    locationDecision: blockedDecision,
    ...(seg.beatSceneState
      ? {
          beatSceneState: {
            ...seg.beatSceneState,
            locationId: preservedBgId,
            locationName: preservedName,
            didTransition: false,
            transitionReason: 'manual_override' as const,
            ...(latestPersistedAuth.sceneId ? { sceneId: latestPersistedAuth.sceneId } : {}),
          },
        }
      : {}),
  }));

  const patchedTurn: StoryTurn = {
    ...resolvedTurn,
    ...(latestPersistedAuth.sceneId ? { sceneId: latestPersistedAuth.sceneId } : {}),
    backgroundId: preservedBgId,
    locationName: preservedName,
    ...(latestPersistedAuth.locationDescription
      ? { locationDescription: latestPersistedAuth.locationDescription }
      : {}),
    sceneUpdate: preservedSceneUpdate,
    manualLocationOverride: true,
    locationSource: 'manual_override',
    locationVersion: preservedAuth.version,
    locationDecision: blockedDecision,
    authoritativeLocation: preservedAuth,
    ...(resolvedTurn.beatSceneState
      ? {
          beatSceneState: {
            ...resolvedTurn.beatSceneState,
            locationId: preservedBgId,
            locationName: preservedName,
            didTransition: false,
            transitionReason: 'manual_override' as const,
            ...(latestPersistedAuth.sceneId ? { sceneId: latestPersistedAuth.sceneId } : {}),
          },
        }
      : {}),
    ...(patchedSegments ? { segments: patchedSegments } : {}),
  };

  return {
    turn: patchedTurn,
    authoritativeLocation: preservedAuth,
    preservedManualOverride: true,
  };
}

/**
 * Safely merges a resolved StoryTurn's authoritative location state into the book's
 * persisted authoritative location using a monotonic version guard (never regresses).
 */
export function applyResolvedTurnToAuthoritativeLocation(params: {
  prevState?: BookAuthoritativeLocationState | null;
  turn: StoryTurn;
  turnId?: string;
  timestamp?: number;
}): BookAuthoritativeLocationState | null {
  const { prevState, turn, turnId, timestamp = Date.now() } = params;
  const prevVersion = typeof prevState?.version === 'number' ? prevState.version : 0;

  if (turn.authoritativeLocation && !isGenericLocationPlaceholder(turn.authoritativeLocation.locationId)) {
    const candidate = turn.authoritativeLocation;
    const candVersion = typeof candidate.version === 'number' ? candidate.version : 0;
    if (prevState && candVersion < prevVersion) {
      // Stale beat must NEVER regress a newer authoritative location
      return prevState;
    }
    if (
      prevState &&
      candVersion === prevVersion &&
      prevState.updatedAt > candidate.updatedAt &&
      !areLocationsEquivalent(prevState.locationId, candidate.locationId)
    ) {
      return prevState;
    }
    return {
      ...candidate,
      ...(turnId && candidate.lastConfirmedTransition && !candidate.lastConfirmedTransition.turnId
        ? {
            lastConfirmedTransition: {
              ...candidate.lastConfirmedTransition,
              turnId,
            },
          }
        : {}),
    };
  }

  const turnLocId = (turn.beatSceneState?.locationId || turn.backgroundId || '').trim();
  const turnLocName = (turn.beatSceneState?.locationName || turn.locationName || '').trim();
  if (isGenericLocationPlaceholder(turnLocId)) {
    return prevState || null;
  }

  const turnVersion = typeof turn.locationVersion === 'number' ? turn.locationVersion : prevVersion;
  if (prevState && turnVersion < prevVersion) {
    return prevState;
  }

  const changed = !prevState || !areLocationsEquivalent(prevState.locationId, turnLocId);
  const overrideActive = Boolean(turn.manualLocationOverride);
  const source: AuthoritativeLocationSource = overrideActive
    ? 'manual_override'
    : turn.locationSource || (changed && prevState ? 'automatic_transition' : prevState?.source || 'initialization');
  const nextVersion = changed ? Math.max(prevVersion + 1, turnVersion) : Math.max(prevVersion, turnVersion, 1);

  return {
    locationId: turnLocId,
    locationName: turnLocName || prettifyAssetName(turnLocId),
    ...(turn.locationDescription ? { locationDescription: turn.locationDescription } : {}),
    ...(turn.sceneId ? { sceneId: turn.sceneId } : {}),
    source,
    overrideActive,
    version: nextVersion,
    updatedAt: timestamp,
    lastConfirmedTransition: changed
      ? {
          ...(prevState?.locationId ? { fromLocationId: prevState.locationId } : {}),
          ...(prevState?.locationName ? { fromLocationName: prevState.locationName } : {}),
          toLocationId: turnLocId,
          toLocationName: turnLocName || prettifyAssetName(turnLocId),
          source,
          reason: turn.locationDecision?.decisionReason || 'Confirmed location update',
          timestamp,
          ...(turnId ? { turnId } : {}),
        }
      : prevState?.lastConfirmedTransition,
    pendingJourney: prevState?.pendingJourney ?? null,
    ...(turn.locationDecision ? { lastDecision: turn.locationDecision } : {}),
  };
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
  timeOfDay?: string | null;
  narrativeText?: string | null;
  preferContextualVariant?: boolean;
}): {
  backgroundId: string;
  locationName: string;
  physicalLocationName: string;
  physicalLocationKey: string;
  visualVariant?: string;
  category?: string;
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
    timeOfDay,
    narrativeText,
    preferContextualVariant = false,
  } = params;

  const cleanId =
    idCandidate && !isGenericLocationPlaceholder(idCandidate) ? idCandidate.trim() : '';
  const cleanName =
    nameCandidate && !isGenericLocationPlaceholder(nameCandidate) ? nameCandidate.trim() : '';

  const effectiveTimeOfDay =
    timeOfDay ||
    activeBook?.timeEngine?.timeOfDay ||
    activeBook?.storyTimeline?.currentTimeOfDay ||
    undefined;

  const variantMatch = resolvePhysicalLocationAndVariantMatch({
    locationId: cleanId,
    locationName: cleanName,
    backgrounds,
    timeOfDay: effectiveTimeOfDay,
    narrativeText,
    preferContextualVariant,
  });

  const matchedBg =
    variantMatch.matchedBackground || resolveBackgroundAsset(cleanId, cleanName, backgrounds);
  const matchedOrg = matchedBg ? resolveBackgroundOrganization(matchedBg) : null;
  const resolvedBgId = matchedBg
    ? matchedBg.id
    : normalizeAssetSlug(cleanId || cleanName) || cleanId || 'unknown_location';
  const physicalLocationName =
    (variantMatch.matched ? variantMatch.physicalLocation : matchedOrg?.physicalLocation) ||
    cleanName ||
    prettifyAssetName(resolvedBgId);
  const physicalLocationKey =
    (variantMatch.matched ? variantMatch.physicalLocationKey : matchedOrg?.physicalLocationKey) ||
    normalizeComparisonKey(physicalLocationName) ||
    normalizeAssetSlug(physicalLocationName);
  const resolvedVisualVariant = variantMatch.matched
    ? variantMatch.visualVariant
    : matchedOrg?.visualVariant || '';
  const resolvedCategory = variantMatch.matched ? variantMatch.category : matchedOrg?.category;
  const resolvedName = matchedBg
    ? resolvedVisualVariant && variantMatch.availableVariants.length > 1
      ? physicalLocationName
      : matchedBg.name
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
    physicalLocationName,
    physicalLocationKey,
    ...(resolvedVisualVariant ? { visualVariant: resolvedVisualVariant } : {}),
    ...(resolvedCategory ? { category: resolvedCategory } : {}),
    ...(resolvedDesc ? { locationDescription: resolvedDesc } : {}),
    ...(matchedScene ? { sceneId: matchedScene.id } : {}),
    matchedBackground: matchedBg,
  };
}

const PROSE_RECALL_OR_HYPOTHETICAL_RE =
  /\b(remember(?:s|ed|ing)?|recalled?|reminisc(?:e|ed|ing)|memory\s+of|flashback|yesterday|last\s+(?:night|week|month|year|time)|earlier\s+that|used\s+to|talked\s+about|spoke\s+of|mentioned|imagined?|dreamed?\s+of|if\s+(?:he|she|they|we|you)\s+(?:ever|were\s+to|had)|wish(?:es|ed)?\s+(?:we|you|they|he|she)\s+could|could\s+have\s+gone|never\s+(?:went|arrived|reached|entered|visited)|didn['’]?t\s+(?:go|leave|enter|arrive|reach))\b/i;

const PROSE_FUTURE_OR_PLANNED_RE =
  /\b(?:will|shall|['’]ll|going\s+to|gonna|about\s+to|plan(?:s|ned|ning)?\s+to|intend(?:s|ed|ing)?\s+to|hop(?:e|es|ed|ing)\s+to|want(?:s|ed|ing)?\s+to|need(?:s|ed|ing)?\s+to|promi(?:s|se|sed|sing)\s+to|agree(?:s|d)?\s+to|suggest(?:s|ed|ing)?\s+(?:we|they|going|visiting)|could\s+(?:go|head|walk|visit|meet)|should\s+(?:go|head|walk|visit|meet)|would\s+(?:go|head|walk|visit|meet)|might\s+(?:go|head|walk|visit|meet)|later\s+(?:today|tonight|on|this)|tomorrow|next\s+(?:week|time|day)|before\s+(?:dinner|class|curfew|long))\b/i;

const PROSE_SAME_ROOM_FURNITURE_RE =
  /^(?:the\s+)?(?:window|door|doorway|hearth|fireplace|table|long\s+table|desk|chair|armchair|seat|bench|corner|wall|bookshelf|shelf|shelves|bed|curtain|curtains|counter|podium|platform|lectern|front|back|other\s+side|far\s+side|end\s+of\s+the\s+(?:room|hall|table|bench)|middle\s+of\s+the\s+(?:room|floor|hall))$/i;

const PROSE_OUTDOOR_OR_NAMED_PLACE_RE =
  /\b(lake|lakeside|black\s+lake|shore|courtyard|grounds|garden|gardens|greenhouse|forest|forbidden\s+forest|library|great\s+hall\s+corridor|great\s+hall|hall|corridor|common\s+room|dormitory|dorm|kitchen|kitchens|tower|astronomy\s+tower|owlery|hospital\s+wing|classroom|dungeon|dungeons|quidditch\s+pitch|pitch|station|platform\s+9(?:¾|\s*3\/4)?|platform|hogsmeade|diagon\s+alley|office|chamber|staircase|stairs|boathouse|bridge|pavilion|gazebo|meadow|clearing|beach|river|cafe|street|alley|shop|tavern|inn|pub|castle\s+gates|entrance\s+hall|rooftop)\b/i;

const PROSE_PLAYER_INVOLVEMENT_RE =
  /\b(?:you|your|yourself|yourselves|we|us|our|ourselves|i|me|my|myself|both\s+of\s+you|together)\b/i;

const PROSE_JOURNEY_START_ONLY_RE =
  /\b(?:set(?:s|ting)?\s+off\s+(?:for|toward|towards)|depart(?:s|ed|ing)?\s+(?:for|toward|towards)|begin(?:s|ning)?\s+(?:travel(?:l)?ing|walking|heading|making\s+(?:your|our|their|his|her)\s+way|the\s+(?:walk|journey|trip))\s+(?:to|toward|towards|for)|began\s+(?:travel(?:l)?ing|walking|heading|making\s+(?:your|our|their|his|her)\s+way|the\s+(?:walk|journey|trip))\s+(?:to|toward|towards|for)|start(?:s|ed|ing)?\s+(?:off\s+)?(?:travel(?:l)?ing|walking|heading|toward|towards|for)|head(?:s|ed|ing)?\s+(?:out\s+|down\s+|up\s+)?(?:toward|towards|for)|walk(?:s|ed|ing)?\s+(?:down|along|through)?\s*(?:[^.?!;]{0,30})?\b(?:toward|towards)\b|mak(?:e|es|ing|made)\s+(?:your|our|their|his|her)\s+way\s+(?:toward|towards)|on\s+(?:your|our|the)\s+way\s+(?:to|toward|towards)|en\s+route\s+(?:to|for)|leav(?:e|es|ing)|left)\b([^.?!;]*)/i;

const PROSE_CONFIRMED_ARRIVAL_VERB_RE =
  /\b(?:leads?\s+(?:you|him|her|them|us)|led\s+(?:you|him|her|them|us)|guides?\s+(?:you|him|her|them|us)|guided\s+(?:you|him|her|them|us)|escorts?\s+(?:you|him|her|them|us)|escorted\s+(?:you|him|her|them|us)|brings?\s+(?:you|them|him|her|us)\s+(?:out\s+)?(?:to|into|onto|beside)|brought\s+(?:you|them|him|her|us)\s+(?:out\s+)?(?:to|into|onto|beside)|enters?|entered|steps?\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:into|onto|to)|into|onto|inside|through[^.?!;]{0,40}into)|stepped\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:into|onto|to)|into|onto|inside|through[^.?!;]{0,40}into)|walks?\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:to|into|onto|beside)|into|onto|inside|through[^.?!;]{0,40}into|up\s+to|down\s+to|across\s+to|over\s+to|to\s+the\s+)|walked\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:to|into|onto|beside)|into|onto|inside|through[^.?!;]{0,40}into|up\s+to|down\s+to|across\s+to|over\s+to|to\s+the\s+)|slips?\s+(?:through[^.?!;]{0,40})?(?:into|onto|inside)|slipped\s+(?:through[^.?!;]{0,40})?(?:into|onto|inside)|hurr(?:y|ies|ied)\s+(?:up\s+|down\s+|out\s+)?(?:into|onto|to)|rush(?:es|ed)?\s+(?:up\s+|down\s+|out\s+)?(?:into|onto|to)|climbs?\s+(?:up\s+|down\s+)?(?:[^.?!;]{0,35}\s+)?(?:into|onto|to)|climbed\s+(?:up\s+|down\s+)?(?:[^.?!;]{0,35}\s+)?(?:into|onto|to)|arrives?\s+(?:at|in|by|beside|inside)|arrived\s+(?:at|in|by|beside|inside)|reaches?|reached|emerges?\s+(?:into|onto|by|beside|at)|emerged\s+(?:into|onto|by|beside|at)|crosses?\s+(?:into|onto|the\s+threshold\s+(?:of|into))|crossed\s+(?:into|onto|the\s+threshold\s+(?:of|into))|pushes?\s+open[^,.]{0,35}(?:into|to|revealing)|pushed\s+open[^,.]{0,35}(?:into|to|revealing)|returns?\s+(?:to|into)|returned\s+(?:to|into)|makes?\s+(?:your|our|their|his|her)\s+way\s+(?:out\s+)?(?:into|to)\b|made\s+(?:your|our|their|his|her)\s+way\s+(?:out\s+)?(?:into|to)\b|find(?:s|ing)?\s+(?:yourself|yourselves|ourselves|themselves)\s+(?:at|in|inside|by|beside|outside\s+(?:by|near)))\b([^.?!;]*)/i;

const PROSE_GENERIC_ARRIVAL_WITHOUT_NAME_RE =
  /\b(?:you|we|both\s+of\s+you)\b[^.?!;]{0,35}\b(?:finally\s+)?(?:arrive(?:s|d)?|step(?:s|ped)?\s+inside|enter(?:s|ed)?|reach(?:es|ed)?\s+(?:the\s+)?(?:doors?|entrance|archway|threshold)|push(?:es|ed)?\s+open\s+the\s+doors?)\b/i;

function stripQuotedText(text: string): string {
  return (text || '').replace(/["“][^"”\n]{1,600}["”]/g, ' ');
}

function extractQuotedText(text: string): string {
  const matches = (text || '').match(/["“][^"”\n]{1,600}["”]/g);
  return matches ? matches.join(' ') : '';
}

function splitProseActiveClauses(text: string): string[] {
  const unquoted = stripQuotedText(text || '');
  const sentences = unquoted
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const active: string[] = [];
  for (const sent of sentences) {
    const clauses = sent
      .split(/\s*;\s*|\s*,\s+(?=(?:while|whereas|though|although|but|yet|and\s+then|until|unless)\b)/i)
      .map((c) => c.trim())
      .filter(Boolean);
    for (const c of clauses) {
      if (PROSE_RECALL_OR_HYPOTHETICAL_RE.test(c) || PROSE_FUTURE_OR_PLANNED_RE.test(c)) {
        continue;
      }
      active.push(c);
    }
  }
  return active;
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isPlayerInvolvedInMovementClause(clause: string, protagonistName?: string): boolean {
  if (!clause) return false;
  if (PROSE_PLAYER_INVOLVEMENT_RE.test(clause)) {
    // Guard against NPC walking into the room "beside you" / "toward you" / "near you"
    // e.g. "Pansy walks into the common room and sits beside you."
    const npcEnteringRoomNearPlayerRe =
      /^(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?|He|She|They|A\s+student|The\s+professor|Someone)\s+(?:walks?|walked|steps?|stepped|enters?|entered|comes?|came|bursts?|burst|hurr(?:y|ies|ied)|rushes?|rushed|sweeps?|swept|leaves?|left|storms?|stormed|exits?|exited)\s+(?:in(?:to)?|out(?:\s+of)?|through|from)\b/i;
    const leadsOrPullsPlayerRe =
      /\b(?:leads?|led|guides?|guided|pulls?|pulled|drags?|dragged|escorts?|escorted|brings?|brought|takes?|took)\s+(?:you|us|me)\b/i;
    const playerFollowsRe = /\b(?:you|we|i)\s+(?:follow(?:s|ed)?|step(?:s|ped)?|walk(?:s|ed)?|enter(?:s|ed)?|arrive(?:s|d)?|reach(?:es|ed)?|hurr(?:y|ies|ied)|rush(?:es|ed)?|slip(?:s|ped)?|climb(?:s|ed)?|emerge(?:s|d)?|cross(?:es|ed)?|head(?:s|ed)?|set(?:s)?\s+off|leave|left|depart(?:s|ed)?|return(?:s|ed)?|make|made|find)\b/i;
    const togetherRe = /\b(?:together\s+(?:you|we)|(?:you|we)\s+both|(?:you|we)\s+and\s+[A-Z]|[A-Z][a-z]+\s+and\s+(?:you|I|we))\b/i;

    if (leadsOrPullsPlayerRe.test(clause) || playerFollowsRe.test(clause) || togetherRe.test(clause)) {
      return true;
    }
    if (npcEnteringRoomNearPlayerRe.test(clause.trim())) {
      return false;
    }
    return true;
  }

  if (protagonistName && protagonistName.trim().length >= 2) {
    const firstToken = protagonistName.trim().split(/\s+/)[0];
    if (firstToken.length >= 2) {
      const protagRe = new RegExp(`\\b${escapeRegExp(firstToken)}\\b`, 'i');
      if (protagRe.test(clause)) return true;
    }
  }

  return false;
}

function matchDestinationInPhrase(params: {
  clause: string;
  tailPhrase: string;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
  prevBgId?: string;
  prevLocName?: string;
}): {
  backgroundId: string;
  locationName: string;
  locationDescription?: string;
  sceneId?: string;
} | null {
  const { clause, tailPhrase, backgrounds, savedScenes = [], activeBook, prevBgId, prevLocName } = params;
  const fullClauseAndTail = `${clause} ${tailPhrase}`;

  const isSameAsPrev = (bgId?: string, locName?: string): boolean =>
    Boolean(
      (prevBgId && bgId && arePhysicalLocationsEquivalent(prevBgId, bgId, backgrounds)) ||
        (prevLocName && locName && arePhysicalLocationsEquivalent(prevLocName, locName, backgrounds))
    );

  // 1. Try matching registered backgrounds or book scenes explicitly named in the arrival clause/tail
  const candidates: Array<{ bgId: string; name: string; physicalLocation: string; desc?: string; sceneId?: string; terms: string[] }> = [];
  for (const bg of backgrounds) {
    const org = resolveBackgroundOrganization(bg);
    const terms = new Set<string>();
    const cleanName = bg.name.replace(/\([^)]*\)/g, '').trim();
    if (cleanName.length >= 3) terms.add(cleanName);
    if (org.physicalLocation && org.physicalLocation.length >= 3) {
      terms.add(org.physicalLocation);
    }
    for (const a of bg.aliases || []) {
      if (a && a.trim().length >= 3) terms.add(a.trim());
    }
    candidates.push({
      bgId: bg.id,
      name: bg.name,
      physicalLocation: org.physicalLocation || cleanName,
      desc: bg.description,
      terms: Array.from(terms),
    });
  }
  for (const sc of savedScenes) {
    if (activeBook?.id && sc.bookId && sc.bookId !== activeBook.id) continue;
    const cleanName = (sc.name || '').replace(/\([^)]*\)/g, '').trim();
    if (cleanName.length >= 3 && sc.name !== 'Runtime Scene' && sc.name !== 'Current Story Scene') {
      candidates.push({
        bgId: sc.backgroundId,
        name: sc.name,
        physicalLocation: cleanName,
        sceneId: sc.id,
        terms: [cleanName],
      });
    }
  }

  let bestRegistered: { bgId: string; name: string; physicalLocation: string; desc?: string; sceneId?: string; score: number } | null = null;
  for (const cand of candidates) {
    if (isSameAsPrev(cand.bgId, cand.physicalLocation)) continue;
    for (const term of cand.terms) {
      const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i');
      const inTail = tailPhrase && re.test(tailPhrase);
      const inClause = re.test(clause);
      if (inTail || inClause) {
        const score = term.length + (inTail ? 20 : 0);
        if (!bestRegistered || score > bestRegistered.score) {
          bestRegistered = { ...cand, score };
        }
      }
    }
  }

  if (bestRegistered) {
    const resolved = resolveLocationCandidate({
      idCandidate: bestRegistered.bgId,
      nameCandidate: bestRegistered.physicalLocation,
      descriptionCandidate: bestRegistered.desc,
      backgrounds,
      savedScenes,
      activeBook,
      narrativeText: fullClauseAndTail,
      preferContextualVariant: true,
    });
    if (!isSameAsPrev(resolved.backgroundId, resolved.physicalLocationName)) {
      return {
        backgroundId: resolved.backgroundId,
        locationName: resolved.physicalLocationName || resolved.locationName,
        ...(resolved.locationDescription ? { locationDescription: resolved.locationDescription } : {}),
        ...(resolved.sceneId || bestRegistered.sceneId
          ? { sceneId: resolved.sceneId || bestRegistered.sceneId }
          : {}),
      };
    }
  }

  // 2. Named place phrase in the arrival tail (e.g. "to a stone bench beside the lake")
  const namedPlaceMatch = tailPhrase.match(PROSE_OUTDOOR_OR_NAMED_PLACE_RE);
  if (namedPlaceMatch && namedPlaceMatch[1]) {
    const rawPlace = namedPlaceMatch[1].trim();
    const partialBg = backgrounds.find((bg) => {
      if (isSameAsPrev(bg.id, bg.name)) return false;
      const hay = `${bg.name} ${(bg.aliases || []).join(' ')} ${bg.id.replace(/_/g, ' ')}`.toLowerCase();
      return new RegExp(`\\b${escapeRegExp(rawPlace.toLowerCase())}\\b`, 'i').test(hay);
    });
    if (partialBg) {
      const resolved = resolveLocationCandidate({
        idCandidate: partialBg.id,
        nameCandidate: partialBg.name,
        descriptionCandidate: partialBg.description,
        backgrounds,
        savedScenes,
        activeBook,
      });
      if (!isSameAsPrev(resolved.backgroundId, resolved.locationName)) {
        return {
          backgroundId: resolved.backgroundId,
          locationName: resolved.locationName,
          ...(resolved.locationDescription ? { locationDescription: resolved.locationDescription } : {}),
          ...(resolved.sceneId ? { sceneId: resolved.sceneId } : {}),
        };
      }
    }

    const prettyPlace = prettifyAssetName(rawPlace);
    const slug = normalizeAssetSlug(rawPlace);
    if (slug && !isSameAsPrev(slug, prettyPlace)) {
      return {
        backgroundId: slug,
        locationName: prettyPlace,
      };
    }
  }

  // 3. Generic prep + proper-noun destination phrase (rejecting indoor furniture)
  const prepTailMatch = tailPhrase.match(
    /(?:to|into|onto|toward|towards|at|beside|by|for)\s+(?:the\s+|a\s+|an\s+)?([A-Z][a-zA-Z'’-]+(?:\s+[A-Z0-9][a-zA-Z0-9'’¾-]+){0,3})/
  );
  if (prepTailMatch && prepTailMatch[1]) {
    const candidatePhrase = prepTailMatch[1].trim();
    if (
      candidatePhrase.length >= 3 &&
      !PROSE_SAME_ROOM_FURNITURE_RE.test(candidatePhrase) &&
      !/\b(?:You|She|He|They|Her|His|Their)\b/.test(candidatePhrase)
    ) {
      const resolved = resolveLocationCandidate({
        idCandidate: normalizeAssetSlug(candidatePhrase),
        nameCandidate: candidatePhrase,
        backgrounds,
        savedScenes,
        activeBook,
      });
      if (
        resolved.backgroundId &&
        !isGenericLocationPlaceholder(resolved.backgroundId) &&
        !isSameAsPrev(resolved.backgroundId, resolved.locationName)
      ) {
        return {
          backgroundId: resolved.backgroundId,
          locationName: resolved.locationName,
          ...(resolved.locationDescription ? { locationDescription: resolved.locationDescription } : {}),
          ...(resolved.sceneId ? { sceneId: resolved.sceneId } : {}),
        };
      }
    }
  }

  if (PROSE_SAME_ROOM_FURNITURE_RE.test(tailPhrase) && !PROSE_OUTDOOR_OR_NAMED_PLACE_RE.test(fullClauseAndTail)) {
    return null;
  }

  return null;
}

export interface NarrativeMovementAnalysis {
  arrival: {
    backgroundId: string;
    locationName: string;
    locationDescription?: string;
    sceneId?: string;
  } | null;
  journeyPending: {
    destinationId: string;
    destinationName: string;
  } | null;
  hasRecallMention: boolean;
  hasPlannedOrHypothetical: boolean;
  hasOtherCharacterRoomMovement: boolean;
  hasDialogueMentionOfPlace: boolean;
}

/**
 * Deterministic application-level movement analyzer that distinguishes:
 * - Actual player/companion physical arrival (triggers transition)
 * - Beginning a journey without arrival (journeyPending — keeps current location)
 * - Another character entering/leaving the current room (no transition)
 * - Dialogue mentions, historical memories, and hypothetical/planned visits (no transition)
 */
export function analyzeNarrativeMovementInProse(params: {
  proseText: string;
  dialogueText?: string;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
  prevBgId?: string;
  prevLocName?: string;
  protagonistName?: string;
  pendingJourney?: BookAuthoritativeLocationState['pendingJourney'];
}): NarrativeMovementAnalysis {
  const {
    proseText,
    dialogueText = '',
    backgrounds,
    savedScenes = [],
    activeBook,
    prevBgId,
    prevLocName,
    protagonistName,
    pendingJourney,
  } = params;

  const result: NarrativeMovementAnalysis = {
    arrival: null,
    journeyPending: null,
    hasRecallMention: false,
    hasPlannedOrHypothetical: false,
    hasOtherCharacterRoomMovement: false,
    hasDialogueMentionOfPlace: false,
  };

  const quotedCombined = `${extractQuotedText(proseText || '')} ${dialogueText || ''}`.trim();
  if (quotedCombined) {
    if (
      PROSE_OUTDOOR_OR_NAMED_PLACE_RE.test(quotedCombined) ||
      backgrounds.some((bg) => {
        const cleanName = bg.name.replace(/\([^)]*\)/g, '').trim();
        return cleanName.length >= 3 && new RegExp(`\\b${escapeRegExp(cleanName)}\\b`, 'i').test(quotedCombined);
      })
    ) {
      result.hasDialogueMentionOfPlace = true;
    }
  }

  if (!proseText || !proseText.trim()) {
    return result;
  }

  const unquoted = stripQuotedText(proseText);
  const rawClauses = unquoted
    .split(/(?<=[.!?])\s+|\n+/)
    .flatMap((sent) =>
      sent.split(/\s*;\s*|\s*,\s+(?=(?:while|whereas|though|although|but|yet|and\s+then|until|unless)\b)/i)
    )
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of rawClauses) {
    if (PROSE_RECALL_OR_HYPOTHETICAL_RE.test(clause)) {
      result.hasRecallMention = true;
      continue;
    }
    if (PROSE_FUTURE_OR_PLANNED_RE.test(clause)) {
      result.hasPlannedOrHypothetical = true;
      continue;
    }

    const arrivalMatch = clause.match(PROSE_CONFIRMED_ARRIVAL_VERB_RE);
    const journeyMatch = clause.match(PROSE_JOURNEY_START_ONLY_RE);

    if (!arrivalMatch && !journeyMatch) {
      // Check if an active pending journey completes with a generic arrival clause ("You finally step inside")
      if (
        pendingJourney &&
        pendingJourney.destinationName &&
        PROSE_GENERIC_ARRIVAL_WITHOUT_NAME_RE.test(clause) &&
        isPlayerInvolvedInMovementClause(clause, protagonistName)
      ) {
        const dest = resolveLocationCandidate({
          idCandidate: pendingJourney.destinationId || normalizeAssetSlug(pendingJourney.destinationName),
          nameCandidate: pendingJourney.destinationName,
          backgrounds,
          savedScenes,
          activeBook,
        });
        if (!prevBgId || !areLocationsEquivalent(prevBgId, dest.backgroundId)) {
          result.arrival = {
            backgroundId: dest.backgroundId,
            locationName: dest.locationName,
            ...(dest.locationDescription ? { locationDescription: dest.locationDescription } : {}),
            ...(dest.sceneId ? { sceneId: dest.sceneId } : {}),
          };
          return result;
        }
      }
      continue;
    }

    const playerInvolved = isPlayerInvolvedInMovementClause(clause, protagonistName);
    if (!playerInvolved) {
      result.hasOtherCharacterRoomMovement = true;
      continue;
    }

    // Confirmed physical arrival takes precedence over journey-start in the same clause
    if (arrivalMatch) {
      const tailPhrase = (arrivalMatch[1] || '').trim();
      const dest = matchDestinationInPhrase({
        clause,
        tailPhrase,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
      });
      if (dest) {
        result.arrival = dest;
        result.journeyPending = null;
        return result;
      }
    }

    if (journeyMatch) {
      const tailPhrase = (journeyMatch[1] || '').trim();
      const dest = matchDestinationInPhrase({
        clause,
        tailPhrase,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
      });
      if (dest) {
        result.journeyPending = {
          destinationId: dest.backgroundId,
          destinationName: dest.locationName,
        };
      }
    }
  }

  return result;
}

export function detectPhysicalLocationTransitionInProse(params: {
  proseText: string;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
  prevBgId?: string;
  prevLocName?: string;
  protagonistName?: string;
  pendingJourney?: BookAuthoritativeLocationState['pendingJourney'];
}): {
  backgroundId: string;
  locationName: string;
  locationDescription?: string;
  sceneId?: string;
} | null {
  return analyzeNarrativeMovementInProse(params).arrival;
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
  destinationBgId: string,
  backgrounds: BackgroundAsset[] = [],
  savedScenes: SceneConfig[] = [],
  activeBook?: BookRecord | null,
  protagonistName?: string
): number {
  if (!segments || segments.length <= 1) return 0;

  const destTerms = Array.from(
    new Set([
      normalizeComparisonKey(destinationName),
      normalizeComparisonKey(prettifyAssetName(destinationBgId)),
    ])
  ).filter((t) => t.length >= 3);

  for (let i = 0; i < segments.length; i++) {
    const segNar = (segments[i].narration || '').trim();
    if (!segNar) continue;

    const segTransition = detectPhysicalLocationTransitionInProse({
      proseText: segNar,
      backgrounds,
      savedScenes,
      activeBook,
      protagonistName,
    });
    if (
      segTransition &&
      (areLocationsEquivalent(segTransition.backgroundId, destinationBgId) ||
        areLocationsEquivalent(segTransition.locationName, destinationName))
    ) {
      return i;
    }

    // Strip quoted dialogue before scanning arrival verbs
    const outsideQuotes = stripQuotedText(segNar);
    if (
      !PROSE_CONFIRMED_ARRIVAL_VERB_RE.test(outsideQuotes) ||
      !isPlayerInvolvedInMovementClause(outsideQuotes, protagonistName)
    ) {
      continue;
    }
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
  locationSource: AuthoritativeLocationSource;
  locationVersion: number;
  locationDecision: LocationTransitionDecisionRecord;
  authoritativeLocation: BookAuthoritativeLocationState;
  segments?: StoryBeatSegment[];
}

/**
 * Resolves explicit `sceneUpdate` metadata, legacy flat location fields, persistent manual
 * override locks, narrative arrival validation, and chronological per-segment location
 * transitions into one authoritative synchronized location result.
 * Enforced identically at the application level for both Gemini and DeepSeek.
 */
export function resolveTurnSceneTransition(params: {
  rawTurn: any;
  currentScene?: SceneConfig | null;
  previousTurn?: StoryTurn | null;
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
  manualLocationOverride?: boolean;
  currentLocationName?: string;
  currentLocationDescription?: string;
  locationTransitionTarget?: ExplicitLocationTransitionTarget;
  protagonistName?: string;
  aiDirectionText?: string;
  playerAction?: string;
  timeOfDay?: string | null;
}): ResolveTurnSceneTransitionResult {
  const {
    rawTurn,
    currentScene,
    previousTurn,
    authoritativeLocation: explicitAuthLoc,
    backgrounds,
    savedScenes = [],
    activeBook,
    manualLocationOverride: manualOverrideParam = false,
    currentLocationName,
    currentLocationDescription,
    locationTransitionTarget,
    protagonistName,
    aiDirectionText,
    playerAction,
    timeOfDay,
  } = params;

  const now = Date.now();
  const prevAuth = pickNewestAuthoritativeLocation(
    explicitAuthLoc,
    activeBook?.authoritativeLocation,
    previousTurn?.authoritativeLocation
  );

  // Authoritative override state persists across beats until a validated physical arrival
  const effectiveManualOverride = Boolean(
    prevAuth?.overrideActive || manualOverrideParam || previousTurn?.manualLocationOverride
  );
  const prevVersion = Math.max(
    prevAuth?.version ?? 0,
    previousTurn?.locationVersion ?? 0
  );

  const prevBgIdRaw = (
    prevAuth?.locationId ||
    currentScene?.backgroundId ||
    previousTurn?.beatSceneState?.locationId ||
    previousTurn?.backgroundId ||
    ''
  ).trim();
  const effectiveCurrentLocationName =
    prevAuth?.locationName ||
    currentLocationName ||
    previousTurn?.beatSceneState?.locationName ||
    previousTurn?.locationName;
  const hasValidPrev = Boolean(prevBgIdRaw && !isGenericLocationPlaceholder(prevBgIdRaw));
  const prevMatchedBg = hasValidPrev
    ? resolveBackgroundAsset(prevBgIdRaw, effectiveCurrentLocationName || currentScene?.name, backgrounds)
    : null;
  const prevBgId = prevMatchedBg?.id || prevBgIdRaw;
  const prevLocName = (
    effectiveCurrentLocationName ||
    prevMatchedBg?.name ||
    (currentScene?.name &&
    currentScene.name !== 'Runtime Scene' &&
    currentScene.name !== 'Current Story Scene'
      ? currentScene.name
      : '') ||
    (prevBgId && !isGenericLocationPlaceholder(prevBgId) ? prettifyAssetName(prevBgId) : '')
  ).trim();
  const prevDesc =
    prevAuth?.locationDescription ||
    currentLocationDescription ||
    previousTurn?.beatSceneState?.locationDescription ||
    previousTurn?.locationDescription ||
    prevMatchedBg?.description ||
    undefined;
  const prevSceneId =
    prevAuth?.sceneId ||
    (currentScene?.id && currentScene.id !== 'runtime_scene' ? currentScene.id : undefined) ||
    previousTurn?.beatSceneState?.sceneId ||
    previousTurn?.sceneId;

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

  // Gather ALL narrative prose (supporting both `narration`, `narrative`, and narrator `text`)
  // and separate dialogue text so dialogue mentions never trigger false transitions.
  const proseParts: string[] = [];
  const dialogueParts: string[] = [];
  if (typeof rawTurn?.narration === 'string' && rawTurn.narration.trim()) {
    proseParts.push(rawTurn.narration.trim());
  }
  if (typeof rawTurn?.narrative === 'string' && rawTurn.narrative.trim()) {
    proseParts.push(rawTurn.narrative.trim());
  }
  if (typeof rawTurn?.text === 'string' && rawTurn.text.trim()) {
    const spk = typeof rawTurn?.speaker === 'string' ? rawTurn.speaker.trim().toLowerCase() : '';
    if (!spk || spk === 'narrator' || spk === 'narration') {
      proseParts.push(rawTurn.text.trim());
    } else {
      dialogueParts.push(rawTurn.text.trim());
    }
  }
  if (Array.isArray(rawTurn?.dialogue)) {
    for (const d of rawTurn.dialogue) {
      if (typeof d?.text === 'string' && d.text.trim()) {
        dialogueParts.push(d.text.trim());
      }
    }
  }
  for (const s of rawSegments) {
    if (typeof s?.narration === 'string' && s.narration.trim()) {
      proseParts.push(s.narration.trim());
    }
    if (typeof s?.text === 'string' && s.text.trim()) {
      const spk = typeof s?.speaker === 'string' ? s.speaker.trim().toLowerCase() : '';
      if (!spk || spk === 'narrator' || spk === 'narration') {
        proseParts.push(s.text.trim());
      } else {
        dialogueParts.push(s.text.trim());
      }
    }
  }

  const allTurnProseText = proseParts.join(' ').trim();
  const allTurnDialogueText = dialogueParts.join(' ').trim();
  const hasTurnText = Boolean(allTurnProseText || allTurnDialogueText);

  const movementAnalysis = hasValidPrev
    ? analyzeNarrativeMovementInProse({
        proseText: allTurnProseText,
        dialogueText: allTurnDialogueText,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
        protagonistName,
        pendingJourney: prevAuth?.pendingJourney,
      })
    : {
        arrival: null,
        journeyPending: null,
        hasRecallMention: false,
        hasPlannedOrHypothetical: false,
        hasOtherCharacterRoomMovement: false,
        hasDialogueMentionOfPlace: false,
      };

  const proseDetectedTransition = movementAnalysis.arrival;

  // Determine what the AI proposed (for diagnostics & validation)
  let aiProposedId: string | undefined;
  let aiProposedName: string | undefined;
  let aiProposedTransition = false;
  const aiProposedReason = rawSceneUpdate?.reason || lastSegmentTransition?.reason;

  if (rawSceneUpdate && (rawSceneUpdate.locationId || rawSceneUpdate.location)) {
    const prop = resolveLocationCandidate({
      idCandidate: rawSceneUpdate.locationId || rawBgId,
      nameCandidate: rawSceneUpdate.location || rawLocName,
      backgrounds,
      savedScenes,
      activeBook,
    });
    aiProposedId = prop.backgroundId;
    aiProposedName = prop.locationName;
    aiProposedTransition = Boolean(
      rawSceneUpdate.transition ||
        (hasValidPrev &&
          !isGenericLocationPlaceholder(prop.backgroundId) &&
          !areLocationsEquivalent(prevBgId, prop.backgroundId))
    );
  } else if (lastSegmentTransition && (lastSegmentTransition.locationId || lastSegmentTransition.location)) {
    const prop = resolveLocationCandidate({
      idCandidate: lastSegmentTransition.locationId,
      nameCandidate: lastSegmentTransition.location,
      backgrounds,
      savedScenes,
      activeBook,
    });
    aiProposedId = prop.backgroundId;
    aiProposedName = prop.locationName;
    aiProposedTransition = true;
  } else if ((rawBgId && !isGenericLocationPlaceholder(rawBgId)) || rawLocName) {
    const prop = resolveLocationCandidate({
      idCandidate: rawBgId,
      nameCandidate: rawLocName,
      backgrounds,
      savedScenes,
      activeBook,
    });
    aiProposedId = prop.backgroundId;
    aiProposedName = prop.locationName;
    aiProposedTransition = Boolean(
      hasValidPrev &&
        !isGenericLocationPlaceholder(prop.backgroundId) &&
        !areLocationsEquivalent(prevBgId, prop.backgroundId)
    );
  }

  const buildRejectionReason = (proposedLabel: string): { reason: SceneTransitionReason; detail: string } => {
    if (movementAnalysis.journeyPending) {
      return {
        reason: 'within_same_location',
        detail: `Journey started toward ${movementAnalysis.journeyPending.destinationName}; holding at ${prevLocName || prevBgId} until physical arrival is narrated.`,
      };
    }
    if (movementAnalysis.hasRecallMention) {
      return {
        reason: 'memory_recall',
        detail: `Rejected AI proposal for ${proposedLabel}: historical memory or recall reference does not change current location.`,
      };
    }
    if (movementAnalysis.hasPlannedOrHypothetical) {
      return {
        reason: 'dialogue_mention',
        detail: `Rejected AI proposal for ${proposedLabel}: hypothetical or planned visit does not change current location.`,
      };
    }
    if (movementAnalysis.hasOtherCharacterRoomMovement) {
      return {
        reason: 'within_same_location',
        detail: `Rejected AI proposal for ${proposedLabel}: another character entering or leaving does not change the player's location.`,
      };
    }
    if (movementAnalysis.hasDialogueMentionOfPlace) {
      return {
        reason: 'dialogue_mention',
        detail: `Rejected AI proposal for ${proposedLabel}: location was only mentioned in dialogue.`,
      };
    }
    if (effectiveManualOverride) {
      return {
        reason: 'manual_override',
        detail: `Rejected AI proposal for ${proposedLabel}: manual location override (${prevLocName || prevBgId}) remains active without confirmed physical arrival.`,
      };
    }
    return {
      reason: 'scene_continuity',
      detail: `Rejected AI proposal for ${proposedLabel}: narrative did not establish physical player movement or arrival.`,
    };
  };

  let resolvedBgId = '';
  let resolvedName = '';
  let resolvedPhysicalName = '';
  let resolvedPhysicalKey = '';
  let resolvedVisualVariant = '';
  let resolvedCategory: string | undefined;
  let resolvedDesc: string | undefined;
  let resolvedSceneId: string | undefined;
  let didTransition = false;
  let transitionReason: SceneTransitionReason = 'scene_continuity';
  let detectionStatus: LocationDetectionStatus = 'no_change';
  let detectedDestinationId: string | undefined;
  let detectedDestinationName: string | undefined;
  let detectedDestinationDescription: string | undefined;
  let backgroundMatched = true;
  let nextUnmatchedDestination: BookAuthoritativeLocationState['unmatchedDestination'] = null;
  let nextManualOverride = effectiveManualOverride;
  let nextPendingJourney: BookAuthoritativeLocationState['pendingJourney'] = prevAuth?.pendingJourney ?? null;
  let decisionAccepted = true;
  let decisionReason = 'Maintained authoritative location.';
  let nextSource: AuthoritativeLocationSource = effectiveManualOverride
    ? 'manual_override'
    : prevAuth?.source || 'initialization';

  const prevMatchedOrg = prevMatchedBg ? resolveBackgroundOrganization(prevMatchedBg) : null;
  const prevPhysicalName =
    prevAuth?.physicalLocationName || prevMatchedOrg?.physicalLocation || prevLocName;
  const prevPhysicalKey =
    prevAuth?.physicalLocationKey ||
    prevMatchedOrg?.physicalLocationKey ||
    normalizeComparisonKey(prevPhysicalName) ||
    normalizeAssetSlug(prevBgId);
  const prevVisualVariant = prevAuth?.visualVariant || prevMatchedOrg?.visualVariant || '';
  const prevCategory = prevAuth?.category || prevMatchedOrg?.category;

  const effectiveTimeOfDay =
    timeOfDay ||
    activeBook?.timeEngine?.timeOfDay ||
    activeBook?.storyTimeline?.currentTimeOfDay ||
    undefined;

  const isAiPhysicalArrivalCorroboratedByContext = (
    aiCandidate: ReturnType<typeof resolveLocationCandidate>
  ): boolean => {
    if (!aiCandidate || isGenericLocationPlaceholder(aiCandidate.backgroundId)) return false;
    if (
      arePhysicalLocationsEquivalent(
        prevPhysicalName || prevBgId,
        aiCandidate.physicalLocationName || aiCandidate.backgroundId,
        backgrounds
      )
    ) {
      return false;
    }
    // Hard safety blocks — never override mentions, memories, planned visits, in-transit journeys, or NPC-only entry
    if (
      movementAnalysis.hasRecallMention ||
      movementAnalysis.hasPlannedOrHypothetical ||
      movementAnalysis.journeyPending ||
      movementAnalysis.hasOtherCharacterRoomMovement
    ) {
      return false;
    }

    const unquotedProse = stripQuotedText(allTurnProseText || '');
    const activeClauses = splitProseActiveClauses(unquotedProse);
    if (activeClauses.length === 0) return false;
    const activeProseText = activeClauses.join(' ');
    const normActiveProse = normalizeComparisonKey(activeProseText);

    const destTerms = Array.from(
      new Set(
        [
          aiCandidate.physicalLocationName,
          aiCandidate.locationName,
          ...(aiCandidate.matchedBackground?.aliases || []),
        ]
          .map((t) => normalizeComparisonKey(t))
          .filter((t) => t.length >= 3)
      )
    );

    const destMentionedInActiveProse = destTerms.some((term) => normActiveProse.includes(term));

    // Presence / arrival / threshold / environmental transition signals in active unquoted prose
    const contextualArrivalOrPresenceRe =
      /\b(?:doors?\s+(?:shut|close[ds]?|swing\s+shut)\s+behind|left\s+the|leaving\s+the|outside\s+(?:the|in|by|beside)|now\s+(?:in|at|by|beside|inside|outside)|standing\s+(?:in|at|by|beside|near|along)|sitting\s+(?:in|at|by|beside|near|along)|seated\s+(?:in|at|by|beside)|paus(?:e|es|ed)\s+(?:in|at|by|outside)|minutes?\s+later|moments?\s+later|soon\s+after|stretches?\s+ahead|surrounds?\s+(?:you|us|them)|flagstones?\s+of|shore\s+of|edge\s+of|banks?\s+of|waters?\s+of|beneath\s+the\s+(?:trees|sky|candles|ceiling)|cool\s+air\s+of|stepp(?:ed|ing)\s+(?:in|into|inside|through|onto|out)|walk(?:ed|ing)\s+(?:in|into|inside|through|onto|out)|slipp(?:ed|ing)\s+(?:in|into|inside|out)|cross(?:ed|ing)\s+(?:into|through|the\s+threshold)|emerg(?:ed|ing)|arriv(?:ed|ing)|reach(?:ed|ing)|enter(?:ed|ing))\b/i;

    const directionOrActionContext = `${aiDirectionText || ''} ${playerAction || ''}`.trim();
    const normDirAction = normalizeComparisonKey(directionOrActionContext);
    const directionTargetsDest = Boolean(
      normDirAction && destTerms.some((term) => normDirAction.includes(term))
    );

    const pendingMatchesDest = Boolean(
      prevAuth?.pendingJourney &&
        (arePhysicalLocationsEquivalent(
          prevAuth.pendingJourney.destinationName,
          aiCandidate.physicalLocationName,
          backgrounds
        ) ||
          areLocationsEquivalent(
            prevAuth.pendingJourney.destinationId || '',
            aiCandidate.backgroundId
          ))
    );

    if (destMentionedInActiveProse && (contextualArrivalOrPresenceRe.test(activeProseText) || directionTargetsDest || pendingMatchesDest)) {
      return true;
    }

    if (pendingMatchesDest && contextualArrivalOrPresenceRe.test(activeProseText)) {
      return true;
    }

    return false;
  };

  if (locationTransitionTarget && locationTransitionTarget.destinationName?.trim()) {
    const destCandidate = resolveLocationCandidate({
      idCandidate:
        locationTransitionTarget.backgroundId ||
        locationTransitionTarget.destinationId ||
        normalizeAssetSlug(locationTransitionTarget.destinationName),
      nameCandidate: locationTransitionTarget.destinationName,
      descriptionCandidate:
        locationTransitionTarget.description ||
        rawSceneUpdate?.sceneDescription ||
        rawLocDesc,
      backgrounds,
      savedScenes,
      activeBook,
      timeOfDay: effectiveTimeOfDay,
      narrativeText: allTurnProseText,
      preferContextualVariant: !locationTransitionTarget.backgroundId,
    });
    const matchedSavedScene = locationTransitionTarget.sceneId
      ? findAuthoritativeSceneForPlay(savedScenes, activeBook, {
          explicitSceneId: locationTransitionTarget.sceneId,
          backgroundId: destCandidate.backgroundId,
          locationName: locationTransitionTarget.destinationName,
        })
      : null;

    resolvedBgId = destCandidate.backgroundId;
    resolvedName =
      destCandidate.locationName || locationTransitionTarget.destinationName.trim();
    resolvedPhysicalName = destCandidate.physicalLocationName || resolvedName;
    resolvedPhysicalKey = destCandidate.physicalLocationKey;
    resolvedVisualVariant = destCandidate.visualVariant || '';
    resolvedCategory = destCandidate.category;
    resolvedDesc = destCandidate.locationDescription;
    resolvedSceneId = matchedSavedScene?.id || destCandidate.sceneId;
    backgroundMatched = Boolean(destCandidate.matchedBackground);

    didTransition = hasValidPrev
      ? !arePhysicalLocationsEquivalent(prevPhysicalName || prevBgId, resolvedPhysicalName || resolvedBgId, backgrounds)
      : Boolean(resolvedBgId && !isGenericLocationPlaceholder(resolvedBgId));
    transitionReason = didTransition ? 'physical_arrival' : 'scene_continuity';
    detectionStatus = didTransition ? 'transition_detected' : 'no_change';
    if (didTransition) {
      detectedDestinationId = resolvedBgId;
      detectedDestinationName = resolvedPhysicalName;
      detectedDestinationDescription = resolvedDesc;
    }
    nextManualOverride = false;
    nextPendingJourney = null;
    nextUnmatchedDestination = null;
    nextSource = didTransition ? 'automatic_transition' : prevAuth?.source || 'initialization';
    decisionAccepted = true;
    decisionReason = didTransition
      ? `Accepted player-initiated travel to ${resolvedPhysicalName}${resolvedVisualVariant ? ` (${resolvedVisualVariant})` : ''}.`
      : `Player remained at ${resolvedPhysicalName}.`;
  } else if (!hasValidPrev) {
    // Initial scene establishment (no prior authoritative location yet):
    // Always initialize from the opening location (top-level or first segment), never a later segment transition.
    const firstSegBgId =
      typeof rawSegments[0]?.backgroundId === 'string' &&
      !isGenericLocationPlaceholder(rawSegments[0].backgroundId)
        ? rawSegments[0].backgroundId.trim()
        : '';
    const firstSegLocName =
      typeof rawSegments[0]?.locationName === 'string' ? rawSegments[0].locationName.trim() : '';
    const initCandidate = resolveLocationCandidate({
      idCandidate: rawBgId || firstSegBgId || rawSceneUpdate?.locationId || lastSegmentTransition?.locationId,
      nameCandidate: rawLocName || firstSegLocName || rawSceneUpdate?.location || lastSegmentTransition?.location,
      descriptionCandidate: rawSceneUpdate?.sceneDescription || rawLocDesc,
      backgrounds,
      savedScenes,
      activeBook,
      timeOfDay: effectiveTimeOfDay,
      narrativeText: allTurnProseText,
      preferContextualVariant: true,
    });
    if (!isGenericLocationPlaceholder(initCandidate.backgroundId)) {
      resolvedBgId = initCandidate.backgroundId;
      resolvedName = initCandidate.locationName;
      resolvedPhysicalName = initCandidate.physicalLocationName;
      resolvedPhysicalKey = initCandidate.physicalLocationKey;
      resolvedVisualVariant = initCandidate.visualVariant || '';
      resolvedCategory = initCandidate.category;
      resolvedDesc = initCandidate.locationDescription;
      resolvedSceneId = initCandidate.sceneId;
      backgroundMatched = Boolean(initCandidate.matchedBackground);
    } else {
      const firstBg = backgrounds[0];
      const firstOrg = firstBg ? resolveBackgroundOrganization(firstBg) : null;
      resolvedBgId = firstBg?.id || 'default_bg';
      resolvedName = firstBg?.name || '';
      resolvedPhysicalName = firstOrg?.physicalLocation || resolvedName;
      resolvedPhysicalKey = firstOrg?.physicalLocationKey || normalizeComparisonKey(resolvedPhysicalName);
      resolvedVisualVariant = firstOrg?.visualVariant || '';
      resolvedCategory = firstOrg?.category;
      resolvedDesc = firstBg?.description;
      backgroundMatched = Boolean(firstBg);
    }
    didTransition = false;
    transitionReason = rawSceneUpdate?.reason || 'scene_continuity';
    detectionStatus = 'no_change';
    nextSource = 'initialization';
    decisionAccepted = true;
    decisionReason = `Initialized authoritative location to ${resolvedPhysicalName || resolvedName || resolvedBgId}.`;
  } else {
    // Authoritative current location exists (`hasValidPrev === true`).
    // Evaluate physical arrival using both narrative prose AND contextual AI scene understanding.
    const blockedByReason = Boolean(
      rawSceneUpdate?.reason && NON_PHYSICAL_TRANSITION_REASONS.has(rawSceneUpdate.reason)
    );
    const aiExplicitTransition = Boolean(
      (rawSceneUpdate && rawSceneUpdate.transition && !blockedByReason) || lastSegmentTransition
    );

    const syntheticNoTextPhysicalArrival =
      !hasTurnText &&
      Boolean(rawSceneUpdate?.transition) &&
      rawSceneUpdate?.reason === 'physical_arrival';

    const aiSuDest = aiExplicitTransition
      ? resolveLocationCandidate({
          idCandidate:
            rawSceneUpdate?.locationId ||
            lastSegmentTransition?.locationId ||
            (rawBgId && !arePhysicalLocationsEquivalent(rawBgId, prevBgId, backgrounds) ? rawBgId : undefined),
          nameCandidate: rawSceneUpdate?.location || lastSegmentTransition?.location || rawLocName,
          descriptionCandidate:
            rawSceneUpdate?.sceneDescription ||
            lastSegmentTransition?.sceneDescription ||
            rawLocDesc,
          backgrounds,
          savedScenes,
          activeBook,
          timeOfDay: effectiveTimeOfDay,
          narrativeText: allTurnProseText,
          preferContextualVariant: true,
        })
      : null;

    const contextualAiArrival =
      !proseDetectedTransition &&
      aiSuDest &&
      rawSceneUpdate?.reason === 'physical_arrival' &&
      isAiPhysicalArrivalCorroboratedByContext(aiSuDest)
        ? aiSuDest
        : null;

    const resolvedArrivalCandidate = (() => {
      if (proseDetectedTransition) {
        const proseResolved = resolveLocationCandidate({
          idCandidate: proseDetectedTransition.backgroundId,
          nameCandidate: proseDetectedTransition.locationName,
          descriptionCandidate: proseDetectedTransition.locationDescription || rawLocDesc,
          backgrounds,
          savedScenes,
          activeBook,
          timeOfDay: effectiveTimeOfDay,
          narrativeText: allTurnProseText,
          preferContextualVariant: true,
        });
        const aiMatchesProse =
          aiSuDest &&
          !isGenericLocationPlaceholder(aiSuDest.backgroundId) &&
          !arePhysicalLocationsEquivalent(prevPhysicalName || prevBgId, aiSuDest.physicalLocationName || aiSuDest.backgroundId, backgrounds) &&
          (arePhysicalLocationsEquivalent(aiSuDest.physicalLocationName, proseResolved.physicalLocationName, backgrounds) ||
            areLocationsEquivalent(aiSuDest.backgroundId, proseResolved.backgroundId));
        return aiMatchesProse && aiSuDest ? aiSuDest : proseResolved;
      }
      if (contextualAiArrival) {
        return contextualAiArrival;
      }
      if (syntheticNoTextPhysicalArrival && rawSceneUpdate) {
        const preferTopBg =
          rawBgId &&
          !isGenericLocationPlaceholder(rawBgId) &&
          !arePhysicalLocationsEquivalent(rawBgId, prevBgId, backgrounds);
        return resolveLocationCandidate({
          idCandidate:
            rawSceneUpdate.locationId ||
            (preferTopBg ? rawBgId : normalizeAssetSlug(rawSceneUpdate.location)),
          nameCandidate: rawSceneUpdate.location || rawLocName,
          descriptionCandidate: rawSceneUpdate.sceneDescription || rawLocDesc,
          backgrounds,
          savedScenes,
          activeBook,
          timeOfDay: effectiveTimeOfDay,
          narrativeText: allTurnProseText,
          preferContextualVariant: true,
        });
      }
      return null;
    })();

    if (resolvedArrivalCandidate) {
      const isDifferentPhysical = !arePhysicalLocationsEquivalent(
        prevPhysicalName || prevBgId,
        resolvedArrivalCandidate.physicalLocationName || resolvedArrivalCandidate.backgroundId,
        backgrounds
      );

      // Scenario 9: Unmatched destination protection!
      // When registered backgrounds exist in the library, NEVER silently switch to an unrelated
      // background or wipe out the current visual scene when the destination has no matching background.
      const isUnmatchedDestination =
        isDifferentPhysical &&
        backgrounds.length > 0 &&
        !resolvedArrivalCandidate.matchedBackground &&
        !syntheticNoTextPhysicalArrival;

      if (isUnmatchedDestination) {
        resolvedBgId = prevBgId;
        resolvedName = prevLocName;
        resolvedPhysicalName = prevPhysicalName;
        resolvedPhysicalKey = prevPhysicalKey;
        resolvedVisualVariant = prevVisualVariant;
        resolvedCategory = prevCategory;
        resolvedDesc = prevDesc || rawLocDesc;
        resolvedSceneId = prevSceneId;
        didTransition = false;
        transitionReason = 'unmatched_destination';
        detectionStatus = 'unmatched_destination';
        detectedDestinationId = resolvedArrivalCandidate.backgroundId;
        detectedDestinationName = resolvedArrivalCandidate.physicalLocationName || resolvedArrivalCandidate.locationName;
        detectedDestinationDescription = resolvedArrivalCandidate.locationDescription;
        backgroundMatched = false;
        decisionAccepted = false;
        nextPendingJourney = null;
        nextUnmatchedDestination = {
          locationId: resolvedArrivalCandidate.backgroundId,
          locationName: detectedDestinationName,
          ...(detectedDestinationDescription
            ? { locationDescription: detectedDestinationDescription }
            : {}),
          detectedAt: now,
          reason: `Detected arrival at "${detectedDestinationName}", which has no registered background. Current scene preserved so you can register or assign a background.`,
        };
        decisionReason = `Detected physical arrival at "${detectedDestinationName}", but no registered background matches it. Preserved "${prevPhysicalName || prevLocName}" without selecting an unrelated image.`;
      } else if (isDifferentPhysical) {
        resolvedBgId = resolvedArrivalCandidate.backgroundId;
        resolvedName = resolvedArrivalCandidate.locationName;
        resolvedPhysicalName = resolvedArrivalCandidate.physicalLocationName;
        resolvedPhysicalKey = resolvedArrivalCandidate.physicalLocationKey;
        resolvedVisualVariant = resolvedArrivalCandidate.visualVariant || '';
        resolvedCategory = resolvedArrivalCandidate.category;
        resolvedDesc = resolvedArrivalCandidate.locationDescription || rawLocDesc;
        resolvedSceneId = resolvedArrivalCandidate.sceneId;
        didTransition = true;
        transitionReason = 'physical_arrival';
        detectionStatus = 'transition_detected';
        detectedDestinationId = resolvedBgId;
        detectedDestinationName = resolvedPhysicalName;
        detectedDestinationDescription = resolvedDesc;
        backgroundMatched = Boolean(resolvedArrivalCandidate.matchedBackground);
        nextManualOverride = false;
        nextPendingJourney = null;
        nextUnmatchedDestination = null;
        nextSource = 'automatic_transition';
        decisionAccepted = true;
        decisionReason = `Accepted validated physical arrival at ${resolvedPhysicalName}${resolvedVisualVariant ? ` (${resolvedVisualVariant} variant)` : ''}${effectiveManualOverride ? ' (released prior manual override)' : ''}.`;
      } else {
        resolvedBgId = prevBgId;
        resolvedName = prevLocName;
        resolvedPhysicalName = prevPhysicalName;
        resolvedPhysicalKey = prevPhysicalKey;
        resolvedVisualVariant = prevVisualVariant;
        resolvedCategory = prevCategory;
        resolvedDesc = prevDesc || rawLocDesc;
        resolvedSceneId = prevSceneId;
        didTransition = false;
        transitionReason = 'scene_continuity';
        detectionStatus = 'no_change';
        backgroundMatched = Boolean(prevMatchedBg);
        decisionAccepted = true;
        decisionReason = `Maintained authoritative location ${prevPhysicalName || prevLocName || prevBgId}.`;
      }
    } else {
      // No confirmed player physical arrival -> HOLD authoritative location!
      resolvedBgId = prevBgId;
      resolvedName = prevLocName;
      resolvedPhysicalName = prevPhysicalName;
      resolvedPhysicalKey = prevPhysicalKey;
      resolvedVisualVariant = prevVisualVariant;
      resolvedCategory = prevCategory;
      resolvedDesc = prevDesc || rawLocDesc;
      resolvedSceneId = prevSceneId;
      didTransition = false;
      backgroundMatched = Boolean(prevMatchedBg);

      if (movementAnalysis.journeyPending) {
        nextPendingJourney = {
          destinationId: movementAnalysis.journeyPending.destinationId,
          destinationName: movementAnalysis.journeyPending.destinationName,
          startedAt: now,
        };
      } else if (
        (rawSceneUpdate?.reason === 'in_transit' || rawSceneUpdate?.reason === 'uncertain') &&
        (rawSceneUpdate.location || rawSceneUpdate.locationId) &&
        !arePhysicalLocationsEquivalent(
          prevPhysicalName || prevBgId,
          rawSceneUpdate.location || rawSceneUpdate.locationId,
          backgrounds
        )
      ) {
        const pendingDestName = rawSceneUpdate.location || prettifyAssetName(rawSceneUpdate.locationId);
        nextPendingJourney = {
          destinationId: rawSceneUpdate.locationId || normalizeAssetSlug(pendingDestName),
          destinationName: pendingDestName,
          startedAt: now,
        };
      }

      if (rawSceneUpdate?.reason === 'in_transit' || rawSceneUpdate?.reason === 'uncertain') {
        transitionReason = rawSceneUpdate.reason;
        detectionStatus = 'uncertain';
        detectedDestinationName = nextPendingJourney?.destinationName || aiProposedName;
        detectedDestinationId = nextPendingJourney?.destinationId || aiProposedId;
        decisionAccepted = !aiProposedTransition;
        decisionReason = nextPendingJourney
          ? `Travel in progress toward ${nextPendingJourney.destinationName}; keeping current location ${prevPhysicalName || prevLocName} until arrival.`
          : `Location transition uncertain; preserved current location ${prevPhysicalName || prevLocName}.`;
      } else if (movementAnalysis.journeyPending) {
        transitionReason = 'in_transit';
        detectionStatus = 'uncertain';
        detectedDestinationName = movementAnalysis.journeyPending.destinationName;
        detectedDestinationId = movementAnalysis.journeyPending.destinationId;
        decisionAccepted = !aiProposedTransition;
        decisionReason = `Journey started toward ${movementAnalysis.journeyPending.destinationName}; holding at ${prevPhysicalName || prevLocName || prevBgId} until physical arrival is established.`;
      } else if (blockedByReason) {
        transitionReason = rawSceneUpdate!.reason!;
        detectionStatus = 'no_change';
        decisionAccepted = !aiProposedTransition;
        decisionReason = aiProposedTransition
          ? `Rejected AI proposal for ${aiProposedName || aiProposedId}: non-physical reason (${rawSceneUpdate!.reason}).`
          : `Maintained ${prevPhysicalName || prevLocName || prevBgId} (${rawSceneUpdate!.reason}).`;
      } else if (aiProposedTransition || aiExplicitTransition) {
        const proposedLabel = aiProposedName || aiProposedId || 'new location';
        const rejection = buildRejectionReason(proposedLabel);
        transitionReason = rejection.reason;
        detectionStatus = 'no_change';
        decisionAccepted = false;
        decisionReason = rejection.detail;
      } else {
        transitionReason = effectiveManualOverride ? 'manual_override' : 'scene_continuity';
        detectionStatus = 'no_change';
        decisionAccepted = true;
        decisionReason = effectiveManualOverride
          ? `Maintained manually overridden location ${prevPhysicalName || prevLocName || prevBgId}.`
          : `Maintained authoritative location ${prevPhysicalName || prevLocName || prevBgId}.`;
      }
    }
  }

  const nextVersion = didTransition
    ? Math.max(prevVersion + 1, 1)
    : Math.max(prevVersion, 1);

  const locationDecision: LocationTransitionDecisionRecord = {
    timestamp: now,
    ...(aiProposedId ? { aiProposedLocationId: aiProposedId } : {}),
    ...(aiProposedName ? { aiProposedLocationName: aiProposedName } : {}),
    aiProposedTransition,
    ...(aiProposedReason ? { aiProposedReason } : {}),
    acceptedLocationId: resolvedBgId,
    acceptedLocationName: resolvedName || prettifyAssetName(resolvedBgId),
    accepted: decisionAccepted,
    didTransition,
    ...(nextPendingJourney
      ? { journeyPending: true, pendingDestinationName: nextPendingJourney.destinationName }
      : { journeyPending: false }),
    detectionStatus,
    ...(detectedDestinationId ? { detectedDestinationId } : {}),
    ...(detectedDestinationName ? { detectedDestinationName } : {}),
    ...(detectedDestinationDescription ? { detectedDestinationDescription } : {}),
    physicalLocationName: resolvedPhysicalName || resolvedName || prettifyAssetName(resolvedBgId),
    ...(resolvedPhysicalKey ? { physicalLocationKey: resolvedPhysicalKey } : {}),
    selectedBackgroundId: resolvedBgId,
    ...(resolvedVisualVariant ? { selectedVisualVariant: resolvedVisualVariant } : {}),
    backgroundMatched,
    unmatchedDestination: detectionStatus === 'unmatched_destination',
    locationSource: nextManualOverride ? 'manual_override' : nextSource,
    overrideActive: nextManualOverride,
    decisionReason,
  };

  const nextAuthoritativeLocation: BookAuthoritativeLocationState = {
    locationId: resolvedBgId,
    locationName: resolvedName || prettifyAssetName(resolvedBgId),
    physicalLocationName: resolvedPhysicalName || resolvedName || prettifyAssetName(resolvedBgId),
    ...(resolvedPhysicalKey ? { physicalLocationKey: resolvedPhysicalKey } : {}),
    backgroundId: resolvedBgId,
    ...(resolvedVisualVariant ? { visualVariant: resolvedVisualVariant } : {}),
    ...(resolvedCategory ? { category: resolvedCategory } : {}),
    ...(resolvedDesc ? { locationDescription: resolvedDesc } : {}),
    ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}),
    source: nextManualOverride ? 'manual_override' : nextSource,
    overrideActive: nextManualOverride,
    version: nextVersion,
    updatedAt: now,
    lastConfirmedTransition: didTransition
      ? {
          ...(hasValidPrev
            ? { fromLocationId: prevBgId, fromLocationName: prevPhysicalName || prevLocName }
            : {}),
          toLocationId: resolvedBgId,
          toLocationName: resolvedPhysicalName || resolvedName || prettifyAssetName(resolvedBgId),
          backgroundId: resolvedBgId,
          ...(resolvedVisualVariant ? { visualVariant: resolvedVisualVariant } : {}),
          source: nextManualOverride ? 'manual_override' : nextSource,
          reason: decisionReason,
          timestamp: now,
        }
      : prevAuth?.lastConfirmedTransition || {
          toLocationId: resolvedBgId,
          toLocationName: resolvedPhysicalName || resolvedName || prettifyAssetName(resolvedBgId),
          backgroundId: resolvedBgId,
          ...(resolvedVisualVariant ? { visualVariant: resolvedVisualVariant } : {}),
          source: nextManualOverride ? 'manual_override' : nextSource,
          reason: decisionReason,
          timestamp: now,
        },
    pendingJourney: nextPendingJourney,
    unmatchedDestination: nextUnmatchedDestination,
    lastDecision: locationDecision,
  };

  const effectiveSceneUpdate: SceneTransitionUpdate = {
    transition: didTransition,
    location: resolvedPhysicalName || resolvedName || prettifyAssetName(resolvedBgId),
    ...(didTransition && (prevPhysicalName || prevLocName)
      ? { previousLocation: prevPhysicalName || prevLocName }
      : {}),
    ...(resolvedBgId && !isGenericLocationPlaceholder(resolvedBgId)
      ? { locationId: resolvedBgId }
      : {}),
    ...(resolvedDesc ? { sceneDescription: resolvedDesc } : {}),
    reason: transitionReason,
    ...(rawSceneUpdate?.arrivalSegmentIndex !== undefined
      ? { arrivalSegmentIndex: rawSceneUpdate.arrivalSegmentIndex }
      : {}),
  };

  // Propagate validated chronological location state across multi-segment turns.
  // CRITICAL: Unvalidated per-segment AI backgroundIds/sceneUpdates MUST NOT override authoritative state.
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

    const arrivalIdx = didTransition
      ? typeof rawSceneUpdate?.arrivalSegmentIndex === 'number' &&
        rawSceneUpdate.arrivalSegmentIndex >= 0 &&
        rawSceneUpdate.arrivalSegmentIndex < rawSegments.length
        ? rawSceneUpdate.arrivalSegmentIndex
        : inferArrivalSegmentIndex(
            rawSegments,
            resolvedName,
            resolvedBgId,
            backgrounds,
            savedScenes,
            activeBook,
            protagonistName
          )
      : -1;

    let cursor = { ...startState };
    processedSegments = rawSegments.map((seg: StoryBeatSegment, idx: number) => {
      let segSceneUpdate: SceneTransitionUpdate | undefined;

      if (!didTransition && hasValidPrev) {
        // Turn-level validation rejected or had no physical transition -> keep authoritative location across all segments
        cursor = { ...destState };
      } else {
        // Either turn-level validation confirmed a physical transition OR this is an initial turn
        // whose later segment narrates a genuine validated physical arrival.
        const segNar = (seg.narration || '').trim();
        const allowProseCheck = didTransition || (!hasValidPrev && idx > 0);
        const segProseArrival =
          allowProseCheck && segNar
            ? detectPhysicalLocationTransitionInProse({
                proseText: segNar,
                backgrounds,
                savedScenes,
                activeBook,
                prevBgId: cursor.backgroundId,
                prevLocName: cursor.locationName,
                protagonistName,
                pendingJourney: prevAuth?.pendingJourney,
              })
            : null;

        if (segProseArrival) {
          const prevLabel = cursor.locationName;
          const matchesTurnDest =
            didTransition &&
            (areLocationsEquivalent(segProseArrival.backgroundId, destState.backgroundId) ||
              areLocationsEquivalent(segProseArrival.locationName, destState.locationName));
          cursor = matchesTurnDest
            ? { ...destState }
            : {
                backgroundId: segProseArrival.backgroundId,
                locationName: segProseArrival.locationName,
                locationDescription: segProseArrival.locationDescription,
                sceneId: segProseArrival.sceneId,
              };
          segSceneUpdate = {
            transition: true,
            location: cursor.locationName,
            ...(prevLabel ? { previousLocation: prevLabel } : {}),
            locationId: cursor.backgroundId,
            ...(cursor.locationDescription ? { sceneDescription: cursor.locationDescription } : {}),
            reason: 'physical_arrival',
          };
        } else if (didTransition && arrivalIdx >= 0 && idx >= arrivalIdx) {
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
        locationDecision,
      };
    });

    // Ensure an explicit player-selected transition reaches the chosen destination in segments too
    if (
      locationTransitionTarget &&
      didTransition &&
      processedSegments.length > 0 &&
      !processedSegments.some(
        (s) =>
          areLocationsEquivalent(s.backgroundId || '', resolvedBgId) &&
          areLocationsEquivalent(s.locationName || '', resolvedName)
      )
    ) {
      const explicitIdx =
        arrivalIdx >= 0 && arrivalIdx < processedSegments.length ? arrivalIdx : 0;

      processedSegments = processedSegments.map((seg, idx) => {
        if (idx < explicitIdx) return seg;
        return {
          ...seg,
          ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}),
          backgroundId: resolvedBgId,
          locationName: resolvedName,
          ...(resolvedDesc ? { locationDescription: resolvedDesc } : {}),
          ...(idx === explicitIdx
            ? {
                sceneUpdate: {
                  transition: true,
                  location: resolvedName,
                  ...(prevLocName ? { previousLocation: prevLocName } : {}),
                  locationId: resolvedBgId,
                  ...(resolvedDesc ? { sceneDescription: resolvedDesc } : {}),
                  reason: 'physical_arrival' as const,
                },
              }
            : {}),
        };
      });
      effectiveSceneUpdate.arrivalSegmentIndex = explicitIdx;
    } else if (didTransition && arrivalIdx >= 0 && arrivalIdx < processedSegments.length) {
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
    locationSource: nextAuthoritativeLocation.source,
    locationVersion: nextAuthoritativeLocation.version,
    locationDecision,
    authoritativeLocation: nextAuthoritativeLocation,
    ...(processedSegments ? { segments: processedSegments } : {}),
  };
}

export interface ActiveSegmentSceneState {
  sceneId?: string;
  backgroundId: string;
  locationName?: string;
  locationDescription?: string;
  sceneUpdate?: SceneTransitionUpdate;
  locationSource?: AuthoritativeLocationSource;
  overrideActive?: boolean;
  locationDecision?: LocationTransitionDecisionRecord;
}

/**
 * Computes the exact physical scene/location displayed for the currently active segment beat
 * in StoryPlay (keeping both NARRATIVE and DIALOGUE stages strictly synchronized, and enforcing
 * the book's authoritative location state so manual overrides and newer confirmed locations
 * never regress across beats).
 */
export function resolveActiveSegmentSceneState(params: {
  turn: StoryTurn;
  activeSegment: StoryBeatSegment | null;
  segmentIndex: number;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  activeBook?: BookRecord | null;
  authoritativeLocation?: BookAuthoritativeLocationState | null;
}): ActiveSegmentSceneState {
  const {
    turn,
    activeSegment,
    segmentIndex,
    backgrounds,
    savedScenes = [],
    activeBook,
    authoritativeLocation: explicitAuthLoc,
  } = params;

  const effectiveAuth = pickNewestAuthoritativeLocation(
    explicitAuthLoc,
    activeBook?.authoritativeLocation,
    turn.authoritativeLocation
  );

  // If a newer authoritative location exists (e.g. manual override applied mid-turn or newer version
  // committed), render strictly from the authoritative location so stale beat segments never regress!
  const turnVersion = typeof turn.locationVersion === 'number' ? turn.locationVersion : 0;
  const authIsStrictlyNewer = Boolean(
    effectiveAuth &&
      effectiveAuth.locationId &&
      !isGenericLocationPlaceholder(effectiveAuth.locationId) &&
      effectiveAuth.version > turnVersion
  );
  const authManualLockActive = Boolean(
    effectiveAuth &&
      effectiveAuth.overrideActive &&
      effectiveAuth.locationId &&
      !isGenericLocationPlaceholder(effectiveAuth.locationId) &&
      !turn.sceneUpdate?.transition
  );

  if ((authIsStrictlyNewer || authManualLockActive) && effectiveAuth) {
    let lockedSceneId = effectiveAuth.sceneId;
    if (!lockedSceneId && savedScenes.length > 0) {
      const matchedScene = findAuthoritativeSceneForPlay(savedScenes, activeBook, {
        backgroundId: effectiveAuth.locationId,
        locationName: effectiveAuth.locationName,
      });
      if (matchedScene) lockedSceneId = matchedScene.id;
    }
    return {
      ...(lockedSceneId ? { sceneId: lockedSceneId } : {}),
      backgroundId: effectiveAuth.locationId,
      locationName: effectiveAuth.locationName,
      ...(effectiveAuth.locationDescription
        ? { locationDescription: effectiveAuth.locationDescription }
        : {}),
      ...(turn.sceneUpdate ? { sceneUpdate: turn.sceneUpdate } : {}),
      locationSource: effectiveAuth.source,
      overrideActive: effectiveAuth.overrideActive,
      ...(effectiveAuth.lastDecision ? { locationDecision: effectiveAuth.lastDecision } : {}),
    };
  }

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
    ...(effectiveAuth?.source || turn.locationSource
      ? { locationSource: effectiveAuth?.source || turn.locationSource }
      : {}),
    overrideActive: Boolean(effectiveAuth?.overrideActive ?? turn.manualLocationOverride),
    ...(activeSegment?.locationDecision || turn.locationDecision || effectiveAuth?.lastDecision
      ? {
          locationDecision:
            activeSegment?.locationDecision || turn.locationDecision || effectiveAuth?.lastDecision,
        }
      : {}),
  };
}
