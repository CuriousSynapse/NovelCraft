import type {
  BackgroundAsset,
  LocationType,
  LocationVisibility,
  MapLevelType,
  MapLocationRecord,
  MapMarkerRecord,
  SceneEnvironmentType,
  SerializedWorldMapExport,
  WorldMapRecord,
} from '../types/vn';
import { assetRepository, type IAssetRepository } from './storage/assetRepository';
import { resolveBackgroundOrganization } from './backgroundOrganizationService';
import { normalizeAssetSlug } from './assetMatcher';

// Fallback setting keys used only when an in-memory/mock IAssetRepository
// does not implement optional map store methods (ensures 100% backward compatibility).
export const WORLD_MAPS_FALLBACK_SETTING_KEY = 'novelcraft_world_maps_fallback_v1';
export const MAP_LOCATIONS_FALLBACK_SETTING_KEY = 'novelcraft_map_locations_fallback_v1';
export const MAP_MARKERS_FALLBACK_SETTING_KEY = 'novelcraft_map_markers_fallback_v1';

export const ALLOWED_MAP_IMAGE_MIME_TYPES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

export const MAX_MAP_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

export const MAP_LEVEL_OPTIONS: ReadonlyArray<{ value: MapLevelType; label: string }> = [
  { value: 'world', label: 'World' },
  { value: 'continent', label: 'Continent' },
  { value: 'region', label: 'Region' },
  { value: 'city', label: 'City / Settlement' },
  { value: 'building', label: 'Building' },
  { value: 'floor', label: 'Floor / Level' },
  { value: 'room', label: 'Room / Interior' },
  { value: 'custom', label: 'Custom' },
];

export const LOCATION_TYPE_OPTIONS: ReadonlyArray<{ value: LocationType; label: string }> = [
  { value: 'world', label: 'World' },
  { value: 'continent', label: 'Continent' },
  { value: 'country', label: 'Country / Realm' },
  { value: 'region', label: 'Region' },
  { value: 'city', label: 'City' },
  { value: 'village', label: 'Village / Town' },
  { value: 'outdoor', label: 'Outdoor / Landmark' },
  { value: 'building', label: 'Building' },
  { value: 'floor', label: 'Floor / Deck' },
  { value: 'room', label: 'Room / Chamber' },
  { value: 'custom', label: 'Custom' },
];

export const LOCATION_VISIBILITY_OPTIONS: ReadonlyArray<{
  value: LocationVisibility;
  label: string;
  description: string;
}> = [
  {
    value: 'always_visible',
    label: 'Always Visible',
    description: 'Shown on the map in both View and Edit modes.',
  },
  {
    value: 'discovered',
    label: 'Discovered',
    description: 'Visible to the reader as an already-known location.',
  },
  {
    value: 'hidden_until_discovered',
    label: 'Hidden Until Discovered',
    description: 'Hidden in View mode; visible only in Edit mode.',
  },
];

// ============================================================================
// Pure Utilities & Math Helpers
// ============================================================================

export function generateMapRecordId(prefix: 'map' | 'loc' | 'mkr'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

/**
 * Clamps normalized map coordinates strictly to [0, 1] and rounds to 6 decimal places
 * so coordinates stay deterministic, lossless, and immune to floating-point jitter.
 */
export function clampNormalizedCoord(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 1_000_000) / 1_000_000;
}

/**
 * Converts a point in original image pixel coordinates into normalized [0, 1] coordinates.
 */
export function imagePixelsToNormalized(
  px: number,
  py: number,
  imageWidth: number,
  imageHeight: number
): { x: number; y: number } {
  const safeW = imageWidth > 0 ? imageWidth : 1;
  const safeH = imageHeight > 0 ? imageHeight : 1;
  return {
    x: clampNormalizedCoord(px / safeW),
    y: clampNormalizedCoord(py / safeH),
  };
}

/**
 * Converts normalized [0, 1] coordinates back into SVG / original image pixel coordinates.
 * Works identically under any zoom, pan, or viewport resize because SVG viewBox is fixed to image dimensions.
 */
export function normalizedToImagePixels(
  x: number,
  y: number,
  imageWidth: number,
  imageHeight: number
): { px: number; py: number } {
  const safeW = imageWidth > 0 ? imageWidth : 1000;
  const safeH = imageHeight > 0 ? imageHeight : 600;
  return {
    px: clampNormalizedCoord(x) * safeW,
    py: clampNormalizedCoord(y) * safeH,
  };
}

export function formatLocationTypeLabel(location: Pick<MapLocationRecord, 'locationType' | 'customLocationTypeLabel'>): string {
  if (location.locationType === 'custom' && location.customLocationTypeLabel?.trim()) {
    return location.customLocationTypeLabel.trim();
  }
  const found = LOCATION_TYPE_OPTIONS.find((opt) => opt.value === location.locationType);
  return found ? found.label : location.locationType;
}

export function formatMapLevelLabel(map: Pick<WorldMapRecord, 'mapLevel' | 'customMapLevelLabel'>): string {
  if (map.mapLevel === 'custom' && map.customMapLevelLabel?.trim()) {
    return map.customMapLevelLabel.trim();
  }
  const found = MAP_LEVEL_OPTIONS.find((opt) => opt.value === map.mapLevel);
  return found ? found.label : map.mapLevel;
}

/**
 * Validates that an uploaded map image meets supported MIME types and size limits.
 */
export function validateMapImageFile(file: Blob & { name?: string }): {
  mimeType: string;
  fileSize: number;
} {
  let mimeType = (file.type || '').toLowerCase().trim();
  if (!mimeType && file.name) {
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext === 'png') mimeType = 'image/png';
    else if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
    else if (ext === 'webp') mimeType = 'image/webp';
  }
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';

  if (!ALLOWED_MAP_IMAGE_MIME_TYPES.has(mimeType)) {
    throw new Error(
      `Unsupported map image format "${mimeType || 'unknown'}". Please upload a PNG, JPEG, or WebP image.`
    );
  }
  if (file.size <= 0) {
    throw new Error('The selected map image file is empty.');
  }
  if (file.size > MAX_MAP_IMAGE_BYTES) {
    throw new Error('Map image exceeds the 25 MB size limit. Please resize or compress the image.');
  }
  return { mimeType, fileSize: file.size };
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== 'undefined') {
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error || new Error('Failed to read image bytes.'));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(ab);
  }
  throw new Error('Unable to read image bytes in this environment.');
}

/**
 * Computes a deterministic SHA-256 hex hash of a binary blob for content-addressed deduplication.
 */
export async function computeBlobSha256(blob: Blob): Promise<string> {
  const bytes = await blobToUint8Array(blob);
  const cryptoObj: Crypto | undefined =
    (typeof globalThis !== 'undefined' ? globalThis.crypto : undefined) ||
    (typeof window !== 'undefined' ? window.crypto : undefined);

  if (cryptoObj && cryptoObj.subtle) {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const digest = await cryptoObj.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-1a 64-bit style hex if subtle crypto is unavailable in an isolated runtime
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= bytes[i] ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${bytes.length}`;
}

/**
 * Reads intrinsic width & height of an uploaded image blob in browser environments.
 * Falls back cleanly to provided dimensions or 1600x900 in headless/Node test environments.
 */
export async function readImageDimensions(
  blob: Blob,
  fallback: { width?: number; height?: number } = {}
): Promise<{ width: number; height: number }> {
  if (fallback.width && fallback.height && fallback.width > 0 && fallback.height > 0) {
    return { width: Math.round(fallback.width), height: Math.round(fallback.height) };
  }

  if (typeof window !== 'undefined' && typeof Image !== 'undefined' && typeof URL?.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          resolve({
            width: img.naturalWidth || img.width || 1600,
            height: img.naturalHeight || img.height || 900,
          });
        };
        img.onerror = () => reject(new Error('Failed to decode map image dimensions.'));
        img.src = objectUrl;
      });
      return dims;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return { width: 1600, height: 900 };
}

/**
 * Stores a map image blob in the existing IndexedDB `blobs` store using content-addressed
 * deduplication (`map_img_<sha256_prefix>`) so uploading the same image twice reuses a single blob.
 */
export async function storeDeduplicatedMapImageBlob(
  imageBlob: Blob & { name?: string },
  repo: IAssetRepository = assetRepository,
  explicitDimensions?: { width?: number; height?: number }
): Promise<{
  blobId: string;
  mimeType: string;
  fileSize: number;
  width: number;
  height: number;
  sha256: string;
  deduplicated: boolean;
}> {
  const { mimeType, fileSize } = validateMapImageFile(imageBlob);
  const sha256 = await computeBlobSha256(imageBlob);
  const blobId = `map_img_${sha256.slice(0, 32)}`;
  const dims = await readImageDimensions(imageBlob, explicitDimensions);

  const existingBlob = await repo.getBlob(blobId);
  if (existingBlob) {
    return {
      blobId,
      mimeType,
      fileSize: existingBlob.size || fileSize,
      width: dims.width,
      height: dims.height,
      sha256,
      deduplicated: true,
    };
  }

  let normalizedBlob: Blob = imageBlob;
  if (imageBlob.type !== mimeType) {
    const rawBytes = await blobToUint8Array(imageBlob);
    const copy = new Uint8Array(rawBytes.byteLength);
    copy.set(rawBytes);
    normalizedBlob = new Blob([copy.buffer], { type: mimeType });
  }
  await repo.saveBlob(blobId, normalizedBlob);

  return {
    blobId,
    mimeType,
    fileSize: normalizedBlob.size || fileSize,
    width: dims.width,
    height: dims.height,
    sha256,
    deduplicated: false,
  };
}

// ============================================================================
// Repository Accessors (with mock-repo fallback)
// ============================================================================

export async function listAllWorldMaps(
  repo: IAssetRepository = assetRepository
): Promise<WorldMapRecord[]> {
  if (typeof repo.getWorldMaps === 'function') {
    const rows = await repo.getWorldMaps();
    return [...rows].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  const fallback = (await repo.getSetting<WorldMapRecord[]>(WORLD_MAPS_FALLBACK_SETTING_KEY)) || [];
  return [...fallback].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function listWorldMapsForBook(
  bookId: string,
  repo: IAssetRepository = assetRepository
): Promise<WorldMapRecord[]> {
  if (!bookId) return [];
  if (typeof repo.getWorldMaps === 'function') {
    const rows = await repo.getWorldMaps(bookId);
    return rows
      .filter((m) => m.bookId === bookId)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  const all = await listAllWorldMaps(repo);
  return all.filter((m) => m.bookId === bookId);
}

export async function getWorldMapById(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<WorldMapRecord | null> {
  if (!id) return null;
  if (typeof repo.getWorldMap === 'function') {
    return repo.getWorldMap(id);
  }
  const all = await listAllWorldMaps(repo);
  return all.find((m) => m.id === id) || null;
}

export async function saveWorldMapRecord(
  map: WorldMapRecord,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo.saveWorldMap === 'function') {
    await repo.saveWorldMap(map);
    return;
  }
  const all = await listAllWorldMaps(repo);
  const next = all.filter((m) => m.id !== map.id);
  next.push(map);
  await repo.saveSetting(WORLD_MAPS_FALLBACK_SETTING_KEY, next);
}

export async function deleteWorldMapRecordOnly(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo.deleteWorldMap === 'function') {
    await repo.deleteWorldMap(id);
    return;
  }
  const all = await listAllWorldMaps(repo);
  await repo.saveSetting(
    WORLD_MAPS_FALLBACK_SETTING_KEY,
    all.filter((m) => m.id !== id)
  );
}

export async function listAllMapLocations(
  repo: IAssetRepository = assetRepository
): Promise<MapLocationRecord[]> {
  if (typeof repo.getMapLocations === 'function') {
    const rows = await repo.getMapLocations();
    return [...rows].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  const fallback =
    (await repo.getSetting<MapLocationRecord[]>(MAP_LOCATIONS_FALLBACK_SETTING_KEY)) || [];
  return [...fallback].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function listMapLocationsForBook(
  bookId: string,
  repo: IAssetRepository = assetRepository
): Promise<MapLocationRecord[]> {
  if (!bookId) return [];
  if (typeof repo.getMapLocations === 'function') {
    const rows = await repo.getMapLocations(bookId);
    return rows
      .filter((loc) => loc.bookId === bookId)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  const all = await listAllMapLocations(repo);
  return all.filter((loc) => loc.bookId === bookId);
}

export async function getMapLocationById(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<MapLocationRecord | null> {
  if (!id) return null;
  if (typeof repo.getMapLocation === 'function') {
    return repo.getMapLocation(id);
  }
  const all = await listAllMapLocations(repo);
  return all.find((loc) => loc.id === id) || null;
}

export async function saveMapLocationRecord(
  location: MapLocationRecord,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo.saveMapLocation === 'function') {
    await repo.saveMapLocation(location);
    return;
  }
  const all = await listAllMapLocations(repo);
  const next = all.filter((l) => l.id !== location.id);
  next.push(location);
  await repo.saveSetting(MAP_LOCATIONS_FALLBACK_SETTING_KEY, next);
}

export async function deleteMapLocationRecordOnly(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo.deleteMapLocation === 'function') {
    await repo.deleteMapLocation(id);
    return;
  }
  const all = await listAllMapLocations(repo);
  await repo.saveSetting(
    MAP_LOCATIONS_FALLBACK_SETTING_KEY,
    all.filter((l) => l.id !== id)
  );
}

export async function listAllMapMarkers(
  repo: IAssetRepository = assetRepository
): Promise<MapMarkerRecord[]> {
  if (typeof repo.getMapMarkers === 'function') {
    const rows = await repo.getMapMarkers();
    return [...rows].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  const fallback =
    (await repo.getSetting<MapMarkerRecord[]>(MAP_MARKERS_FALLBACK_SETTING_KEY)) || [];
  return [...fallback].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function listMapMarkersForBook(
  bookId: string,
  repo: IAssetRepository = assetRepository
): Promise<MapMarkerRecord[]> {
  if (!bookId) return [];
  if (typeof repo.getMapMarkers === 'function') {
    const rows = await repo.getMapMarkers(bookId);
    return rows
      .filter((m) => m.bookId === bookId)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  const all = await listAllMapMarkers(repo);
  return all.filter((m) => m.bookId === bookId);
}

export async function getMapMarkerById(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<MapMarkerRecord | null> {
  if (!id) return null;
  if (typeof repo.getMapMarker === 'function') {
    return repo.getMapMarker(id);
  }
  const all = await listAllMapMarkers(repo);
  return all.find((m) => m.id === id) || null;
}

export async function saveMapMarkerRecord(
  marker: MapMarkerRecord,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo.saveMapMarker === 'function') {
    await repo.saveMapMarker(marker);
    return;
  }
  const all = await listAllMapMarkers(repo);
  const next = all.filter((m) => m.id !== marker.id);
  next.push(marker);
  await repo.saveSetting(MAP_MARKERS_FALLBACK_SETTING_KEY, next);
}

export async function deleteMapMarkerRecordOnly(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo.deleteMapMarker === 'function') {
    await repo.deleteMapMarker(id);
    return;
  }
  const all = await listAllMapMarkers(repo);
  await repo.saveSetting(
    MAP_MARKERS_FALLBACK_SETTING_KEY,
    all.filter((m) => m.id !== id)
  );
}

export function collectWorldMapBlobIds(maps: WorldMapRecord[]): Set<string> {
  const ids = new Set<string>();
  for (const map of maps || []) {
    if (map?.blobId) ids.add(map.blobId);
  }
  return ids;
}

async function isMapBlobStillReferenced(
  blobId: string,
  excludeMapId: string | null,
  repo: IAssetRepository
): Promise<boolean> {
  if (!blobId) return false;
  const allMaps = await listAllWorldMaps(repo);
  if (allMaps.some((m) => m.id !== excludeMapId && m.blobId === blobId)) {
    return true;
  }
  const allBgs = await repo.getBackgrounds();
  if (allBgs.some((b) => b.blobId === blobId)) return true;
  return false;
}

// ============================================================================
// Hierarchy Validation & Graph Utilities (Cycle Prevention & Breadcrumbs)
// ============================================================================

export function validateLocationParent(params: {
  locationId?: string | null;
  candidateParentId?: string | null;
  bookId: string;
  allBookLocations: MapLocationRecord[];
}): { valid: boolean; reason?: string } {
  const { locationId, candidateParentId, bookId, allBookLocations } = params;
  if (!candidateParentId) {
    return { valid: true };
  }
  if (locationId && candidateParentId === locationId) {
    return { valid: false, reason: 'A location cannot be its own parent.' };
  }

  const byId = new Map<string, MapLocationRecord>();
  for (const loc of allBookLocations) {
    byId.set(loc.id, loc);
  }

  const parent = byId.get(candidateParentId);
  if (!parent) {
    return { valid: false, reason: 'The selected parent location does not exist in this book.' };
  }
  if (parent.bookId !== bookId) {
    return { valid: false, reason: 'Cannot link a location to a parent in a different book.' };
  }

  // Walk upward from candidateParentId to ensure we never cycle back to locationId (or any loop)
  const visited = new Set<string>();
  if (locationId) visited.add(locationId);
  let cursor: MapLocationRecord | undefined = parent;
  while (cursor) {
    if (visited.has(cursor.id)) {
      return {
        valid: false,
        reason: 'Invalid parent selection: this would create a circular location hierarchy.',
      };
    }
    visited.add(cursor.id);
    cursor = cursor.parentLocationId ? byId.get(cursor.parentLocationId) : undefined;
  }

  return { valid: true };
}

export function validateMapParent(params: {
  mapId?: string | null;
  candidateParentMapId?: string | null;
  bookId: string;
  allBookMaps: WorldMapRecord[];
}): { valid: boolean; reason?: string } {
  const { mapId, candidateParentMapId, bookId, allBookMaps } = params;
  if (!candidateParentMapId) return { valid: true };
  if (mapId && candidateParentMapId === mapId) {
    return { valid: false, reason: 'A map cannot be its own parent.' };
  }
  const byId = new Map(allBookMaps.map((m) => [m.id, m]));
  const parent = byId.get(candidateParentMapId);
  if (!parent || parent.bookId !== bookId) {
    return { valid: false, reason: 'Selected parent map does not exist in this book.' };
  }
  const visited = new Set<string>();
  if (mapId) visited.add(mapId);
  let cursor: WorldMapRecord | undefined = parent;
  while (cursor) {
    if (visited.has(cursor.id)) {
      return { valid: false, reason: 'Invalid parent map: this would create a circular hierarchy.' };
    }
    visited.add(cursor.id);
    cursor = cursor.parentMapId ? byId.get(cursor.parentMapId) : undefined;
  }
  return { valid: true };
}

export function getLocationAncestors(
  locationId: string | null | undefined,
  allBookLocations: MapLocationRecord[]
): MapLocationRecord[] {
  if (!locationId) return [];
  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  const chain: MapLocationRecord[] = [];
  const visited = new Set<string>();
  let cursor = byId.get(locationId);
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    chain.unshift(cursor);
    cursor = cursor.parentLocationId ? byId.get(cursor.parentLocationId) : undefined;
  }
  return chain;
}

export function getChildLocations(
  parentLocationId: string | null,
  allBookLocations: MapLocationRecord[]
): MapLocationRecord[] {
  return allBookLocations.filter((l) => (l.parentLocationId || null) === (parentLocationId || null));
}

export function getDescendantLocationIds(
  locationId: string,
  allBookLocations: MapLocationRecord[]
): Set<string> {
  const result = new Set<string>();
  const queue = [locationId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const loc of allBookLocations) {
      if (loc.parentLocationId === current && !result.has(loc.id)) {
        result.add(loc.id);
        queue.push(loc.id);
      }
    }
  }
  return result;
}

export interface LocationTreeNode {
  location: MapLocationRecord;
  children: LocationTreeNode[];
  depth: number;
}

export function buildLocationTree(allBookLocations: MapLocationRecord[]): LocationTreeNode[] {
  const byId = new Map(allBookLocations.map((l) => [l.id, l]));
  const childrenByParent = new Map<string | null, MapLocationRecord[]>();
  for (const loc of allBookLocations) {
    const parentKey = loc.parentLocationId && byId.has(loc.parentLocationId) ? loc.parentLocationId : null;
    const list = childrenByParent.get(parentKey) || [];
    list.push(loc);
    childrenByParent.set(parentKey, list);
  }

  const visited = new Set<string>();
  const buildNodes = (parentId: string | null, depth: number): LocationTreeNode[] => {
    const list = (childrenByParent.get(parentId) || []).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    return list
      .filter((loc) => !visited.has(loc.id))
      .map((loc) => {
        visited.add(loc.id);
        return {
          location: loc,
          depth,
          children: buildNodes(loc.id, depth + 1),
        };
      });
  };

  return buildNodes(null, 0);
}

export interface MapBreadcrumbItem {
  key: string;
  label: string;
  kind: 'map' | 'location';
  mapId?: string | null;
  locationId?: string | null;
  levelLabel?: string;
}

/**
 * Builds a clean hierarchical breadcrumb trail (`World → Region → Building → Floor → Room`)
 * from either the active map, the active location, or both — seamlessly bridging parent
 * locations that have maps and parent locations that exist structurally without their own map image.
 */
export function buildNavigationBreadcrumbs(params: {
  activeMap: WorldMapRecord | null;
  activeLocation: MapLocationRecord | null;
  allBookMaps: WorldMapRecord[];
  allBookLocations: MapLocationRecord[];
}): MapBreadcrumbItem[] {
  const { activeMap, activeLocation, allBookMaps, allBookLocations } = params;
  const mapById = new Map(allBookMaps.map((m) => [m.id, m]));
  const locById = new Map(allBookLocations.map((l) => [l.id, l]));

  // Helper: find a map representing a given location
  const findMapForLocation = (loc: MapLocationRecord): WorldMapRecord | null => {
    if (loc.mapId && mapById.has(loc.mapId)) return mapById.get(loc.mapId)!;
    return allBookMaps.find((m) => m.parentLocationId === loc.id) || null;
  };

  // Case 1: Focused on a location (possibly with or without its own map)
  const anchorLocation =
    activeLocation ||
    (activeMap?.parentLocationId ? locById.get(activeMap.parentLocationId) || null : null);

  if (anchorLocation) {
    const locationAncestors = getLocationAncestors(anchorLocation.id, allBookLocations);
    const items: MapBreadcrumbItem[] = [];

    // If the topmost ancestor location sits on a root/parent map that isn't already represented, prepend the map ancestry
    const rootLoc = locationAncestors[0];
    const rootLocMap = rootLoc ? findMapForLocation(rootLoc) : null;
    const startingParentMapId =
      rootLocMap?.parentMapId ||
      (activeMap && activeMap.id !== rootLocMap?.id && !locationAncestors.some((l) => l.mapId === activeMap.id)
        ? activeMap.id
        : null);

    if (startingParentMapId) {
      const mapChain: WorldMapRecord[] = [];
      const seen = new Set<string>();
      let cur = mapById.get(startingParentMapId);
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        mapChain.unshift(cur);
        cur = cur.parentMapId ? mapById.get(cur.parentMapId) : undefined;
      }
      for (const m of mapChain) {
        if (!locationAncestors.some((l) => l.id === m.parentLocationId || l.mapId === m.id)) {
          items.push({
            key: `map:${m.id}`,
            label: m.name,
            kind: 'map',
            mapId: m.id,
            locationId: m.parentLocationId || null,
            levelLabel: formatMapLevelLabel(m),
          });
        }
      }
    }

    for (const loc of locationAncestors) {
      const linkedMap = findMapForLocation(loc);
      items.push({
        key: `loc:${loc.id}`,
        label: loc.name,
        kind: linkedMap ? 'map' : 'location',
        mapId: linkedMap?.id || null,
        locationId: loc.id,
        levelLabel: formatLocationTypeLabel(loc),
      });
    }

    // If an active map is open that is a child of anchorLocation and not yet in the trail, append it
    if (activeMap && !items.some((i) => i.mapId === activeMap.id)) {
      items.push({
        key: `map:${activeMap.id}`,
        label: activeMap.name,
        kind: 'map',
        mapId: activeMap.id,
        locationId: activeMap.parentLocationId || null,
        levelLabel: formatMapLevelLabel(activeMap),
      });
    }

    return items;
  }

  // Case 2: Only a map hierarchy (no parentLocationId linked yet)
  if (activeMap) {
    const chain: WorldMapRecord[] = [];
    const seen = new Set<string>();
    let cur: WorldMapRecord | undefined = activeMap;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentMapId ? mapById.get(cur.parentMapId) : undefined;
    }
    return chain.map((m) => ({
      key: `map:${m.id}`,
      label: m.name,
      kind: 'map',
      mapId: m.id,
      locationId: m.parentLocationId || null,
      levelLabel: formatMapLevelLabel(m),
    }));
  }

  return [];
}

// ============================================================================
// Visibility Filtering (Metadata + View/Edit Behavior Only — No Discovery Engine)
// ============================================================================

export function isLocationVisibleInMode(
  visibility: LocationVisibility,
  mode: 'view' | 'edit',
  showHiddenInEdit: boolean = true,
  isDiscovered: boolean = false
): boolean {
  if (visibility === 'hidden_until_discovered' && !isDiscovered) {
    return mode === 'edit' && showHiddenInEdit;
  }
  return true;
}

export interface ResolvedMapMarker {
  marker: MapMarkerRecord;
  location: MapLocationRecord;
  displayLabel: string;
  isHiddenToPlayers: boolean;
  isDiscovered: boolean;
  childMapId: string | null;
}

export function getVisibleMarkersForMap(params: {
  mapId: string;
  markers: MapMarkerRecord[];
  locations: MapLocationRecord[];
  maps: WorldMapRecord[];
  mode: 'view' | 'edit';
  showHiddenInEdit?: boolean;
  discoveredLocationIds?: string[] | Set<string>;
}): ResolvedMapMarker[] {
  const {
    mapId,
    markers,
    locations,
    maps,
    mode,
    showHiddenInEdit = true,
    discoveredLocationIds,
  } = params;
  const locById = new Map(locations.map((l) => [l.id, l]));
  const mapById = new Map(maps.map((m) => [m.id, m]));
  const discoveredSet =
    discoveredLocationIds instanceof Set
      ? discoveredLocationIds
      : new Set(discoveredLocationIds || []);

  const isNodeAndAncestorsPlayerVisible = (loc: MapLocationRecord): boolean => {
    const visited = new Set<string>();
    let cur: MapLocationRecord | undefined = loc;
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      if (cur.visibility === 'hidden_until_discovered' && !discoveredSet.has(cur.id)) {
        return false;
      }
      cur = cur.parentLocationId ? locById.get(cur.parentLocationId) : undefined;
    }
    return true;
  };

  const resolved: ResolvedMapMarker[] = [];
  for (const marker of markers) {
    if (marker.mapId !== mapId) continue;
    const location = locById.get(marker.locationId);
    if (!location) continue;

    const playerVisible = isNodeAndAncestorsPlayerVisible(location);
    if (mode === 'view' && !playerVisible) {
      continue;
    }
    if (mode === 'edit' && !showHiddenInEdit && !playerVisible) {
      continue;
    }

    const linkedChildMap =
      (location.mapId && location.mapId !== mapId && mapById.get(location.mapId)) ||
      maps.find((m) => m.id !== mapId && m.parentLocationId === location.id) ||
      null;

    resolved.push({
      marker,
      location,
      displayLabel: marker.labelOverride?.trim() || location.name,
      isHiddenToPlayers: !playerVisible,
      isDiscovered:
        location.visibility !== 'hidden_until_discovered' || discoveredSet.has(location.id),
      childMapId: linkedChildMap ? linkedChildMap.id : null,
    });
  }
  return resolved;
}

// ============================================================================
// High-Level Domain CRUD Operations (Safe, Book-Isolated, Reference-Checked)
// ============================================================================

export interface CreateWorldMapInput {
  bookId: string;
  name: string;
  description?: string;
  imageBlob: Blob & { name?: string };
  mapLevel: MapLevelType;
  customMapLevelLabel?: string;
  parentMapId?: string | null;
  parentLocationId?: string | null;
  metadata?: Record<string, any>;
  explicitDimensions?: { width?: number; height?: number };
}

export async function createWorldMap(
  input: CreateWorldMapInput,
  repo: IAssetRepository = assetRepository
): Promise<{ map: WorldMapRecord; deduplicatedBlob: boolean }> {
  const bookId = input.bookId?.trim();
  if (!bookId) throw new Error('Cannot create a map without an active book.');
  const name = input.name?.trim();
  if (!name) throw new Error('Map name is required.');

  const [existingMaps, existingLocations] = await Promise.all([
    listWorldMapsForBook(bookId, repo),
    listMapLocationsForBook(bookId, repo),
  ]);

  if (input.parentMapId) {
    const check = validateMapParent({
      candidateParentMapId: input.parentMapId,
      bookId,
      allBookMaps: existingMaps,
    });
    if (!check.valid) throw new Error(check.reason);
  }
  if (input.parentLocationId) {
    const parentLoc = existingLocations.find((l) => l.id === input.parentLocationId);
    if (!parentLoc || parentLoc.bookId !== bookId) {
      throw new Error('Parent location does not exist in this book.');
    }
  }

  const stored = await storeDeduplicatedMapImageBlob(input.imageBlob, repo, input.explicitDimensions);
  const now = Date.now();
  const map: WorldMapRecord = {
    id: generateMapRecordId('map'),
    bookId,
    name,
    description: input.description?.trim() || undefined,
    blobId: stored.blobId,
    mimeType: stored.mimeType,
    fileSize: stored.fileSize,
    width: stored.width,
    height: stored.height,
    mapLevel: input.mapLevel || 'region',
    customMapLevelLabel:
      input.mapLevel === 'custom' ? input.customMapLevelLabel?.trim() || 'Custom' : undefined,
    parentMapId: input.parentMapId || null,
    parentLocationId: input.parentLocationId || null,
    metadata: {
      ...(input.metadata || {}),
      imageSha256: stored.sha256,
    },
    createdAt: now,
    updatedAt: now,
  };

  await saveWorldMapRecord(map, repo);

  // If linked as the interior/child map of a parent location that doesn't have a mapId yet, bind it cleanly
  if (input.parentLocationId) {
    const parentLoc = existingLocations.find((l) => l.id === input.parentLocationId);
    if (parentLoc && !parentLoc.mapId) {
      await saveMapLocationRecord(
        {
          ...parentLoc,
          mapId: map.id,
          updatedAt: now,
        },
        repo
      );
    }
  }

  return { map, deduplicatedBlob: stored.deduplicated };
}

export async function updateWorldMapMetadata(
  mapId: string,
  updates: {
    name?: string;
    description?: string;
    mapLevel?: MapLevelType;
    customMapLevelLabel?: string;
    parentMapId?: string | null;
    parentLocationId?: string | null;
    metadata?: Record<string, any>;
  },
  repo: IAssetRepository = assetRepository
): Promise<WorldMapRecord> {
  const existing = await getWorldMapById(mapId, repo);
  if (!existing) throw new Error(`Map not found: ${mapId}`);

  if (updates.parentMapId !== undefined) {
    const allMaps = await listWorldMapsForBook(existing.bookId, repo);
    const check = validateMapParent({
      mapId: existing.id,
      candidateParentMapId: updates.parentMapId,
      bookId: existing.bookId,
      allBookMaps: allMaps,
    });
    if (!check.valid) throw new Error(check.reason);
  }

  if (updates.parentLocationId) {
    const parentLoc = await getMapLocationById(updates.parentLocationId, repo);
    if (!parentLoc || parentLoc.bookId !== existing.bookId) {
      throw new Error('Parent location does not exist in this book.');
    }
  }

  const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
  if (!nextName) throw new Error('Map name cannot be empty.');
  const nextLevel = updates.mapLevel ?? existing.mapLevel;

  const updated: WorldMapRecord = {
    ...existing,
    name: nextName,
    description:
      updates.description !== undefined ? updates.description.trim() || undefined : existing.description,
    mapLevel: nextLevel,
    customMapLevelLabel:
      nextLevel === 'custom'
        ? (updates.customMapLevelLabel ?? existing.customMapLevelLabel)?.trim() || 'Custom'
        : undefined,
    parentMapId: updates.parentMapId !== undefined ? updates.parentMapId : existing.parentMapId ?? null,
    parentLocationId:
      updates.parentLocationId !== undefined ? updates.parentLocationId : existing.parentLocationId ?? null,
    metadata: updates.metadata !== undefined ? updates.metadata : existing.metadata,
    updatedAt: Date.now(),
  };

  await saveWorldMapRecord(updated, repo);
  return updated;
}

/**
 * Replaces a map's background image while preserving the map ID, all linked locations,
 * and all normalized (0..1) markers. Old image blob is only cleaned up if unreferenced.
 */
export async function replaceWorldMapImage(
  mapId: string,
  newImageBlob: Blob & { name?: string },
  repo: IAssetRepository = assetRepository,
  explicitDimensions?: { width?: number; height?: number }
): Promise<{ map: WorldMapRecord; deduplicatedBlob: boolean }> {
  const existing = await getWorldMapById(mapId, repo);
  if (!existing) throw new Error(`Map not found: ${mapId}`);

  const stored = await storeDeduplicatedMapImageBlob(newImageBlob, repo, explicitDimensions);
  const previousBlobId = existing.blobId;

  const updated: WorldMapRecord = {
    ...existing,
    blobId: stored.blobId,
    mimeType: stored.mimeType,
    fileSize: stored.fileSize,
    width: stored.width,
    height: stored.height,
    metadata: {
      ...(existing.metadata || {}),
      imageSha256: stored.sha256,
    },
    updatedAt: Date.now(),
  };

  await saveWorldMapRecord(updated, repo);

  if (previousBlobId && previousBlobId !== stored.blobId) {
    const stillUsed = await isMapBlobStillReferenced(previousBlobId, updated.id, repo);
    if (!stillUsed) {
      await repo.deleteBlob(previousBlobId);
    }
  }

  return { map: updated, deduplicatedBlob: stored.deduplicated };
}

export interface MapDeletionImpactSummary {
  mapId: string;
  mapName: string;
  markerCountToRemove: number;
  referencingLocationsCount: number;
  childMapsCount: number;
}

export async function inspectWorldMapDeletionImpact(
  mapId: string,
  repo: IAssetRepository = assetRepository
): Promise<MapDeletionImpactSummary> {
  const existing = await getWorldMapById(mapId, repo);
  if (!existing) throw new Error(`Map not found: ${mapId}`);

  const [maps, locations, markers] = await Promise.all([
    listWorldMapsForBook(existing.bookId, repo),
    listMapLocationsForBook(existing.bookId, repo),
    listMapMarkersForBook(existing.bookId, repo),
  ]);

  return {
    mapId: existing.id,
    mapName: existing.name,
    markerCountToRemove: markers.filter((m) => m.mapId === mapId).length,
    referencingLocationsCount: locations.filter((l) => l.mapId === mapId).length,
    childMapsCount: maps.filter((m) => m.parentMapId === mapId).length,
  };
}

/**
 * Safely deletes a visual map record:
 * - Removes markers placed ON this map.
 * - Clears `location.mapId` for locations whose interior map was this map (NEVER deletes location records!).
 * - Re-parents any child maps to this map's `parentMapId` (or null) so they are never orphaned.
 * - Garbage-collects the map image blob ONLY if no other map/asset references it.
 */
export async function deleteWorldMapSafe(
  mapId: string,
  repo: IAssetRepository = assetRepository
): Promise<MapDeletionImpactSummary> {
  const existing = await getWorldMapById(mapId, repo);
  if (!existing) throw new Error(`Map not found: ${mapId}`);

  const [maps, locations, markers] = await Promise.all([
    listWorldMapsForBook(existing.bookId, repo),
    listMapLocationsForBook(existing.bookId, repo),
    listMapMarkersForBook(existing.bookId, repo),
  ]);

  const now = Date.now();
  const markersOnMap = markers.filter((m) => m.mapId === mapId);
  const locationsLinkedToMap = locations.filter((l) => l.mapId === mapId);
  const childMaps = maps.filter((m) => m.parentMapId === mapId);

  // 1. Delete markers that belonged exclusively to this visual map
  for (const marker of markersOnMap) {
    await deleteMapMarkerRecordOnly(marker.id, repo);
  }

  // 2. Detach location.mapId without deleting or altering any location hierarchy or scene links
  for (const loc of locationsLinkedToMap) {
    await saveMapLocationRecord(
      {
        ...loc,
        mapId: null,
        updatedAt: now,
      },
      repo
    );
  }

  // 3. Re-parent child maps cleanly
  for (const child of childMaps) {
    await saveWorldMapRecord(
      {
        ...child,
        parentMapId: existing.parentMapId || null,
        updatedAt: now,
      },
      repo
    );
  }

  // 4. Delete the map record
  await deleteWorldMapRecordOnly(mapId, repo);

  // 5. Garbage-collect unreferenced blob
  if (existing.blobId) {
    const stillUsed = await isMapBlobStillReferenced(existing.blobId, mapId, repo);
    if (!stillUsed) {
      await repo.deleteBlob(existing.blobId);
    }
  }

  return {
    mapId: existing.id,
    mapName: existing.name,
    markerCountToRemove: markersOnMap.length,
    referencingLocationsCount: locationsLinkedToMap.length,
    childMapsCount: childMaps.length,
  };
}

export interface CreateMapLocationInput {
  bookId: string;
  name: string;
  description?: string;
  parentLocationId?: string | null;
  locationType?: LocationType;
  customLocationTypeLabel?: string;
  mapId?: string | null;
  visualAssetId?: string | null;
  visualAssetIds?: string[];
  physicalLocationKey?: string | null;
  visibility?: LocationVisibility;
  associatedSceneIds?: string[];
  metadata?: Record<string, any>;
}

export async function createMapLocation(
  input: CreateMapLocationInput,
  repo: IAssetRepository = assetRepository
): Promise<MapLocationRecord> {
  const bookId = input.bookId?.trim();
  if (!bookId) throw new Error('Book ID is required to create a location.');
  const name = input.name?.trim();
  if (!name) throw new Error('Location name is required.');

  const allBookLocations = await listMapLocationsForBook(bookId, repo);
  const check = validateLocationParent({
    candidateParentId: input.parentLocationId || null,
    bookId,
    allBookLocations,
  });
  if (!check.valid) throw new Error(check.reason);

  if (input.mapId) {
    const targetMap = await getWorldMapById(input.mapId, repo);
    if (!targetMap || targetMap.bookId !== bookId) {
      throw new Error('Associated map does not exist in this book.');
    }
  }

  const normalizedVisualAssetIds = Array.from(
    new Set(
      [...(input.visualAssetIds || []), ...(input.visualAssetId ? [input.visualAssetId] : [])].filter(
        Boolean
      )
    )
  );

  const now = Date.now();
  const locationType = input.locationType || 'region';
  const record: MapLocationRecord = {
    id: generateMapRecordId('loc'),
    bookId,
    name,
    description: input.description?.trim() || '',
    parentLocationId: input.parentLocationId || null,
    locationType,
    customLocationTypeLabel:
      locationType === 'custom' ? input.customLocationTypeLabel?.trim() || 'Custom' : undefined,
    mapId: input.mapId || null,
    visualAssetId: input.visualAssetId || normalizedVisualAssetIds[0] || null,
    visualAssetIds: normalizedVisualAssetIds.length > 0 ? normalizedVisualAssetIds : undefined,
    physicalLocationKey: input.physicalLocationKey?.trim() || null,
    visibility: input.visibility || 'always_visible',
    associatedSceneIds: Array.from(new Set((input.associatedSceneIds || []).filter(Boolean))),
    metadata: input.metadata || undefined,
    createdAt: now,
    updatedAt: now,
  };

  await saveMapLocationRecord(record, repo);
  return record;
}

export async function updateMapLocation(
  locationId: string,
  updates: Partial<
    Pick<
      MapLocationRecord,
      | 'name'
      | 'description'
      | 'parentLocationId'
      | 'locationType'
      | 'customLocationTypeLabel'
      | 'mapId'
      | 'visualAssetId'
      | 'visualAssetIds'
      | 'physicalLocationKey'
      | 'visibility'
      | 'associatedSceneIds'
      | 'metadata'
    >
  >,
  repo: IAssetRepository = assetRepository
): Promise<MapLocationRecord> {
  const existing = await getMapLocationById(locationId, repo);
  if (!existing) throw new Error(`Location not found: ${locationId}`);

  if (updates.parentLocationId !== undefined) {
    const allBookLocations = await listMapLocationsForBook(existing.bookId, repo);
    const check = validateLocationParent({
      locationId: existing.id,
      candidateParentId: updates.parentLocationId,
      bookId: existing.bookId,
      allBookLocations,
    });
    if (!check.valid) throw new Error(check.reason);
  }

  if (updates.mapId) {
    const targetMap = await getWorldMapById(updates.mapId, repo);
    if (!targetMap || targetMap.bookId !== existing.bookId) {
      throw new Error('Associated map does not exist in this book.');
    }
  }

  const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
  if (!nextName) throw new Error('Location name cannot be empty.');
  const nextType = updates.locationType ?? existing.locationType;

  const nextVisualAssetId =
    updates.visualAssetId !== undefined ? updates.visualAssetId || null : existing.visualAssetId ?? null;
  let nextVisualAssetIds = existing.visualAssetIds;
  if (updates.visualAssetIds !== undefined) {
    const cleaned = Array.from(
      new Set(
        [...updates.visualAssetIds, ...(nextVisualAssetId ? [nextVisualAssetId] : [])].filter(Boolean)
      )
    );
    nextVisualAssetIds = cleaned.length > 0 ? cleaned : undefined;
  } else if (updates.visualAssetId === null) {
    nextVisualAssetIds = undefined;
  } else if (updates.visualAssetId) {
    nextVisualAssetIds = Array.from(
      new Set([...(existing.visualAssetIds || []), updates.visualAssetId].filter(Boolean))
    );
  }

  const nextPhysicalLocationKey =
    updates.physicalLocationKey !== undefined
      ? updates.physicalLocationKey?.trim() || null
      : updates.visualAssetId === null
      ? null
      : existing.physicalLocationKey ?? null;

  const updated: MapLocationRecord = {
    ...existing,
    name: nextName,
    description: updates.description !== undefined ? updates.description : existing.description,
    parentLocationId:
      updates.parentLocationId !== undefined
        ? updates.parentLocationId || null
        : existing.parentLocationId ?? null,
    locationType: nextType,
    customLocationTypeLabel:
      nextType === 'custom'
        ? (updates.customLocationTypeLabel ?? existing.customLocationTypeLabel)?.trim() || 'Custom'
        : undefined,
    mapId: updates.mapId !== undefined ? updates.mapId || null : existing.mapId ?? null,
    visualAssetId: nextVisualAssetId,
    visualAssetIds: nextVisualAssetIds,
    physicalLocationKey: nextPhysicalLocationKey,
    visibility: updates.visibility ?? existing.visibility,
    associatedSceneIds:
      updates.associatedSceneIds !== undefined
        ? Array.from(new Set(updates.associatedSceneIds.filter(Boolean)))
        : existing.associatedSceneIds,
    metadata: updates.metadata !== undefined ? updates.metadata : existing.metadata,
    updatedAt: Date.now(),
  };

  await saveMapLocationRecord(updated, repo);
  return updated;
}

// ============================================================================
// Location Asset (BackgroundAsset) Hierarchy Integration
// ============================================================================

export interface ResolvedLocationVisualAssetMeta {
  physicalLocationName: string;
  physicalLocationKey: string;
  category: string;
  primaryAssetId: string;
  variantAssetIds: string[];
}

/**
 * Resolves the canonical physical location identity and all sibling visual variants
 * (e.g., Day / Night / Weather) for a NovelCraft Location Asset (BackgroundAsset).
 */
export function resolveLocationVisualAssetMeta(
  asset: BackgroundAsset,
  allBookBackgrounds: BackgroundAsset[] = []
): ResolvedLocationVisualAssetMeta {
  const org = resolveBackgroundOrganization(asset);
  const variantIds = new Set<string>([asset.id]);
  for (const candidate of allBookBackgrounds) {
    const candidateOrg = resolveBackgroundOrganization(candidate);
    if (candidateOrg.physicalLocationKey === org.physicalLocationKey) {
      variantIds.add(candidate.id);
    }
  }
  return {
    physicalLocationName: org.physicalLocation || asset.name,
    physicalLocationKey: org.physicalLocationKey,
    category: org.category,
    primaryAssetId: asset.id,
    variantAssetIds: Array.from(variantIds),
  };
}

/**
 * Finds an existing MapLocationRecord in the book that is already linked to the given
 * Location Asset (by exact asset ID, variant list, or matching physicalLocationKey).
 */
export function findExistingLocationForVisualAsset(params: {
  asset: BackgroundAsset;
  allBookLocations: MapLocationRecord[];
  allBookBackgrounds?: BackgroundAsset[];
}): MapLocationRecord | null {
  const { asset, allBookLocations, allBookBackgrounds = [] } = params;
  const meta = resolveLocationVisualAssetMeta(asset, allBookBackgrounds);
  const variantSet = new Set(meta.variantAssetIds);

  return (
    allBookLocations.find((loc) => {
      if (loc.visualAssetId && variantSet.has(loc.visualAssetId)) return true;
      if (loc.visualAssetIds?.some((id) => variantSet.has(id))) return true;
      if (loc.physicalLocationKey && loc.physicalLocationKey === meta.physicalLocationKey) return true;
      return false;
    }) || null
  );
}

/**
 * Checks whether a Location Asset (or any visual variant of the same physical place)
 * is already assigned as a direct child under the given parentLocationId.
 */
export function isLocationAssetAssignedUnderParent(params: {
  asset: BackgroundAsset;
  parentLocationId: string | null;
  allBookLocations: MapLocationRecord[];
  allBookBackgrounds?: BackgroundAsset[];
}): { assigned: boolean; existingLocation: MapLocationRecord | null } {
  const { asset, parentLocationId, allBookLocations, allBookBackgrounds = [] } = params;
  const normalizedParent = parentLocationId || null;
  const meta = resolveLocationVisualAssetMeta(asset, allBookBackgrounds);
  const variantSet = new Set(meta.variantAssetIds);

  const match =
    allBookLocations.find((loc) => {
      if ((loc.parentLocationId || null) !== normalizedParent) return false;
      if (loc.visualAssetId && variantSet.has(loc.visualAssetId)) return true;
      if (loc.visualAssetIds?.some((id) => variantSet.has(id))) return true;
      if (loc.physicalLocationKey && loc.physicalLocationKey === meta.physicalLocationKey) return true;
      return false;
    }) || null;

  return { assigned: Boolean(match), existingLocation: match };
}

/**
 * Suggests a sensible default LocationType when creating a hierarchy node from a BackgroundAsset.
 */
export function inferLocationTypeForAsset(
  asset: BackgroundAsset,
  parentLocation?: MapLocationRecord | null
): LocationType {
  const text = `${asset.physicalLocation || ''} ${asset.name || ''} ${asset.category || ''}`.toLowerCase();
  if (asset.environment === 'outdoor') {
    if (/\b(village|town|hamlet|settlement)\b/.test(text)) return 'village';
    if (/\b(city|capital|metropolis|harbor|port)\b/.test(text)) return 'city';
    if (/\b(region|province|valley|highlands|territory)\b/.test(text)) return 'region';
    if (/\b(castle|palace|tower|manor|academy|abbey|fortress|keep|cathedral|station)\b/.test(text)) {
      return 'building';
    }
    return 'outdoor';
  }
  if (/\b(floor|level|deck|wing|corridor|hallway)\b/.test(text)) return 'floor';
  if (parentLocation?.locationType === 'floor' || parentLocation?.locationType === 'building') {
    return 'room';
  }
  if (/\b(city|district|market|plaza|square)\b/.test(text)) return 'city';
  if (/\b(village|town|street|alley|lane)\b/.test(text)) return 'village';
  if (/\b(grounds|forest|lake|garden|courtyard|meadow|mountain|cliff|beach|road|path)\b/.test(text)) {
    return 'outdoor';
  }
  return 'room';
}

export interface AssignLocationAssetAsChildInput {
  bookId: string;
  asset: BackgroundAsset;
  parentLocationId?: string | null;
  allBookBackgrounds?: BackgroundAsset[];
  locationType?: LocationType;
  customLocationTypeLabel?: string;
  visibility?: LocationVisibility;
  description?: string;
}

/**
 * Assigns an existing NovelCraft Location Asset (BackgroundAsset) as a child location
 * under `parentLocationId`:
 * - Blocks duplicate assignments under the same parent (including alternate visual variants
 *   of the same physical location).
 * - If the Location Asset is already linked to a MapLocationRecord elsewhere in the book,
 *   reuses that record's stable ID and moves it cleanly under the new parent (with cycle validation).
 * - Otherwise creates a new MapLocationRecord referencing the existing Location Asset.
 */
export async function assignLocationAssetAsChild(
  input: AssignLocationAssetAsChildInput,
  repo: IAssetRepository = assetRepository
): Promise<{ location: MapLocationRecord; reusedExisting: boolean }> {
  const bookId = input.bookId?.trim();
  if (!bookId) throw new Error('Book ID is required.');
  const targetParentId = input.parentLocationId || null;
  const allBookBackgrounds =
    input.allBookBackgrounds && input.allBookBackgrounds.length > 0
      ? input.allBookBackgrounds
      : await repo.getBackgrounds();
  const allBookLocations = await listMapLocationsForBook(bookId, repo);

  const meta = resolveLocationVisualAssetMeta(input.asset, allBookBackgrounds);

  const dupCheck = isLocationAssetAssignedUnderParent({
    asset: input.asset,
    parentLocationId: targetParentId,
    allBookLocations,
    allBookBackgrounds,
  });
  if (dupCheck.assigned) {
    throw new Error(
      `"${meta.physicalLocationName}" is already assigned under this parent location.`
    );
  }

  const existingLinked = findExistingLocationForVisualAsset({
    asset: input.asset,
    allBookLocations,
    allBookBackgrounds,
  });

  if (existingLinked) {
    const parentCheck = validateLocationParent({
      locationId: existingLinked.id,
      candidateParentId: targetParentId,
      bookId,
      allBookLocations,
    });
    if (!parentCheck.valid) {
      throw new Error(parentCheck.reason);
    }

    const mergedVariantIds = Array.from(
      new Set([
        ...(existingLinked.visualAssetIds || []),
        ...meta.variantAssetIds,
        input.asset.id,
      ])
    );

    const updated = await updateMapLocation(
      existingLinked.id,
      {
        parentLocationId: targetParentId,
        visualAssetId: input.asset.id,
        visualAssetIds: mergedVariantIds,
        physicalLocationKey: meta.physicalLocationKey,
        ...(input.locationType ? { locationType: input.locationType } : {}),
        ...(input.locationType === 'custom' && input.customLocationTypeLabel
          ? { customLocationTypeLabel: input.customLocationTypeLabel }
          : {}),
        ...(input.visibility ? { visibility: input.visibility } : {}),
      },
      repo
    );
    return { location: updated, reusedExisting: true };
  }

  const created = await createMapLocation(
    {
      bookId,
      name: meta.physicalLocationName,
      description: input.description ?? '',
      parentLocationId: targetParentId,
      locationType: input.locationType || inferLocationTypeForAsset(input.asset),
      customLocationTypeLabel: input.customLocationTypeLabel,
      visualAssetId: input.asset.id,
      visualAssetIds: meta.variantAssetIds,
      physicalLocationKey: meta.physicalLocationKey,
      visibility: input.visibility || 'always_visible',
    },
    repo
  );
  return { location: created, reusedExisting: false };
}

export interface CreateLocationWithOptionalVisualAssetInput {
  bookId: string;
  name: string;
  description?: string;
  parentLocationId?: string | null;
  locationType?: LocationType;
  customLocationTypeLabel?: string;
  visibility?: LocationVisibility;
  imageBlob?: (Blob & { name?: string }) | null;
  assetCategory?: string;
  assetEnvironment?: SceneEnvironmentType;
  explicitDimensions?: { width?: number; height?: number };
}

/**
 * Creates a new physical MapLocationRecord and, when an image is provided, also registers
 * a real book-scoped BackgroundAsset in NovelCraft's Location Assets library (`backgrounds` + `blobs`)
 * and links them cleanly via `visualAssetId` / `visualAssetIds` / `physicalLocationKey`.
 */
export async function createLocationWithOptionalVisualAsset(
  input: CreateLocationWithOptionalVisualAssetInput,
  repo: IAssetRepository = assetRepository
): Promise<{
  location: MapLocationRecord;
  createdBackgroundAsset: BackgroundAsset | null;
}> {
  const bookId = input.bookId?.trim();
  if (!bookId) throw new Error('Book ID is required.');
  const name = input.name?.trim();
  if (!name) throw new Error('Location name is required.');

  let createdBackgroundAsset: BackgroundAsset | null = null;
  let visualAssetId: string | null = null;
  let visualAssetIds: string[] | undefined = undefined;
  let physicalLocationKey: string | null = null;

  if (input.imageBlob) {
    const stored = await storeDeduplicatedMapImageBlob(
      input.imageBlob,
      repo,
      input.explicitDimensions
    );
    const now = Date.now();
    const baseSlug = normalizeAssetSlug(name) || `location_${now.toString(36)}`;
    const existingBgs = await repo.getBackgrounds();
    const existingIds = new Set(existingBgs.map((b) => b.id));
    let bgId = baseSlug;
    if (existingIds.has(bgId)) {
      bgId = `${baseSlug}_${generateMapRecordId('loc').slice(-6)}`;
    }

    const bgAsset: BackgroundAsset = {
      id: bgId,
      name,
      physicalLocation: name,
      category: input.assetCategory?.trim() || undefined,
      tags: [],
      environment: input.assetEnvironment || (input.locationType === 'outdoor' ? 'outdoor' : 'indoor'),
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      blobId: stored.blobId,
      mimeType: stored.mimeType,
      fileSize: stored.fileSize,
      bookId,
      isShared: false,
      createdAt: now,
      updatedAt: now,
    };

    await repo.saveBackground(bgAsset);
    createdBackgroundAsset = bgAsset;
    const meta = resolveLocationVisualAssetMeta(bgAsset, [...existingBgs, bgAsset]);
    visualAssetId = bgAsset.id;
    visualAssetIds = meta.variantAssetIds;
    physicalLocationKey = meta.physicalLocationKey;
  }

  const location = await createMapLocation(
    {
      bookId,
      name,
      description: input.description,
      parentLocationId: input.parentLocationId || null,
      locationType: input.locationType || 'room',
      customLocationTypeLabel: input.customLocationTypeLabel,
      visualAssetId,
      visualAssetIds,
      physicalLocationKey,
      visibility: input.visibility || 'always_visible',
    },
    repo
  );

  return { location, createdBackgroundAsset };
}

/**
 * Deletes an independent location record safely:
 * - Removes markers referencing this location.
 * - Re-parents child locations to this location's parent (so child locations are never orphaned).
 * - Clears `parentLocationId` on any map pointing to this location (never deletes maps or scenes).
 */
export async function deleteMapLocationSafe(
  locationId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  const existing = await getMapLocationById(locationId, repo);
  if (!existing) return;

  const [allBookMaps, allBookLocations, allBookMarkers] = await Promise.all([
    listWorldMapsForBook(existing.bookId, repo),
    listMapLocationsForBook(existing.bookId, repo),
    listMapMarkersForBook(existing.bookId, repo),
  ]);
  const now = Date.now();

  for (const marker of allBookMarkers.filter((m) => m.locationId === locationId)) {
    await deleteMapMarkerRecordOnly(marker.id, repo);
  }

  for (const child of allBookLocations.filter((l) => l.parentLocationId === locationId)) {
    await saveMapLocationRecord(
      {
        ...child,
        parentLocationId: existing.parentLocationId || null,
        updatedAt: now,
      },
      repo
    );
  }

  for (const map of allBookMaps.filter((m) => m.parentLocationId === locationId)) {
    await saveWorldMapRecord(
      {
        ...map,
        parentLocationId: null,
        updatedAt: now,
      },
      repo
    );
  }

  await deleteMapLocationRecordOnly(locationId, repo);
}

export interface CreateMapMarkerInput {
  bookId: string;
  mapId: string;
  locationId: string;
  x: number;
  y: number;
  labelOverride?: string;
  styleOverride?: string;
  metadata?: Record<string, any>;
}

export async function createMapMarker(
  input: CreateMapMarkerInput,
  repo: IAssetRepository = assetRepository
): Promise<MapMarkerRecord> {
  const [map, location] = await Promise.all([
    getWorldMapById(input.mapId, repo),
    getMapLocationById(input.locationId, repo),
  ]);
  if (!map || map.bookId !== input.bookId) {
    throw new Error('Cannot place marker: target map does not exist in this book.');
  }
  if (!location || location.bookId !== input.bookId) {
    throw new Error('Cannot place marker: target location does not exist in this book.');
  }

  const now = Date.now();
  const marker: MapMarkerRecord = {
    id: generateMapRecordId('mkr'),
    bookId: input.bookId,
    mapId: input.mapId,
    locationId: input.locationId,
    x: clampNormalizedCoord(input.x),
    y: clampNormalizedCoord(input.y),
    labelOverride: input.labelOverride?.trim() || undefined,
    styleOverride: input.styleOverride?.trim() || undefined,
    metadata: input.metadata || undefined,
    createdAt: now,
    updatedAt: now,
  };

  await saveMapMarkerRecord(marker, repo);
  return marker;
}

export async function moveMapMarker(
  markerId: string,
  x: number,
  y: number,
  repo: IAssetRepository = assetRepository
): Promise<MapMarkerRecord> {
  const existing = await getMapMarkerById(markerId, repo);
  if (!existing) throw new Error(`Map marker not found: ${markerId}`);

  const updated: MapMarkerRecord = {
    ...existing,
    x: clampNormalizedCoord(x),
    y: clampNormalizedCoord(y),
    updatedAt: Date.now(),
  };
  await saveMapMarkerRecord(updated, repo);
  return updated;
}

export async function updateMapMarker(
  markerId: string,
  updates: Partial<Pick<MapMarkerRecord, 'x' | 'y' | 'labelOverride' | 'styleOverride' | 'metadata'>>,
  repo: IAssetRepository = assetRepository
): Promise<MapMarkerRecord> {
  const existing = await getMapMarkerById(markerId, repo);
  if (!existing) throw new Error(`Map marker not found: ${markerId}`);

  const updated: MapMarkerRecord = {
    ...existing,
    x: updates.x !== undefined ? clampNormalizedCoord(updates.x) : existing.x,
    y: updates.y !== undefined ? clampNormalizedCoord(updates.y) : existing.y,
    labelOverride:
      updates.labelOverride !== undefined
        ? updates.labelOverride.trim() || undefined
        : existing.labelOverride,
    styleOverride:
      updates.styleOverride !== undefined
        ? updates.styleOverride.trim() || undefined
        : existing.styleOverride,
    metadata: updates.metadata !== undefined ? updates.metadata : existing.metadata,
    updatedAt: Date.now(),
  };
  await saveMapMarkerRecord(updated, repo);
  return updated;
}

/**
 * Removes ONLY the marker pin from the map. Never deletes the referenced location record.
 */
export async function deleteMapMarkerOnly(
  markerId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  await deleteMapMarkerRecordOnly(markerId, repo);
}

/**
 * Deletes all world maps, locations, and markers belonging to a specific book
 * (invoked during BookManagerService.deleteBook). Never touches other books or shared assets.
 */
export async function deleteAllMapDataForBook(
  bookId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  const [maps, locations, markers] = await Promise.all([
    listWorldMapsForBook(bookId, repo),
    listMapLocationsForBook(bookId, repo),
    listMapMarkersForBook(bookId, repo),
  ]);

  for (const marker of markers) {
    await deleteMapMarkerRecordOnly(marker.id, repo);
  }
  for (const location of locations) {
    await deleteMapLocationRecordOnly(location.id, repo);
  }
  for (const map of maps) {
    await deleteWorldMapRecordOnly(map.id, repo);
    if (map.blobId) {
      const stillUsed = await isMapBlobStillReferenced(map.blobId, map.id, repo);
      if (!stillUsed) {
        await repo.deleteBlob(map.blobId);
      }
    }
  }
}

// ============================================================================
// Book Package (.novelcraft) Serialization & Deserialization
// ============================================================================

async function mapBlobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  const arrayBuffer = await blob.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  return `data:${blob.type || 'image/png'};base64,${buffer.toString('base64')}`;
}

function mapBase64ToBlob(dataUri: string): Blob {
  const parts = dataUri.split(';base64,');
  const contentType = parts[0]?.split(':')[1] || 'image/png';
  const encoded = parts[1] || '';
  if (typeof Buffer !== 'undefined') {
    const buffer = Buffer.from(encoded, 'base64');
    return new Blob([buffer], { type: contentType });
  }
  const atobFn = typeof window !== 'undefined' ? window.atob : (globalThis as any).atob;
  const raw = atobFn(encoded);
  const uInt8Array = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) {
    uInt8Array[i] = raw.charCodeAt(i);
  }
  return new Blob([uInt8Array], { type: contentType });
}

export async function serializeWorldMapForExport(
  map: WorldMapRecord,
  repo: IAssetRepository = assetRepository
): Promise<SerializedWorldMapExport | null> {
  const blob = await repo.getBlob(map.blobId);
  if (!blob) return null;
  const base64Data = await mapBlobToBase64(blob);
  const { blobId, ...rest } = map;
  return {
    ...rest,
    originalBlobId: blobId,
    base64Data,
  };
}

export async function importBookMapBundle(params: {
  targetBookId: string;
  shouldRemapIds: boolean;
  worldMaps?: SerializedWorldMapExport[];
  mapLocations?: MapLocationRecord[];
  mapMarkers?: MapMarkerRecord[];
  sceneIdMap: Record<string, string>;
  bgIdMap?: Record<string, string>;
  timestamp: number;
  repo?: IAssetRepository;
}): Promise<{
  mapsImported: number;
  locationsImported: number;
  markersImported: number;
  mapIdMap: Record<string, string>;
  locationIdMap: Record<string, string>;
}> {
  const repo = params.repo ?? assetRepository;
  const incomingMaps = params.worldMaps || [];
  const incomingLocations = params.mapLocations || [];
  const incomingMarkers = params.mapMarkers || [];
  const bgIdMap = params.bgIdMap || {};

  if (incomingMaps.length === 0 && incomingLocations.length === 0 && incomingMarkers.length === 0) {
    return { mapsImported: 0, locationsImported: 0, markersImported: 0, mapIdMap: {}, locationIdMap: {} };
  }

  const [existingMaps, existingLocations, existingMarkers] = await Promise.all([
    listAllWorldMaps(repo),
    listAllMapLocations(repo),
    listAllMapMarkers(repo),
  ]);
  const existingMapIds = new Set(existingMaps.map((m) => m.id));
  const existingLocationIds = new Set(existingLocations.map((l) => l.id));
  const existingMarkerIds = new Set(existingMarkers.map((m) => m.id));

  const mapIdMap: Record<string, string> = {};
  const locationIdMap: Record<string, string> = {};

  for (const map of incomingMaps) {
    const needsNewId = params.shouldRemapIds || existingMapIds.has(map.id);
    mapIdMap[map.id] = needsNewId ? generateMapRecordId('map') : map.id;
  }
  for (const loc of incomingLocations) {
    const needsNewId = params.shouldRemapIds || existingLocationIds.has(loc.id);
    locationIdMap[loc.id] = needsNewId ? generateMapRecordId('loc') : loc.id;
  }

  let mapsImported = 0;
  for (const map of incomingMaps) {
    let blobId = map.originalBlobId || `map_img_${mapIdMap[map.id]}`;
    let mimeType = map.mimeType || 'image/png';
    let fileSize = map.fileSize || 0;
    let width = map.width || 1600;
    let height = map.height || 900;

    if (map.base64Data) {
      const blob = mapBase64ToBlob(map.base64Data);
      const stored = await storeDeduplicatedMapImageBlob(blob, repo, { width, height });
      blobId = stored.blobId;
      mimeType = stored.mimeType;
      fileSize = stored.fileSize;
      width = stored.width;
      height = stored.height;
    }

    const { base64Data: _b64, originalBlobId: _ob, ...rest } = map;
    const restoredMap: WorldMapRecord = {
      ...rest,
      id: mapIdMap[map.id],
      bookId: params.targetBookId,
      blobId,
      mimeType,
      fileSize,
      width,
      height,
      parentMapId: map.parentMapId ? mapIdMap[map.parentMapId] || null : null,
      parentLocationId: map.parentLocationId ? locationIdMap[map.parentLocationId] || null : null,
      updatedAt: params.timestamp,
    };
    await saveWorldMapRecord(restoredMap, repo);
    mapsImported++;
  }

  let locationsImported = 0;
  for (const loc of incomingLocations) {
    const remappedVisualAssetId = loc.visualAssetId
      ? bgIdMap[loc.visualAssetId] || loc.visualAssetId
      : null;
    const remappedVisualAssetIds = loc.visualAssetIds?.length
      ? Array.from(
          new Set(loc.visualAssetIds.map((bid) => bgIdMap[bid] || bid).filter(Boolean))
        )
      : undefined;

    const restoredLoc: MapLocationRecord = {
      ...loc,
      id: locationIdMap[loc.id],
      bookId: params.targetBookId,
      parentLocationId: loc.parentLocationId ? locationIdMap[loc.parentLocationId] || null : null,
      mapId: loc.mapId ? mapIdMap[loc.mapId] || null : null,
      visualAssetId: remappedVisualAssetId,
      visualAssetIds: remappedVisualAssetIds,
      associatedSceneIds: (loc.associatedSceneIds || [])
        .map((sid) => params.sceneIdMap[sid] || sid)
        .filter(Boolean),
      updatedAt: params.timestamp,
    };
    await saveMapLocationRecord(restoredLoc, repo);
    locationsImported++;
  }

  let markersImported = 0;
  for (const marker of incomingMarkers) {
    const targetMapId = mapIdMap[marker.mapId];
    const targetLocationId = locationIdMap[marker.locationId];
    if (!targetMapId || !targetLocationId) continue;
    const needsNewId = params.shouldRemapIds || existingMarkerIds.has(marker.id);
    const restoredMarker: MapMarkerRecord = {
      ...marker,
      id: needsNewId ? generateMapRecordId('mkr') : marker.id,
      bookId: params.targetBookId,
      mapId: targetMapId,
      locationId: targetLocationId,
      x: clampNormalizedCoord(marker.x),
      y: clampNormalizedCoord(marker.y),
      updatedAt: params.timestamp,
    };
    await saveMapMarkerRecord(restoredMarker, repo);
    markersImported++;
  }

  return { mapsImported, locationsImported, markersImported, mapIdMap, locationIdMap };
}
