import {
  BackgroundAsset,
  BookRecord,
  BookWorldMapState,
  ExplicitLocationTransitionTarget,
  ImportedStoryRecord,
  MapLocationRecord,
  SceneConfig,
} from '../types/vn';
import {
  isBackgroundAccessibleToBook,
  normalizeAssetSlug,
  prettifyAssetName,
  resolveBackgroundAsset,
} from './assetMatcher';
import { filterScenesForBook } from './scenePersistenceService';
import {
  areLocationsEquivalent,
  isGenericLocationPlaceholder,
} from './sceneTransitionService';
import { getPlayerHiddenLocationIds } from './worldMapGameplayService';

export interface LocationDestinationOption {
  key: string;
  destinationId: string;
  destinationName: string;
  aliases?: string[];
  backgroundId?: string;
  sceneId?: string;
  mapLocationId?: string;
  description?: string;
  isInitialized: boolean;
  hasSavedScene: boolean;
  savedCharacterCount: number;
  isCurrent: boolean;
  isRecent: boolean;
  lastVisitedAt?: number;
  source: 'scene' | 'background' | 'recent' | 'custom' | 'map';
  metadataLabel: string;
}

export interface BookLocationDirectory {
  currentLocation: {
    id: string;
    name: string;
    backgroundId?: string;
    sceneId?: string;
    isInitialized: boolean;
  };
  knownLocations: LocationDestinationOption[];
  recentLocations: LocationDestinationOption[];
  allDestinations: LocationDestinationOption[];
}

function buildMetadataLabel(entry: {
  hasSavedScene: boolean;
  savedCharacterCount: number;
  isInitialized: boolean;
  isRecent: boolean;
  source: 'scene' | 'background' | 'recent' | 'custom' | 'map';
}): string {
  const parts: string[] = [];
  if (entry.hasSavedScene) {
    parts.push('Saved scene');
    if (entry.savedCharacterCount > 0) {
      parts.push(
        `${entry.savedCharacterCount} character${entry.savedCharacterCount === 1 ? '' : 's'}`
      );
    }
  } else if (entry.isInitialized) {
    parts.push('Background asset');
  } else {
    parts.push('Uninitialized scene');
  }

  if (entry.isRecent) {
    parts.push('Recently visited');
  }
  return parts.join(' · ');
}

function isRealBackgroundAsset(bg: BackgroundAsset | null | undefined): boolean {
  if (!bg) return false;
  if (bg.initializationStatus === 'pending' || bg.initializationStatus === 'placeholder') {
    return false;
  }
  return Boolean(bg.blobId || bg.id);
}

/**
 * Checks whether a chosen destination resolves to the exact same physical location
 * as the player's current active location (respecting strict sub-location granularity).
 */
export function isSameDestinationAsCurrent(
  target: Pick<
    ExplicitLocationTransitionTarget,
    'destinationName' | 'destinationId' | 'backgroundId' | 'sceneId'
  >,
  current: {
    id?: string;
    name?: string;
    backgroundId?: string;
    sceneId?: string;
  }
): boolean {
  if (target.sceneId && current.sceneId && target.sceneId === current.sceneId) {
    return true;
  }

  const targetIds = [target.backgroundId, target.destinationId].filter(
    (v): v is string => Boolean(v && !isGenericLocationPlaceholder(v))
  );
  const currentIds = [current.backgroundId, current.id].filter(
    (v): v is string => Boolean(v && !isGenericLocationPlaceholder(v))
  );

  for (const tId of targetIds) {
    for (const cId of currentIds) {
      if (areLocationsEquivalent(tId, cId)) {
        return true;
      }
    }
  }

  const tName = (target.destinationName || '').trim();
  const cName = (current.name || '').trim();
  if (
    tName &&
    cName &&
    !isGenericLocationPlaceholder(tName) &&
    !isGenericLocationPlaceholder(cName) &&
    areLocationsEquivalent(tName, cName)
  ) {
    return true;
  }

  return false;
}

/**
 * Builds a book-scoped, deduplicated directory of known scenes/backgrounds,
 * recently visited locations, and current physical location status for StoryPlay.
 */
export function buildBookLocationDirectory(params: {
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  savedScenes: SceneConfig[];
  backgrounds: BackgroundAsset[];
  currentBackgroundId?: string;
  currentLocationName?: string;
  currentSceneId?: string;
  currentBackground?: BackgroundAsset | null;
  mapLocations?: MapLocationRecord[];
  worldMapState?: BookWorldMapState | null;
}): BookLocationDirectory {
  const {
    activeBook,
    activeStory,
    savedScenes,
    backgrounds,
    currentBackgroundId,
    currentLocationName,
    currentSceneId,
    currentBackground,
    mapLocations = [],
    worldMapState,
  } = params;

  const effectiveWorldMapState = worldMapState ?? activeBook?.worldMapState ?? null;
  const hiddenMapLocationIds = mapLocations.length
    ? getPlayerHiddenLocationIds(mapLocations, effectiveWorldMapState)
    : new Set<string>();
  const hiddenMapLocations = mapLocations.filter((l) => hiddenMapLocationIds.has(l.id));
  const isHiddenByWorldMap = (candidate: {
    destinationName?: string;
    backgroundId?: string;
    destinationId?: string;
  }): boolean => {
    if (hiddenMapLocations.length === 0) return false;
    return hiddenMapLocations.some((hl) => {
      if (
        candidate.backgroundId &&
        (hl.visualAssetId === candidate.backgroundId ||
          (hl.visualAssetIds || []).includes(candidate.backgroundId))
      ) {
        return true;
      }
      if (candidate.destinationName && areLocationsEquivalent(hl.name, candidate.destinationName)) {
        return true;
      }
      return false;
    });
  };

  const bookScenes = filterScenesForBook(savedScenes || [], activeBook);
  const bookBackgrounds = (backgrounds || []).filter((bg) =>
    isBackgroundAccessibleToBook(bg, activeBook)
  );

  const cleanCurBgId =
    currentBackgroundId && !isGenericLocationPlaceholder(currentBackgroundId)
      ? currentBackgroundId.trim()
      : currentBackground?.id || '';
  const cleanCurName =
    (currentLocationName && !isGenericLocationPlaceholder(currentLocationName)
      ? currentLocationName.trim()
      : '') ||
    currentBackground?.name ||
    (cleanCurBgId ? prettifyAssetName(cleanCurBgId) : 'Current Location');

  const currentLocation = {
    id: cleanCurBgId || normalizeAssetSlug(cleanCurName) || 'current_location',
    name: cleanCurName,
    ...(cleanCurBgId ? { backgroundId: cleanCurBgId } : {}),
    ...(currentSceneId && currentSceneId !== 'runtime_scene' ? { sceneId: currentSceneId } : {}),
    isInitialized: isRealBackgroundAsset(currentBackground),
  };

  interface MutableOption {
    key: string;
    destinationId: string;
    destinationName: string;
    aliases?: string[];
    backgroundId?: string;
    sceneId?: string;
    mapLocationId?: string;
    description?: string;
    isInitialized: boolean;
    hasSavedScene: boolean;
    savedCharacterCount: number;
    isCurrent: boolean;
    isRecent: boolean;
    lastVisitedAt?: number;
    source: 'scene' | 'background' | 'recent' | 'custom' | 'map';
  }

  const entries: MutableOption[] = [];

  const findMatchingEntry = (candidate: {
    backgroundId?: string;
    destinationId?: string;
    destinationName?: string;
    sceneId?: string;
  }): MutableOption | undefined => {
    return entries.find((existing) => {
      if (candidate.sceneId && existing.sceneId && candidate.sceneId === existing.sceneId) {
        return true;
      }
      const existingBg = existing.backgroundId || existing.destinationId;
      const candBg = candidate.backgroundId || candidate.destinationId;
      if (
        existingBg &&
        candBg &&
        !isGenericLocationPlaceholder(existingBg) &&
        !isGenericLocationPlaceholder(candBg) &&
        areLocationsEquivalent(existingBg, candBg)
      ) {
        return true;
      }
      if (
        existing.destinationName &&
        candidate.destinationName &&
        !isGenericLocationPlaceholder(existing.destinationName) &&
        !isGenericLocationPlaceholder(candidate.destinationName) &&
        areLocationsEquivalent(existing.destinationName, candidate.destinationName)
      ) {
        return true;
      }
      return false;
    });
  };

  // 1. Add book-scoped saved scenes
  for (const sc of bookScenes) {
    const matchedBg = resolveBackgroundAsset(sc.backgroundId, sc.name, bookBackgrounds);
    const displayName =
      (sc.name && sc.name !== 'Runtime Scene' && sc.name !== 'Current Story Scene'
        ? sc.name.trim()
        : '') ||
      matchedBg?.name ||
      (sc.backgroundId && !isGenericLocationPlaceholder(sc.backgroundId)
        ? prettifyAssetName(sc.backgroundId)
        : '');

    if (!displayName || isGenericLocationPlaceholder(displayName)) continue;

    const stableBgId =
      matchedBg?.id ||
      (sc.backgroundId && !isGenericLocationPlaceholder(sc.backgroundId)
        ? sc.backgroundId
        : normalizeAssetSlug(displayName));

    const existing = findMatchingEntry({
      backgroundId: stableBgId,
      destinationName: displayName,
      sceneId: sc.id,
    });

    if (existing) {
      if (!existing.sceneId) existing.sceneId = sc.id;
      existing.hasSavedScene = true;
      existing.savedCharacterCount = Math.max(
        existing.savedCharacterCount,
        Array.isArray(sc.characters) ? sc.characters.length : 0
      );
      if (matchedBg && isRealBackgroundAsset(matchedBg)) {
        existing.isInitialized = true;
        existing.backgroundId = matchedBg.id;
        existing.destinationId = matchedBg.id;
        if (matchedBg.aliases?.length) {
          existing.aliases = Array.from(new Set([...(existing.aliases || []), ...matchedBg.aliases]));
        }
        if (!existing.description && matchedBg.description) {
          existing.description = matchedBg.description;
        }
      }
    } else {
      entries.push({
        key: `scene_${sc.id}`,
        destinationId: stableBgId || sc.id,
        destinationName: displayName,
        ...(matchedBg?.aliases?.length ? { aliases: [...matchedBg.aliases] } : {}),
        ...(stableBgId ? { backgroundId: stableBgId } : {}),
        sceneId: sc.id,
        ...(matchedBg?.description ? { description: matchedBg.description } : {}),
        isInitialized: Boolean(matchedBg && isRealBackgroundAsset(matchedBg)),
        hasSavedScene: true,
        savedCharacterCount: Array.isArray(sc.characters) ? sc.characters.length : 0,
        isCurrent: false,
        isRecent: false,
        source: 'scene',
      });
    }
  }

  // 2. Add book-accessible backgrounds not yet covered by a saved scene
  for (const bg of bookBackgrounds) {
    if (!bg.name || isGenericLocationPlaceholder(bg.name)) continue;
    const existing = findMatchingEntry({
      backgroundId: bg.id,
      destinationId: bg.id,
      destinationName: bg.name,
    });
    if (existing) {
      existing.isInitialized = true;
      existing.backgroundId = bg.id;
      if (bg.aliases?.length) {
        existing.aliases = Array.from(new Set([...(existing.aliases || []), ...bg.aliases]));
      }
      if (!existing.description && bg.description) {
        existing.description = bg.description;
      }
    } else {
      entries.push({
        key: `bg_${bg.id}`,
        destinationId: bg.id,
        destinationName: bg.name.trim(),
        ...(bg.aliases?.length ? { aliases: [...bg.aliases] } : {}),
        backgroundId: bg.id,
        ...(bg.description ? { description: bg.description } : {}),
        isInitialized: isRealBackgroundAsset(bg),
        hasSavedScene: false,
        savedCharacterCount: 0,
        isCurrent: false,
        isRecent: false,
        source: 'background',
      });
    }
  }

  // 3. Overlay recently visited locations from activeStory memory & parsedMessages
  interface RawRecentVisit {
    name: string;
    id?: string;
    timestamp: number;
  }
  const rawRecents: RawRecentVisit[] = [];

  for (const entry of activeStory?.storyMemory?.locationHistory || []) {
    const locName = (entry.location || '').trim();
    if (!locName || isGenericLocationPlaceholder(locName)) continue;
    rawRecents.push({
      name: locName,
      ...(entry.locationId && !isGenericLocationPlaceholder(entry.locationId)
        ? { id: entry.locationId }
        : {}),
      timestamp: entry.timestamp || 0,
    });
  }

  // Fallback / enrichment from recent parsedMessages physical scene updates
  const recentMessages = (activeStory?.parsedMessages || []).slice(-40);
  for (const msg of recentMessages) {
    if (msg.role === 'user') continue;
    const msgExtra = msg as unknown as Record<string, any>;
    const su = msgExtra.sceneUpdate;
    if (
      su &&
      (su.reason === 'dialogue_mention' || su.reason === 'memory_recall')
    ) {
      continue;
    }
    const candidateName = String(su?.location || msgExtra.locationName || '').trim();
    const candidateId = String(su?.locationId || msgExtra.backgroundId || '').trim();
    const resolvedName =
      candidateName && !isGenericLocationPlaceholder(candidateName)
        ? candidateName
        : candidateId && !isGenericLocationPlaceholder(candidateId)
        ? prettifyAssetName(candidateId)
        : '';
    if (!resolvedName || isGenericLocationPlaceholder(resolvedName)) continue;

    const msgTs = typeof msg.timestamp === 'number' ? msg.timestamp : 0;
    rawRecents.push({
      name: resolvedName,
      ...(candidateId && !isGenericLocationPlaceholder(candidateId)
        ? { id: candidateId }
        : {}),
      timestamp: msgTs,
    });
  }

  // Sort newest first so first encounter holds the latest timestamp
  rawRecents.sort((a, b) => b.timestamp - a.timestamp);

  for (const visit of rawRecents) {
    const matchedBg = resolveBackgroundAsset(visit.id, visit.name, bookBackgrounds);
    const canonicalId =
      matchedBg?.id || visit.id || normalizeAssetSlug(visit.name);
    const existing = findMatchingEntry({
      backgroundId: canonicalId,
      destinationId: canonicalId,
      destinationName: matchedBg?.name || visit.name,
    });
    if (existing) {
      existing.isRecent = true;
      existing.lastVisitedAt = Math.max(existing.lastVisitedAt || 0, visit.timestamp || 0);
    } else if (canonicalId && !isGenericLocationPlaceholder(canonicalId)) {
      entries.push({
        key: `recent_${canonicalId}`,
        destinationId: canonicalId,
        destinationName: visit.name,
        backgroundId: canonicalId,
        isInitialized: false,
        hasSavedScene: false,
        savedCharacterCount: 0,
        isCurrent: false,
        isRecent: true,
        lastVisitedAt: visit.timestamp || 0,
        source: 'recent',
      });
    }
  }

  // 4. Filter out any hidden/undiscovered World Map locations (so search/Go-To-Location never leaks secrets)
  //    and attach stable mapLocationId where a visible map location matches.
  const visibleMapLocations = mapLocations.filter((l) => !hiddenMapLocationIds.has(l.id));
  const filteredEntries = entries.filter((item) => !isHiddenByWorldMap(item));

  // Finalize current-location flags & labels
  const finalized: LocationDestinationOption[] = filteredEntries.map((item) => {
    const isCurrent = isSameDestinationAsCurrent(item, currentLocation);
    const matchedMapLoc =
      visibleMapLocations.find(
        (ml) =>
          (item.backgroundId &&
            (ml.visualAssetId === item.backgroundId ||
              (ml.visualAssetIds || []).includes(item.backgroundId))) ||
          areLocationsEquivalent(ml.name, item.destinationName)
      ) || null;
    return {
      ...item,
      ...(matchedMapLoc ? { mapLocationId: matchedMapLoc.id } : {}),
      isCurrent,
      metadataLabel: buildMetadataLabel(item),
    };
  });

  const recentLocations = finalized
    .filter((item) => item.isRecent && !item.isCurrent)
    .sort((a, b) => (b.lastVisitedAt || 0) - (a.lastVisitedAt || 0));

  const knownLocations = finalized
    .filter((item) => item.hasSavedScene || item.isInitialized)
    .sort((a, b) => {
      if (a.hasSavedScene !== b.hasSavedScene) return a.hasSavedScene ? -1 : 1;
      return a.destinationName.localeCompare(b.destinationName);
    });

  return {
    currentLocation,
    knownLocations,
    recentLocations,
    allDestinations: finalized,
  };
}

export function toLocationTransitionTarget(
  option: LocationDestinationOption
): ExplicitLocationTransitionTarget {
  return {
    destinationName: option.destinationName,
    destinationId: option.destinationId,
    ...(option.backgroundId ? { backgroundId: option.backgroundId } : {}),
    ...(option.sceneId ? { sceneId: option.sceneId } : {}),
    ...(option.mapLocationId ? { mapLocationId: option.mapLocationId } : {}),
    ...(option.description ? { description: option.description } : {}),
    isInitialized: option.isInitialized,
    source: option.source,
  };
}

/**
 * Resolves a custom typed destination string against the active book's directory
 * (upgrading cleanly to an existing scene/background when equivalent, or creating
 * an uninitialized custom target).
 */
export function createCustomLocationTarget(
  rawInput: string,
  directory: BookLocationDirectory
): {
  target: ExplicitLocationTransitionTarget;
  matchedExisting?: LocationDestinationOption;
  isCurrent: boolean;
} | null {
  const cleanName = rawInput.trim().replace(/\s+/g, ' ');
  if (!cleanName || isGenericLocationPlaceholder(cleanName)) return null;

  const inputSlug = normalizeAssetSlug(cleanName);
  const matched = directory.allDestinations.find(
    (opt) =>
      areLocationsEquivalent(opt.destinationName, cleanName) ||
      (opt.aliases || []).some(
        (alias) =>
          areLocationsEquivalent(alias, cleanName) ||
          (inputSlug && areLocationsEquivalent(alias, inputSlug))
      ) ||
      (inputSlug &&
        (areLocationsEquivalent(opt.backgroundId || '', inputSlug) ||
          areLocationsEquivalent(opt.destinationId, inputSlug)))
  );

  if (matched) {
    return {
      target: toLocationTransitionTarget(matched),
      matchedExisting: matched,
      isCurrent: matched.isCurrent,
    };
  }

  const slug = inputSlug || 'custom_location';
  const target: ExplicitLocationTransitionTarget = {
    destinationName: cleanName,
    destinationId: slug,
    backgroundId: slug,
    isInitialized: false,
    source: 'custom',
  };

  return {
    target,
    isCurrent: isSameDestinationAsCurrent(target, directory.currentLocation),
  };
}

export function formatExplicitLocationTransitionAction(
  target: ExplicitLocationTransitionTarget
): string {
  return `Go to ${target.destinationName}`;
}

export function formatExplicitLocationTransitionPromptDirective(params: {
  target: ExplicitLocationTransitionTarget;
  currentLocationName?: string;
  currentBackgroundId?: string;
}): string {
  const { target, currentLocationName, currentBackgroundId } = params;
  const targetId = target.backgroundId || target.destinationId || normalizeAssetSlug(target.destinationName);
  const sceneHint = target.sceneId ? `, saved sceneId: "${target.sceneId}"` : '';
  const mapLocHint = target.mapLocationId ? `, mapLocationId: "${target.mapLocationId}"` : '';
  const descHint = target.description ? `, description: "${target.description}"` : '';
  const statusLabel = target.isInitialized
    ? 'existing initialized scene/location in this book'
    : 'new/uninitialized destination';
  const routeLine =
    target.routeSummary || (target.routeLocationNames && target.routeLocationNames.length > 1)
      ? `\nSelected World Map Route: ${target.routeSummary || target.routeLocationNames!.join(' → ')}`
      : '';
  const constraintsLine =
    target.travelConstraints && target.travelConstraints.length > 0
      ? `\nRoute Travel Notes / Constraints:\n${target.travelConstraints.map((c) => `- ${c}`).join('\n')}`
      : '';

  return `=== EXPLICIT PLAYER LOCATION TRANSITION REQUEST ===
The player explicitly selected ${target.source === 'map' ? 'World Map Travel' : '"Go to location"'} -> "${target.destinationName}" (stable locationId: "${targetId}"${mapLocHint}${sceneHint}${descHint}; ${statusLabel}).
Origin physical location: "${currentLocationName || 'Current Scene'}" (id: "${currentBackgroundId || 'none'}").${routeLine}${constraintsLine}

MANDATORY TRANSITION & CONTINUITY RULES:
1. Narrate the protagonist departing "${currentLocationName || 'the previous location'}"${routeLine ? ' along the selected route' : ''} and physically arriving at "${target.destinationName}" naturally in this beat. Respect any route travel constraints above.
2. In your JSON output, set "backgroundId": "${targetId}", "locationName": "${target.destinationName}", and "sceneUpdate": { "transition": true, "location": "${target.destinationName}", "previousLocation": "${currentLocationName || ''}", "locationId": "${targetId}", "reason": "physical_arrival" }.
3. TIME & DATE CONSERVATION: Traveling between locations does NOT automatically advance the fictional date. Keep "timeProposal.action": "none" unless the walk/journey genuinely consumes noticeable time, in which case propose ONLY realistic elapsed minutes ("advance_minutes") — NEVER invent a day skip or date change.
4. CHARACTER STAGING & NON-TELEPORTATION: Update "characters" strictly for characters physically present upon arrival at "${target.destinationName}". Do NOT teleport stationary or unrelated NPCs from "${currentLocationName || 'the previous location'}" into "${target.destinationName}" unless they are actively accompanying the protagonist or have an established narrative reason to be there.
5. Preserve all ongoing agreements, character memories, relationships, and continuity.`;
}
