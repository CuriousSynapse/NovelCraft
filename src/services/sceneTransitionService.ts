import {
  AuthoritativeLocationSource,
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookRecord,
  ExplicitLocationTransitionTarget,
  ImportedStoryRecord,
  LocationDetectionStatus,
  LocationEvidenceSource,
  LocationRejectionCategory,
  LocationTransitionDecisionRecord,
  LocationTransitionStage,
  MapLocationRecord,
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

const VALID_TRANSITION_STAGES = new Set<LocationTransitionStage>([
  'location_mention',
  'travel_intention',
  'departure_or_movement',
  'arrival',
  'established_presence',
  'memory_or_hypothetical',
  'same_location',
  'uncertain',
]);

const VALID_EVIDENCE_SOURCES = new Set<LocationEvidenceSource>([
  'narration',
  'dialogue',
  'both',
  'context',
  'none',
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
    pendingConfirmation: null,
    unmatchedDestination: null,
    lastDecision: decision,
  };
}

/**
 * Dismisses an uncertain location confirmation proposal while keeping the current
 * authoritative physical location unchanged.
 */
export function dismissPendingLocationConfirmation(
  prevState: BookAuthoritativeLocationState | null | undefined,
  timestamp = Date.now()
): BookAuthoritativeLocationState | null {
  if (!prevState) return null;
  const dismissedName = prevState.pendingConfirmation?.locationName;
  return {
    ...prevState,
    pendingConfirmation: null,
    ...(prevState.lastDecision
      ? {
          lastDecision: {
            ...prevState.lastDecision,
            timestamp,
            requiresUserConfirmation: false,
            detectionStatus: 'no_change',
            decisionReason: dismissedName
              ? `User kept current location (${prevState.physicalLocationName || prevState.locationName}) and declined uncertain proposal for ${dismissedName}.`
              : prevState.lastDecision.decisionReason,
          },
        }
      : {}),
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
    validationRule: 'manual_override_lock',
    rejectionCategory: 'semantic_non_transition',
    decisionReason: `Preserved manual location selection "${preservedName}" — delayed AI response from an earlier state did not overwrite user override.`,
  };

  const preservedAuth: BookAuthoritativeLocationState = {
    ...latestPersistedAuth,
    pendingConfirmation: null,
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

  const rawStage =
    typeof raw.transitionStage === 'string'
      ? (raw.transitionStage.trim().toLowerCase() as LocationTransitionStage)
      : undefined;
  const transitionStage =
    rawStage && VALID_TRANSITION_STAGES.has(rawStage) ? rawStage : undefined;

  const rawEvidenceSource =
    typeof raw.evidenceSource === 'string'
      ? (raw.evidenceSource.trim().toLowerCase() as LocationEvidenceSource)
      : undefined;
  const evidenceSource =
    rawEvidenceSource && VALID_EVIDENCE_SOURCES.has(rawEvidenceSource)
      ? rawEvidenceSource
      : undefined;

  const supportingEvidence =
    typeof raw.supportingEvidence === 'string' && raw.supportingEvidence.trim()
      ? raw.supportingEvidence.trim().slice(0, 320)
      : undefined;

  const interpretation =
    typeof raw.interpretation === 'string' && raw.interpretation.trim()
      ? raw.interpretation.trim().slice(0, 320)
      : undefined;

  const rawConfidence =
    typeof raw.confidence === 'string' ? raw.confidence.trim().toLowerCase() : undefined;
  const confidence =
    rawConfidence === 'high' || rawConfidence === 'medium' || rawConfidence === 'low'
      ? (rawConfidence as 'high' | 'medium' | 'low')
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
    ...(transitionStage ? { transitionStage } : {}),
    ...(evidenceSource ? { evidenceSource } : {}),
    ...(supportingEvidence ? { supportingEvidence } : {}),
    ...(interpretation ? { interpretation } : {}),
    ...(confidence ? { confidence } : {}),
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

const CLAUSE_NEGATED_MOVEMENT_RE =
  /\b(?:never\s+(?:went|arrived|reached|entered|visited|left|returned|walked|stepped)|didn['’]?t\s+(?:go|leave|enter|arrive|reach|return|walk|step)|did\s+not\s+(?:go|leave|enter|arrive|reach|return|walk|step))\b/i;

const CLAUSE_HYPOTHETICAL_FRAME_RE =
  /\b(?:what\s+if|suppose\s+(?:we|you|they|i)|if\s+(?:he|she|they|we|you|i)\s+(?:ever|were\s+to|had|walked|went|headed|arrived|returned|left|entered|stepped|get|got|end\s+up)|imagined?|imagining|dreamed?\s+of|dreaming\s+of|wish(?:es|ed)?\s+(?:we|you|they|he|she|i)\s+could|could\s+have\s+(?:gone|walked|headed|returned|entered)|would\s+have\s+(?:gone|walked|headed|returned|entered))\b/i;

const CLAUSE_MEMORY_GOVERNING_RE =
  /\b(?:remember(?:s|ed|ing)?|recalled?|reminisc(?:e|ed|ing)|remind(?:s|ed|ing)?|memory\s+of|flashback|used\s+to|back\s+when|back\s+in\s+(?:first|second|third|fourth|fifth|sixth|seventh|\d+(?:st|nd|rd|th)?\s+year|\d{4})|in\s+(?:my|your|his|her|their)\s+memory)\b/i;

const CLAUSE_PAST_TIME_ANCHOR_RE =
  /\b(?:yesterday|last\s+(?:night|week|month|year|summer|winter|autumn|spring|time)|earlier\s+that\s+(?:day|morning|afternoon|evening|week)|that\s+(?:day|night|afternoon|evening|summer|winter|autumn|spring)\s+(?:at|in|by)|(?:two|three|four|five|\d+|several|many|a\s+few)\s+(?:years?|months?|weeks?|days?)\s+ago)\b/i;

const PROSE_FUTURE_OR_PLANNED_RE =
  /\b(?:will|shall|['’]ll|going\s+to|gonna|about\s+to|plan(?:s|ned|ning)?\s+to|intend(?:s|ed|ing)?\s+to|hop(?:e|es|ed|ing)\s+to|want(?:s|ed|ing)?\s+to|need(?:s|ed|ing)?\s+to|promi(?:s|se|sed|sing)\s+to|agree(?:s|d)?\s+to|suggest(?:s|ed|ing)?\s+(?:we|they|going|visiting)|could\s+(?:go|head|walk|visit|meet|return)|should\s+(?:go|head|walk|visit|meet|return)|would\s+(?:go|head|walk|visit|meet|return)|might\s+(?:go|head|walk|visit|meet|return)|sometime|someday|later\s+(?:today|tonight|on|this)|tomorrow|next\s+(?:week|time|day)|before\s+(?:dinner|class|curfew|long))\b/i;

const PROSE_FUTURE_MODAL_OR_PLAN_STRICT_RE =
  /\b(?:will|shall|['’]ll|going\s+to|gonna|about\s+to|plan(?:s|ned|ning)?\s+to|intend(?:s|ed|ing)?\s+to|hop(?:e|es|ed|ing)\s+to|want(?:s|ed|ing)?\s+to|need(?:s|ed|ing)?\s+to|promi(?:s|se|sed|sing)\s+to|agree(?:s|d)?\s+to|suggest(?:s|ed|ing)?\s+(?:we|they|going|visiting)|could\s+(?:go|head|walk|visit|meet|return)|should\s+(?:go|head|walk|visit|meet|return)|would\s+(?:go|head|walk|visit|meet|return)|might\s+(?:go|head|walk|visit|meet|return)|sometime|someday|later\s+(?:today|tonight|on|this)|tomorrow|next\s+(?:week|time|day))\b/i;

const DIALOGUE_TRAVEL_INTENTION_RE =
  /\b(?:come\s+on\s*,?\s*(?:let['’]?s|we\s+(?:should|need\s+to|have\s+to|must))|let['’]?s\s+(?:go|head|walk|get|hurry|run|move|slip|check|make\s+our\s+way)|follow\s+me\s+(?:to|into|down|up|toward|towards)|come\s+with\s+me\s+(?:to|into|toward|towards)|we\s+(?:need|have|ought)\s+to\s+(?:go|head|get)\s+(?:to|into)\b[^.?!;]{0,50}\b(?:now|right\s+now|immediately|before|quickly)|take\s+(?:him|her|them|you|me)\s+(?:to|into))\b([^.?!;]*)/i;

const DIALOGUE_DEPARTURE_OR_IN_TRANSIT_RE =
  /\b(?:we['’]?re\s+(?:on\s+our\s+way|heading|walking|going|leaving|en\s+route)|i['’]?m\s+(?:on\s+my\s+way|heading|walking|leaving)|leaving\s+(?:the\s+)?[^.?!;]{2,35}\s+(?:for|to|toward|towards)|just\s+left\s+[^.?!;]{2,35}\s+(?:and\s+)?(?:heading|going|walking)\s+(?:to|toward|towards)|almost\s+(?:at|to)\s+the|nearly\s+(?:at|to)\s+the)\b([^.?!;]*)/i;

const DIALOGUE_ARRIVAL_OR_PRESENCE_RE =
  /\b(?:we['’]?re\s+(?:finally\s+|already\s+|back\s+|right\s+)?here|we\s+are\s+(?:finally\s+|already\s+|back\s+|right\s+)?here|here\s+we\s+are|we\s+(?:finally\s+)?made\s+it(?:\s+(?:to|into|inside|in|back))?|we['’]?ve\s+(?:finally\s+)?(?:arrived|reached|made\s+it|got(?:ten)?\s+(?:here|to|into|inside))|we\s+(?:just\s+)?(?:arrived|got\s+(?:here|to|into|inside)|reached|stepped\s+inside|walked\s+in(?:to)?)|welcome\s+(?:to|back\s+to|inside)|good\s*,?\s*(?:we['’]?re|you['’]?re|they['’]?re)\s+(?:here|inside|in\s+the|at\s+the)|thank\s+(?:goodness|merlin|god|heavens)\s+(?:we['’]?re|we\s+made\s+it|you['’]?re)\s*(?:here|inside|in|at)?|now\s+that\s+(?:we['’]?re|you['’]?re|i['’]?m)\s+(?:here|in|inside|at)|at\s+last\s*,?\s*(?:the\s+)?[a-z]|finally\s+(?:at|in|inside)\s+(?:the\s+)?[a-z]|(?:sit|lie|lay)\s+(?:down\s+)?(?:on\s+(?:this|the)\s+(?:bed|cot|chair|bench)|right\s+here)|step\s+inside|come\s+(?:on\s+)?(?:in|inside))\b([^.?!;]*)/i;

const DIALOGUE_WAITING_OR_PRESENT_CUE_RE =
  /\b(?:is\s+waiting(?:\s+for\s+(?:us|you|him|her|them))?|is\s+right\s+(?:there|here|over\s+there)|is\s+empty\s+(?:tonight|today|right\s+now)|looks?\s+(?:quiet|empty|crowded|different|warm|cold)\s+(?:tonight|today|in\s+here|out\s+here)|smells?\s+like\s+[^.?!;]{2,35}\s+in\s+here|inside\s+the\s+[a-z])\b/i;

const PROSE_SAME_ROOM_FURNITURE_RE =
  /^(?:the\s+)?(?:window|window\s+table|door|doorway|hearth|fireplace|table|long\s+table|desk|chair|armchair|seat|bench|corner|wall|bookshelf|shelf|shelves|bed|curtain|curtains|counter|podium|platform|lectern|front|back|other\s+side|far\s+side|end\s+of\s+the\s+(?:room|hall|table|bench)|middle\s+of\s+the\s+(?:room|floor|hall))$/i;

const PROSE_OUTDOOR_OR_NAMED_PLACE_RE =
  /\b(black\s+lake(?:\s+shore)?|lake\s+shore|lakeshore|lakeside|shoreline|lake|shore|shingle|waterfront|waterside|water['’]?s\s+edge|banks?|courtyards?|grounds|gardens?|greenhouses?|forbidden\s+forest|forest|library|great\s+hall\s+corridors?|great\s+hall|hall|corridors?|passages?|passageways?|hallways?|common\s+room|dormitory|dorm|kitchens?|astronomy\s+tower|towers?|owlery|hospital\s+wing|infirmary|classrooms?|dungeons?|quidditch\s+pitch|pitch|station|platform\s+9(?:¾|\s*3\/4)?|platform|hogsmeade|diagon\s+alley|office|chamber|staircases?|stairs|boathouse|bridge|pavilion|gazebo|meadow|clearing|beach|river|cafe|street|alley|shop|tavern|inn|pub|castle\s+gates|entrance\s+hall|rooftop)\b/i;

const PROSE_PLAYER_INVOLVEMENT_RE =
  /\b(?:you|your|yourself|yourselves|we|us|our|ourselves|i|me|my|myself|both\s+of\s+you|together|they|them|their)\b/i;

const PROSE_JOURNEY_START_ONLY_RE =
  /\b(?:set(?:s|ting)?\s+off\s+(?:for|toward|towards)|depart(?:s|ed|ing)?\s+(?:for|toward|towards|from)|begin(?:s|ning)?\s+(?:travel(?:l)?ing|walking|heading|making\s+(?:your|our|their|his|her)\s+way|the\s+(?:walk|journey|trip))\s+(?:to|toward|towards|for)|began\s+(?:travel(?:l)?ing|walking|heading|making\s+(?:your|our|their|his|her)\s+way|the\s+(?:walk|journey|trip))\s+(?:to|toward|towards|for)|start(?:s|ed|ing)?\s+(?:off\s+)?(?:travel(?:l)?ing|walking|heading|toward|towards|for)|head(?:s|ed|ing)?\s+(?:out\s+|down\s+|up\s+|back\s+)?(?:toward|towards|for)|walk(?:s|ed|ing)?\s+(?:down|up|along|through|out|back)?\s*(?:[^.?!;]{0,30})?\b(?:toward|towards)\b|mak(?:e|es|ing|made)\s+(?:your|our|their|his|her)\s+way\s+(?:back\s+)?(?:toward|towards)|on\s+(?:your|our|their|the)\s+way\s+(?:back\s+)?(?:to|toward|towards)|en\s+route\s+(?:to|for)|leav(?:e|es|ing)|left)\b([^.?!;]*)/i;

const PROSE_CONFIRMED_ARRIVAL_VERB_RE =
  /\b(?:leads?\s+(?:you|him|her|them|us|[A-Z][a-z]+)|led\s+(?:you|him|her|them|us|[A-Z][a-z]+)|guides?\s+(?:you|him|her|them|us|[A-Z][a-z]+)|guided\s+(?:you|him|her|them|us|[A-Z][a-z]+)|escorts?\s+(?:you|him|her|them|us|[A-Z][a-z]+)|escorted\s+(?:you|him|her|them|us|[A-Z][a-z]+)|brings?\s+(?:you|them|him|her|us|[A-Z][a-z]+)\s+(?:back\s+|out\s+|down\s+|up\s+)?(?:to|into|onto|beside)|brought\s+(?:you|them|him|her|us|[A-Z][a-z]+)\s+(?:back\s+|out\s+|down\s+|up\s+)?(?:to|into|onto|beside)|enters?|entered|steps?\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:into|onto|to)|down(?:\s+from\s+[^,.]+)?\s+(?:into|onto|to)|back\s+(?:into|onto|to|inside)|(?:back\s+)?into|onto|inside|through[^.?!;]{0,45}(?:and\s+)?(?:out\s+)?(?:into|onto|to))|stepped\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:into|onto|to)|down(?:\s+from\s+[^,.]+)?\s+(?:into|onto|to)|back\s+(?:into|onto|to|inside)|(?:back\s+)?into|onto|inside|through[^.?!;]{0,45}(?:and\s+)?(?:out\s+)?(?:into|onto|to))|walks?\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:and\s+(?:down|up|back)\s+)?(?:to|into|onto|beside)|(?:down|up|out|back)\s+from\s+[^,.]{2,45}\s+(?:to|into|onto)|from\s+[^,.]{2,45}\s+(?:to|into|onto)|back\s+(?:(?:down|up|out)\s+)?(?:to|into|onto|inside)|(?:back\s+)?into|onto|inside|through[^.?!;]{0,45}(?:and\s+)?(?:out\s+)?(?:into|onto|to)|through(?=\s+(?:a|the)\s+(?:[^.?!;]{0,25})?(?:passage|passageway|corridors?|hallways?)(?!\s+(?:toward|towards|to\s+the|and\s+out)\b))|(?:up|down|across|over|out)\s+(?:to|into|onto)|to\s+the\s+)|walked\s+(?:out(?:\s+of\s+[^,.]+)?\s+(?:and\s+(?:down|up|back)\s+)?(?:to|into|onto|beside)|(?:down|up|out|back)\s+from\s+[^,.]{2,45}\s+(?:to|into|onto)|from\s+[^,.]{2,45}\s+(?:to|into|onto)|back\s+(?:(?:down|up|out)\s+)?(?:to|into|onto|inside)|(?:back\s+)?into|onto|inside|through[^.?!;]{0,45}(?:and\s+)?(?:out\s+)?(?:into|onto|to)|through(?=\s+(?:a|the)\s+(?:[^.?!;]{0,25})?(?:passage|passageway|corridors?|hallways?)(?!\s+(?:toward|towards|to\s+the|and\s+out)\b))|(?:up|down|across|over|out)\s+(?:to|into|onto)|to\s+the\s+)|com(?:e|es)\s+(?:(?:down|up|out|back)\s+(?:from\s+[^,.]{2,45}\s+)?(?:through[^.?!;]{0,45}(?:and\s+)?)?(?:out\s+)?(?:into|onto|to\s+the\b|to\s+[A-Z]|by\s+the\b|beside\s+the\b)|out(?:\s+of\s+[^,.]+)?\s+(?:into|onto|to)|(?:back\s+)?into|onto|inside|through[^.?!;]{0,45}(?:and\s+)?(?:out\s+)?(?:into|onto|to))|came\s+(?:(?:down|up|out|back)\s+(?:from\s+[^,.]{2,45}\s+)?(?:through[^.?!;]{0,45}(?:and\s+)?)?(?:out\s+)?(?:into|onto|to\s+the\b|to\s+[A-Z]|by\s+the\b|beside\s+the\b)|out(?:\s+of\s+[^,.]+)?\s+(?:into|onto|to)|(?:back\s+)?into|onto|inside|through[^.?!;]{0,45}(?:and\s+)?(?:out\s+)?(?:into|onto|to))|(?:go|goes|went)\s+(?:(?:down|up|out|back)\s+(?:from\s+[^,.]{2,45}\s+)?(?:through[^.?!;]{0,45}(?:and\s+)?)?(?:out\s+)?(?:into|onto|to\s+the\b|to\s+[A-Z])|out(?:\s+of\s+[^,.]+)?\s+(?:into|onto|to)|(?:back\s+)?into|onto|inside)|follow(?:s|ed)?\s+(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?|him|her|them)\s+(?:out(?:\s+of\s+[^,.]+)?\s+)?(?:(?:down|up|out|back)\s+)?(?:through[^.?!;]{0,45}(?:and\s+)?(?:out\s+)?(?:into|onto|to)|into|onto|to\s+the\b|to\s+[A-Z]|through(?=\s+(?:a|the)\s+(?:[^.?!;]{0,25})?(?:passage|passageway|corridors?|hallways?)(?!\s+(?:toward|towards|and\s+out)\b)))|head(?:s|ed)?\s+(?:back\s+(?:(?:down|up|out)\s+)?|(?:down|up|out)\s+)(?:from\s+[^,.]{2,45}\s+)?(?:into|onto|to\s+the\b|to\s+[A-Z])|slips?\s+(?:back\s+)?(?:through[^.?!;]{0,40}|behind[^.?!;]{0,40})?(?:into|onto|inside)|slipped\s+(?:back\s+)?(?:through[^.?!;]{0,40}|behind[^.?!;]{0,40})?(?:into|onto|inside)|hurr(?:y|ies|ied)\s+(?:back\s+|up\s+|down\s+|out\s+)?(?:into|onto|to)|rush(?:es|ed)?\s+(?:back\s+|up\s+|down\s+|out\s+)?(?:into|onto|to)|climbs?\s+(?:back\s+|up\s+|down\s+)?(?:[^.?!;]{0,35}\s+)?(?:into|onto|to)|climbed\s+(?:back\s+|up\s+|down\s+)?(?:[^.?!;]{0,35}\s+)?(?:into|onto|to)|descend(?:s|ed)?\s+(?:[^.?!;]{0,35}\s+)?(?:into|onto|to)|ascend(?:s|ed)?\s+(?:[^.?!;]{0,35}\s+)?(?:into|onto|to)|arrives?\s+(?:at|in|by|beside|inside)|arrived\s+(?:at|in|by|beside|inside)|(?:reaches?|reached)(?=\s+(?:the\s+|a\s+|an\s+)?(?!(?:out|over|across|down|up|for|a\s+hand|his|her|their|your|my)\b))|emerges?\s+(?:into|onto|by|beside|at)|emerged\s+(?:into|onto|by|beside|at)|crosses?\s+(?:into|onto|the\s+threshold\s+(?:of|into))|crossed\s+(?:into|onto|the\s+threshold\s+(?:of|into))|pushes?\s+open[^,.]{0,35}(?:into|to|revealing)|pushed\s+open[^,.]{0,35}(?:into|to|revealing)|returns?\s+(?:to|into)|returned\s+(?:to|into)|makes?\s+(?:your|our|their|his|her)\s+way\s+(?:back\s+)?(?:out\s+|down\s+|up\s+)?(?:into|onto|to)\b|made\s+(?:your|our|their|his|her)\s+way\s+(?:back\s+)?(?:out\s+|down\s+|up\s+)?(?:into|onto|to)\b|find(?:s|ing)?\s+(?:yourself|yourselves|ourselves|themselves)\s+(?:back\s+)?(?:at|in|inside|by|beside|outside\s+(?:by|near)))\b([^.?!;]*)/i;

const PROSE_GENERIC_ARRIVAL_WITHOUT_NAME_RE =
  /\b(?:you|we|they|i|both\s+of\s+you|[A-Z][a-z]+|she|he)\b[^.?!;]{0,40}\b(?:finally\s+)?(?:arrive(?:s|d)?|step(?:s|ped)?\s+(?:back\s+)?inside|enter(?:s|ed)?|walk(?:s|ed)?\s+(?:back\s+)?inside|slip(?:s|ped)?\s+(?:back\s+)?(?:inside|behind\s+the\s+[^,.]{2,30})|reach(?:es|ed)?\s+(?:the\s+)?(?:doors?|entrance|archway|threshold)|push(?:es|ed)?\s+open\s+the\s+(?:double\s+)?doors?)\b/i;

const PROSE_PLAYER_ORIGIN_DEPARTURE_RE =
  /\b(?:leav(?:e|es|ing)\s+(?:the\s+)?(?:[a-zA-Z'’-]+\s+){0,3}(?:room|library|hall|common\s+room|dormitory|dorm|office|classroom|courtyard|corridor|passage|table|desk|chamber|tower|infirmary|hospital\s+wing|dungeons?|grounds|shore|lake|forest|greenhouse|kitchens?)|left\s+(?:the\s+)?(?:[a-zA-Z'’-]+\s+){0,3}(?:room|library|hall|common\s+room|dormitory|dorm|office|classroom|courtyard|corridor|passage|table|desk|chamber|tower|infirmary|hospital\s+wing|dungeons?|grounds|shore|lake|forest|greenhouse|kitchens?)|(?:walks?|walked|steps?|stepped|comes?|came|goes?|went|slips?|slipped|hurr(?:y|ies|ied)|rush(?:es|ed)?|heads?|headed)\s+(?:out\s+of|out\s+onto|out\s+into|back\s+(?:to|into|down|up)|down\s+(?:from|through|to)|up\s+(?:from|through|to)|away\s+from)\b|mak(?:e|es)\s+(?:your|our|their|his|her)\s+way\s+(?:back|out|down|up)\b|made\s+(?:your|our|their|his|her)\s+way\s+(?:back|out|down|up)\b|return(?:s|ed)?\s+(?:to|into)\b|exits?\s+the\b|exited\s+the\b|depart(?:s|ed)?\s+(?:the|from)\b)\b/i;

const PROSE_CROSS_LOCATION_ARRIVAL_CUE_RE =
  /\b(?:out\s+(?:onto|into)\s+(?:the|a)\b|down\s+(?:from\s+[^,.]{2,40}\s+)?(?:through\s+[^,.]{2,45}\s+(?:and\s+)?)?(?:out\s+)?(?:onto|into|to)\s+(?:the|a|[A-Z])|up\s+(?:from\s+[^,.]{2,40}\s+)?(?:through\s+[^,.]{2,45}\s+(?:and\s+)?)?(?:out\s+)?(?:onto|into|to)\s+(?:the|a|[A-Z])|through\s+(?:the|a)\s+[^,.]{2,40}\s+(?:and\s+)?(?:out\s+)?(?:onto|into|to)\b|behind\s+(?:the|a)\s+[^,.]{2,35}\s+into\b|out\s+of\s+(?:the|a)\s+[^,.]{2,35}\s+(?:and\s+)?(?:into|onto|to|down\s+to|back\s+to)\b|back\s+(?:into|onto|to)\s+(?:the|a|[A-Z])|emerg(?:e|es|ed)\s+(?:onto|into|at|by|beside)\b|return(?:s|ed)?\s+(?:to|into)\s+(?:the|a|[A-Z])|arriv(?:e|es|ed)(?:\s+(?:at|in|by|beside|inside)\b|\s+and\s+(?:find|finds|found|see|sees|saw|spot|spots|spotted)\b)|step(?:s|ped)?\s+(?:back\s+|out\s+)?(?:onto|into)\s+(?:the|a)\s+(?!window\b|door\b|table\b|desk\b|chair\b|bench\b|hearth\b|fireplace\b|wall\b|corner\b|shelf\b|shelves\b|bed\b|curtain\b)|slip(?:s|ped)?\s+(?:back\s+)?(?:behind\s+[^,.]{2,35}\s+)?into\s+(?:the|a)\b)\b/i;

export type ClauseTemporalStatus =
  | 'present'
  | 'past_memory'
  | 'hypothetical'
  | 'future_planned';

const ACTIVE_MOVEMENT_PREFIX_RE =
  /\b(?:you|i|we|they|[A-Z][a-zA-Z'’-]+)\s+(?:(?:turn(?:s|ed)?\s+away\s+and|stand(?:s)?\s+up\s+and|stood\s+up\s+and|quietly|quickly|slowly|then|finally)\s+)*(?:leav(?:e|es)|left|walk(?:s|ed)?|step(?:s|ped)?|enter(?:s|ed)?|return(?:s|ed)?|arriv(?:e|es|ed)|com(?:e|es)|came|go(?:es)?|went|head(?:s|ed)?|mak(?:e|es)\s+(?:your|our|their|his|her)\s+way|made\s+(?:your|our|their|his|her)\s+way|slip(?:s|ped)?|climb(?:s|ed)?|descend(?:s|ed)?|ascend(?:s|ed)?|follow(?:s|ed)?|hurr(?:y|ies|ied)|rush(?:es|ed)?|emerg(?:e|es|ed)|cross(?:es|ed)?)\b/i;

const SUBORDINATE_PAST_MODIFIER_RE =
  /\b(?:where|after\s+what|quieter\s+than|darker\s+than|warmer\s+than|colder\s+than|better\s+than|worse\s+than|just\s+as|from\s+(?:yesterday|last\s+night|earlier\s+that)|that\s+used\s+to|which\s+used\s+to)\b/i;

/**
 * Classifies WHEN the action in an individual clause takes place:
 * - 'hypothetical': conditional, counterfactual, imagined, or dreamed movement
 * - 'past_memory': flashback, recall-governed movement, negated past movement, or past-anchored movement
 * - 'future_planned': future tense, intention modal, or planned future visit
 * - 'present': active present-time narrative/movement (even if a trailing relative modifier references the past)
 */
export function classifyClauseTemporality(clause: string): ClauseTemporalStatus {
  const trimmed = (clause || '').trim();
  if (!trimmed) return 'present';

  if (CLAUSE_HYPOTHETICAL_FRAME_RE.test(trimmed)) {
    return 'hypothetical';
  }

  if (CLAUSE_NEGATED_MOVEMENT_RE.test(trimmed)) {
    return 'past_memory';
  }

  const memoryGovMatch = trimmed.match(CLAUSE_MEMORY_GOVERNING_RE);
  const pastAnchorMatch = trimmed.match(CLAUSE_PAST_TIME_ANCHOR_RE);

  if (memoryGovMatch || pastAnchorMatch) {
    const activeMoveMatch = trimmed.match(ACTIVE_MOVEMENT_PREFIX_RE);
    const subPastMatch = trimmed.match(SUBORDINATE_PAST_MODIFIER_RE);
    const earliestPastIdx = Math.min(
      memoryGovMatch?.index ?? Number.POSITIVE_INFINITY,
      pastAnchorMatch?.index ?? Number.POSITIVE_INFINITY
    );

    // If an active movement predicate starts BEFORE a subordinate/relative past modifier
    // (e.g. "You return to the Slytherin Common Room after what happened last year",
    // "You stepped back into the common room where the fire still burned from earlier that evening"),
    // the movement itself is occurring in the current narrative moment, not inside a memory!
    if (
      activeMoveMatch &&
      typeof activeMoveMatch.index === 'number' &&
      subPastMatch &&
      typeof subPastMatch.index === 'number' &&
      activeMoveMatch.index < subPastMatch.index &&
      subPastMatch.index <= earliestPastIdx
    ) {
      return 'present';
    }

    return 'past_memory';
  }

  if (PROSE_FUTURE_OR_PLANNED_RE.test(trimmed)) {
    // Do NOT misclassify a completed present-time arrival with a time-of-day boundary
    // like "You slip back into the Slytherin Common Room before curfew" as future_planned
    // when no future/modal verb is present.
    if (
      !PROSE_FUTURE_MODAL_OR_PLAN_STRICT_RE.test(trimmed) &&
      PROSE_CONFIRMED_ARRIVAL_VERB_RE.test(trimmed)
    ) {
      return 'present';
    }
    return 'future_planned';
  }

  return 'present';
}

function stripQuotedText(text: string): string {
  return (text || '').replace(/["“][^"”\n]{1,600}["”]/g, ' ');
}

function extractQuotedText(text: string): string {
  const matches = (text || '').match(/["“][^"”\n]{1,600}["”]/g);
  return matches ? matches.join(' ') : '';
}

function splitIntoClauses(text: string): string[] {
  if (!text || !text.trim()) return [];
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const sent of sentences) {
    // Split leading participial memory/recall modifiers so they never poison a main present-time clause
    // e.g. "Still remembering yesterday's argument, you leave the Great Hall and walk back..."
    const leadExpanded: string[] = [];
    const leadingRecallMatch = sent.match(
      /^((?:still\s+)?(?:remembering|recalling|reminiscing|reminded\s+of|thinking\s+(?:back\s+)?(?:to|of|about))[^,]{1,80}),\s+(.+)$/i
    );
    if (leadingRecallMatch) {
      leadExpanded.push(leadingRecallMatch[1].trim(), leadingRecallMatch[2].trim());
    } else {
      leadExpanded.push(sent);
    }

    for (const part of leadExpanded) {
      const clauses = part
        .split(
          /\s*;\s*|\s+[—–]\s+|\s*,\s+(?=(?:while|whereas|though|although|but|yet|and\s+then|until|unless|remembering|recalling|reminiscing|imagining|wondering|thinking\s+(?:back|of|about))\b)|\s+(?=(?:while|whereas)\b)/i
        )
        .map((c) => c.trim())
        .filter(Boolean);
      for (const c of clauses) {
        out.push(c);
      }
    }
  }
  return out;
}

function splitProseActiveClauses(text: string): string[] {
  const unquoted = stripQuotedText(text || '');
  return splitIntoClauses(unquoted).filter(
    (c) => classifyClauseTemporality(c) === 'present'
  );
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncateExcerpt(text: string, maxLen = 180): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

const GENERIC_PROTAGONIST_LABELS = new Set([
  'player',
  'protagonist',
  'you',
  'mc',
  'main character',
  'narrator',
  'narration',
]);

interface ProtagonistNameTokens {
  allNames: string[];
  firstNames: string[];
}

function resolveProtagonistIdentifiers(
  protagonistName?: string,
  activeBook?: BookRecord | null,
  extraAliases?: string[]
): ProtagonistNameTokens {
  const fullSet = new Set<string>();
  const firstSet = new Set<string>();

  const addName = (raw?: string | null) => {
    if (!raw || typeof raw !== 'string') return;
    const clean = raw.trim();
    if (clean.length < 2) return;
    if (GENERIC_PROTAGONIST_LABELS.has(clean.toLowerCase())) return;
    fullSet.add(clean);
    const first = clean.split(/\s+/)[0];
    if (first && first.length >= 2 && !GENERIC_PROTAGONIST_LABELS.has(first.toLowerCase())) {
      firstSet.add(first);
    }
  };

  addName(protagonistName);
  for (const a of extraAliases || []) addName(a);
  addName(activeBook?.playerCharacterProfile?.name);

  const canonChars = (activeBook as any)?.bookCanon?.characters;
  if (Array.isArray(canonChars)) {
    for (const c of canonChars) {
      const roleLower = typeof c?.role === 'string' ? c.role.toLowerCase() : '';
      if (
        c?.isPlayerCharacter === true ||
        roleLower === 'protagonist' ||
        roleLower === 'player' ||
        roleLower === 'player character' ||
        roleLower === 'mc'
      ) {
        addName(c.name);
        if (Array.isArray(c.aliases)) {
          for (const al of c.aliases) addName(al);
        }
      }
    }
  }

  return {
    allNames: Array.from(fullSet),
    firstNames: Array.from(firstSet),
  };
}

function buildProtagonistNamePattern(tokens: ProtagonistNameTokens): string | null {
  const parts = Array.from(new Set([...tokens.allNames, ...tokens.firstNames]))
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  return parts.length > 0 ? `(?:${parts.join('|')})` : null;
}

const NON_MOVEMENT_LEFT_OR_LEAVES_RE =
  /\b(?:(?:to|on|at|from)\s+(?:the|his|her|their|your|my|our)\s+left|left\s+(?:hand|side|arm|shoulder|cheek|eye|ear|foot|pocket|corner|edge|over|unsaid|unspoken|unanswered|alone)|(?:nothing|little|none|few|no\s+one|nobody|anything|something|hours?|minutes?|time|energy|choice|option|space|pages?|ink|tea|food|what['’]?s|that['’]?s)\s+(?:was\s+|were\s+|is\s+|are\s+)?left|(?:eyes|gaze|attention|thoughts?|mind|focus)\s+(?:never\s+)?left|(?:autumn|dry|dead|fallen|falling|green|gold|golden|brown|wet|damp|crisp|rustling|drifting|blowing|scattered|tree|oak|willow|beech)\s+leaves|leaves\s+(?:drift(?:s|ed|ing)?|fall(?:s|ing)?|fell|rustl(?:e|es|ed|ing)|blow(?:s|ing)?|blew|scatter(?:s|ed|ing)?|swirl(?:s|ed|ing)?|crunch(?:es|ed|ing)?)|(?:leav(?:e|es|ing)|left)\s+(?:his|her|their|your|my|the|a|an)\s+(?:book|books|quill|quills|parchment|notes|bag|satchel|cloak|wand|cup|mug|glass|plate|letter|diary|scarf|hat|coat|things|belongings|hand|hands)\b)/i;

const NON_MOVEMENT_REACH_RE =
  /\breach(?:es|ed|ing)?\s+(?:out|over|across|down|up|for\s+|a\s+hand|into\s+(?:his|her|their|your|my)\s+(?:pocket|bag|satchel|cloak|robes?))\b/i;

function isNonMovementIdiomClause(
  clause: string,
  matches: { arrivalMatch: RegExpMatchArray | null; journeyMatch: RegExpMatchArray | null }
): boolean {
  const { arrivalMatch, journeyMatch } = matches;
  // If arrivalMatch matched something other than bare "reach", it's real movement
  const arrivalVerb = arrivalMatch ? arrivalMatch[0].trim().toLowerCase() : '';
  const arrivalIsOnlyReach = Boolean(arrivalMatch && /^reach(?:es|ed)?\b/i.test(arrivalVerb));
  const journeyVerb = journeyMatch ? journeyMatch[0].trim().toLowerCase() : '';
  const journeyIsOnlyLeaveOrLeft = Boolean(
    journeyMatch && /^(?:leav(?:e|es|ing)|left)\b/i.test(journeyVerb)
  );

  if (arrivalMatch && !arrivalIsOnlyReach) {
    return false;
  }
  if (arrivalIsOnlyReach && NON_MOVEMENT_REACH_RE.test(clause)) {
    if (!journeyMatch || (journeyIsOnlyLeaveOrLeft && NON_MOVEMENT_LEFT_OR_LEAVES_RE.test(clause))) {
      return true;
    }
  }
  if (!arrivalMatch && journeyIsOnlyLeaveOrLeft && NON_MOVEMENT_LEFT_OR_LEAVES_RE.test(clause)) {
    return true;
  }
  return false;
}

function isTailSameRoomFurnitureOnly(tailPhrase: string): boolean {
  const cleaned = (tailPhrase || '')
    .replace(/^[,\s]+/, '')
    .split(/[,.;!?]|\s+(?:and|while|where|when|before|after|as)\s+/i)[0]
    .trim();
  if (!cleaned) return false;
  return PROSE_SAME_ROOM_FURNITURE_RE.test(cleaned);
}

type ClauseSubjectKind = 'player' | 'npc' | 'unknown';

function detectClauseGrammaticalSubject(
  clause: string,
  protagTokens: ProtagonistNameTokens,
  prevSubjectWasProtagonist: boolean
): ClauseSubjectKind {
  const trimmed = (clause || '')
    .trim()
    .replace(/^(?:(?:and|but|then|so|yet|still|finally|soon|afterwards|meanwhile|eventually|moments?\s+later|minutes?\s+later|hours?\s+later|after\s+[^,]{2,35}|with\s+[^,]{2,35}|without\s+[^,]{2,35})\s*,?\s*)+/i, '')
    .trim();
  if (!trimmed) return 'unknown';

  const protagPat = buildProtagonistNamePattern(protagTokens);
  if (/^(?:you|i|we|both\s+of\s+you|the\s+two\s+of\s+you)\b/i.test(trimmed)) {
    return 'player';
  }
  if (protagPat && new RegExp(`^${protagPat}\\b`, 'i').test(trimmed)) {
    return 'player';
  }
  if (/^(?:she|he)\b/i.test(trimmed)) {
    return prevSubjectWasProtagonist ? 'player' : 'npc';
  }
  if (/^(?:[A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+)?|A\s+student|The\s+professor|Someone|Madam\s+[A-Z][a-z]+|Professor\s+[A-Z][a-z]+)\b/.test(trimmed)) {
    // Check joint subject with player ("Harry and you ...", "Harry and Fiona ...")
    const jointWithPlayerRe = protagPat
      ? new RegExp(`^[A-Z][a-zA-Z'’-]+(?:\\s+[A-Z][a-zA-Z'’-]+)?\\s+and\\s+(?:you|i|we|${protagPat})\\b`, 'i')
      : /^[A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+)?\s+and\s+(?:you|i|we)\b/i;
    if (jointWithPlayerRe.test(trimmed)) return 'player';
    return 'npc';
  }
  return 'unknown';
}

export type MovementClauseSubjectAttribution = 'player' | 'npc_only' | 'non_movement';

const MOVEMENT_VERB_HEAD_PATTERN =
  '(?:leav(?:e|es|ing)|left|walk(?:s|ed|ing)?|com(?:e|es|ing)|came|go(?:es|ing)?|went|step(?:s|ped|ping)?|enter(?:s|ed|ing)?|arriv(?:e|es|ed|ing)|reach(?:es|ed|ing)?|follow(?:s|ed|ing)?|head(?:s|ed|ing)?|hurr(?:y|ies|ied|ying)|rush(?:es|ed|ing)?|slip(?:s|ped|ping)?|climb(?:s|ed|ing)?|descend(?:s|ed|ing)?|ascend(?:s|ed|ing)?|strid(?:e|es|ing)|strode|emerg(?:e|es|ed|ing)|cross(?:es|ed|ing)?|push(?:es|ed|ing)?|return(?:s|ed|ing)?|depart(?:s|ed|ing)?|exit(?:s|ed|ing)?|set(?:s|ting)?\\s+off|mak(?:e|es|ing)|made|find(?:s|ing)?|found)';

/**
 * Classifies who is performing the physical movement in a narration clause:
 * - 'player': The player character (1st/2nd person, active book protagonist name/alias,
 *   follow-up pronoun, following/accompanied by an NPC, or collective "they") is moving.
 * - 'npc_only': Only an NPC is physically moving (including when the player stays behind,
 *   watches, or is explicitly excluded with "without you").
 * - 'non_movement': The clause matched a non-movement idiom (e.g. "to her left", "autumn leaves",
 *   "reaches for a quill") rather than physical location travel.
 */
export function classifyMovementClauseSubject(
  clause: string,
  protagonistName?: string,
  activeBook?: BookRecord | null,
  opts?: {
    prevSubjectWasProtagonist?: boolean;
    protagonistAliases?: string[];
    arrivalMatch?: RegExpMatchArray | null;
    journeyMatch?: RegExpMatchArray | null;
  }
): MovementClauseSubjectAttribution {
  if (!clause || !clause.trim()) return 'non_movement';
  const trimmed = clause.trim();

  if (
    opts &&
    (opts.arrivalMatch !== undefined || opts.journeyMatch !== undefined) &&
    isNonMovementIdiomClause(trimmed, {
      arrivalMatch: opts.arrivalMatch ?? null,
      journeyMatch: opts.journeyMatch ?? null,
    })
  ) {
    return 'non_movement';
  }

  const protagTokens = resolveProtagonistIdentifiers(
    protagonistName,
    activeBook,
    opts?.protagonistAliases
  );
  const protagPat = buildProtagonistNamePattern(protagTokens);
  const playerRefPat = protagPat ? `(?:you|me|us|${protagPat})` : '(?:you|me|us)';
  const playerSubjPat = protagPat ? `(?:you|we|i|${protagPat})` : '(?:you|we|i)';

  // 1. Explicit exclusion of player -> strictly NPC-only movement
  //    e.g. "Hermione walks down to the lake without you", "Ron leaves you behind"
  const explicitPlayerExcludedRe = new RegExp(
    `\\b(?:without\\s+${playerRefPat}|leaving\\s+${playerRefPat}\\s+(?:behind|alone|at|in|by|sitting|standing|waiting)|(?:walks?|walked|steps?|stepped|hurr(?:y|ies|ied)|rush(?:es|ed)?|brush(?:es|ed)?|slips?|slipped|sweeps?|swept)\\s+(?:past|away\\s+from)\\s+${playerRefPat})\\b`,
    'i'
  );
  if (explicitPlayerExcludedRe.test(trimmed)) {
    return 'npc_only';
  }

  // 2. Player explicitly stationary while someone else moves in the same clause
  //    e.g. "as you watch him leave", "while you remain at the table"
  const playerStationaryInClauseRe = new RegExp(
    `\\b(?:as|while)\\s+${playerSubjPat}\\s+(?:watch(?:es|ed)?|stay(?:s|ed)?|remain(?:s|ed)?|wait(?:s|ed)?|sit(?:s)?|sat|stand(?:s)?|stood|linger(?:s|ed)?)\\b`,
    'i'
  );
  if (playerStationaryInClauseRe.test(trimmed)) {
    // Only return npc_only if player doesn't ALSO perform a movement verb in the same clause
    const playerDirectMoveCheck = new RegExp(
      `\\b${playerSubjPat}\\s+(?:(?:quickly|quietly|slowly|finally|then|also|still|both)\\s+)?${MOVEMENT_VERB_HEAD_PATTERN}\\b`,
      'i'
    );
    if (!playerDirectMoveCheck.test(trimmed)) {
      return 'npc_only';
    }
  }

  // 3. NPC escorting / leading / bringing / taking the player -> player moves WITH the NPC
  const leadsOrEscortsPlayerRe = new RegExp(
    `\\b(?:leads?|led|guides?|guided|pulls?|pulled|drags?|dragged|escorts?|escorted|brings?|brought|takes?|took|ushers?|ushered|shows?|showed|steers?|steered)\\s+(?:you|us|me|them|${protagPat || 'you'})\\b`,
    'i'
  );
  if (leadsOrEscortsPlayerRe.test(trimmed)) {
    return 'player';
  }

  // 4. Joint / companion movement involving player ("You and Harry walk...", "Harry and Fiona walk...", "together you head...")
  const jointMovementRe = new RegExp(
    `\\b(?:together\\s+(?:with\\s+[^,.]+,\\s*)?(?:${playerSubjPat}|they)|(?:${playerSubjPat}|they)\\s+(?:both|all|together)|both\\s+of\\s+(?:you|us)|${playerSubjPat}\\s+and\\s+[A-Z][a-zA-Z'’-]+|[A-Z][a-zA-Z'’-]+(?:\\s+[A-Z][a-zA-Z'’-]+)?\\s+and\\s+${playerSubjPat})\\b`,
    'i'
  );
  if (jointMovementRe.test(trimmed)) {
    return 'player';
  }

  // 5. Player directly performs a movement verb (1st person, 2nd person, or 3rd-person protagonist name/alias)
  const playerDirectMoveRe = new RegExp(
    `\\b${playerSubjPat}\\b[^.?!;]{0,70}\\b${MOVEMENT_VERB_HEAD_PATTERN}\\b`,
    'i'
  );
  // Make sure no DIFFERENT capitalized NPC subject sits between playerRef and the movement verb
  // (e.g. "Beside you, Harry walks out" -> Harry is the subject, not you!)
  const directMatch = trimmed.match(playerDirectMoveRe);
  if (directMatch) {
    const matchStart = directMatch.index ?? 0;
    const prefixBeforePlayer = trimmed.slice(0, matchStart);
    const playerUsedAsPrepObject = /\b(?:beside|near|by|past|toward|towards|behind|opposite|from|at|to|with|for)\s*$/i.test(
      prefixBeforePlayer
    );
    if (!playerUsedAsPrepObject) {
      return 'player';
    }
  }

  // 6. Grammatical opening subject of a multi-predicate sentence is the player / protagonist
  //    e.g. "Fiona worked another hour at the window table, told Hermione and Ron her reasoning, then walked down from the library to the lake shore."
  const subjectKind = detectClauseGrammaticalSubject(
    trimmed,
    protagTokens,
    Boolean(opts?.prevSubjectWasProtagonist)
  );
  if (subjectKind === 'player') {
    return 'player';
  }

  // 7. Collective third-person "they" moving (common in VN narration for player + companion)
  //    Only when NOT explicitly excluding the player (already checked in steps 1–2)
  const theyMovesRe = new RegExp(
    `\\bthey\\b[^.?!;]{0,45}\\b${MOVEMENT_VERB_HEAD_PATTERN}\\b`,
    'i'
  );
  if (theyMovesRe.test(trimmed)) {
    return 'player';
  }

  // 8. Guard against an NPC entering/leaving/walking near the player (e.g. "Pansy walks into the common room and sits beside you.")
  if (subjectKind === 'npc') {
    return 'npc_only';
  }

  // 9. Fallback: if clause explicitly mentions a player pronoun as non-prepositional subject
  if (
    PROSE_PLAYER_INVOLVEMENT_RE.test(trimmed) &&
    !/\b(?:beside|near|by|past|at|toward|towards|behind|from)\s+(?:you|me|us)\b/i.test(trimmed)
  ) {
    return 'player';
  }

  return 'npc_only';
}

function isPlayerInvolvedInMovementClause(
  clause: string,
  protagonistName?: string,
  activeBook?: BookRecord | null,
  prevSubjectWasProtagonist = false
): boolean {
  return (
    classifyMovementClauseSubject(clause, protagonistName, activeBook, {
      prevSubjectWasProtagonist,
    }) === 'player'
  );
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

  const prevTokens = prevLocName
    ? normalizeComparisonKey(prevLocName).split(' ').filter((w) => w.length >= 3)
    : [];
  const isSameAsPrev = (bgId?: string, locName?: string): boolean => {
    if (
      (prevBgId && bgId && arePhysicalLocationsEquivalent(prevBgId, bgId, backgrounds)) ||
      (prevLocName && locName && arePhysicalLocationsEquivalent(prevLocName, locName, backgrounds))
    ) {
      return true;
    }
    // A bare generic room noun that is already part of the current room name (e.g. "Classroom" inside "Potions Classroom")
    // refers to the current room, not a brand-new destination.
    if (locName && prevTokens.length >= 2) {
      const candNorm = normalizeComparisonKey(locName);
      if (candNorm && !candNorm.includes(' ') && prevTokens.includes(candNorm)) {
        return true;
      }
    }
    return false;
  };

  // 1. Try matching registered backgrounds or book scenes explicitly named in the clause/tail
  const candidates: Array<{ bgId: string; name: string; physicalLocation: string; desc?: string; sceneId?: string; terms: string[] }> = [];
  for (const bg of backgrounds) {
    if (activeBook?.id && bg.bookId && bg.bookId !== activeBook.id && !activeBook.backgroundIds?.includes(bg.id)) {
      continue;
    }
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

  // Strip intermediate waypoints ("through the corridors and out onto ...") and origin
  // phrases ("from the library to ...") when falling back to clause-wide matching so
  // route-through places never hijack the actual final destination.
  const clauseWithoutWaypoints = clause
    .replace(/\bthrough\s+(?:the|a|an)\s+[^,.]{2,40}\s+(?:and\s+)?(?:out\s+)?(?=(?:into|onto|to)\b)/gi, ' ')
    .replace(/\b(?:out\s+of|from)\s+(?:the|a|an)\s+[^,.]{2,40}\s+(?=(?:into|onto|to|down\s+to|up\s+to)\b)/gi, ' ');

  let bestRegistered: { bgId: string; name: string; physicalLocation: string; desc?: string; sceneId?: string; score: number } | null = null;
  for (const cand of candidates) {
    if (isSameAsPrev(cand.bgId, cand.physicalLocation)) continue;
    for (const term of cand.terms) {
      const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i');
      const inTail = tailPhrase && re.test(tailPhrase);
      const inClause = re.test(clauseWithoutWaypoints);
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
  //    Avoid falling back to earlier clause tokens when the arrival tail targets same-room furniture.
  const tailTargetsFurnitureOnly = Boolean(tailPhrase && isTailSameRoomFurnitureOnly(tailPhrase));
  const namedPlaceMatch =
    tailPhrase.match(PROSE_OUTDOOR_OR_NAMED_PLACE_RE) ||
    (!tailTargetsFurnitureOnly ? clauseWithoutWaypoints.match(PROSE_OUTDOOR_OR_NAMED_PLACE_RE) : null);
  if (namedPlaceMatch && namedPlaceMatch[1]) {
    const rawPlace = namedPlaceMatch[1].trim();
    const rawPlaceLower = rawPlace.toLowerCase();
    const shoreSynonyms =
      /^(?:shingle|shoreline|lakeshore|lake\s+shore|waterfront|waterside|water['’]?s\s+edge|banks?)$/i.test(
        rawPlaceLower
      );
    const partialBg = backgrounds.find((bg) => {
      if (activeBook?.id && bg.bookId && bg.bookId !== activeBook.id && !activeBook.backgroundIds?.includes(bg.id)) {
        return false;
      }
      if (isSameAsPrev(bg.id, bg.name)) return false;
      const hay = `${bg.name} ${(bg.aliases || []).join(' ')} ${bg.id.replace(/_/g, ' ')} ${bg.description || ''}`.toLowerCase();
      if (new RegExp(`\\b${escapeRegExp(rawPlaceLower)}\\b`, 'i').test(hay)) {
        return true;
      }
      if (shoreSynonyms && /\b(?:shore|lakeshore|lake\s+shore|lakeside|black\s+lake)\b/i.test(hay)) {
        return true;
      }
      return false;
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
    source?: LocationEvidenceSource;
    evidenceExcerpt?: string;
  } | null;
  establishedPresence: {
    backgroundId?: string;
    locationName?: string;
    source: LocationEvidenceSource;
    evidenceExcerpt: string;
  } | null;
  travelIntention: {
    destinationId?: string;
    destinationName?: string;
    source: LocationEvidenceSource;
    evidenceExcerpt: string;
  } | null;
  journeyPending: {
    destinationId: string;
    destinationName: string;
    source?: LocationEvidenceSource;
    evidenceExcerpt?: string;
  } | null;
  hasRecallMention: boolean;
  hasRecallLocationOrMovement: boolean;
  hasHypotheticalLocationOrMovement: boolean;
  hasPlannedOrHypothetical: boolean;
  hasExplicitPlayerMovement: boolean;
  hasPlayerDepartureFromOrigin: boolean;
  hasUnresolvedPlayerArrivalCue: boolean;
  playerMovementExcerpt?: string;
  hasOtherCharacterRoomMovement: boolean;
  otherCharacterMovementExcerpt?: string;
  hasDialogueMentionOfPlace: boolean;
  dialogueArrival: {
    backgroundId?: string;
    locationName?: string;
    evidenceExcerpt: string;
  } | null;
  dialoguePresence: {
    backgroundId?: string;
    locationName?: string;
    evidenceExcerpt: string;
  } | null;
  dialogueDeparture: {
    destinationId?: string;
    destinationName?: string;
    evidenceExcerpt: string;
  } | null;
  dialogueIntention: {
    destinationId?: string;
    destinationName?: string;
    evidenceExcerpt: string;
  } | null;
  narrationEvidenceExcerpt?: string;
  dialogueEvidenceExcerpt?: string;
  evidenceSource: LocationEvidenceSource;
}

/**
 * Holistic semantic movement & presence analyzer across BOTH narration and dialogue.
 * Never automatically disqualifies dialogue as evidence — instead distinguishes:
 * A. Location mention (casual reference/discussion without travel)
 * B. Travel intention ("Come on, let's go to the Hospital Wing.")
 * C. Departure / movement ("They leave the common room and head towards the Hospital Wing.")
 * D. Arrival ("They enter the Hospital Wing." / "We made it to the Hospital Wing.")
 * E. Established presence ("We're finally here. Madam Pomfrey is waiting.")
 * while keeping memory recalls, hypothetical/planned future visits, and NPC-only room
 * entries cleanly separated from confirmed player transitions.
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
  protagonistAliases?: string[];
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
    protagonistAliases,
    pendingJourney,
  } = params;

  const result: NarrativeMovementAnalysis = {
    arrival: null,
    establishedPresence: null,
    travelIntention: null,
    journeyPending: null,
    hasRecallMention: false,
    hasRecallLocationOrMovement: false,
    hasHypotheticalLocationOrMovement: false,
    hasPlannedOrHypothetical: false,
    hasExplicitPlayerMovement: false,
    hasPlayerDepartureFromOrigin: false,
    hasUnresolvedPlayerArrivalCue: false,
    hasOtherCharacterRoomMovement: false,
    hasDialogueMentionOfPlace: false,
    dialogueArrival: null,
    dialoguePresence: null,
    dialogueDeparture: null,
    dialogueIntention: null,
    evidenceSource: 'none',
  };

  const quotedCombined = `${extractQuotedText(proseText || '')} ${dialogueText || ''}`.trim();
  const dialogueClauses = splitIntoClauses(quotedCombined.replace(/["“”]/g, ' '));

  // 1. Analyze DIALOGUE clauses semantically (arrival, established presence, departure,
  //    travel intention, vs memory/hypothetical/mention-only)
  let dialogueHasRecall = false;
  let dialogueHasRecallPlaceOrMove = false;
  let dialogueHasHypotheticalPlaceOrMove = false;
  let dialogueHasPlannedOrHypothetical = false;
  let dialogueMatchedPlace = false;

  const clauseReferencesKnownPlace = (c: string): boolean =>
    PROSE_OUTDOOR_OR_NAMED_PLACE_RE.test(c) ||
    backgrounds.some((bg) => {
      if (activeBook?.id && bg.bookId && bg.bookId !== activeBook.id && !activeBook.backgroundIds?.includes(bg.id)) {
        return false;
      }
      const cleanName = bg.name.replace(/\([^)]*\)/g, '').trim();
      return cleanName.length >= 3 && new RegExp(`\\b${escapeRegExp(cleanName)}\\b`, 'i').test(c);
    });

  for (const rawClause of dialogueClauses) {
    const clause = rawClause.trim();
    if (!clause) continue;

    const mentionsKnownPlace = clauseReferencesKnownPlace(clause);

    if (mentionsKnownPlace) {
      dialogueMatchedPlace = true;
    }

    const dialTemporal = classifyClauseTemporality(clause);
    if (dialTemporal === 'past_memory') {
      dialogueHasRecall = true;
      if (mentionsKnownPlace || PROSE_CONFIRMED_ARRIVAL_VERB_RE.test(clause) || PROSE_JOURNEY_START_ONLY_RE.test(clause)) {
        dialogueHasRecallPlaceOrMove = true;
      }
      continue;
    }
    if (dialTemporal === 'hypothetical') {
      dialogueHasPlannedOrHypothetical = true;
      if (mentionsKnownPlace || PROSE_CONFIRMED_ARRIVAL_VERB_RE.test(clause) || PROSE_JOURNEY_START_ONLY_RE.test(clause)) {
        dialogueHasHypotheticalPlaceOrMove = true;
      }
      continue;
    }

    // Immediate travel intention in dialogue (e.g. "Come on, let's go to the Hospital Wing.")
    // Check BEFORE generic future/planned regex because "we need to go ... now" or "let's go" is active intention!
    const intentionMatch = clause.match(DIALOGUE_TRAVEL_INTENTION_RE);
    if (intentionMatch) {
      const tail = (intentionMatch[1] || '').trim();
      const dest = matchDestinationInPhrase({
        clause,
        tailPhrase: tail,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
      });
      if (!result.dialogueIntention) {
        result.dialogueIntention = {
          ...(dest ? { destinationId: dest.backgroundId, destinationName: dest.locationName } : {}),
          evidenceExcerpt: truncateExcerpt(clause),
        };
      }
      if (!result.dialogueEvidenceExcerpt) {
        result.dialogueEvidenceExcerpt = truncateExcerpt(clause);
      }
      continue;
    }

    // Departure / in-transit expressed in dialogue ("We're on our way to the Hospital Wing.")
    const depMatch = clause.match(DIALOGUE_DEPARTURE_OR_IN_TRANSIT_RE);
    if (depMatch) {
      const tail = (depMatch[1] || '').trim();
      const dest = matchDestinationInPhrase({
        clause,
        tailPhrase: tail,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
      });
      if (!result.dialogueDeparture) {
        result.dialogueDeparture = {
          ...(dest ? { destinationId: dest.backgroundId, destinationName: dest.locationName } : {}),
          evidenceExcerpt: truncateExcerpt(clause),
        };
      }
      if (!result.dialogueEvidenceExcerpt) {
        result.dialogueEvidenceExcerpt = truncateExcerpt(clause);
      }
      continue;
    }

    // Arrival or established presence expressed in dialogue
    // e.g. "We're finally here. Madam Pomfrey is waiting." / "We made it to the Hospital Wing!"
    const arrivalOrPresenceMatch = clause.match(DIALOGUE_ARRIVAL_OR_PRESENCE_RE);
    if (arrivalOrPresenceMatch && !PROSE_FUTURE_OR_PLANNED_RE.test(clause)) {
      const tail = (arrivalOrPresenceMatch[1] || '').trim();
      const dest = matchDestinationInPhrase({
        clause,
        tailPhrase: tail,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
      });
      const isPresencePhrasing =
        /\b(?:we['’]?re\s+(?:finally\s+|already\s+|back\s+|right\s+)?here|we\s+are\s+(?:finally\s+|already\s+)?here|here\s+we\s+are|now\s+that\s+(?:we['’]?re|you['’]?re|i['’]?m)|good\s*,?\s*(?:we['’]?re|you['’]?re)|sit\s+(?:down\s+)?(?:on|right\s+here)|lie\s+down)\b/i.test(
          clause
        );
      if (isPresencePhrasing) {
        if (!result.dialoguePresence) {
          result.dialoguePresence = {
            ...(dest ? { backgroundId: dest.backgroundId, locationName: dest.locationName } : {}),
            evidenceExcerpt: truncateExcerpt(quotedCombined),
          };
        }
      } else if (!result.dialogueArrival) {
        result.dialogueArrival = {
          ...(dest ? { backgroundId: dest.backgroundId, locationName: dest.locationName } : {}),
          evidenceExcerpt: truncateExcerpt(quotedCombined),
        };
      }
      if (!result.dialogueEvidenceExcerpt) {
        result.dialogueEvidenceExcerpt = truncateExcerpt(clause);
      }
      continue;
    }

    if (DIALOGUE_WAITING_OR_PRESENT_CUE_RE.test(clause) && !PROSE_FUTURE_OR_PLANNED_RE.test(clause)) {
      const dest = matchDestinationInPhrase({
        clause,
        tailPhrase: clause,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
      });
      if (!result.dialoguePresence) {
        result.dialoguePresence = {
          ...(dest ? { backgroundId: dest.backgroundId, locationName: dest.locationName } : {}),
          evidenceExcerpt: truncateExcerpt(quotedCombined),
        };
      }
      if (!result.dialogueEvidenceExcerpt) {
        result.dialogueEvidenceExcerpt = truncateExcerpt(clause);
      }
      continue;
    }

    if (PROSE_FUTURE_OR_PLANNED_RE.test(clause)) {
      dialogueHasPlannedOrHypothetical = true;
      continue;
    }
  }

  result.hasDialogueMentionOfPlace = dialogueMatchedPlace;

  // 2. Analyze NARRATION clauses
  let proseHasRecall = false;
  let proseHasRecallPlaceOrMove = false;
  let proseHasHypotheticalPlaceOrMove = false;
  let proseHasPlannedOrHypothetical = false;
  let narrationArrivalFound = false;

  if (proseText && proseText.trim()) {
    const unquoted = stripQuotedText(proseText);
    const rawClauses = splitIntoClauses(unquoted);
    const protagTokens = resolveProtagonistIdentifiers(
      protagonistName,
      activeBook,
      protagonistAliases
    );
    let lastClauseSubjectWasProtagonist = false;

    for (const clause of rawClauses) {
      const clauseSubject = detectClauseGrammaticalSubject(
        clause,
        protagTokens,
        lastClauseSubjectWasProtagonist
      );
      const prevSubjectWasProtagonist = lastClauseSubjectWasProtagonist;
      if (clauseSubject === 'player') {
        lastClauseSubjectWasProtagonist = true;
      } else if (clauseSubject === 'npc') {
        lastClauseSubjectWasProtagonist = false;
      }

      const clauseTemporal = classifyClauseTemporality(clause);
      if (clauseTemporal === 'past_memory') {
        proseHasRecall = true;
        if (
          clauseReferencesKnownPlace(clause) ||
          PROSE_CONFIRMED_ARRIVAL_VERB_RE.test(clause) ||
          PROSE_JOURNEY_START_ONLY_RE.test(clause)
        ) {
          proseHasRecallPlaceOrMove = true;
        }
        continue;
      }
      if (clauseTemporal === 'hypothetical') {
        proseHasPlannedOrHypothetical = true;
        if (
          clauseReferencesKnownPlace(clause) ||
          PROSE_CONFIRMED_ARRIVAL_VERB_RE.test(clause) ||
          PROSE_JOURNEY_START_ONLY_RE.test(clause)
        ) {
          proseHasHypotheticalPlaceOrMove = true;
        }
        continue;
      }
      if (clauseTemporal === 'future_planned') {
        proseHasPlannedOrHypothetical = true;
        continue;
      }

      const arrivalMatch = clause.match(PROSE_CONFIRMED_ARRIVAL_VERB_RE);
      const journeyMatch = clause.match(PROSE_JOURNEY_START_ONLY_RE);

      if (!arrivalMatch && !journeyMatch) {
        // Generic arrival completion ("You finally step inside" / "They push open the double doors" / "She arrives and finds him there")
        if (PROSE_GENERIC_ARRIVAL_WITHOUT_NAME_RE.test(clause)) {
          const genericSubj = classifyMovementClauseSubject(
            clause,
            protagonistName,
            activeBook,
            {
              prevSubjectWasProtagonist,
              protagonistAliases,
            }
          );
          if (genericSubj === 'player') {
            result.hasExplicitPlayerMovement = true;
            result.hasUnresolvedPlayerArrivalCue = true;
            result.playerMovementExcerpt = result.playerMovementExcerpt || truncateExcerpt(clause);
            result.narrationEvidenceExcerpt = result.narrationEvidenceExcerpt || truncateExcerpt(clause);

            const fallbackDestName =
              pendingJourney?.destinationName ||
              result.dialogueArrival?.locationName ||
              result.dialoguePresence?.locationName;
            const fallbackDestId =
              pendingJourney?.destinationId ||
              result.dialogueArrival?.backgroundId ||
              result.dialoguePresence?.backgroundId;
            if (fallbackDestName) {
              const dest = resolveLocationCandidate({
                idCandidate: fallbackDestId || normalizeAssetSlug(fallbackDestName),
                nameCandidate: fallbackDestName,
                backgrounds,
                savedScenes,
                activeBook,
              });
              if (!prevBgId || !areLocationsEquivalent(prevBgId, dest.backgroundId)) {
                const hasDial = Boolean(result.dialogueArrival || result.dialoguePresence);
                result.arrival = {
                  backgroundId: dest.backgroundId,
                  locationName: dest.locationName,
                  ...(dest.locationDescription ? { locationDescription: dest.locationDescription } : {}),
                  ...(dest.sceneId ? { sceneId: dest.sceneId } : {}),
                  source: hasDial ? 'both' : 'narration',
                  evidenceExcerpt: truncateExcerpt(clause),
                };
                result.hasOtherCharacterRoomMovement = false;
                result.narrationEvidenceExcerpt = truncateExcerpt(clause);
                narrationArrivalFound = true;
                break;
              }
            }
          } else if (genericSubj === 'npc_only') {
            result.hasOtherCharacterRoomMovement = true;
            result.otherCharacterMovementExcerpt =
              result.otherCharacterMovementExcerpt || truncateExcerpt(clause);
          }
        }
        continue;
      }

      const subjectAttribution = classifyMovementClauseSubject(
        clause,
        protagonistName,
        activeBook,
        {
          prevSubjectWasProtagonist,
          protagonistAliases,
          arrivalMatch,
          journeyMatch,
        }
      );

      if (subjectAttribution === 'non_movement') {
        continue;
      }

      if (subjectAttribution === 'npc_only') {
        // Only count genuine physical location/room movement as NPC-only movement (not same-room furniture)
        const npcTail = ((arrivalMatch && arrivalMatch[1]) || (journeyMatch && journeyMatch[1]) || '').trim();
        if (!isTailSameRoomFurnitureOnly(npcTail)) {
          result.hasOtherCharacterRoomMovement = true;
          result.otherCharacterMovementExcerpt =
            result.otherCharacterMovementExcerpt || truncateExcerpt(clause);
        }
        continue;
      }

      // subjectAttribution === 'player'
      const playerTail = ((arrivalMatch && arrivalMatch[1]) || (journeyMatch && journeyMatch[1]) || '').trim();
      const playerTailIsFurnitureOnly = Boolean(
        playerTail &&
          isTailSameRoomFurnitureOnly(playerTail) &&
          !PROSE_CROSS_LOCATION_ARRIVAL_CUE_RE.test(clause)
      );

      if (!playerTailIsFurnitureOnly) {
        result.hasExplicitPlayerMovement = true;
        result.playerMovementExcerpt = result.playerMovementExcerpt || truncateExcerpt(clause);
        if (
          PROSE_PLAYER_ORIGIN_DEPARTURE_RE.test(clause) ||
          PROSE_CROSS_LOCATION_ARRIVAL_CUE_RE.test(clause)
        ) {
          result.hasPlayerDepartureFromOrigin = true;
        }
      }

      // Confirmed physical arrival takes precedence over journey-start in the same clause
      if (arrivalMatch) {
        const tailPhrase = (arrivalMatch[1] || '').trim();
        const tailIsFurnitureOnly = isTailSameRoomFurnitureOnly(tailPhrase);
        if (!tailIsFurnitureOnly) {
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
            const hasDial = Boolean(result.dialogueArrival || result.dialoguePresence);
            result.arrival = {
              ...dest,
              source: hasDial ? 'both' : 'narration',
              evidenceExcerpt: truncateExcerpt(clause),
            };
            result.journeyPending = null;
            result.hasOtherCharacterRoomMovement = false;
            result.hasUnresolvedPlayerArrivalCue = true;
            result.narrationEvidenceExcerpt = truncateExcerpt(clause);
            narrationArrivalFound = true;
            break;
          }
          // Even when prose describes arrival with a terrain/descriptive cue instead of the exact
          // registered title (e.g. "come down through the corridors and out onto the shingle"),
          // record confirmed player arrival cue and do NOT downgrade to journeyPending.
          if (PROSE_CROSS_LOCATION_ARRIVAL_CUE_RE.test(clause)) {
            result.hasUnresolvedPlayerArrivalCue = true;
            result.hasPlayerDepartureFromOrigin = true;
            result.journeyPending = null;
            result.narrationEvidenceExcerpt =
              result.narrationEvidenceExcerpt || truncateExcerpt(clause);
            continue;
          }
        }
      }

      if (journeyMatch && !result.hasUnresolvedPlayerArrivalCue) {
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
          const hasDialDep = Boolean(result.dialogueDeparture || result.dialogueIntention);
          result.journeyPending = {
            destinationId: dest.backgroundId,
            destinationName: dest.locationName,
            source: hasDialDep ? 'both' : 'narration',
            evidenceExcerpt: truncateExcerpt(clause),
          };
          result.narrationEvidenceExcerpt = truncateExcerpt(clause);
        }
      }
    }
  }

  // 3. Reconcile dialogue-established arrival / presence / departure / intention
  //    when narration did not already establish a confirmed arrival
  if (!narrationArrivalFound) {
    if (result.dialogueArrival) {
      const destId = result.dialogueArrival.backgroundId || pendingJourney?.destinationId;
      const destName = result.dialogueArrival.locationName || pendingJourney?.destinationName;
      if (destName) {
        const resolved = resolveLocationCandidate({
          idCandidate: destId || normalizeAssetSlug(destName),
          nameCandidate: destName,
          backgrounds,
          savedScenes,
          activeBook,
        });
        if (!prevBgId || !areLocationsEquivalent(prevBgId, resolved.backgroundId)) {
          result.arrival = {
            backgroundId: resolved.backgroundId,
            locationName: resolved.locationName,
            ...(resolved.locationDescription ? { locationDescription: resolved.locationDescription } : {}),
            ...(resolved.sceneId ? { sceneId: resolved.sceneId } : {}),
            source: result.narrationEvidenceExcerpt ? 'both' : 'dialogue',
            evidenceExcerpt: result.dialogueArrival.evidenceExcerpt,
          };
        }
      }
    }

    if (result.dialoguePresence) {
      const destId = result.dialoguePresence.backgroundId || pendingJourney?.destinationId;
      const destName = result.dialoguePresence.locationName || pendingJourney?.destinationName;
      result.establishedPresence = {
        ...(destId ? { backgroundId: destId } : {}),
        ...(destName ? { locationName: destName } : {}),
        source: result.narrationEvidenceExcerpt ? 'both' : 'dialogue',
        evidenceExcerpt: result.dialoguePresence.evidenceExcerpt,
      };
    }

    if (!result.journeyPending && result.dialogueDeparture?.destinationName) {
      result.journeyPending = {
        destinationId:
          result.dialogueDeparture.destinationId ||
          normalizeAssetSlug(result.dialogueDeparture.destinationName),
        destinationName: result.dialogueDeparture.destinationName,
        source: 'dialogue',
        evidenceExcerpt: result.dialogueDeparture.evidenceExcerpt,
      };
    }

    if (result.dialogueIntention) {
      result.travelIntention = {
        ...(result.dialogueIntention.destinationId
          ? { destinationId: result.dialogueIntention.destinationId }
          : {}),
        ...(result.dialogueIntention.destinationName
          ? { destinationName: result.dialogueIntention.destinationName }
          : {}),
        source: 'dialogue',
        evidenceExcerpt: result.dialogueIntention.evidenceExcerpt,
      };
    }
  }

  result.hasRecallMention = proseHasRecall || dialogueHasRecall;
  result.hasRecallLocationOrMovement = proseHasRecallPlaceOrMove || dialogueHasRecallPlaceOrMove;
  result.hasHypotheticalLocationOrMovement =
    proseHasHypotheticalPlaceOrMove || dialogueHasHypotheticalPlaceOrMove;
  result.hasPlannedOrHypothetical = proseHasPlannedOrHypothetical || dialogueHasPlannedOrHypothetical;

  const hasNarEv = Boolean(result.narrationEvidenceExcerpt || (proseText && proseText.trim() && !result.dialogueEvidenceExcerpt));
  const hasDialEv = Boolean(result.dialogueEvidenceExcerpt || result.dialogueArrival || result.dialoguePresence || result.dialogueDeparture || result.dialogueIntention || result.hasDialogueMentionOfPlace);
  if (hasNarEv && hasDialEv) {
    result.evidenceSource = 'both';
  } else if (hasDialEv) {
    result.evidenceSource = 'dialogue';
  } else if (hasNarEv) {
    result.evidenceSource = 'narration';
  } else {
    result.evidenceSource = 'none';
  }

  return result;
}

export function detectPhysicalLocationTransitionInProse(params: {
  proseText: string;
  dialogueText?: string;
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

interface ObjectiveDestinationValidationResult {
  validId: boolean;
  destinationExistsInBook: boolean;
  hierarchyConsistent: boolean;
  matchedBookBackground: BackgroundAsset | null;
  matchedBookScene: SceneConfig | null;
  matchedBookMapLocation: MapLocationRecord | null;
  failureRule?: string;
  failureDetail?: string;
}

/**
 * Validates objective, structural facts about a proposed destination in the active book:
 * 1. Is the destination ID structurally valid (non-placeholder)?
 * 2. Does the destination exist in the active book (not missing or owned by another book)?
 * 3. Is the destination consistent with the active book's location hierarchy (if map locations exist)?
 */
function validateObjectiveDestinationInBook(params: {
  candidate: ReturnType<typeof resolveLocationCandidate>;
  rawProposedId?: string;
  rawProposedName?: string;
  backgrounds: BackgroundAsset[];
  savedScenes?: SceneConfig[];
  mapLocations?: MapLocationRecord[];
  activeBook?: BookRecord | null;
}): ObjectiveDestinationValidationResult {
  const {
    candidate,
    rawProposedId,
    rawProposedName,
    backgrounds,
    savedScenes = [],
    mapLocations = [],
    activeBook,
  } = params;

  const validId = Boolean(candidate && !isGenericLocationPlaceholder(candidate.backgroundId));
  if (!validId) {
    return {
      validId: false,
      destinationExistsInBook: false,
      hierarchyConsistent: false,
      matchedBookBackground: null,
      matchedBookScene: null,
      matchedBookMapLocation: null,
      failureRule: 'objective_invalid_destination_id',
      failureDetail: `Proposed destination ID "${rawProposedId || candidate?.backgroundId || ''}" is empty or a generic placeholder.`,
    };
  }

  const bookBackgrounds = activeBook?.id
    ? backgrounds.filter(
        (bg) => !bg.bookId || bg.bookId === activeBook.id || activeBook.backgroundIds?.includes(bg.id)
      )
    : backgrounds;
  const bookScenes = activeBook?.id
    ? savedScenes.filter((sc) => !sc.bookId || sc.bookId === activeBook.id)
    : savedScenes;
  const bookMapLocations = activeBook?.id
    ? mapLocations.filter((loc) => loc.bookId === activeBook.id)
    : mapLocations;

  const matchedBookBackground =
    (candidate.matchedBackground &&
    bookBackgrounds.some((bg) => bg.id === candidate.matchedBackground!.id)
      ? candidate.matchedBackground
      : resolveBackgroundAsset(
          candidate.backgroundId,
          candidate.physicalLocationName || candidate.locationName || rawProposedName,
          bookBackgrounds
        )) || null;

  const matchedBookScene =
    bookScenes.length > 0
      ? findAuthoritativeSceneForPlay(bookScenes, activeBook, {
          backgroundId: candidate.backgroundId,
          locationName: candidate.physicalLocationName || candidate.locationName,
        })
      : null;

  const matchedBookMapLocation =
    bookMapLocations.find(
      (loc) =>
        (rawProposedId && loc.id === rawProposedId) ||
        loc.visualAssetId === candidate.backgroundId ||
        Boolean(loc.visualAssetIds?.includes(candidate.backgroundId)) ||
        areLocationsEquivalent(loc.name, candidate.physicalLocationName || candidate.locationName)
    ) || null;

  // Check if candidate matched a background that strictly belongs to a DIFFERENT book
  const matchedForeignBookBackground = Boolean(
    activeBook?.id &&
      candidate.matchedBackground &&
      candidate.matchedBackground.bookId &&
      candidate.matchedBackground.bookId !== activeBook.id &&
      !activeBook.backgroundIds?.includes(candidate.matchedBackground.id) &&
      !matchedBookBackground
  );

  if (matchedForeignBookBackground) {
    return {
      validId: true,
      destinationExistsInBook: false,
      hierarchyConsistent: false,
      matchedBookBackground: null,
      matchedBookScene: null,
      matchedBookMapLocation: null,
      failureRule: 'objective_destination_outside_active_book',
      failureDetail: `Destination "${candidate.physicalLocationName || candidate.locationName}" belongs to a different book and does not exist in "${activeBook?.title || activeBook?.id}".`,
    };
  }

  const hasRegisteredBookCatalog =
    bookBackgrounds.length > 0 || bookScenes.length > 0 || bookMapLocations.length > 0;
  const destinationExistsInBook = hasRegisteredBookCatalog
    ? Boolean(matchedBookBackground || matchedBookScene || matchedBookMapLocation)
    : true;

  if (!destinationExistsInBook) {
    return {
      validId: true,
      destinationExistsInBook: false,
      hierarchyConsistent: true,
      matchedBookBackground: null,
      matchedBookScene: null,
      matchedBookMapLocation: null,
      failureRule: 'objective_destination_not_in_book',
      failureDetail: `Destination "${candidate.physicalLocationName || candidate.locationName}" does not match any registered location or background in this book.`,
    };
  }

  // Verify book location hierarchy consistency if mapLocations are provided
  let hierarchyConsistent = true;
  if (matchedBookMapLocation && matchedBookMapLocation.parentLocationId && bookMapLocations.length > 0) {
    const parentInBook = bookMapLocations.some(
      (loc) => loc.id === matchedBookMapLocation.parentLocationId
    );
    if (!parentInBook) {
      hierarchyConsistent = false;
      return {
        validId: true,
        destinationExistsInBook: true,
        hierarchyConsistent: false,
        matchedBookBackground,
        matchedBookScene,
        matchedBookMapLocation,
        failureRule: 'objective_hierarchy_inconsistent',
        failureDetail: `Destination "${matchedBookMapLocation.name}" references a parent location outside this book's hierarchy.`,
      };
    }
  }

  return {
    validId: true,
    destinationExistsInBook: true,
    hierarchyConsistent,
    matchedBookBackground,
    matchedBookScene,
    matchedBookMapLocation,
  };
}

/**
 * Inspects whether a specific candidate destination is ONLY referenced in recall/memory or
 * hypothetical/planned clauses (rather than letting an unrelated recall/future clause in
 * another sentence poison a valid physical transition).
 */
function analyzeDestinationSpecificClauses(params: {
  proseText: string;
  dialogueText: string;
  destTerms: string[];
}): {
  mentionedInActiveProse: boolean;
  mentionedInActiveDialogue: boolean;
  onlyInRecallClauses: boolean;
  onlyInPlannedOrHypotheticalClauses: boolean;
  matchedActiveNarrationClause?: string;
  matchedActiveDialogueClause?: string;
  matchedNonTransitionClause?: string;
} {
  const { proseText, dialogueText, destTerms } = params;
  const unquotedProse = stripQuotedText(proseText || '');
  const combinedDialogue = `${extractQuotedText(proseText || '')} ${dialogueText || ''}`.replace(/["“”]/g, ' ').trim();

  const matchesDest = (clause: string): boolean => {
    const norm = normalizeComparisonKey(clause);
    if (!norm) return false;
    return destTerms.some((term) => term.length >= 3 && norm.includes(term));
  };

  let mentionedInActiveProse = false;
  let mentionedInActiveDialogue = false;
  let recallMatches = 0;
  let plannedMatches = 0;
  let activeMatches = 0;
  let matchedActiveNarrationClause: string | undefined;
  let matchedActiveDialogueClause: string | undefined;
  let matchedNonTransitionClause: string | undefined;

  for (const clause of splitIntoClauses(unquotedProse)) {
    if (!matchesDest(clause)) continue;
    const temporal = classifyClauseTemporality(clause);
    if (temporal === 'past_memory') {
      recallMatches++;
      matchedNonTransitionClause = matchedNonTransitionClause || truncateExcerpt(clause);
    } else if (temporal === 'hypothetical' || temporal === 'future_planned') {
      plannedMatches++;
      matchedNonTransitionClause = matchedNonTransitionClause || truncateExcerpt(clause);
    } else {
      activeMatches++;
      mentionedInActiveProse = true;
      matchedActiveNarrationClause = matchedActiveNarrationClause || truncateExcerpt(clause);
    }
  }

  for (const clause of splitIntoClauses(combinedDialogue)) {
    if (!matchesDest(clause)) continue;
    const temporal = classifyClauseTemporality(clause);
    if (temporal === 'past_memory') {
      recallMatches++;
      matchedNonTransitionClause = matchedNonTransitionClause || truncateExcerpt(clause);
    } else if (
      (temporal === 'hypothetical' || temporal === 'future_planned') &&
      !DIALOGUE_TRAVEL_INTENTION_RE.test(clause) &&
      !DIALOGUE_DEPARTURE_OR_IN_TRANSIT_RE.test(clause)
    ) {
      plannedMatches++;
      matchedNonTransitionClause = matchedNonTransitionClause || truncateExcerpt(clause);
    } else {
      activeMatches++;
      mentionedInActiveDialogue = true;
      matchedActiveDialogueClause = matchedActiveDialogueClause || truncateExcerpt(clause);
    }
  }

  return {
    mentionedInActiveProse,
    mentionedInActiveDialogue,
    onlyInRecallClauses: activeMatches === 0 && recallMatches > 0,
    onlyInPlannedOrHypotheticalClauses: activeMatches === 0 && plannedMatches > 0 && recallMatches === 0,
    matchedActiveNarrationClause,
    matchedActiveDialogueClause,
    matchedNonTransitionClause,
  };
}

/**
 * When a multi-segment response includes a genuine location transition without explicit per-segment
 * `sceneUpdate` tags or `arrivalSegmentIndex`, detects which segment establishes arrival or presence
 * at `destinationName` across BOTH narration AND dialogue. Defaults to 0 when arrival happens
 * immediately in the opening beat.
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
    const segDial = (segments[i].text || '').trim();
    if (!segNar && !segDial) continue;

    const segAnalysis = analyzeNarrativeMovementInProse({
      proseText: segNar,
      dialogueText: segDial,
      backgrounds,
      savedScenes,
      activeBook,
      protagonistName,
    });
    if (
      segAnalysis.arrival &&
      (areLocationsEquivalent(segAnalysis.arrival.backgroundId, destinationBgId) ||
        areLocationsEquivalent(segAnalysis.arrival.locationName, destinationName))
    ) {
      return i;
    }

    if (
      (segAnalysis.dialogueArrival || segAnalysis.dialoguePresence) &&
      (destTerms.some((term) => normalizeComparisonKey(`${segNar} ${segDial}`).includes(term)) ||
        DIALOGUE_ARRIVAL_OR_PRESENCE_RE.test(segDial))
    ) {
      return i;
    }

    if (
      segAnalysis.hasExplicitPlayerMovement &&
      segAnalysis.hasUnresolvedPlayerArrivalCue
    ) {
      return i;
    }

    const outsideQuotes = stripQuotedText(segNar);
    if (
      outsideQuotes &&
      PROSE_CONFIRMED_ARRIVAL_VERB_RE.test(outsideQuotes) &&
      isPlayerInvolvedInMovementClause(outsideQuotes, protagonistName, activeBook)
    ) {
      const normOutside = normalizeComparisonKey(outsideQuotes);
      if (destTerms.some((term) => normOutside.includes(term))) {
        return i;
      }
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
  mapLocations?: MapLocationRecord[];
  activeBook?: BookRecord | null;
  manualLocationOverride?: boolean;
  currentLocationName?: string;
  currentLocationDescription?: string;
  locationTransitionTarget?: ExplicitLocationTransitionTarget;
  protagonistName?: string;
  protagonistAliases?: string[];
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
    mapLocations = [],
    activeBook,
    manualLocationOverride: manualOverrideParam = false,
    currentLocationName,
    currentLocationDescription,
    locationTransitionTarget,
    protagonistName,
    protagonistAliases,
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

  // Gather BOTH narration and spoken dialogue so semantic evaluation considers full turn context.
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
  if (typeof rawTurn?.dialogue === 'string' && rawTurn.dialogue.trim()) {
    const spk = typeof rawTurn?.speaker === 'string' ? rawTurn.speaker.trim().toLowerCase() : '';
    if (spk === 'narrator' || spk === 'narration') {
      proseParts.push(rawTurn.dialogue.trim());
    } else {
      dialogueParts.push(rawTurn.dialogue.trim());
    }
  } else if (Array.isArray(rawTurn?.dialogue)) {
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

  const movementAnalysis: NarrativeMovementAnalysis = hasValidPrev
    ? analyzeNarrativeMovementInProse({
        proseText: allTurnProseText,
        dialogueText: allTurnDialogueText,
        backgrounds,
        savedScenes,
        activeBook,
        prevBgId,
        prevLocName,
        protagonistName,
        protagonistAliases,
        pendingJourney: prevAuth?.pendingJourney,
      })
    : {
        arrival: null,
        establishedPresence: null,
        travelIntention: null,
        journeyPending: null,
        hasRecallMention: false,
        hasRecallLocationOrMovement: false,
        hasHypotheticalLocationOrMovement: false,
        hasPlannedOrHypothetical: false,
        hasExplicitPlayerMovement: false,
        hasPlayerDepartureFromOrigin: false,
        hasUnresolvedPlayerArrivalCue: false,
        hasOtherCharacterRoomMovement: false,
        hasDialogueMentionOfPlace: false,
        dialogueArrival: null,
        dialoguePresence: null,
        dialogueDeparture: null,
        dialogueIntention: null,
        evidenceSource: 'none',
      };

  const proseDetectedTransition = movementAnalysis.arrival;

  // Determine what the AI proposed (for diagnostics & validation)
  let aiProposedId: string | undefined;
  let aiProposedName: string | undefined;
  let aiProposedTransition = false;
  const aiProposedReason = rawSceneUpdate?.reason || lastSegmentTransition?.reason;
  const aiProposedStage = rawSceneUpdate?.transitionStage || lastSegmentTransition?.transitionStage;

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
  let nextPendingConfirmation: BookAuthoritativeLocationState['pendingConfirmation'] = null;
  let nextManualOverride = effectiveManualOverride;
  let nextPendingJourney: BookAuthoritativeLocationState['pendingJourney'] = prevAuth?.pendingJourney ?? null;
  let decisionAccepted = true;
  let decisionReason = 'Maintained authoritative location.';
  let nextSource: AuthoritativeLocationSource = effectiveManualOverride
    ? 'manual_override'
    : prevAuth?.source || 'initialization';

  // Rich diagnostic fields for transparency & debugging
  let effectiveAiInterpretation: string | undefined =
    rawSceneUpdate?.interpretation || lastSegmentTransition?.interpretation;
  let effectiveTransitionStage: LocationTransitionStage | undefined = aiProposedStage;
  let effectiveEvidenceSource: LocationEvidenceSource | undefined =
    rawSceneUpdate?.evidenceSource ||
    lastSegmentTransition?.evidenceSource ||
    (movementAnalysis.evidenceSource !== 'none' ? movementAnalysis.evidenceSource : undefined);
  let effectiveSupportingEvidence: string | undefined =
    rawSceneUpdate?.supportingEvidence ||
    lastSegmentTransition?.supportingEvidence ||
    movementAnalysis.arrival?.evidenceExcerpt ||
    movementAnalysis.establishedPresence?.evidenceExcerpt ||
    movementAnalysis.journeyPending?.evidenceExcerpt ||
    movementAnalysis.travelIntention?.evidenceExcerpt ||
    movementAnalysis.narrationEvidenceExcerpt ||
    movementAnalysis.dialogueEvidenceExcerpt;
  let effectiveValidationRule: string | undefined;
  let effectiveRejectionCategory: LocationRejectionCategory | undefined;
  let requiresUserConfirmation = false;
  let destinationExistsInBook: boolean | undefined;
  let hierarchyConsistent: boolean | undefined;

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

  const formatDefaultAiInterpretation = (proposedLabel: string): string | undefined => {
    if (effectiveAiInterpretation) return effectiveAiInterpretation;
    if (!aiProposedTransition && !rawSceneUpdate) return undefined;
    const stageLabel = aiProposedStage || aiProposedReason;
    if (stageLabel === 'established_presence') {
      return `AI interpreted the beat as established physical presence at ${proposedLabel}.`;
    }
    if (stageLabel === 'arrival' || stageLabel === 'physical_arrival') {
      return `AI interpreted the beat as physical arrival at ${proposedLabel}.`;
    }
    if (stageLabel === 'travel_intention') {
      return `AI interpreted the beat as travel intention toward ${proposedLabel}.`;
    }
    if (stageLabel === 'departure_or_movement' || stageLabel === 'in_transit') {
      return `AI interpreted the beat as departure or movement toward ${proposedLabel}.`;
    }
    if (stageLabel === 'memory_or_hypothetical' || stageLabel === 'memory_recall') {
      return `AI classified ${proposedLabel} as a memory or hypothetical reference.`;
    }
    if (stageLabel === 'location_mention' || stageLabel === 'dialogue_mention') {
      return `AI classified ${proposedLabel} as a mention without physical transition.`;
    }
    if (stageLabel === 'uncertain') {
      return `AI marked the possible transition to ${proposedLabel} as uncertain.`;
    }
    if (aiProposedTransition) {
      return `AI proposed transitioning to ${proposedLabel}.`;
    }
    return undefined;
  };

  const isEvidenceGroundedInTurn = (snippet: string | undefined): boolean => {
    if (!snippet || !snippet.trim()) return false;
    const combinedNorm = normalizeComparisonKey(`${allTurnProseText} ${allTurnDialogueText}`);
    if (!combinedNorm) return false;
    const tokens = normalizeComparisonKey(snippet)
      .split(' ')
      .filter((t) => t.length >= 3);
    if (tokens.length === 0) return false;
    const hits = tokens.filter((t) => combinedNorm.includes(t)).length;
    return hits >= Math.min(2, tokens.length) && hits / tokens.length >= 0.4;
  };

  const contextualNarrationArrivalOrPresenceRe =
    /\b(?:doors?\s+(?:shut|close[ds]?|swing\s+shut)\s+behind|leav(?:e|es|ing)\s+the|left\s+the|outside\s+(?:the|in|by|beside)|out\s+(?:onto|into)\s+the|now\s+(?:in|at|by|beside|inside|outside)|standing\s+(?:in|at|by|beside|near|along)|sitting\s+(?:in|at|by|beside|near|along|where)|seated\s+(?:in|at|by|beside)|paus(?:e|es|ed)\s+(?:in|at|by|outside)|minutes?\s+later|moments?\s+later|soon\s+after|stretches?\s+ahead|surrounds?\s+(?:you|us|them)|flagstones?\s+of|shore\s+of|edge\s+of|banks?\s+of|waters?\s+of|shingle|beneath\s+the\s+(?:trees|sky|candles|ceiling)|cool\s+air\s+of|step(?:s|ped|ping)?\s+(?:back\s+)?(?:in|into|inside|through|onto|out)|walk(?:s|ed|ing)?\s+(?:back\s+)?(?:in|into|inside|through|onto|out|down|up|to\s+the)|com(?:e|es|ing)\s+(?:back|down|up|out|into|onto|through)|came\s+(?:back|down|up|out|into|onto|through)|(?:go|goes|went)\s+(?:back|down|up|out|into|onto|through)|head(?:s|ed)?\s+(?:back|down|up|out)\s+(?:to|into|onto)|mak(?:e|es)\s+(?:your|our|their|his|her)\s+way\s+(?:back|out|down|up|to|into|onto)|made\s+(?:your|our|their|his|her)\s+way\s+(?:back|out|down|up|to|into|onto)|return(?:s|ed|ing)?\s+(?:to|into)|descend(?:s|ed|ing)?\s+(?:the|into|to)|follow(?:s|ed|ing)?\s+[^,.]{1,25}\s+(?:back|down|up|out|into|onto|through|to)|slipp?(?:s|ed|ing)?\s+(?:back\s+)?(?:in|into|inside|out|behind)|cross(?:es|ed|ing)?\s+(?:into|through|the\s+threshold)|emerg(?:e|es|ed|ing)|arriv(?:e|es|ed|ing)|reach(?:es|ed|ing)?\s+(?:the|a)\s+(?!hand\b)|enter(?:s|ed|ing)?)\b/i;

  const casualMentionOnlyRe =
    /\b(?:did\s+you\s+hear\s+about|have\s+you\s+(?:ever\s+)?(?:been|seen|heard)|talk(?:ed|ing)\s+about|heard\s+about|rumor|stories\s+about|story\s+about|wonder\s+what|sometime|someday|should\s+visit|ought\s+to\s+visit|want\s+to\s+visit|would\s+love\s+to\s+(?:see|visit)|strange\s+creatures\s+live)\b/i;

  type SemanticProposalEval =
    | {
        outcome: 'accept';
        candidate: ReturnType<typeof resolveLocationCandidate>;
        stage: 'arrival' | 'established_presence';
        evidenceSource: LocationEvidenceSource;
        supportingEvidence?: string;
        validationRule: string;
        detail: string;
        objVal: ObjectiveDestinationValidationResult;
      }
    | {
        outcome: 'objective_error';
        candidate: ReturnType<typeof resolveLocationCandidate>;
        objVal: ObjectiveDestinationValidationResult;
        evidenceSource: LocationEvidenceSource;
        supportingEvidence?: string;
      }
    | {
        outcome: 'in_transit_or_intention';
        destinationId: string;
        destinationName: string;
        stage: 'travel_intention' | 'departure_or_movement';
        evidenceSource: LocationEvidenceSource;
        supportingEvidence?: string;
        detail: string;
      }
    | {
        outcome: 'uncertain_confirm';
        candidate: ReturnType<typeof resolveLocationCandidate>;
        evidenceSource: LocationEvidenceSource;
        supportingEvidence?: string;
        detail: string;
        objVal: ObjectiveDestinationValidationResult;
      }
    | {
        outcome: 'semantic_reject';
        reason: SceneTransitionReason;
        stage: LocationTransitionStage;
        evidenceSource: LocationEvidenceSource;
        supportingEvidence?: string;
        validationRule: string;
        detail: string;
      }
    | {
        outcome: 'same_location';
      };

  const evaluateAiTransitionProposal = (
    aiCandidate: ReturnType<typeof resolveLocationCandidate>
  ): SemanticProposalEval => {
    const proposedLabel =
      aiCandidate.physicalLocationName || aiCandidate.locationName || aiCandidate.backgroundId;

    // 1. Objective structural validation (valid ID, exists in active book, hierarchy consistency)
    const objVal = validateObjectiveDestinationInBook({
      candidate: aiCandidate,
      rawProposedId: rawSceneUpdate?.locationId || lastSegmentTransition?.locationId || rawBgId,
      rawProposedName: rawSceneUpdate?.location || lastSegmentTransition?.location || rawLocName,
      backgrounds,
      savedScenes,
      mapLocations,
      activeBook,
    });

    if (!objVal.validId) {
      return {
        outcome: 'objective_error',
        candidate: aiCandidate,
        objVal,
        evidenceSource: effectiveEvidenceSource || 'none',
        supportingEvidence: effectiveSupportingEvidence,
      };
    }

    if (
      arePhysicalLocationsEquivalent(
        prevPhysicalName || prevBgId,
        aiCandidate.physicalLocationName || aiCandidate.backgroundId,
        backgrounds
      )
    ) {
      return { outcome: 'same_location' };
    }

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

    const destClauses = analyzeDestinationSpecificClauses({
      proseText: allTurnProseText,
      dialogueText: allTurnDialogueText,
      destTerms,
    });

    const unquotedProse = stripQuotedText(allTurnProseText || '');
    const activeProseClauses = splitProseActiveClauses(unquotedProse);
    const activeProseText = activeProseClauses.join(' ');
    const hasNarrationArrivalCue = Boolean(
      activeProseText && contextualNarrationArrivalOrPresenceRe.test(activeProseText)
    );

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

    const dialogueArrivalMatchesDest = Boolean(
      movementAnalysis.dialogueArrival &&
        (!movementAnalysis.dialogueArrival.locationName ||
          arePhysicalLocationsEquivalent(
            movementAnalysis.dialogueArrival.locationName,
            aiCandidate.physicalLocationName,
            backgrounds
          ) ||
          areLocationsEquivalent(
            movementAnalysis.dialogueArrival.backgroundId || '',
            aiCandidate.backgroundId
          ))
    );

    const dialoguePresenceMatchesDest = Boolean(
      movementAnalysis.dialoguePresence &&
        (!movementAnalysis.dialoguePresence.locationName ||
          arePhysicalLocationsEquivalent(
            movementAnalysis.dialoguePresence.locationName,
            aiCandidate.physicalLocationName,
            backgrounds
          ) ||
          areLocationsEquivalent(
            movementAnalysis.dialoguePresence.backgroundId || '',
            aiCandidate.backgroundId
          ))
    );

    const resolveEvidenceSourceForDest = (): LocationEvidenceSource => {
      const hasNar = Boolean(
        destClauses.mentionedInActiveProse ||
          hasNarrationArrivalCue ||
          movementAnalysis.narrationEvidenceExcerpt
      );
      const hasDial = Boolean(
        destClauses.mentionedInActiveDialogue ||
          dialogueArrivalMatchesDest ||
          dialoguePresenceMatchesDest ||
          movementAnalysis.dialogueDeparture ||
          movementAnalysis.dialogueIntention
      );
      if (hasNar && hasDial) return 'both';
      if (hasDial) return 'dialogue';
      if (hasNar) return 'narration';
      if (pendingMatchesDest || directionTargetsDest) return 'context';
      if (rawSceneUpdate?.evidenceSource && rawSceneUpdate.evidenceSource !== 'none') {
        return rawSceneUpdate.evidenceSource;
      }
      return 'none';
    };

    const destEvidenceSource = resolveEvidenceSourceForDest();
    const destSupportingEvidence =
      rawSceneUpdate?.supportingEvidence ||
      movementAnalysis.dialogueArrival?.evidenceExcerpt ||
      movementAnalysis.dialoguePresence?.evidenceExcerpt ||
      destClauses.matchedActiveNarrationClause ||
      destClauses.matchedActiveDialogueClause ||
      destClauses.matchedNonTransitionClause ||
      movementAnalysis.journeyPending?.evidenceExcerpt ||
      movementAnalysis.travelIntention?.evidenceExcerpt ||
      (pendingMatchesDest
        ? `Prior pending journey toward ${prevAuth!.pendingJourney!.destinationName}.`
        : undefined) ||
      (allTurnDialogueText ? truncateExcerpt(allTurnDialogueText) : undefined) ||
      (allTurnProseText ? truncateExcerpt(allTurnProseText) : undefined);

    const hasPresentPlayerArrivalEvidence = Boolean(
      proseDetectedTransition ||
        dialogueArrivalMatchesDest ||
        dialoguePresenceMatchesDest ||
        (movementAnalysis.hasExplicitPlayerMovement &&
          (movementAnalysis.hasUnresolvedPlayerArrivalCue ||
            (movementAnalysis.hasPlayerDepartureFromOrigin && hasNarrationArrivalCue)))
    );

    // 2. Semantic non-transitions (memory / recall / hypothetical / future-planned) take priority
    //    over objective missing-book checks ONLY when no present-time physical player arrival
    //    occurred in the same beat.
    if (destClauses.onlyInRecallClauses && !hasPresentPlayerArrivalEvidence) {
      return {
        outcome: 'semantic_reject',
        reason: 'memory_recall',
        stage: 'memory_or_hypothetical',
        evidenceSource: destEvidenceSource,
        supportingEvidence: destClauses.matchedNonTransitionClause || destSupportingEvidence,
        validationRule: 'semantic_memory_or_recall_only',
        detail: `Rejected AI proposal for ${proposedLabel}: destination was only referenced as a memory or past recall, not an active physical transition.`,
      };
    }

    if (destClauses.onlyInPlannedOrHypotheticalClauses && !hasPresentPlayerArrivalEvidence) {
      return {
        outcome: 'semantic_reject',
        reason: 'dialogue_mention',
        stage: 'memory_or_hypothetical',
        evidenceSource: destEvidenceSource,
        supportingEvidence: destClauses.matchedNonTransitionClause || destSupportingEvidence,
        validationRule: 'semantic_hypothetical_or_planned_only',
        detail: `Rejected AI proposal for ${proposedLabel}: destination was only mentioned as a hypothetical or future plan without travel or arrival.`,
      };
    }

    // 3. Travel intention or departure / movement WITHOUT arrival or established presence yet
    const aiConfirmedArrivalWithoutEnRouteDialogue = Boolean(
      !movementAnalysis.dialogueDeparture &&
        movementAnalysis.hasExplicitPlayerMovement &&
        movementAnalysis.hasPlayerDepartureFromOrigin &&
        (aiProposedStage === 'arrival' || aiProposedStage === 'established_presence') &&
        rawSceneUpdate?.transition === true &&
        rawSceneUpdate?.reason === 'physical_arrival'
    );
    const hasDepartureWithoutArrival = Boolean(
      (movementAnalysis.journeyPending ||
        movementAnalysis.dialogueDeparture ||
        aiProposedStage === 'departure_or_movement') &&
        !dialogueArrivalMatchesDest &&
        !dialoguePresenceMatchesDest &&
        !proseDetectedTransition &&
        !movementAnalysis.hasUnresolvedPlayerArrivalCue &&
        !aiConfirmedArrivalWithoutEnRouteDialogue
    );
    if (hasDepartureWithoutArrival) {
      const targetDestName =
        movementAnalysis.journeyPending?.destinationName ||
        movementAnalysis.dialogueDeparture?.destinationName ||
        proposedLabel;
      const targetDestId =
        movementAnalysis.journeyPending?.destinationId ||
        movementAnalysis.dialogueDeparture?.destinationId ||
        aiCandidate.backgroundId;
      return {
        outcome: 'in_transit_or_intention',
        destinationId: targetDestId,
        destinationName: targetDestName,
        stage: 'departure_or_movement',
        evidenceSource:
          movementAnalysis.journeyPending?.source ||
          (movementAnalysis.dialogueDeparture && movementAnalysis.narrationEvidenceExcerpt
            ? 'both'
            : movementAnalysis.dialogueDeparture
              ? 'dialogue'
              : destEvidenceSource),
        supportingEvidence:
          movementAnalysis.journeyPending?.evidenceExcerpt ||
          movementAnalysis.dialogueDeparture?.evidenceExcerpt ||
          destSupportingEvidence,
        detail: `Departure/movement toward ${targetDestName} established; holding at ${prevPhysicalName || prevLocName || prevBgId} until arrival or established presence is confirmed.`,
      };
    }

    const hasIntentionWithoutArrival = Boolean(
      (movementAnalysis.travelIntention ||
        movementAnalysis.dialogueIntention ||
        aiProposedStage === 'travel_intention') &&
        !dialogueArrivalMatchesDest &&
        !dialoguePresenceMatchesDest &&
        !proseDetectedTransition &&
        !hasNarrationArrivalCue
    );
    if (hasIntentionWithoutArrival) {
      const targetDestName =
        movementAnalysis.travelIntention?.destinationName ||
        movementAnalysis.dialogueIntention?.destinationName ||
        proposedLabel;
      const targetDestId =
        movementAnalysis.travelIntention?.destinationId ||
        movementAnalysis.dialogueIntention?.destinationId ||
        aiCandidate.backgroundId;
      return {
        outcome: 'in_transit_or_intention',
        destinationId: targetDestId,
        destinationName: targetDestName,
        stage: 'travel_intention',
        evidenceSource:
          movementAnalysis.travelIntention?.source ||
          (movementAnalysis.dialogueIntention ? 'dialogue' : destEvidenceSource),
        supportingEvidence:
          movementAnalysis.travelIntention?.evidenceExcerpt ||
          movementAnalysis.dialogueIntention?.evidenceExcerpt ||
          destSupportingEvidence,
        detail: `Travel intention toward ${targetDestName} recorded; holding at ${prevPhysicalName || prevLocName || prevBgId} until arrival is established.`,
      };
    }

    // 4. Objective book existence & hierarchy structural check (before accepting any arrival!)
    if (!objVal.destinationExistsInBook || !objVal.hierarchyConsistent) {
      return {
        outcome: 'objective_error',
        candidate: aiCandidate,
        objVal,
        evidenceSource: destEvidenceSource,
        supportingEvidence: destSupportingEvidence,
      };
    }

    // 5. Explicit uncertainty from AI (confidence === 'low' or stage === 'uncertain')
    if (
      rawSceneUpdate?.confidence === 'low' ||
      aiProposedStage === 'uncertain' ||
      rawSceneUpdate?.reason === 'uncertain'
    ) {
      return {
        outcome: 'uncertain_confirm',
        candidate: aiCandidate,
        evidenceSource: destEvidenceSource,
        supportingEvidence: destSupportingEvidence,
        detail: `AI proposed ${proposedLabel} with uncertain arrival evidence; awaiting user confirmation before changing location.`,
        objVal,
      };
    }

    // 6. Confirmed Arrival or Established Presence (across narration, dialogue, or combined context!)
    //    Dialogue is treated as FIRST-CLASS evidence alongside narration.
    if (dialogueArrivalMatchesDest) {
      const evSource: LocationEvidenceSource = hasNarrationArrivalCue || destClauses.mentionedInActiveProse
        ? 'both'
        : 'dialogue';
      return {
        outcome: 'accept',
        candidate: aiCandidate,
        stage: 'arrival',
        evidenceSource: evSource,
        supportingEvidence: movementAnalysis.dialogueArrival?.evidenceExcerpt || destSupportingEvidence,
        validationRule:
          evSource === 'both'
            ? 'corroborated_combined_context_arrival'
            : 'corroborated_dialogue_arrival',
        detail: `Accepted arrival at ${proposedLabel} established through ${evSource === 'both' ? 'narration and dialogue' : 'dialogue'}${effectiveManualOverride ? ' (released prior manual override)' : ''}.`,
        objVal,
      };
    }

    if (dialoguePresenceMatchesDest) {
      const evSource: LocationEvidenceSource = hasNarrationArrivalCue || destClauses.mentionedInActiveProse
        ? 'both'
        : 'dialogue';
      return {
        outcome: 'accept',
        candidate: aiCandidate,
        stage: 'established_presence',
        evidenceSource: evSource,
        supportingEvidence: movementAnalysis.dialoguePresence?.evidenceExcerpt || destSupportingEvidence,
        validationRule:
          evSource === 'both'
            ? 'corroborated_combined_context_presence'
            : 'corroborated_dialogue_established_presence',
        detail: `Accepted established presence at ${proposedLabel} supported by ${evSource === 'both' ? 'narration and dialogue' : 'dialogue'}${effectiveManualOverride ? ' (released prior manual override)' : ''}.`,
        objVal,
      };
    }

    const hasGroundedAiEvidence = isEvidenceGroundedInTurn(rawSceneUpdate?.supportingEvidence);
    const hasPlayerMovementNotBlockedByNpc = Boolean(
      movementAnalysis.hasExplicitPlayerMovement || !movementAnalysis.hasOtherCharacterRoomMovement
    );
    const playerCompletedPhysicalArrivalCue = Boolean(
      movementAnalysis.hasExplicitPlayerMovement &&
        (movementAnalysis.hasUnresolvedPlayerArrivalCue ||
          (movementAnalysis.hasPlayerDepartureFromOrigin && hasNarrationArrivalCue))
    );

    if (
      hasPlayerMovementNotBlockedByNpc &&
      ((hasNarrationArrivalCue &&
        (destClauses.mentionedInActiveProse ||
          destClauses.mentionedInActiveDialogue ||
          directionTargetsDest ||
          pendingMatchesDest)) ||
        (playerCompletedPhysicalArrivalCue &&
          (destClauses.mentionedInActiveProse ||
            destClauses.mentionedInActiveDialogue ||
            directionTargetsDest ||
            pendingMatchesDest ||
            hasGroundedAiEvidence ||
            aiProposedStage === 'arrival' ||
            aiProposedStage === 'established_presence' ||
            rawSceneUpdate?.reason === 'physical_arrival')))
    ) {
      const evSource: LocationEvidenceSource = destClauses.mentionedInActiveDialogue
        ? 'both'
        : destClauses.mentionedInActiveProse || movementAnalysis.hasExplicitPlayerMovement
          ? 'narration'
          : 'context';
      return {
        outcome: 'accept',
        candidate: aiCandidate,
        stage: aiProposedStage === 'established_presence' ? 'established_presence' : 'arrival',
        evidenceSource: evSource,
        supportingEvidence:
          destClauses.matchedActiveNarrationClause ||
          movementAnalysis.playerMovementExcerpt ||
          destSupportingEvidence,
        validationRule:
          evSource === 'both'
            ? 'corroborated_combined_context_arrival'
            : 'corroborated_narration_arrival',
        detail: `Accepted validated physical arrival at ${proposedLabel}${effectiveManualOverride ? ' (released prior manual override)' : ''}.`,
        objVal,
      };
    }

    // 7. Other character entering/leaving room while player stayed put
    //    CRITICAL: ONLY classify as semantic_other_character_movement_only when NO explicit
    //    player physical movement occurred in the turn. Another character moving in the same
    //    paragraph or being present at the destination never invalidates explicit player movement.
    if (
      movementAnalysis.hasOtherCharacterRoomMovement &&
      !movementAnalysis.hasExplicitPlayerMovement
    ) {
      return {
        outcome: 'semantic_reject',
        reason: 'within_same_location',
        stage: 'same_location',
        evidenceSource: destEvidenceSource,
        supportingEvidence:
          movementAnalysis.otherCharacterMovementExcerpt || destSupportingEvidence,
        validationRule: 'semantic_other_character_movement_only',
        detail: `Rejected AI proposal for ${proposedLabel}: another character entering or leaving does not change the player's physical location.`,
      };
    }

    // 8. Grounded high-confidence AI semantic interpretation for arrival / established presence
    //    (e.g., environmental/dialogue context clues without a literal regex arrival phrase)
    const combinedTurnText = `${allTurnProseText} ${allTurnDialogueText}`.trim();
    const isCasualMentionText = Boolean(
      combinedTurnText &&
        casualMentionOnlyRe.test(combinedTurnText) &&
        !pendingMatchesDest &&
        !directionTargetsDest
    );

    if (
      (aiProposedStage === 'arrival' || aiProposedStage === 'established_presence') &&
      rawSceneUpdate?.confidence === 'high' &&
      hasGroundedAiEvidence &&
      !isCasualMentionText &&
      !effectiveManualOverride
    ) {
      return {
        outcome: 'accept',
        candidate: aiCandidate,
        stage: aiProposedStage,
        evidenceSource: rawSceneUpdate?.evidenceSource || destEvidenceSource,
        supportingEvidence: rawSceneUpdate?.supportingEvidence || destSupportingEvidence,
        validationRule: 'corroborated_ai_contextual_interpretation',
        detail: `Accepted ${aiProposedStage === 'established_presence' ? 'established presence' : 'arrival'} at ${proposedLabel} based on grounded story context.`,
        objVal,
      };
    }

    // 9. Pure casual mention / discussion without travel, arrival, or presence
    if (
      (destClauses.mentionedInActiveDialogue || destClauses.mentionedInActiveProse) &&
      !hasNarrationArrivalCue &&
      !pendingMatchesDest &&
      !directionTargetsDest
    ) {
      if (isCasualMentionText || !hasGroundedAiEvidence || effectiveManualOverride) {
        return {
          outcome: 'semantic_reject',
          reason: 'dialogue_mention',
          stage: 'location_mention',
          evidenceSource: destEvidenceSource,
          supportingEvidence:
            destClauses.matchedActiveDialogueClause ||
            destClauses.matchedActiveNarrationClause ||
            destSupportingEvidence,
          validationRule: 'semantic_mention_without_travel',
          detail: `Rejected AI proposal for ${proposedLabel}: destination was only mentioned or discussed without travel, arrival, or established presence.`,
        };
      }
      // Ambiguous grounded reference -> ask user to confirm rather than silently dropping!
      return {
        outcome: 'uncertain_confirm',
        candidate: aiCandidate,
        evidenceSource: destEvidenceSource,
        supportingEvidence: rawSceneUpdate?.supportingEvidence || destSupportingEvidence,
        detail: `Arrival at ${proposedLabel} could not be confirmed decisively from the current beat; confirm to switch location or keep ${prevPhysicalName || prevLocName}.`,
        objVal,
      };
    }

    // 10. Active pending journey or player action targeting this destination, but beat didn't clearly confirm arrival
    if (pendingMatchesDest || directionTargetsDest) {
      if (effectiveManualOverride) {
        return {
          outcome: 'semantic_reject',
          reason: 'manual_override',
          stage: 'uncertain',
          evidenceSource: destEvidenceSource,
          supportingEvidence: destSupportingEvidence,
          validationRule: 'manual_override_requires_confirmed_arrival',
          detail: `Held manual location override (${prevPhysicalName || prevLocName}) because arrival at ${proposedLabel} was not clearly established.`,
        };
      }
      return {
        outcome: 'uncertain_confirm',
        candidate: aiCandidate,
        evidenceSource: destEvidenceSource === 'none' ? 'context' : destEvidenceSource,
        supportingEvidence: destSupportingEvidence,
        detail: `Story context points toward ${proposedLabel}, but arrival is not explicitly confirmed yet; confirm to switch location or remain at ${prevPhysicalName || prevLocName}.`,
        objVal,
      };
    }

    // 11. Recall/planned cues elsewhere ONLY when no present-time player movement occurred
    //     and the recall/hypothetical reference actually concerns a location or movement.
    if (
      !movementAnalysis.hasExplicitPlayerMovement &&
      (movementAnalysis.hasRecallLocationOrMovement ||
        (movementAnalysis.hasRecallMention &&
          !destClauses.mentionedInActiveProse &&
          !destClauses.mentionedInActiveDialogue))
    ) {
      return {
        outcome: 'semantic_reject',
        reason: 'memory_recall',
        stage: 'memory_or_hypothetical',
        evidenceSource: destEvidenceSource,
        supportingEvidence: destSupportingEvidence,
        validationRule: 'semantic_memory_or_recall_only',
        detail: `Rejected AI proposal for ${proposedLabel}: historical memory or recall reference does not change current location.`,
      };
    }
    if (
      !movementAnalysis.hasExplicitPlayerMovement &&
      (movementAnalysis.hasHypotheticalLocationOrMovement || movementAnalysis.hasPlannedOrHypothetical)
    ) {
      return {
        outcome: 'semantic_reject',
        reason: 'dialogue_mention',
        stage: 'memory_or_hypothetical',
        evidenceSource: destEvidenceSource,
        supportingEvidence: destSupportingEvidence,
        validationRule: 'semantic_hypothetical_or_planned_only',
        detail: `Rejected AI proposal for ${proposedLabel}: hypothetical or planned visit does not change current location.`,
      };
    }

    // 12. Zero supporting evidence anywhere in turn or context
    return {
      outcome: 'semantic_reject',
      reason: effectiveManualOverride ? 'manual_override' : 'scene_continuity',
      stage: 'same_location',
      evidenceSource: 'none',
      supportingEvidence: undefined,
      validationRule: effectiveManualOverride
        ? 'manual_override_no_supporting_evidence'
        : 'semantic_no_supporting_evidence',
      detail: effectiveManualOverride
        ? `Rejected AI proposal for ${proposedLabel}: manual location override (${prevPhysicalName || prevLocName || prevBgId}) remains active with no supporting transition evidence.`
        : `Rejected AI proposal for ${proposedLabel}: neither narration, dialogue, nor prior travel context provided supporting evidence for moving there.`,
    };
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
    effectiveTransitionStage = didTransition ? 'arrival' : 'same_location';
    effectiveEvidenceSource = 'context';
    effectiveValidationRule = 'player_explicit_travel_target';
    destinationExistsInBook = true;
    hierarchyConsistent = true;
    if (didTransition) {
      detectedDestinationId = resolvedBgId;
      detectedDestinationName = resolvedPhysicalName;
      detectedDestinationDescription = resolvedDesc;
    }
    nextManualOverride = false;
    nextPendingJourney = null;
    nextPendingConfirmation = null;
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
    effectiveTransitionStage = 'same_location';
    effectiveValidationRule = 'scene_initialization';
    destinationExistsInBook = true;
    hierarchyConsistent = true;
    nextSource = 'initialization';
    decisionAccepted = true;
    decisionReason = `Initialized authoritative location to ${resolvedPhysicalName || resolvedName || resolvedBgId}.`;
  } else {
    // Authoritative current location exists (`hasValidPrev === true`).
    // Evaluate transition using holistic semantic context (narration + dialogue + prior journey)
    // paired with objective structural validation (book existence, valid ID, hierarchy consistency).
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

    const aiSuDest =
      aiExplicitTransition || aiProposedTransition
        ? resolveLocationCandidate({
            idCandidate:
              rawSceneUpdate?.locationId ||
              lastSegmentTransition?.locationId ||
              (rawBgId && !arePhysicalLocationsEquivalent(rawBgId, prevBgId, backgrounds)
                ? rawBgId
                : undefined),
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

    const holdCurrentLocation = () => {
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
    };

    const applyObjectiveStructuralRejection = (
      cand: ReturnType<typeof resolveLocationCandidate>,
      objVal: ObjectiveDestinationValidationResult,
      evSource: LocationEvidenceSource,
      suppEv?: string
    ) => {
      holdCurrentLocation();
      const targetName = cand.physicalLocationName || cand.locationName || cand.backgroundId;
      const isMissingInBook = !objVal.destinationExistsInBook;
      transitionReason = isMissingInBook ? 'unmatched_destination' : 'scene_continuity';
      detectionStatus = isMissingInBook ? 'unmatched_destination' : 'no_change';
      detectedDestinationId = cand.backgroundId;
      detectedDestinationName = targetName;
      detectedDestinationDescription = cand.locationDescription;
      backgroundMatched = isMissingInBook ? false : Boolean(prevMatchedBg);
      decisionAccepted = false;
      nextPendingJourney = null;
      nextPendingConfirmation = null;
      destinationExistsInBook = objVal.destinationExistsInBook;
      hierarchyConsistent = objVal.hierarchyConsistent;
      effectiveValidationRule = objVal.failureRule || 'objective_structural_validation_failed';
      effectiveRejectionCategory = 'objective_structural_error';
      effectiveEvidenceSource = evSource;
      if (suppEv) effectiveSupportingEvidence = suppEv;
      effectiveAiInterpretation = formatDefaultAiInterpretation(targetName);
      if (isMissingInBook) {
        nextUnmatchedDestination = {
          locationId: cand.backgroundId,
          locationName: targetName,
          ...(cand.locationDescription ? { locationDescription: cand.locationDescription } : {}),
          detectedAt: now,
          reason:
            objVal.failureDetail ||
            `Proposed destination "${targetName}" does not exist in this book's registered locations. Current scene preserved.`,
        };
      }
      decisionReason =
        objVal.failureDetail ||
        `Rejected AI proposal for "${targetName}": objective structural validation failed. Preserved "${prevPhysicalName || prevLocName}".`;
    };

    const applyValidatedTransition = (
      cand: ReturnType<typeof resolveLocationCandidate>,
      meta: {
        stage: 'arrival' | 'established_presence';
        evidenceSource: LocationEvidenceSource;
        supportingEvidence?: string;
        validationRule: string;
        detail: string;
      }
    ) => {
      resolvedBgId = cand.backgroundId;
      resolvedName = cand.locationName;
      resolvedPhysicalName = cand.physicalLocationName;
      resolvedPhysicalKey = cand.physicalLocationKey;
      resolvedVisualVariant = cand.visualVariant || '';
      resolvedCategory = cand.category;
      resolvedDesc = cand.locationDescription || rawLocDesc;
      resolvedSceneId = cand.sceneId;
      didTransition = true;
      transitionReason = 'physical_arrival';
      detectionStatus = 'transition_detected';
      detectedDestinationId = resolvedBgId;
      detectedDestinationName = resolvedPhysicalName;
      detectedDestinationDescription = resolvedDesc;
      backgroundMatched = Boolean(cand.matchedBackground);
      nextManualOverride = false;
      nextPendingJourney = null;
      nextPendingConfirmation = null;
      nextUnmatchedDestination = null;
      nextSource = 'automatic_transition';
      decisionAccepted = true;
      effectiveTransitionStage = meta.stage;
      effectiveEvidenceSource = meta.evidenceSource;
      if (meta.supportingEvidence) effectiveSupportingEvidence = meta.supportingEvidence;
      effectiveValidationRule = meta.validationRule;
      effectiveAiInterpretation = formatDefaultAiInterpretation(resolvedPhysicalName);
      destinationExistsInBook = true;
      hierarchyConsistent = true;
      decisionReason = meta.detail;
    };

    // Case 1: Explicit arrival detected directly across narration or dialogue (`proseDetectedTransition`).
    // If prose only extracted an unregistered generic terrain word (e.g. "shingle") while the AI
    // explicitly proposed a valid registered book location (e.g. "The Black Lake Shore"), defer
    // to Case 2 so the AI's registered book destination is evaluated with full player-movement corroboration.
    const proseResolvedEarly = proseDetectedTransition
      ? resolveLocationCandidate({
          idCandidate: proseDetectedTransition.backgroundId,
          nameCandidate: proseDetectedTransition.locationName,
          descriptionCandidate: proseDetectedTransition.locationDescription || rawLocDesc,
          backgrounds,
          savedScenes,
          activeBook,
          timeOfDay: effectiveTimeOfDay,
          narrativeText: allTurnProseText,
          preferContextualVariant: true,
        })
      : null;
    const deferGenericProseToRegisteredAiProposal = Boolean(
      proseResolvedEarly &&
        !proseResolvedEarly.matchedBackground &&
        !proseResolvedEarly.sceneId &&
        !blockedByReason &&
        aiSuDest &&
        (aiExplicitTransition || aiProposedTransition) &&
        !arePhysicalLocationsEquivalent(
          prevPhysicalName || prevBgId,
          aiSuDest.physicalLocationName || aiSuDest.backgroundId,
          backgrounds
        ) &&
        validateObjectiveDestinationInBook({
          candidate: aiSuDest,
          rawProposedId: rawSceneUpdate?.locationId || lastSegmentTransition?.locationId || rawBgId,
          rawProposedName: rawSceneUpdate?.location || lastSegmentTransition?.location || rawLocName,
          backgrounds,
          savedScenes,
          mapLocations,
          activeBook,
        }).destinationExistsInBook
    );

    if (proseDetectedTransition && proseResolvedEarly && !deferGenericProseToRegisteredAiProposal) {
      const proseResolved = proseResolvedEarly;
      const aiMatchesProse =
        aiSuDest &&
        !isGenericLocationPlaceholder(aiSuDest.backgroundId) &&
        !arePhysicalLocationsEquivalent(
          prevPhysicalName || prevBgId,
          aiSuDest.physicalLocationName || aiSuDest.backgroundId,
          backgrounds
        ) &&
        (arePhysicalLocationsEquivalent(
          aiSuDest.physicalLocationName,
          proseResolved.physicalLocationName,
          backgrounds
        ) ||
          areLocationsEquivalent(aiSuDest.backgroundId, proseResolved.backgroundId));
      const arrivalCand = aiMatchesProse && aiSuDest ? aiSuDest : proseResolved;
      const isDifferentPhysical = !arePhysicalLocationsEquivalent(
        prevPhysicalName || prevBgId,
        arrivalCand.physicalLocationName || arrivalCand.backgroundId,
        backgrounds
      );

      if (!isDifferentPhysical) {
        holdCurrentLocation();
        transitionReason = 'scene_continuity';
        detectionStatus = 'no_change';
        effectiveTransitionStage = 'same_location';
        effectiveValidationRule = 'already_at_destination';
        destinationExistsInBook = true;
        hierarchyConsistent = true;
        decisionAccepted = true;
        decisionReason = `Maintained authoritative location ${prevPhysicalName || prevLocName || prevBgId}.`;
      } else {
        const objVal = validateObjectiveDestinationInBook({
          candidate: arrivalCand,
          rawProposedId: aiMatchesProse ? rawSceneUpdate?.locationId : proseDetectedTransition.backgroundId,
          rawProposedName: aiMatchesProse ? rawSceneUpdate?.location : proseDetectedTransition.locationName,
          backgrounds,
          savedScenes,
          mapLocations,
          activeBook,
        });
        if (!objVal.validId || !objVal.destinationExistsInBook || !objVal.hierarchyConsistent) {
          applyObjectiveStructuralRejection(
            arrivalCand,
            objVal,
            proseDetectedTransition.source || 'narration',
            proseDetectedTransition.evidenceExcerpt
          );
        } else {
          const evSource: LocationEvidenceSource = proseDetectedTransition.source || 'narration';
          applyValidatedTransition(arrivalCand, {
            stage: 'arrival',
            evidenceSource: evSource,
            supportingEvidence: proseDetectedTransition.evidenceExcerpt,
            validationRule:
              evSource === 'dialogue'
                ? 'corroborated_dialogue_arrival'
                : evSource === 'both'
                  ? 'corroborated_combined_context_arrival'
                  : 'corroborated_narration_arrival',
            detail: `Accepted validated physical arrival at ${arrivalCand.physicalLocationName}${arrivalCand.visualVariant ? ` (${arrivalCand.visualVariant} variant)` : ''} supported by ${evSource === 'both' ? 'narration and dialogue' : evSource}${effectiveManualOverride ? ' (released prior manual override)' : ''}.`,
          });
        }
      }
    } else if (syntheticNoTextPhysicalArrival && rawSceneUpdate) {
      // Synthetic unit-test / metadata-only transition without prose text
      const preferTopBg =
        rawBgId &&
        !isGenericLocationPlaceholder(rawBgId) &&
        !arePhysicalLocationsEquivalent(rawBgId, prevBgId, backgrounds);
      const synthCand = resolveLocationCandidate({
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
      const isDifferentPhysical = !arePhysicalLocationsEquivalent(
        prevPhysicalName || prevBgId,
        synthCand.physicalLocationName || synthCand.backgroundId,
        backgrounds
      );
      if (isDifferentPhysical) {
        applyValidatedTransition(synthCand, {
          stage: 'arrival',
          evidenceSource: 'context',
          supportingEvidence: rawSceneUpdate.supportingEvidence,
          validationRule: 'synthetic_metadata_arrival',
          detail: `Accepted physical arrival at ${synthCand.physicalLocationName}${synthCand.visualVariant ? ` (${synthCand.visualVariant} variant)` : ''}.`,
        });
      } else {
        holdCurrentLocation();
        transitionReason = 'scene_continuity';
        detectionStatus = 'no_change';
        decisionAccepted = true;
        decisionReason = `Maintained authoritative location ${prevPhysicalName || prevLocName || prevBgId}.`;
      }
    } else if (
      !blockedByReason &&
      aiSuDest &&
      (aiExplicitTransition || aiProposedTransition)
    ) {
      // Case 2: Evaluate AI's proposed transition holistically (narration + dialogue + context + objective rules)
      const proposedLabel = aiSuDest.physicalLocationName || aiSuDest.locationName || aiProposedName || 'new location';
      effectiveAiInterpretation = formatDefaultAiInterpretation(proposedLabel);

      const evalResult = evaluateAiTransitionProposal(aiSuDest);

      if (evalResult.outcome === 'accept') {
        applyValidatedTransition(evalResult.candidate, {
          stage: evalResult.stage,
          evidenceSource: evalResult.evidenceSource,
          supportingEvidence: evalResult.supportingEvidence,
          validationRule: evalResult.validationRule,
          detail: evalResult.detail,
        });
      } else if (evalResult.outcome === 'objective_error') {
        applyObjectiveStructuralRejection(
          evalResult.candidate,
          evalResult.objVal,
          evalResult.evidenceSource,
          evalResult.supportingEvidence
        );
      } else if (evalResult.outcome === 'in_transit_or_intention') {
        holdCurrentLocation();
        nextPendingJourney = {
          destinationId: evalResult.destinationId,
          destinationName: evalResult.destinationName,
          startedAt: now,
        };
        nextPendingConfirmation = null;
        transitionReason = 'in_transit';
        detectionStatus = 'uncertain';
        detectedDestinationId = evalResult.destinationId;
        detectedDestinationName = evalResult.destinationName;
        effectiveTransitionStage = evalResult.stage;
        effectiveEvidenceSource = evalResult.evidenceSource;
        if (evalResult.supportingEvidence) {
          effectiveSupportingEvidence = evalResult.supportingEvidence;
        }
        effectiveValidationRule = 'semantic_in_transit_or_travel_intention';
        effectiveRejectionCategory = 'semantic_non_transition';
        destinationExistsInBook = true;
        hierarchyConsistent = true;
        decisionAccepted = !aiProposedTransition;
        decisionReason = evalResult.detail;
      } else if (evalResult.outcome === 'uncertain_confirm') {
        holdCurrentLocation();
        const targetName =
          evalResult.candidate.physicalLocationName || evalResult.candidate.locationName;
        transitionReason = 'uncertain';
        detectionStatus = 'uncertain';
        detectedDestinationId = evalResult.candidate.backgroundId;
        detectedDestinationName = targetName;
        detectedDestinationDescription = evalResult.candidate.locationDescription;
        effectiveTransitionStage = 'uncertain';
        effectiveEvidenceSource = evalResult.evidenceSource;
        if (evalResult.supportingEvidence) {
          effectiveSupportingEvidence = evalResult.supportingEvidence;
        }
        effectiveValidationRule = 'uncertainty_confirmation_requested';
        effectiveRejectionCategory = 'uncertainty_requires_confirmation';
        requiresUserConfirmation = true;
        destinationExistsInBook = evalResult.objVal.destinationExistsInBook;
        hierarchyConsistent = evalResult.objVal.hierarchyConsistent;
        nextPendingConfirmation = {
          locationId: evalResult.candidate.backgroundId,
          locationName: targetName,
          backgroundId: evalResult.candidate.backgroundId,
          ...(evalResult.candidate.locationDescription
            ? { locationDescription: evalResult.candidate.locationDescription }
            : {}),
          ...(evalResult.candidate.sceneId ? { sceneId: evalResult.candidate.sceneId } : {}),
          ...(effectiveAiInterpretation
            ? { interpretation: effectiveAiInterpretation, aiInterpretation: effectiveAiInterpretation }
            : {}),
          ...(evalResult.supportingEvidence ? { supportingEvidence: evalResult.supportingEvidence } : {}),
          evidenceSource: evalResult.evidenceSource,
          validationRule: 'uncertainty_confirmation_requested',
          detectedAt: now,
          reason: evalResult.detail,
        };
        decisionAccepted = false;
        decisionReason = evalResult.detail;
      } else if (evalResult.outcome === 'semantic_reject') {
        holdCurrentLocation();
        transitionReason = evalResult.reason;
        detectionStatus = 'no_change';
        effectiveTransitionStage = evalResult.stage;
        effectiveEvidenceSource = evalResult.evidenceSource;
        if (evalResult.supportingEvidence) {
          effectiveSupportingEvidence = evalResult.supportingEvidence;
        }
        effectiveValidationRule = evalResult.validationRule;
        effectiveRejectionCategory = 'semantic_non_transition';
        decisionAccepted = false;
        decisionReason = evalResult.detail;
      } else {
        // same_location
        holdCurrentLocation();
        transitionReason = 'scene_continuity';
        detectionStatus = 'no_change';
        effectiveTransitionStage = 'same_location';
        effectiveValidationRule = 'already_at_destination';
        destinationExistsInBook = true;
        hierarchyConsistent = true;
        decisionAccepted = true;
        decisionReason = `Maintained authoritative location ${prevPhysicalName || prevLocName || prevBgId}.`;
      }
    } else {
      // Case 3: No AI transition proposal (or AI explicitly marked a non-physical reason like
      // in_transit / dialogue_mention / memory_recall / within_same_location / uncertain)
      holdCurrentLocation();

      if (movementAnalysis.journeyPending) {
        nextPendingJourney = {
          destinationId: movementAnalysis.journeyPending.destinationId,
          destinationName: movementAnalysis.journeyPending.destinationName,
          startedAt: now,
        };
      } else if (movementAnalysis.travelIntention?.destinationName) {
        nextPendingJourney = {
          destinationId:
            movementAnalysis.travelIntention.destinationId ||
            normalizeAssetSlug(movementAnalysis.travelIntention.destinationName),
          destinationName: movementAnalysis.travelIntention.destinationName,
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
        effectiveTransitionStage =
          aiProposedStage ||
          (rawSceneUpdate.reason === 'in_transit'
            ? movementAnalysis.travelIntention && !movementAnalysis.journeyPending
              ? 'travel_intention'
              : 'departure_or_movement'
            : 'uncertain');
        effectiveValidationRule =
          rawSceneUpdate.reason === 'uncertain'
            ? 'uncertainty_confirmation_requested'
            : 'semantic_in_transit_or_travel_intention';
        effectiveAiInterpretation = formatDefaultAiInterpretation(
          detectedDestinationName || prevPhysicalName || prevLocName
        );
        if (
          rawSceneUpdate.reason === 'uncertain' &&
          aiProposedName &&
          aiProposedId &&
          !arePhysicalLocationsEquivalent(prevPhysicalName || prevBgId, aiProposedName, backgrounds)
        ) {
          const uncCand = resolveLocationCandidate({
            idCandidate: aiProposedId,
            nameCandidate: aiProposedName,
            backgrounds,
            savedScenes,
            activeBook,
          });
          const objVal = validateObjectiveDestinationInBook({
            candidate: uncCand,
            rawProposedId: aiProposedId,
            rawProposedName: aiProposedName,
            backgrounds,
            savedScenes,
            mapLocations,
            activeBook,
          });
          if (objVal.validId && objVal.destinationExistsInBook && objVal.hierarchyConsistent) {
            requiresUserConfirmation = true;
            effectiveRejectionCategory = 'uncertainty_requires_confirmation';
            destinationExistsInBook = true;
            hierarchyConsistent = true;
            nextPendingConfirmation = {
              locationId: uncCand.backgroundId,
              locationName: uncCand.physicalLocationName || uncCand.locationName,
              backgroundId: uncCand.backgroundId,
              ...(uncCand.locationDescription ? { locationDescription: uncCand.locationDescription } : {}),
              ...(uncCand.sceneId ? { sceneId: uncCand.sceneId } : {}),
              ...(effectiveAiInterpretation
                ? { interpretation: effectiveAiInterpretation, aiInterpretation: effectiveAiInterpretation }
                : {}),
              ...(effectiveSupportingEvidence ? { supportingEvidence: effectiveSupportingEvidence } : {}),
              evidenceSource: effectiveEvidenceSource || 'context',
              validationRule: 'uncertainty_confirmation_requested',
              detectedAt: now,
              reason: `AI marked transition to ${uncCand.physicalLocationName || uncCand.locationName} as uncertain; confirm to switch location.`,
            };
          }
        }
        decisionAccepted = !aiProposedTransition;
        decisionReason = nextPendingConfirmation
          ? `Location transition to ${nextPendingConfirmation.locationName} is uncertain; awaiting user confirmation while keeping ${prevPhysicalName || prevLocName}.`
          : nextPendingJourney
            ? `Travel in progress toward ${nextPendingJourney.destinationName}; keeping current location ${prevPhysicalName || prevLocName} until arrival.`
            : `Location transition uncertain; preserved current location ${prevPhysicalName || prevLocName}.`;
      } else if (movementAnalysis.journeyPending) {
        transitionReason = 'in_transit';
        detectionStatus = 'uncertain';
        detectedDestinationName = movementAnalysis.journeyPending.destinationName;
        detectedDestinationId = movementAnalysis.journeyPending.destinationId;
        effectiveTransitionStage = 'departure_or_movement';
        effectiveEvidenceSource = movementAnalysis.journeyPending.source;
        effectiveSupportingEvidence = movementAnalysis.journeyPending.evidenceExcerpt;
        effectiveValidationRule = 'semantic_in_transit_or_travel_intention';
        effectiveRejectionCategory = aiProposedTransition ? 'semantic_non_transition' : undefined;
        decisionAccepted = !aiProposedTransition;
        decisionReason = `Journey started toward ${movementAnalysis.journeyPending.destinationName}; holding at ${prevPhysicalName || prevLocName || prevBgId} until physical arrival is established.`;
      } else if (movementAnalysis.travelIntention?.destinationName) {
        transitionReason = 'in_transit';
        detectionStatus = 'uncertain';
        detectedDestinationName = movementAnalysis.travelIntention.destinationName;
        detectedDestinationId =
          movementAnalysis.travelIntention.destinationId ||
          normalizeAssetSlug(movementAnalysis.travelIntention.destinationName);
        effectiveTransitionStage = 'travel_intention';
        effectiveEvidenceSource = movementAnalysis.travelIntention.source;
        effectiveSupportingEvidence = movementAnalysis.travelIntention.evidenceExcerpt;
        effectiveValidationRule = 'semantic_in_transit_or_travel_intention';
        effectiveRejectionCategory = aiProposedTransition ? 'semantic_non_transition' : undefined;
        decisionAccepted = !aiProposedTransition;
        decisionReason = `Travel intention expressed toward ${movementAnalysis.travelIntention.destinationName}; holding at ${prevPhysicalName || prevLocName || prevBgId} until arrival is established.`;
      } else if (blockedByReason) {
        transitionReason = rawSceneUpdate!.reason!;
        detectionStatus = 'no_change';
        effectiveTransitionStage =
          aiProposedStage ||
          (rawSceneUpdate!.reason === 'memory_recall'
            ? 'memory_or_hypothetical'
            : rawSceneUpdate!.reason === 'dialogue_mention'
              ? 'location_mention'
              : 'same_location');
        effectiveValidationRule = 'semantic_ai_declared_non_physical';
        effectiveRejectionCategory = aiProposedTransition ? 'semantic_non_transition' : undefined;
        effectiveAiInterpretation = formatDefaultAiInterpretation(
          aiProposedName || aiProposedId || prevPhysicalName || prevLocName
        );
        decisionAccepted = !aiProposedTransition;
        decisionReason = aiProposedTransition
          ? `Rejected AI proposal for ${aiProposedName || aiProposedId}: AI classified it as non-physical (${rawSceneUpdate!.reason}).`
          : `Maintained ${prevPhysicalName || prevLocName || prevBgId} (${rawSceneUpdate!.reason}).`;
      } else {
        transitionReason = effectiveManualOverride ? 'manual_override' : 'scene_continuity';
        detectionStatus = 'no_change';
        effectiveTransitionStage = 'same_location';
        effectiveValidationRule = effectiveManualOverride
          ? 'manual_override_maintained'
          : 'scene_continuity';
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
    ...(effectiveAiInterpretation ? { aiInterpretation: effectiveAiInterpretation } : {}),
    ...(effectiveTransitionStage ? { transitionStage: effectiveTransitionStage } : {}),
    ...(effectiveEvidenceSource ? { evidenceSource: effectiveEvidenceSource } : {}),
    ...(effectiveSupportingEvidence ? { supportingEvidence: effectiveSupportingEvidence } : {}),
    ...(effectiveValidationRule ? { validationRule: effectiveValidationRule } : {}),
    ...(effectiveRejectionCategory ? { rejectionCategory: effectiveRejectionCategory } : {}),
    ...(requiresUserConfirmation ? { requiresUserConfirmation: true } : {}),
    ...(destinationExistsInBook !== undefined ? { destinationExistsInBook } : {}),
    ...(hierarchyConsistent !== undefined ? { hierarchyConsistent } : {}),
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
    unmatchedDestination: (detectionStatus as LocationDetectionStatus) === 'unmatched_destination',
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
    pendingConfirmation: nextPendingConfirmation,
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
    ...(effectiveTransitionStage ? { transitionStage: effectiveTransitionStage } : {}),
    ...(effectiveEvidenceSource ? { evidenceSource: effectiveEvidenceSource } : {}),
    ...(effectiveSupportingEvidence ? { supportingEvidence: effectiveSupportingEvidence } : {}),
    ...(effectiveAiInterpretation ? { interpretation: effectiveAiInterpretation } : {}),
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
        const segDial = (seg.text || '').trim();
        const allowProseCheck = didTransition || (!hasValidPrev && idx > 0);
        const segProseArrival =
          allowProseCheck && (segNar || segDial)
            ? detectPhysicalLocationTransitionInProse({
                proseText: segNar,
                dialogueText: segDial,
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
