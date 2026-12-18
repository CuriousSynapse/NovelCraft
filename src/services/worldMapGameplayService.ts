import type {
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookRecord,
  BookTimeEngineState,
  BookWorldMapState,
  CharacterAsset,
  CharacterMapPositionRecord,
  CharacterMapPositionSource,
  MapConnectionDirection,
  MapConnectionRecord,
  MapDiscoveryEventRecord,
  MapDiscoverySource,
  MapLocationRecord,
  MapMarkerRecord,
  PlannedEventRecord,
  StoryTurn,
  WorldMapRecord,
} from '../types/vn';
import {
  formatLocationTypeLabel,
  getDescendantLocationIds,
  getLocationAncestors,
} from './worldMapService';
import { resolveBackgroundOrganization } from './backgroundOrganizationService';
import { filterPlannedEvents } from './plannedEventsService';

function normalizeLocationComparisonKey(value: string | undefined | null): string {
  return String(value || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Stable reserved characterId representing the protagonist / player character on book maps */
export const PLAYER_MAP_CHARACTER_ID = '__player__';

export interface RouteStepDetail {
  fromLocationId: string;
  fromLocationName: string;
  toLocationId: string;
  toLocationName: string;
  edgeKind: 'explicit_connection' | 'hierarchy_parent' | 'hierarchy_child';
  connectionId?: string;
  label?: string;
  travelDescription?: string;
  travelConstraint?: string;
  isBlocked?: boolean;
  blockedReason?: string;
}

export interface MapRouteOption {
  pathLocationIds: string[];
  pathLocationNames: string[];
  steps: RouteStepDetail[];
  hopCount: number;
  isDirect: boolean;
  usesHierarchyOnly: boolean;
  isAccessible: boolean;
  blockedReason?: string;
  routeSummary: string;
  travelConstraints: string[];
}

export interface RouteContinuityValidationResult {
  valid: boolean;
  originLocation: MapLocationRecord | null;
  destinationLocation: MapLocationRecord | null;
  isSameLocation: boolean;
  directAccessible: boolean;
  multiHopAccessible: boolean;
  routes: MapRouteOption[];
  bestRoute: MapRouteOption | null;
  reason: string;
  blockedReason?: string;
}

export interface CharacterMapOccupancyItem {
  characterId: string;
  characterName: string;
  isPlayer: boolean;
  exactLocationId: string;
  exactLocationName: string;
  rolledUpFromChild: boolean;
  source: CharacterMapPositionSource;
  updatedAt: number;
  note?: string;
}

export interface WorldMapPromptContextResult {
  promptText: string;
  currentMapLocation: MapLocationRecord | null;
  visibleLocationCount: number;
  hiddenLocationCount: number;
  connectedLocationNames: string[];
  visibleCharacterPositionsCount: number;
  linkedPlannedEventsCount: number;
}

function generateWorldMapStateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createEmptyBookWorldMapState(now = Date.now()): BookWorldMapState {
  return {
    connections: [],
    characterPositions: {},
    discoveredLocationIds: [],
    discoveryHistory: [],
    updatedAt: now,
  };
}

export function normalizeBookWorldMapState(
  state?: Partial<BookWorldMapState> | null
): BookWorldMapState {
  if (!state || typeof state !== 'object') {
    return createEmptyBookWorldMapState(0);
  }
  const connections: MapConnectionRecord[] = Array.isArray(state.connections)
    ? state.connections
        .filter(
          (c): c is MapConnectionRecord =>
            Boolean(c && typeof c === 'object' && c.id && c.fromLocationId && c.toLocationId)
        )
        .map((c) => ({
          ...c,
          direction: c.direction === 'one_way' ? 'one_way' : 'bidirectional',
          isBlocked: Boolean(c.isBlocked),
        }))
    : [];

  const characterPositions: Record<string, CharacterMapPositionRecord> = {};
  if (state.characterPositions && typeof state.characterPositions === 'object') {
    for (const [key, rec] of Object.entries(state.characterPositions)) {
      if (!rec || typeof rec !== 'object' || !rec.locationId) continue;
      const charId = String(rec.characterId || key).trim();
      if (!charId) continue;
      characterPositions[charId] = {
        characterId: charId,
        locationId: String(rec.locationId).trim(),
        updatedAt: Number(rec.updatedAt || 0),
        source: rec.source || 'initial',
        ...(rec.turnId ? { turnId: rec.turnId } : {}),
        ...(rec.note ? { note: rec.note } : {}),
      };
    }
  }

  const discoveredSet = new Set<string>();
  if (Array.isArray(state.discoveredLocationIds)) {
    for (const id of state.discoveredLocationIds) {
      const clean = String(id || '').trim();
      if (clean) discoveredSet.add(clean);
    }
  }

  const discoveryHistory: MapDiscoveryEventRecord[] = Array.isArray(state.discoveryHistory)
    ? state.discoveryHistory.filter(
        (ev): ev is MapDiscoveryEventRecord =>
          Boolean(ev && typeof ev === 'object' && ev.locationId)
      )
    : [];

  return {
    connections,
    characterPositions,
    discoveredLocationIds: Array.from(discoveredSet),
    discoveryHistory,
    updatedAt: Number(state.updatedAt || 0),
  };
}

// ============================================================================
// 1. DISCOVERY & VISIBILITY AUTHORITY
// ============================================================================

/**
 * Determines whether a single location node is itself visible to the player,
 * ignoring ancestors.
 */
function isSingleLocationNodePlayerVisible(
  location: MapLocationRecord,
  discoveredSet: Set<string>
): boolean {
  if (location.visibility === 'always_visible' || location.visibility === 'discovered') {
    return true;
  }
  // 'hidden_until_discovered'
  return discoveredSet.has(location.id);
}

/**
 * Strict player-facing visibility check for a location.
 * - `always_visible` and `discovered` locations are visible unless an ancestor is hidden.
 * - `hidden_until_discovered` locations remain strictly hidden until explicitly in `discoveredLocationIds`.
 * - Ancestor propagation: if ANY parent/ancestor is hidden to the player, its descendants are NOT leaked.
 */
export function isLocationVisibleToPlayer(
  locationId: string,
  allBookLocations: MapLocationRecord[],
  worldMapState?: BookWorldMapState | null
): boolean {
  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  const target = byId.get(locationId);
  if (!target) return false;

  const normalized = normalizeBookWorldMapState(worldMapState);
  const discoveredSet = new Set(normalized.discoveredLocationIds);

  if (!isSingleLocationNodePlayerVisible(target, discoveredSet)) {
    return false;
  }

  // Walk upward to enforce ancestor visibility (prevent leaking hidden rooms inside hidden wings/regions)
  const visited = new Set<string>([target.id]);
  let cursor = target.parentLocationId || null;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const parent = byId.get(cursor);
    if (!parent) break;
    if (!isSingleLocationNodePlayerVisible(parent, discoveredSet)) {
      return false;
    }
    cursor = parent.parentLocationId || null;
  }

  return true;
}

export function getPlayerVisibleLocations(
  allBookLocations: MapLocationRecord[],
  worldMapState?: BookWorldMapState | null
): MapLocationRecord[] {
  return allBookLocations.filter((loc) =>
    isLocationVisibleToPlayer(loc.id, allBookLocations, worldMapState)
  );
}

export function getPlayerHiddenLocationIds(
  allBookLocations: MapLocationRecord[],
  worldMapState?: BookWorldMapState | null
): Set<string> {
  const hidden = new Set<string>();
  for (const loc of allBookLocations) {
    if (!isLocationVisibleToPlayer(loc.id, allBookLocations, worldMapState)) {
      hidden.add(loc.id);
    }
  }
  return hidden;
}

/**
 * Persistently marks a location (and optionally its ancestor chain so the player can see where they arrived)
 * as discovered on a BookRecord.
 * IMPORTANT: Call ONLY on genuine physical arrival, story event, or explicit user action — NEVER on dialogue mention.
 */
export function discoverLocationOnBook(params: {
  book: BookRecord;
  locationId: string;
  allBookLocations: MapLocationRecord[];
  source: MapDiscoverySource;
  note?: string;
  includeAncestors?: boolean;
  now?: number;
}): { nextBook: BookRecord; newlyDiscoveredIds: string[] } {
  const { book, locationId, allBookLocations, source, note, includeAncestors = true } = params;
  const now = params.now ?? Date.now();
  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  const target = byId.get(locationId);
  if (!target || target.bookId !== book.id) {
    return { nextBook: book, newlyDiscoveredIds: [] };
  }

  const prev = normalizeBookWorldMapState(book.worldMapState);
  const discoveredSet = new Set(prev.discoveredLocationIds);
  const toDiscover: string[] = [target.id];

  if (includeAncestors) {
    const chain = getLocationAncestors(target.id, allBookLocations);
    for (const anc of chain) {
      if (anc.id !== target.id && anc.visibility === 'hidden_until_discovered') {
        toDiscover.push(anc.id);
      }
    }
  }

  const newlyDiscoveredIds: string[] = [];
  const nextHistory = [...(prev.discoveryHistory || [])];
  for (const id of toDiscover) {
    if (!discoveredSet.has(id)) {
      discoveredSet.add(id);
      newlyDiscoveredIds.push(id);
      nextHistory.push({
        locationId: id,
        discoveredAt: now,
        source,
        ...(note ? { note } : {}),
      });
    }
  }

  if (newlyDiscoveredIds.length === 0) {
    return { nextBook: book, newlyDiscoveredIds: [] };
  }

  const nextState: BookWorldMapState = {
    ...prev,
    discoveredLocationIds: Array.from(discoveredSet),
    discoveryHistory: nextHistory.slice(-200),
    updatedAt: now,
  };

  return {
    nextBook: {
      ...book,
      worldMapState: nextState,
      updatedAt: now,
    },
    newlyDiscoveredIds,
  };
}

/**
 * Explicit user action to mark a location discovered or reset it back to undiscovered (hidden).
 */
export function setLocationDiscoveryOnBook(params: {
  book: BookRecord;
  locationId: string;
  discovered: boolean;
  allBookLocations: MapLocationRecord[];
  note?: string;
  now?: number;
}): BookRecord {
  const { book, locationId, discovered, allBookLocations, note } = params;
  const now = params.now ?? Date.now();
  if (discovered) {
    return discoverLocationOnBook({
      book,
      locationId,
      allBookLocations,
      source: 'user_action',
      note: note || 'Marked discovered by user',
      includeAncestors: true,
      now,
    }).nextBook;
  }

  const prev = normalizeBookWorldMapState(book.worldMapState);
  const nextDiscovered = prev.discoveredLocationIds.filter((id) => id !== locationId);
  if (nextDiscovered.length === prev.discoveredLocationIds.length) {
    return book;
  }

  return {
    ...book,
    worldMapState: {
      ...prev,
      discoveredLocationIds: nextDiscovered,
      updatedAt: now,
    },
    updatedAt: now,
  };
}

// ============================================================================
// 2. CONNECTIONS & ROUTE VALIDATION ENGINE
// ============================================================================

export function validateMapConnection(params: {
  bookId: string;
  fromLocationId: string;
  toLocationId: string;
  direction: MapConnectionDirection;
  allBookLocations: MapLocationRecord[];
  existingConnections: MapConnectionRecord[];
  editingConnectionId?: string;
}): { valid: boolean; error?: string } {
  const {
    bookId,
    fromLocationId,
    toLocationId,
    direction,
    allBookLocations,
    existingConnections,
    editingConnectionId,
  } = params;

  if (!fromLocationId || !toLocationId) {
    return { valid: false, error: 'Both origin and destination locations are required.' };
  }
  if (fromLocationId === toLocationId) {
    return { valid: false, error: 'A location cannot be connected to itself.' };
  }

  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  const fromLoc = byId.get(fromLocationId);
  const toLoc = byId.get(toLocationId);
  if (!fromLoc || !toLoc) {
    return { valid: false, error: 'Both connected locations must exist in this book.' };
  }
  if (fromLoc.bookId !== bookId || toLoc.bookId !== bookId) {
    return { valid: false, error: 'Connections cannot cross between different books.' };
  }

  // Prevent duplicate identical or overlapping directional edges
  for (const conn of existingConnections) {
    if (editingConnectionId && conn.id === editingConnectionId) continue;
    const sameOrder =
      conn.fromLocationId === fromLocationId && conn.toLocationId === toLocationId;
    const reverseOrder =
      conn.fromLocationId === toLocationId && conn.toLocationId === fromLocationId;

    if (sameOrder) {
      return {
        valid: false,
        error: `A connection from "${fromLoc.name}" to "${toLoc.name}" already exists.`,
      };
    }
    if (reverseOrder && (conn.direction === 'bidirectional' || direction === 'bidirectional')) {
      return {
        valid: false,
        error: `A bidirectional connection between "${fromLoc.name}" and "${toLoc.name}" already exists.`,
      };
    }
  }

  return { valid: true };
}

export function upsertMapConnectionOnBook(params: {
  book: BookRecord;
  allBookLocations: MapLocationRecord[];
  input: {
    id?: string;
    fromLocationId: string;
    toLocationId: string;
    direction?: MapConnectionDirection;
    label?: string;
    travelDescription?: string;
    travelConstraint?: string;
    isBlocked?: boolean;
    blockedReason?: string;
  };
  now?: number;
}): { nextBook: BookRecord; connection: MapConnectionRecord } {
  const { book, allBookLocations, input } = params;
  const now = params.now ?? Date.now();
  const prev = normalizeBookWorldMapState(book.worldMapState);
  const direction: MapConnectionDirection =
    input.direction === 'one_way' ? 'one_way' : 'bidirectional';

  const validation = validateMapConnection({
    bookId: book.id,
    fromLocationId: input.fromLocationId,
    toLocationId: input.toLocationId,
    direction,
    allBookLocations,
    existingConnections: prev.connections,
    editingConnectionId: input.id,
  });
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid map connection.');
  }

  const existing = input.id ? prev.connections.find((c) => c.id === input.id) : undefined;
  const connection: MapConnectionRecord = {
    id: existing?.id || input.id || generateWorldMapStateId('mconn'),
    bookId: book.id,
    fromLocationId: input.fromLocationId,
    toLocationId: input.toLocationId,
    direction,
    ...(input.label?.trim() ? { label: input.label.trim() } : {}),
    ...(input.travelDescription?.trim()
      ? { travelDescription: input.travelDescription.trim() }
      : {}),
    ...(input.travelConstraint?.trim()
      ? { travelConstraint: input.travelConstraint.trim() }
      : {}),
    isBlocked: Boolean(input.isBlocked),
    ...(input.isBlocked && input.blockedReason?.trim()
      ? { blockedReason: input.blockedReason.trim() }
      : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const nextConnections = existing
    ? prev.connections.map((c) => (c.id === connection.id ? connection : c))
    : [...prev.connections, connection];

  return {
    nextBook: {
      ...book,
      worldMapState: {
        ...prev,
        connections: nextConnections,
        updatedAt: now,
      },
      updatedAt: now,
    },
    connection,
  };
}

export function deleteMapConnectionOnBook(
  book: BookRecord,
  connectionId: string,
  now = Date.now()
): BookRecord {
  const prev = normalizeBookWorldMapState(book.worldMapState);
  const nextConnections = prev.connections.filter((c) => c.id !== connectionId);
  if (nextConnections.length === prev.connections.length) return book;

  return {
    ...book,
    worldMapState: {
      ...prev,
      connections: nextConnections,
      updatedAt: now,
    },
    updatedAt: now,
  };
}

interface InternalNavEdge {
  toLocationId: string;
  edgeKind: 'explicit_connection' | 'hierarchy_parent' | 'hierarchy_child';
  connectionId?: string;
  label?: string;
  travelDescription?: string;
  travelConstraint?: string;
  isBlocked?: boolean;
  blockedReason?: string;
}

/**
 * Builds the directed adjacency list combining:
 * 1. Explicit book-scoped MapConnectionRecords (respecting one_way vs bidirectional)
 * 2. Automatic implicit parent <-> child hierarchy edges (unless an explicit blocked connection overrides that exact pair)
 *
 * When `playerVisibleOnly` is true, hidden locations are excluded entirely so routes never leak secrets.
 */
export function buildNavigationGraph(params: {
  allBookLocations: MapLocationRecord[];
  worldMapState?: BookWorldMapState | null;
  playerVisibleOnly?: boolean;
  includeBlocked?: boolean;
}): Map<string, InternalNavEdge[]> {
  const {
    allBookLocations,
    worldMapState,
    playerVisibleOnly = false,
    includeBlocked = false,
  } = params;
  const normalized = normalizeBookWorldMapState(worldMapState);
  const allowedIds = new Set<string>();
  for (const loc of allBookLocations) {
    if (!playerVisibleOnly || isLocationVisibleToPlayer(loc.id, allBookLocations, normalized)) {
      allowedIds.add(loc.id);
    }
  }

  const adj = new Map<string, InternalNavEdge[]>();
  for (const id of allowedIds) adj.set(id, []);

  // Track directed pairs that already have an explicit connection so implicit hierarchy doesn't override a blocked explicit edge
  const explicitPairs = new Set<string>();

  const pushEdge = (fromId: string, edge: InternalNavEdge) => {
    if (!allowedIds.has(fromId) || !allowedIds.has(edge.toLocationId)) return;
    if (edge.isBlocked && !includeBlocked) return;
    const list = adj.get(fromId);
    if (list) list.push(edge);
  };

  for (const conn of normalized.connections) {
    if (!allowedIds.has(conn.fromLocationId) || !allowedIds.has(conn.toLocationId)) continue;
    explicitPairs.add(`${conn.fromLocationId}::${conn.toLocationId}`);
    pushEdge(conn.fromLocationId, {
      toLocationId: conn.toLocationId,
      edgeKind: 'explicit_connection',
      connectionId: conn.id,
      label: conn.label,
      travelDescription: conn.travelDescription,
      travelConstraint: conn.travelConstraint,
      isBlocked: conn.isBlocked,
      blockedReason: conn.blockedReason,
    });
    if (conn.direction === 'bidirectional') {
      explicitPairs.add(`${conn.toLocationId}::${conn.fromLocationId}`);
      pushEdge(conn.toLocationId, {
        toLocationId: conn.fromLocationId,
        edgeKind: 'explicit_connection',
        connectionId: conn.id,
        label: conn.label,
        travelDescription: conn.travelDescription,
        travelConstraint: conn.travelConstraint,
        isBlocked: conn.isBlocked,
        blockedReason: conn.blockedReason,
      });
    }
  }

  // Implicit hierarchical parent <-> child traversal (no duplicate manual connection required)
  for (const loc of allBookLocations) {
    const parentId = loc.parentLocationId;
    if (!parentId || !allowedIds.has(loc.id) || !allowedIds.has(parentId)) continue;

    if (!explicitPairs.has(`${parentId}::${loc.id}`)) {
      pushEdge(parentId, {
        toLocationId: loc.id,
        edgeKind: 'hierarchy_child',
        label: `Enter ${loc.name}`,
      });
    }
    if (!explicitPairs.has(`${loc.id}::${parentId}`)) {
      pushEdge(loc.id, {
        toLocationId: parentId,
        edgeKind: 'hierarchy_parent',
        label: `Exit to parent area`,
      });
    }
  }

  return adj;
}

/**
 * Finds up to `maxRoutes` simple paths from `originId` to `destinationId`, ordered by shortest hop count first.
 * Supports both direct connections and multi-hop / hierarchical paths, while never routing through hidden locations
 * when `playerVisibleOnly` is true.
 */
export function findRoutesBetweenLocations(params: {
  originId: string;
  destinationId: string;
  allBookLocations: MapLocationRecord[];
  worldMapState?: BookWorldMapState | null;
  playerVisibleOnly?: boolean;
  maxRoutes?: number;
  maxDepth?: number;
}): MapRouteOption[] {
  const {
    originId,
    destinationId,
    allBookLocations,
    worldMapState,
    playerVisibleOnly = true,
    maxRoutes = 3,
    maxDepth = 8,
  } = params;

  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  if (!byId.has(originId) || !byId.has(destinationId)) return [];
  if (originId === destinationId) return [];

  if (playerVisibleOnly) {
    if (
      !isLocationVisibleToPlayer(originId, allBookLocations, worldMapState) ||
      !isLocationVisibleToPlayer(destinationId, allBookLocations, worldMapState)
    ) {
      return [];
    }
  }

  const adj = buildNavigationGraph({
    allBookLocations,
    worldMapState,
    playerVisibleOnly,
    includeBlocked: false,
  });

  // BFS-ordered path enumeration (finds shortest routes first, then distinct alternatives)
  interface QueueNode {
    nodeId: string;
    pathIds: string[];
    edges: InternalNavEdge[];
  }
  const queue: QueueNode[] = [{ nodeId: originId, pathIds: [originId], edges: [] }];
  const found: MapRouteOption[] = [];
  const seenPathKeys = new Set<string>();
  let expansions = 0;
  const maxExpansions = 2500;

  while (queue.length > 0 && found.length < maxRoutes && expansions < maxExpansions) {
    const current = queue.shift()!;
    expansions++;

    if (current.edges.length >= maxDepth) continue;

    const neighbors = adj.get(current.nodeId) || [];
    for (const edge of neighbors) {
      if (current.pathIds.includes(edge.toLocationId)) continue; // simple paths only

      const nextPathIds = [...current.pathIds, edge.toLocationId];
      const nextEdges = [...current.edges, edge];

      if (edge.toLocationId === destinationId) {
        const pathKey = nextPathIds.join('->');
        if (!seenPathKeys.has(pathKey)) {
          seenPathKeys.add(pathKey);
          const steps: RouteStepDetail[] = nextEdges.map((e, idx) => {
            const fromLoc = byId.get(nextPathIds[idx]);
            const toLoc = byId.get(nextPathIds[idx + 1]);
            return {
              fromLocationId: nextPathIds[idx],
              fromLocationName: fromLoc?.name || nextPathIds[idx],
              toLocationId: nextPathIds[idx + 1],
              toLocationName: toLoc?.name || nextPathIds[idx + 1],
              edgeKind: e.edgeKind,
              ...(e.connectionId ? { connectionId: e.connectionId } : {}),
              ...(e.label ? { label: e.label } : {}),
              ...(e.travelDescription ? { travelDescription: e.travelDescription } : {}),
              ...(e.travelConstraint ? { travelConstraint: e.travelConstraint } : {}),
            };
          });
          const pathNames = nextPathIds.map((id) => byId.get(id)?.name || id);
          const constraints = steps
            .map((s) =>
              s.travelConstraint
                ? `${s.fromLocationName} → ${s.toLocationName}: ${s.travelConstraint}`
                : ''
            )
            .filter(Boolean);
          found.push({
            pathLocationIds: nextPathIds,
            pathLocationNames: pathNames,
            steps,
            hopCount: steps.length,
            isDirect: steps.length === 1,
            usesHierarchyOnly: steps.every((s) => s.edgeKind !== 'explicit_connection'),
            isAccessible: true,
            routeSummary: pathNames.join(' → '),
            travelConstraints: constraints,
          });
          if (found.length >= maxRoutes) break;
        }
      } else {
        queue.push({
          nodeId: edge.toLocationId,
          pathIds: nextPathIds,
          edges: nextEdges,
        });
      }
    }
  }

  return found;
}

/**
 * Validates route continuity between origin and destination inside the active book's World Map.
 * - Rejects unknown/cross-book destinations.
 * - Detects explicitly blocked routes and reports the blocked reason.
 * - Allows implicit hierarchical travel (parent <-> child) without requiring manual edges.
 * - Supports multi-hop travel when connected through valid intermediate locations.
 */
export function validateRouteContinuity(params: {
  bookId: string;
  originLocationId?: string | null;
  destinationLocationId: string;
  allBookLocations: MapLocationRecord[];
  worldMapState?: BookWorldMapState | null;
  playerVisibleOnly?: boolean;
}): RouteContinuityValidationResult {
  const {
    bookId,
    originLocationId,
    destinationLocationId,
    allBookLocations,
    worldMapState,
    playerVisibleOnly = true,
  } = params;

  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  const dest = byId.get(destinationLocationId) || null;
  const origin = originLocationId ? byId.get(originLocationId) || null : null;

  if (!dest || dest.bookId !== bookId) {
    return {
      valid: false,
      originLocation: origin,
      destinationLocation: null,
      isSameLocation: false,
      directAccessible: false,
      multiHopAccessible: false,
      routes: [],
      bestRoute: null,
      reason: 'Destination does not exist in the active book map.',
    };
  }

  if (playerVisibleOnly && !isLocationVisibleToPlayer(dest.id, allBookLocations, worldMapState)) {
    return {
      valid: false,
      originLocation: origin,
      destinationLocation: dest,
      isSameLocation: false,
      directAccessible: false,
      multiHopAccessible: false,
      routes: [],
      bestRoute: null,
      reason: 'Destination has not been discovered yet.',
    };
  }

  if (!origin) {
    // No current origin mapped yet — allow establishing presence at valid visible destination
    return {
      valid: true,
      originLocation: null,
      destinationLocation: dest,
      isSameLocation: false,
      directAccessible: true,
      multiHopAccessible: false,
      routes: [],
      bestRoute: null,
      reason: `No prior map position recorded; "${dest.name}" is a valid book location.`,
    };
  }

  if (origin.id === dest.id) {
    return {
      valid: true,
      originLocation: origin,
      destinationLocation: dest,
      isSameLocation: true,
      directAccessible: true,
      multiHopAccessible: false,
      routes: [],
      bestRoute: null,
      reason: `Already at "${dest.name}".`,
    };
  }

  const routes = findRoutesBetweenLocations({
    originId: origin.id,
    destinationId: dest.id,
    allBookLocations,
    worldMapState,
    playerVisibleOnly,
  });

  if (routes.length > 0) {
    const best = routes[0];
    return {
      valid: true,
      originLocation: origin,
      destinationLocation: dest,
      isSameLocation: false,
      directAccessible: best.isDirect,
      multiHopAccessible: !best.isDirect,
      routes,
      bestRoute: best,
      reason: best.isDirect
        ? `Direct route available: ${best.routeSummary}.`
        : `Connected via ${best.hopCount}-step route: ${best.routeSummary}.`,
    };
  }

  // Check if a direct or indirect connection exists but is explicitly blocked
  const normalized = normalizeBookWorldMapState(worldMapState);
  const directBlocked = normalized.connections.find(
    (c) =>
      c.isBlocked &&
      ((c.fromLocationId === origin.id && c.toLocationId === dest.id) ||
        (c.direction === 'bidirectional' &&
          c.fromLocationId === dest.id &&
          c.toLocationId === origin.id))
  );

  if (directBlocked) {
    const reasonText =
      directBlocked.blockedReason ||
      directBlocked.travelConstraint ||
      `The route between "${origin.name}" and "${dest.name}" is currently blocked.`;
    return {
      valid: false,
      originLocation: origin,
      destinationLocation: dest,
      isSameLocation: false,
      directAccessible: false,
      multiHopAccessible: false,
      routes: [],
      bestRoute: null,
      reason: reasonText,
      blockedReason: reasonText,
    };
  }

  // Check if a multi-hop path exists when blocked edges are included
  const adjWithBlocked = buildNavigationGraph({
    allBookLocations,
    worldMapState,
    playerVisibleOnly,
    includeBlocked: true,
  });
  const visited = new Set<string>([origin.id]);
  const bfsQueue: Array<{ nodeId: string; blockedEdge: InternalNavEdge | null }> = [
    { nodeId: origin.id, blockedEdge: null },
  ];
  let indirectBlockedEdge: InternalNavEdge | null = null;
  while (bfsQueue.length > 0 && !indirectBlockedEdge) {
    const cur = bfsQueue.shift()!;
    for (const edge of adjWithBlocked.get(cur.nodeId) || []) {
      const firstBlocked = cur.blockedEdge || (edge.isBlocked ? edge : null);
      if (edge.toLocationId === dest.id && firstBlocked) {
        indirectBlockedEdge = firstBlocked;
        break;
      }
      if (!visited.has(edge.toLocationId)) {
        visited.add(edge.toLocationId);
        bfsQueue.push({ nodeId: edge.toLocationId, blockedEdge: firstBlocked });
      }
    }
  }
  if (indirectBlockedEdge) {
    const reasonText =
      indirectBlockedEdge.blockedReason ||
      indirectBlockedEdge.travelConstraint ||
      `A route to "${dest.name}" exists, but a path along the way is currently blocked.`;
    return {
      valid: false,
      originLocation: origin,
      destinationLocation: dest,
      isSameLocation: false,
      directAccessible: false,
      multiHopAccessible: false,
      routes: [],
      bestRoute: null,
      reason: reasonText,
      blockedReason: reasonText,
    };
  }

  // If the book has explicit connections defined on the graph, require continuity;
  // if NO connections and NO shared hierarchy exist at all, flag as disconnected so UI/AI know there's no mapped path.
  const hasAnyEdgesOnMap = normalized.connections.length > 0;
  return {
    valid: false,
    originLocation: origin,
    destinationLocation: dest,
    isSameLocation: false,
    directAccessible: false,
    multiHopAccessible: false,
    routes: [],
    bestRoute: null,
    reason: hasAnyEdgesOnMap
      ? `No open connected route exists on the map from "${origin.name}" to "${dest.name}".`
      : `"${origin.name}" and "${dest.name}" are not yet connected by hierarchy or a map route.`,
  };
}

// ============================================================================
// 3. CHARACTER POSITIONS & CURRENT LOCATION RESOLUTION
// ============================================================================

/**
 * Matches an active book's current location (authoritativeLocation, backgroundId, or locationName)
 * to a stable MapLocationRecord.id in that book.
 */
export function resolveCurrentMapLocationForBook(params: {
  book?: BookRecord | null;
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  allBookLocations: MapLocationRecord[];
  bookBackgrounds?: BackgroundAsset[];
  currentBackgroundId?: string;
  currentLocationName?: string;
}): MapLocationRecord | null {
  const {
    book,
    authoritativeLocation,
    allBookLocations,
    bookBackgrounds = [],
    currentBackgroundId,
    currentLocationName,
  } = params;
  if (!allBookLocations.length) return null;

  const byId = new Map(allBookLocations.map((l) => [l.id, l]));

  // 1. Direct stable mapLocationId on authoritativeLocation
  const auth = authoritativeLocation || book?.authoritativeLocation || null;
  if (auth?.mapLocationId && byId.has(auth.mapLocationId)) {
    return byId.get(auth.mapLocationId)!;
  }

  // 2. Match via linked visualAssetId / visualAssetIds
  const bgIdsToTry = [
    auth?.backgroundId,
    auth?.locationId,
    currentBackgroundId,
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const bgId of bgIdsToTry) {
    const byVisual = allBookLocations.find(
      (l) =>
        l.visualAssetId === bgId ||
        (Array.isArray(l.visualAssetIds) && l.visualAssetIds.includes(bgId))
    );
    if (byVisual) return byVisual;
  }

  // 3. Match via physicalLocationKey (grouped variants)
  const keysToTry = new Set<string>();
  if (auth?.physicalLocationKey) keysToTry.add(auth.physicalLocationKey);
  for (const bgId of bgIdsToTry) {
    const bg = bookBackgrounds.find((b) => b.id === bgId);
    if (bg) {
      keysToTry.add(resolveBackgroundOrganization(bg).physicalLocationKey);
    }
  }
  for (const key of keysToTry) {
    const byKey = allBookLocations.find((l) => l.physicalLocationKey && l.physicalLocationKey === key);
    if (byKey) return byKey;
  }

  // 4. Match via normalized name against authoritativeLocation or currentLocationName
  const namesToTry = [
    auth?.physicalLocationName,
    auth?.locationName,
    currentLocationName,
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const name of namesToTry) {
    const targetNorm = normalizeLocationComparisonKey(name);
    if (!targetNorm) continue;
    const exact = allBookLocations.find(
      (l) => normalizeLocationComparisonKey(l.name) === targetNorm
    );
    if (exact) return exact;
  }

  // 5. Fallback to persisted player map position if present
  const playerPos = normalizeBookWorldMapState(book?.worldMapState).characterPositions[
    PLAYER_MAP_CHARACTER_ID
  ];
  if (playerPos && byId.has(playerPos.locationId)) {
    return byId.get(playerPos.locationId)!;
  }

  return null;
}

/**
 * Sets a single character's (or the player's) physical map position using stable characterId + locationId.
 */
export function setCharacterMapPositionOnBook(params: {
  book: BookRecord;
  characterId: string;
  locationId: string;
  allBookLocations: MapLocationRecord[];
  source: CharacterMapPositionSource;
  turnId?: string;
  note?: string;
  now?: number;
}): BookRecord {
  const { book, characterId, locationId, allBookLocations, source, turnId, note } = params;
  const now = params.now ?? Date.now();
  const cleanCharId = String(characterId || '').trim();
  const cleanLocId = String(locationId || '').trim();
  if (!cleanCharId || !cleanLocId) return book;

  const targetLoc = allBookLocations.find((l) => l.id === cleanLocId && l.bookId === book.id);
  if (!targetLoc) return book;

  const prev = normalizeBookWorldMapState(book.worldMapState);
  const existing = prev.characterPositions[cleanCharId];
  if (
    existing &&
    existing.locationId === cleanLocId &&
    existing.source === source &&
    existing.turnId === turnId
  ) {
    return book;
  }

  const nextPos: CharacterMapPositionRecord = {
    characterId: cleanCharId,
    locationId: cleanLocId,
    updatedAt: now,
    source,
    ...(turnId ? { turnId } : {}),
    ...(note ? { note } : {}),
  };

  return {
    ...book,
    worldMapState: {
      ...prev,
      characterPositions: {
        ...prev.characterPositions,
        [cleanCharId]: nextPos,
      },
      updatedAt: now,
    },
    updatedAt: now,
  };
}

export function clearCharacterMapPositionOnBook(
  book: BookRecord,
  characterId: string,
  now = Date.now()
): BookRecord {
  const prev = normalizeBookWorldMapState(book.worldMapState);
  if (!prev.characterPositions[characterId]) return book;
  const nextPositions = { ...prev.characterPositions };
  delete nextPositions[characterId];
  return {
    ...book,
    worldMapState: {
      ...prev,
      characterPositions: nextPositions,
      updatedAt: now,
    },
    updatedAt: now,
  };
}

/**
 * Cleans up stale references in `book.worldMapState` and `book.plannedEvents` when a MapLocationRecord is deleted.
 * Never deletes characters, scenes, or planned events — only clears broken references.
 */
export function cleanupWorldMapStateOnLocationDelete(
  book: BookRecord,
  deletedLocationId: string,
  now = Date.now()
): BookRecord {
  const prev = normalizeBookWorldMapState(book.worldMapState);
  let changed = false;

  const nextConnections = prev.connections.filter(
    (c) => c.fromLocationId !== deletedLocationId && c.toLocationId !== deletedLocationId
  );
  if (nextConnections.length !== prev.connections.length) changed = true;

  const nextPositions: Record<string, CharacterMapPositionRecord> = {};
  for (const [charId, pos] of Object.entries(prev.characterPositions)) {
    if (pos.locationId === deletedLocationId) {
      changed = true;
      continue;
    }
    nextPositions[charId] = pos;
  }

  const nextDiscovered = prev.discoveredLocationIds.filter((id) => id !== deletedLocationId);
  if (nextDiscovered.length !== prev.discoveredLocationIds.length) changed = true;

  let nextPlannedEvents = book.plannedEvents;
  if (Array.isArray(book.plannedEvents)) {
    const updatedEvents = book.plannedEvents.map((ev) => {
      if (ev.mapLocationId === deletedLocationId) {
        changed = true;
        const copy = { ...ev };
        delete copy.mapLocationId;
        return copy;
      }
      return ev;
    });
    if (changed) nextPlannedEvents = updatedEvents;
  }

  let nextAuth = book.authoritativeLocation;
  if (book.authoritativeLocation?.mapLocationId === deletedLocationId) {
    changed = true;
    const copy = { ...book.authoritativeLocation };
    delete copy.mapLocationId;
    nextAuth = copy;
  }

  if (!changed) return book;

  return {
    ...book,
    worldMapState: {
      ...prev,
      connections: nextConnections,
      characterPositions: nextPositions,
      discoveredLocationIds: nextDiscovered,
      updatedAt: now,
    },
    ...(nextPlannedEvents !== undefined ? { plannedEvents: nextPlannedEvents } : {}),
    ...(nextAuth !== undefined ? { authoritativeLocation: nextAuth } : {}),
    updatedAt: now,
  };
}

/**
 * Authoritatively synchronizes character physical positions and discovery state from a validated committed turn.
 *
 * Strict rules enforced:
 * - Updates positions ONLY on genuine physical presence or validated physical arrival.
 * - NEVER moves characters or triggers discovery on dialogue mentions, memory recalls, hypotheticals, or rejected transitions.
 * - Distinguishes physical location from active scene participation:
 *   - Stationary NPCs left behind at the previous location keep their previous physical position.
 *   - Only characters actively present/accompanying at the destination location are updated to the destination.
 * - Triggers persistent location discovery ONLY when the player physically arrives at a validated destination.
 */
export function syncCharacterPositionsFromValidatedTurn(params: {
  book: BookRecord;
  turn: StoryTurn;
  committedAuthoritativeLocation?: BookAuthoritativeLocationState | null;
  allBookLocations: MapLocationRecord[];
  bookBackgrounds: BackgroundAsset[];
  bookCharacters: CharacterAsset[];
  turnId?: string;
  now?: number;
}): {
  nextBook: BookRecord;
  resolvedMapLocation: MapLocationRecord | null;
  updatedCharacterIds: string[];
  newlyDiscoveredLocationIds: string[];
} {
  const {
    book,
    turn,
    committedAuthoritativeLocation,
    allBookLocations,
    bookBackgrounds,
    bookCharacters,
    turnId,
  } = params;
  const now = params.now ?? Date.now();

  if (!allBookLocations.length) {
    return {
      nextBook: book,
      resolvedMapLocation: null,
      updatedCharacterIds: [],
      newlyDiscoveredLocationIds: [],
    };
  }

  const transitionReason = turn.sceneUpdate?.reason;
  const locationDecision = turn.locationDecision;
  const isNonPhysicalReason =
    transitionReason === 'dialogue_mention' ||
    transitionReason === 'memory_recall' ||
    transitionReason === 'in_transit' ||
    transitionReason === 'uncertain' ||
    transitionReason === 'unmatched_destination';

  // If the turn proposed a transition that was rejected or is merely a mention/memory/hypothetical,
  // DO NOT update player or NPC physical positions to the mentioned place and DO NOT trigger discovery!
  const didValidatedPhysicalTransition = Boolean(
    locationDecision?.didTransition &&
      locationDecision.accepted &&
      !isNonPhysicalReason
  );

  // Resolve the CURRENT authoritative physical location (which stays at origin if a proposal was rejected!)
  const resolvedLoc = resolveCurrentMapLocationForBook({
    book,
    authoritativeLocation: committedAuthoritativeLocation || book.authoritativeLocation,
    allBookLocations,
    bookBackgrounds,
    currentBackgroundId: committedAuthoritativeLocation?.backgroundId || turn.backgroundId,
    currentLocationName: committedAuthoritativeLocation?.locationName || turn.locationName,
  });

  if (!resolvedLoc) {
    return {
      nextBook: book,
      resolvedMapLocation: null,
      updatedCharacterIds: [],
      newlyDiscoveredLocationIds: [],
    };
  }

  let workingBook = book;
  const updatedCharacterIds: string[] = [];
  let newlyDiscoveredLocationIds: string[] = [];

  const prevState = normalizeBookWorldMapState(workingBook.worldMapState);
  const prevPlayerPos = prevState.characterPositions[PLAYER_MAP_CHARACTER_ID];
  const validCharIds = new Set(bookCharacters.map((c) => c.id));

  // 1. Update player physical position if:
  //    - Validated physical arrival occurred, OR
  //    - Player had no initial recorded position yet and we are physically anchored at resolvedLoc
  const shouldUpdatePlayer =
    didValidatedPhysicalTransition ||
    !prevPlayerPos ||
    (committedAuthoritativeLocation?.source === 'manual_override' &&
      prevPlayerPos.locationId !== resolvedLoc.id);

  if (shouldUpdatePlayer && prevPlayerPos?.locationId !== resolvedLoc.id) {
    const posSource: CharacterMapPositionSource =
      committedAuthoritativeLocation?.source === 'manual_override'
        ? 'manual'
        : didValidatedPhysicalTransition
        ? 'travel'
        : 'initial';

    workingBook = setCharacterMapPositionOnBook({
      book: workingBook,
      characterId: PLAYER_MAP_CHARACTER_ID,
      locationId: resolvedLoc.id,
      allBookLocations,
      source: posSource,
      turnId,
      note: didValidatedPhysicalTransition
        ? `Arrived at ${resolvedLoc.name}`
        : `Present at ${resolvedLoc.name}`,
      now,
    });
    updatedCharacterIds.push(PLAYER_MAP_CHARACTER_ID);
  }

  // 2. Discovery: trigger ONLY on genuine physical arrival (never on dialogue mention / memory / rejected proposal)
  if (didValidatedPhysicalTransition || committedAuthoritativeLocation?.source === 'manual_override') {
    const disc = discoverLocationOnBook({
      book: workingBook,
      locationId: resolvedLoc.id,
      allBookLocations,
      source:
        committedAuthoritativeLocation?.source === 'manual_override'
          ? 'user_action'
          : 'arrival',
      note: `Physically arrived at ${resolvedLoc.name}`,
      includeAncestors: true,
      now,
    });
    workingBook = disc.nextBook;
    newlyDiscoveredLocationIds = disc.newlyDiscoveredIds;
  }

  // 3. Update physical positions ONLY for characters genuinely physically present on stage at this location.
  //    Characters NOT on stage keep their last known physical position (preserving separation between
  //    physical world location and active scene participation!).
  const presentCharIds = new Set<string>();
  const beatPresent = turn.beatSceneState?.presentCharacters;
  if (Array.isArray(beatPresent) && beatPresent.length > 0) {
    for (const p of beatPresent) {
      if (p.characterId && validCharIds.has(p.characterId)) {
        // On a transition, only move characters genuinely accompanying or physically present at destination
        if (
          didValidatedPhysicalTransition &&
          p.presenceSource === 'carried_same_location'
        ) {
          continue;
        }
        presentCharIds.add(p.characterId);
      }
    }
  } else if (Array.isArray(turn.characters)) {
    for (const ch of turn.characters) {
      if (ch.characterId && validCharIds.has(ch.characterId)) {
        presentCharIds.add(ch.characterId);
      }
    }
  }

  for (const charId of presentCharIds) {
    const existing = normalizeBookWorldMapState(workingBook.worldMapState).characterPositions[charId];
    if (existing?.locationId === resolvedLoc.id) continue;
    workingBook = setCharacterMapPositionOnBook({
      book: workingBook,
      characterId: charId,
      locationId: resolvedLoc.id,
      allBookLocations,
      source: didValidatedPhysicalTransition ? 'travel' : 'scene_arrival',
      turnId,
      note: didValidatedPhysicalTransition
        ? `Physically at ${resolvedLoc.name}`
        : `Seen at ${resolvedLoc.name}`,
      now,
    });
    updatedCharacterIds.push(charId);
  }

  // 4. Persist stable mapLocationId onto book.authoritativeLocation if present
  if (workingBook.authoritativeLocation && workingBook.authoritativeLocation.mapLocationId !== resolvedLoc.id) {
    workingBook = {
      ...workingBook,
      authoritativeLocation: {
        ...workingBook.authoritativeLocation,
        mapLocationId: resolvedLoc.id,
      },
      updatedAt: now,
    };
  }

  return {
    nextBook: workingBook,
    resolvedMapLocation: resolvedLoc,
    updatedCharacterIds,
    newlyDiscoveredLocationIds,
  };
}

/**
 * Returns characters physically at a specific location (or rolled up from descendants),
 * strictly enforcing visibility rules in player-facing mode so hidden locations never leak character presence.
 */
export function getVisibleCharactersAtLocation(params: {
  locationId: string;
  worldMapState?: BookWorldMapState | null;
  allBookLocations: MapLocationRecord[];
  bookCharacters: CharacterAsset[];
  playerName?: string;
  mode: 'view' | 'edit';
  includeDescendants?: boolean;
}): CharacterMapOccupancyItem[] {
  const {
    locationId,
    worldMapState,
    allBookLocations,
    bookCharacters,
    playerName = 'Player',
    mode,
    includeDescendants = false,
  } = params;

  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  if (!byId.has(locationId)) return [];
  if (mode === 'view' && !isLocationVisibleToPlayer(locationId, allBookLocations, worldMapState)) {
    return [];
  }

  const normalized = normalizeBookWorldMapState(worldMapState);
  const charById = new Map(bookCharacters.map((c) => [c.id, c]));

  const targetIds = new Set<string>([locationId]);
  if (includeDescendants) {
    for (const descId of getDescendantLocationIds(locationId, allBookLocations)) {
      if (mode === 'view' && !isLocationVisibleToPlayer(descId, allBookLocations, normalized)) {
        continue;
      }
      targetIds.add(descId);
    }
  }

  const results: CharacterMapOccupancyItem[] = [];
  for (const pos of Object.values(normalized.characterPositions)) {
    if (!targetIds.has(pos.locationId)) continue;
    const exactLoc = byId.get(pos.locationId);
    if (!exactLoc) continue;

    const isPlayer = pos.characterId === PLAYER_MAP_CHARACTER_ID;
    const charAsset = isPlayer ? null : charById.get(pos.characterId) || null;
    if (!isPlayer && !charAsset) continue;

    results.push({
      characterId: pos.characterId,
      characterName: isPlayer ? playerName : charAsset!.name,
      isPlayer,
      exactLocationId: exactLoc.id,
      exactLocationName: exactLoc.name,
      rolledUpFromChild: exactLoc.id !== locationId,
      source: pos.source,
      updatedAt: pos.updatedAt,
      ...(pos.note ? { note: pos.note } : {}),
    });
  }

  // Player first, then alphabetical
  return results.sort((a, b) => {
    if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
    return a.characterName.localeCompare(b.characterName);
  });
}

/**
 * Computes per-marker character occupancy on a given map, automatically rolling up characters
 * located in child/nested locations onto their visible parent marker on higher-level maps
 * without duplicating character position records.
 */
export function getCharacterMapOccupancySummary(params: {
  mapId: string;
  markers: MapMarkerRecord[];
  allBookLocations: MapLocationRecord[];
  worldMapState?: BookWorldMapState | null;
  bookCharacters: CharacterAsset[];
  playerName?: string;
  mode: 'view' | 'edit';
}): Record<string, CharacterMapOccupancyItem[]> {
  const {
    mapId,
    markers,
    allBookLocations,
    worldMapState,
    bookCharacters,
    playerName,
    mode,
  } = params;

  const mapMarkers = markers.filter((m) => m.mapId === mapId);
  const pinnedLocationIds = new Set(mapMarkers.map((m) => m.locationId));
  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  const normalized = normalizeBookWorldMapState(worldMapState);
  const charById = new Map(bookCharacters.map((c) => [c.id, c]));

  const byPinnedLocation: Record<string, CharacterMapOccupancyItem[]> = {};

  for (const pos of Object.values(normalized.characterPositions)) {
    const exactLoc = byId.get(pos.locationId);
    if (!exactLoc) continue;
    if (mode === 'view' && !isLocationVisibleToPlayer(exactLoc.id, allBookLocations, normalized)) {
      continue;
    }

    const isPlayer = pos.characterId === PLAYER_MAP_CHARACTER_ID;
    const charAsset = isPlayer ? null : charById.get(pos.characterId) || null;
    if (!isPlayer && !charAsset) continue;

    // Find the closest pinned location on THIS map (exact match first, else nearest ancestor pinned on this map)
    let displayLocationId: string | null = null;
    if (pinnedLocationIds.has(exactLoc.id)) {
      displayLocationId = exactLoc.id;
    } else {
      const chain = getLocationAncestors(exactLoc.id, allBookLocations);
      for (let i = chain.length - 2; i >= 0; i--) {
        if (pinnedLocationIds.has(chain[i].id)) {
          if (mode === 'view' && !isLocationVisibleToPlayer(chain[i].id, allBookLocations, normalized)) {
            continue;
          }
          displayLocationId = chain[i].id;
          break;
        }
      }
    }

    if (!displayLocationId) continue;

    if (!byPinnedLocation[displayLocationId]) {
      byPinnedLocation[displayLocationId] = [];
    }
    byPinnedLocation[displayLocationId].push({
      characterId: pos.characterId,
      characterName: isPlayer ? playerName || 'Player' : charAsset!.name,
      isPlayer,
      exactLocationId: exactLoc.id,
      exactLocationName: exactLoc.name,
      rolledUpFromChild: displayLocationId !== exactLoc.id,
      source: pos.source,
      updatedAt: pos.updatedAt,
      ...(pos.note ? { note: pos.note } : {}),
    });
  }

  for (const list of Object.values(byPinnedLocation)) {
    list.sort((a, b) => {
      if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
      return a.characterName.localeCompare(b.characterName);
    });
  }

  return byPinnedLocation;
}

// ============================================================================
// 4. PLANNED EVENTS <-> MAP LOCATION LINKING
// ============================================================================

export function resolvePlannedEventMapLocation(
  event: PlannedEventRecord,
  allBookLocations: MapLocationRecord[]
): MapLocationRecord | null {
  if (event.mapLocationId) {
    const byId = allBookLocations.find((l) => l.id === event.mapLocationId);
    if (byId) return byId;
  }
  if (event.location?.trim()) {
    const norm = normalizeLocationComparisonKey(event.location);
    if (norm) {
      const byName = allBookLocations.find(
        (l) => normalizeLocationComparisonKey(l.name) === norm
      );
      if (byName) return byName;
    }
  }
  return null;
}

export function getUpcomingPlannedEventsByLocation(params: {
  plannedEvents: PlannedEventRecord[];
  timeState?: BookTimeEngineState | null;
  allBookLocations: MapLocationRecord[];
  worldMapState?: BookWorldMapState | null;
  mode: 'view' | 'edit';
}): Record<string, PlannedEventRecord[]> {
  const { plannedEvents, timeState, allBookLocations, worldMapState, mode } = params;
  const activePlanned = timeState
    ? filterPlannedEvents(plannedEvents, timeState, { view: 'upcoming' }).map((r) => r.event)
    : plannedEvents.filter((e) => e.status === 'planned');

  const byLocation: Record<string, PlannedEventRecord[]> = {};
  for (const ev of activePlanned) {
    const loc = resolvePlannedEventMapLocation(ev, allBookLocations);
    if (!loc) continue;
    if (mode === 'view' && !isLocationVisibleToPlayer(loc.id, allBookLocations, worldMapState)) {
      continue;
    }
    if (!byLocation[loc.id]) byLocation[loc.id] = [];
    byLocation[loc.id].push(ev);
  }
  return byLocation;
}

// ============================================================================
// 5. AI WORLD MAP CONTEXT BUILDER (SHARED BY GEMINI & DEEPSEEK — 0 EXTRA CALLS)
// ============================================================================

/**
 * Builds a compact, authoritative, visibility-safe World Map context block injected
 * identically into both Gemini and DeepSeek story-generation prompts.
 *
 * Guarantees:
 * - Never leaks hidden/undiscovered locations as known destinations to the player.
 * - Exposes current physical location + full parent-child hierarchy chain.
 * - Lists directly connected / parent / child locations with travel descriptions & constraints.
 * - Lists known character physical positions (distinguishing physical location from active scene stage).
 * - Lists upcoming Planned Events linked to known map locations.
 * - Enforces anti-hallucination spatial continuity rules.
 */
export function buildWorldMapPromptContext(params: {
  book?: BookRecord | null;
  allBookLocations: MapLocationRecord[];
  allBookMaps?: WorldMapRecord[];
  bookBackgrounds?: BackgroundAsset[];
  bookCharacters?: CharacterAsset[];
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  currentBackgroundId?: string;
  currentLocationName?: string;
  playerName?: string;
  timeState?: BookTimeEngineState | null;
}): WorldMapPromptContextResult {
  const {
    book,
    allBookLocations,
    bookBackgrounds = [],
    bookCharacters = [],
    authoritativeLocation,
    currentBackgroundId,
    currentLocationName,
    playerName = 'Player',
    timeState,
  } = params;

  if (!book || !allBookLocations.length) {
    return {
      promptText: '',
      currentMapLocation: null,
      visibleLocationCount: 0,
      hiddenLocationCount: 0,
      connectedLocationNames: [],
      visibleCharacterPositionsCount: 0,
      linkedPlannedEventsCount: 0,
    };
  }

  const worldMapState = normalizeBookWorldMapState(book.worldMapState);
  const visibleLocations = getPlayerVisibleLocations(allBookLocations, worldMapState);
  const hiddenCount = Math.max(0, allBookLocations.length - visibleLocations.length);
  const visibleById = new Map(visibleLocations.map((l) => [l.id, l]));

  const currentLoc = resolveCurrentMapLocationForBook({
    book,
    authoritativeLocation,
    allBookLocations,
    bookBackgrounds,
    currentBackgroundId,
    currentLocationName,
  });

  const lines: string[] = [
    '=== WORLD MAP & SPATIAL GEOGRAPHY (AUTHORITATIVE FOR THIS BOOK) ===',
  ];

  // 1. Current physical location & hierarchy
  if (currentLoc) {
    const chain = getLocationAncestors(currentLoc.id, allBookLocations)
      .filter((loc) => visibleById.has(loc.id) || loc.id === currentLoc.id)
      .map((loc) => `${loc.name} (${formatLocationTypeLabel(loc)})`);
    lines.push(`Current Physical Map Location: "${currentLoc.name}" [ID: ${currentLoc.id}]`);
    if (chain.length > 1) {
      lines.push(`Location Hierarchy: ${chain.join(' > ')}`);
    }
    if (currentLoc.description?.trim()) {
      lines.push(`Location Overview: ${currentLoc.description.trim().slice(0, 220)}`);
    }
    if (currentLoc.visualAssetId) {
      const linkedBg = bookBackgrounds.find((b) => b.id === currentLoc.visualAssetId);
      if (linkedBg) {
        lines.push(`Linked Visual Asset: "${linkedBg.name}" (backgroundId: "${linkedBg.id}")`);
      }
    }
  } else if (currentLocationName) {
    lines.push(`Current Physical Location: "${currentLocationName}" (not yet pinned to a map node)`);
  }

  // 2. Direct connections + implicit parent/child neighbors (strictly visibility-filtered)
  const connectedLocationNames: string[] = [];
  if (currentLoc && visibleById.has(currentLoc.id)) {
    const adj = buildNavigationGraph({
      allBookLocations,
      worldMapState,
      playerVisibleOnly: true,
      includeBlocked: true,
    });
    const edges = adj.get(currentLoc.id) || [];
    if (edges.length > 0) {
      lines.push('Directly Accessible / Connected Nearby Locations:');
      for (const edge of edges.slice(0, 12)) {
        const target = visibleById.get(edge.toLocationId);
        if (!target) continue;
        connectedLocationNames.push(target.name);
        const kindTag =
          edge.edgeKind === 'hierarchy_parent'
            ? 'parent area'
            : edge.edgeKind === 'hierarchy_child'
            ? 'sub-location inside here'
            : 'connected route';
        const parts: string[] = [`- "${target.name}" (${kindTag})`];
        if (edge.label && edge.edgeKind === 'explicit_connection') {
          parts.push(`via ${edge.label}`);
        }
        if (edge.travelDescription) {
          parts.push(`— ${edge.travelDescription.slice(0, 110)}`);
        }
        if (edge.isBlocked) {
          parts.push(`[BLOCKED: ${edge.blockedReason || edge.travelConstraint || 'currently impassable'}]`);
        } else if (edge.travelConstraint) {
          parts.push(`[Constraint: ${edge.travelConstraint.slice(0, 100)}]`);
        }
        lines.push(parts.join(' '));
      }
    }
  }

  // 3. Other known/discovered book locations (capped for prompt budget; NEVER includes hidden locations)
  const otherVisible = visibleLocations
    .filter((l) => l.id !== currentLoc?.id && !connectedLocationNames.includes(l.name))
    .slice(0, 18);
  if (otherVisible.length > 0) {
    lines.push(
      `Other Known Book Locations: ${otherVisible
        .map((l) => {
          const parent = l.parentLocationId ? visibleById.get(l.parentLocationId) : null;
          return parent ? `"${l.name}" (in ${parent.name})` : `"${l.name}"`;
        })
        .join(', ')}`
    );
  }

  // 4. Known character physical positions (strictly respecting location visibility!)
  const charById = new Map(bookCharacters.map((c) => [c.id, c]));
  const visiblePosEntries: string[] = [];
  for (const pos of Object.values(worldMapState.characterPositions)) {
    const loc = visibleById.get(pos.locationId);
    if (!loc) continue; // never leak characters inside hidden locations
    const isPlayer = pos.characterId === PLAYER_MAP_CHARACTER_ID;
    const name = isPlayer ? `${playerName} (Protagonist)` : charById.get(pos.characterId)?.name;
    if (!name) continue;
    visiblePosEntries.push(`- ${name}: currently at "${loc.name}"`);
  }
  if (visiblePosEntries.length > 0) {
    lines.push('Known Character Physical Positions (separate from who is actively speaking on stage):');
    lines.push(...visiblePosEntries.slice(0, 14));
  }

  // 5. Upcoming Planned Events linked to visible map locations
  const upcomingByLoc = getUpcomingPlannedEventsByLocation({
    plannedEvents: book.plannedEvents || [],
    timeState: timeState || book.timeEngine || null,
    allBookLocations,
    worldMapState,
    mode: 'view',
  });
  const linkedEventLines: string[] = [];
  for (const [locId, events] of Object.entries(upcomingByLoc)) {
    const loc = visibleById.get(locId);
    if (!loc) continue;
    for (const ev of events.slice(0, 3)) {
      const timePart = ev.startTime ? ` ${ev.startTime}` : '';
      linkedEventLines.push(`- "${ev.title}" on ${ev.date}${timePart} at "${loc.name}"`);
    }
  }
  if (linkedEventLines.length > 0) {
    lines.push('Upcoming Planned Events at Known Map Locations:');
    lines.push(...linkedEventLines.slice(0, 8));
  }

  // 6. Strict spatial integrity rules for AI
  lines.push('SPATIAL & MAP CONTINUITY RULES:');
  lines.push(
    '- Respect the book\'s location hierarchy and mapped connections. Do NOT invent impossible shortcuts, ignore blocked routes, or teleport stationary characters across distant locations.'
  );
  lines.push(
    '- Never reveal or spoil undiscovered/hidden locations as if the player already knows about them.'
  );
  lines.push(
    '- Propose sceneUpdate.transition=true ONLY on genuine physical travel/arrival; mere dialogue mentions, memories, or hypotheticals must NOT move characters or locations.'
  );

  return {
    promptText: lines.join('\n'),
    currentMapLocation: currentLoc,
    visibleLocationCount: visibleLocations.length,
    hiddenLocationCount: hiddenCount,
    connectedLocationNames,
    visibleCharacterPositionsCount: visiblePosEntries.length,
    linkedPlannedEventsCount: linkedEventLines.length,
  };
}

// ============================================================================
// 6. ID REMAPPING (EXPORT/IMPORT, DUPLICATION, BACKUP) & CLOUD CONFLICT MERGE
// ============================================================================

export function remapBookWorldMapState(
  state: BookWorldMapState | undefined,
  params: {
    targetBookId: string;
    locationIdMap?: Record<string, string> | Map<string, string>;
    characterIdMap?: Record<string, string> | Map<string, string>;
    regenerateConnectionIds?: boolean;
  }
): BookWorldMapState | undefined {
  if (!state) return undefined;
  const normalized = normalizeBookWorldMapState(state);

  const lookup = (map: Record<string, string> | Map<string, string> | undefined, id: string) => {
    if (!map) return id;
    if (map instanceof Map) return map.get(id) || id;
    return map[id] || id;
  };

  const nextConnections: MapConnectionRecord[] = normalized.connections.map((c) => ({
    ...c,
    id: params.regenerateConnectionIds ? generateWorldMapStateId('mconn') : c.id,
    bookId: params.targetBookId,
    fromLocationId: lookup(params.locationIdMap, c.fromLocationId),
    toLocationId: lookup(params.locationIdMap, c.toLocationId),
  }));

  const nextPositions: Record<string, CharacterMapPositionRecord> = {};
  for (const [charKey, pos] of Object.entries(normalized.characterPositions)) {
    const mappedCharId =
      charKey === PLAYER_MAP_CHARACTER_ID
        ? PLAYER_MAP_CHARACTER_ID
        : lookup(params.characterIdMap, pos.characterId || charKey);
    const mappedLocId = lookup(params.locationIdMap, pos.locationId);
    nextPositions[mappedCharId] = {
      ...pos,
      characterId: mappedCharId,
      locationId: mappedLocId,
    };
  }

  const nextDiscovered = Array.from(
    new Set(normalized.discoveredLocationIds.map((id) => lookup(params.locationIdMap, id)))
  );

  const nextHistory = (normalized.discoveryHistory || []).map((h) => ({
    ...h,
    locationId: lookup(params.locationIdMap, h.locationId),
  }));

  return {
    connections: nextConnections,
    characterPositions: nextPositions,
    discoveredLocationIds: nextDiscovered,
    discoveryHistory: nextHistory,
    updatedAt: normalized.updatedAt || Date.now(),
  };
}

/**
 * Non-destructively merges two BookWorldMapStates (e.g., during cloud sync conflict resolution):
 * - Unions discoveredLocationIds so discoveries from either device are never lost.
 * - Merges connections by ID (latest updatedAt wins).
 * - Merges characterPositions per stable characterId (latest updatedAt wins).
 */
export function mergeBookWorldMapStates(
  local?: BookWorldMapState | null,
  remote?: BookWorldMapState | null
): BookWorldMapState {
  const a = normalizeBookWorldMapState(local);
  const b = normalizeBookWorldMapState(remote);

  // Merge connections by ID (newer updatedAt wins)
  const connById = new Map<string, MapConnectionRecord>();
  for (const c of a.connections) connById.set(c.id, c);
  for (const c of b.connections) {
    const existing = connById.get(c.id);
    if (!existing || (c.updatedAt || 0) >= (existing.updatedAt || 0)) {
      connById.set(c.id, c);
    }
  }

  // Merge character positions by stable characterId (newer updatedAt wins)
  const mergedPositions: Record<string, CharacterMapPositionRecord> = {
    ...a.characterPositions,
  };
  for (const [charId, pos] of Object.entries(b.characterPositions)) {
    const existing = mergedPositions[charId];
    if (!existing || (pos.updatedAt || 0) >= (existing.updatedAt || 0)) {
      mergedPositions[charId] = pos;
    }
  }

  // Union discoveredLocationIds (monotonically preserving player discoveries)
  const mergedDiscovered = Array.from(
    new Set([...a.discoveredLocationIds, ...b.discoveredLocationIds])
  );

  // Merge discovery history deduplicated by locationId+discoveredAt
  const historyKeySet = new Set<string>();
  const mergedHistory: MapDiscoveryEventRecord[] = [];
  for (const ev of [...(a.discoveryHistory || []), ...(b.discoveryHistory || [])]) {
    const key = `${ev.locationId}::${ev.discoveredAt}::${ev.source}`;
    if (historyKeySet.has(key)) continue;
    historyKeySet.add(key);
    mergedHistory.push(ev);
  }
  mergedHistory.sort((x, y) => x.discoveredAt - y.discoveredAt);

  return {
    connections: Array.from(connById.values()),
    characterPositions: mergedPositions,
    discoveredLocationIds: mergedDiscovered,
    discoveryHistory: mergedHistory.slice(-200),
    updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0, Date.now()),
  };
}
