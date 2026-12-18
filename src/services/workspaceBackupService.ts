import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  CharacterExpression,
  EncryptedWorkspaceCredentials,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
  WorkspaceBackupBlobRecord,
  WorkspaceBackupCounts,
  WorkspaceBackupCredentialPayload,
  WorkspaceBackupFooter,
  WorkspaceBackupHeader,
  WorkspaceBackupMetadata,
  WorkspaceBackupPreview,
  WorkspaceBackupProgress,
  WorkspaceRestoreCategoryCounts,
  WorkspaceRestoreResult,
  DiaryEntry,
  CustomFontAsset,
  InteractionAsset,
  WorldMapRecord,
  MapLocationRecord,
  MapMarkerRecord,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import {
  normalizeAssetSlug,
  resolveBackgroundAsset,
  resolveCharacterAsset,
} from './assetMatcher';
import {
  FISH_AUDIO_SETTINGS_STORAGE_KEY,
  FishAudioStoredSettings,
  remapBookVoiceRouting,
} from '../config/characterVoices';
import { PLAYER_PROFILE_STORAGE_KEY_PREFIX } from './playerCharacterProfileService';
import { remapBookCanonCodex } from './bookCanonCodexService';
import {
  DIARY_ENTRIES_FALLBACK_SETTING_KEY,
  getAllDiaryEntries,
  saveDiaryEntryRecord,
  deleteDiaryEntryRecord,
} from './diaryService';
import {
  CUSTOM_FONTS_FALLBACK_SETTING_KEY,
  listCustomFonts,
} from './customFontService';
import { DEFAULT_PARCHMENT_BLOB_ID } from './diaryTimelineService';
import {
  INTERACTION_ASSETS_FALLBACK_SETTING_KEY,
  collectInteractionBlobIds,
  deleteInteractionAsset,
  listAllInteractionAssets,
  remapInteractionParticipantIds,
  saveInteractionAssetRecord,
} from './interactionAssetService';
import {
  WORLD_MAPS_FALLBACK_SETTING_KEY,
  MAP_LOCATIONS_FALLBACK_SETTING_KEY,
  MAP_MARKERS_FALLBACK_SETTING_KEY,
  collectWorldMapBlobIds,
  deleteMapLocationRecordOnly,
  deleteMapMarkerRecordOnly,
  deleteWorldMapRecordOnly,
  listAllMapLocations,
  listAllMapMarkers,
  listAllWorldMaps,
  saveMapLocationRecord,
  saveMapMarkerRecord,
  saveWorldMapRecord,
} from './worldMapService';
import { remapBookWorldMapState } from './worldMapGameplayService';

export const WORKSPACE_BACKUP_FORMAT = 'novelcraft_workspace_backup' as const;
export const WORKSPACE_BACKUP_VERSION = 1;
export const NOVELCRAFT_APP_VERSION = '1.0.0';
export const WORKSPACE_BACKUP_META_STORAGE_KEY = 'novelcraft_workspace_backup_meta_v1';

const EXCLUDED_SETTING_KEYS = new Set([
  'backup_pre_book_migration',
  'app_imported_sources_fallback',
  DIARY_ENTRIES_FALLBACK_SETTING_KEY,
  CUSTOM_FONTS_FALLBACK_SETTING_KEY,
  INTERACTION_ASSETS_FALLBACK_SETTING_KEY,
  WORLD_MAPS_FALLBACK_SETTING_KEY,
  MAP_LOCATIONS_FALLBACK_SETTING_KEY,
  MAP_MARKERS_FALLBACK_SETTING_KEY,
]);

const KNOWN_SETTING_KEYS = [
  'ai_config',
  'active_book_id',
  'active_story_id',
  'starter_pack_seeded_v1',
  'book_migration_v1_complete',
  'unified_sources_migration_v1_complete',
  'canon_knowledge_collections_v1',
  'canon_external_cache_v1',
];

const PBKDF2_ITERATIONS = 250_000;

export interface LocalStorageLike {
  length?: number;
  key?: (index: number) => string | null;
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
  keys?: () => string[];
}

export interface ExportWorkspaceOptions {
  repo?: IAssetRepository;
  storage?: LocalStorageLike | null;
  includeEncryptedCredentials?: boolean;
  passphrase?: string;
  onProgress?: (progress: WorkspaceBackupProgress) => void;
}

export interface ExportWorkspaceOutput {
  blob: Blob;
  fileName: string;
  fileSize: number;
  header: WorkspaceBackupHeader;
  counts: WorkspaceBackupCounts;
}

export interface RestoreWorkspaceOptions {
  mode: 'merge' | 'replace';
  repo?: IAssetRepository;
  storage?: LocalStorageLike | null;
  passphrase?: string;
  skipEncryptedCredentials?: boolean;
  onProgress?: (progress: WorkspaceBackupProgress) => void;
  /** Test-only hook to simulate a storage failure mid-restore and verify rollback. */
  __simulateFailureAfterClearForTest?: () => void;
}

export interface WorkspaceSafetySnapshot {
  capturedAt: number;
  books: BookRecord[];
  stories: ImportedStoryRecord[];
  importedSources: ImportedSourceRecord[];
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  scenes: SceneConfig[];
  settings: Array<{ key: string; value: any }>;
  blobs: Array<{ id: string; blob: Blob }>;
  localStorageEntries: Array<{ key: string; value: string }>;
  diaryEntries?: DiaryEntry[];
  customFonts?: CustomFontAsset[];
  interactions?: InteractionAsset[];
  worldMaps?: WorldMapRecord[];
  mapLocations?: MapLocationRecord[];
  mapMarkers?: MapMarkerRecord[];
}

const textEncoder = new TextEncoder();

function resolveLocalStorage(storage?: LocalStorageLike | null): LocalStorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
    return (globalThis as any).localStorage as LocalStorageLike;
  }
  return null;
}

function getSubtleCrypto(): SubtleCrypto {
  const c =
    (typeof globalThis !== 'undefined' && globalThis.crypto) ||
    (typeof window !== 'undefined' && window.crypto);
  if (c && c.subtle) {
    return c.subtle;
  }
  throw new Error('Web Crypto API (crypto.subtle) is unavailable in this environment.');
}

function getRandomBytes(length: number): Uint8Array {
  const c =
    (typeof globalThis !== 'undefined' && globalThis.crypto) ||
    (typeof window !== 'undefined' && window.crypto);
  if (!c || !c.getRandomValues) {
    throw new Error('Secure random number generator (crypto.getRandomValues) is unavailable.');
  }
  const bytes = new Uint8Array(length);
  c.getRandomValues(bytes);
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function computeSha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  const digest = await subtle.digest('SHA-256', toArrayBuffer(data));
  return new Uint8Array(digest);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function computeSha256Hex(data: Uint8Array): Promise<string> {
  return bytesToHex(await computeSha256Bytes(data));
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== 'undefined') {
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(ab);
  }
  throw new Error('Unable to read binary Blob in this environment.');
}

function encodeBlobDataUri(bytes: Uint8Array, mimeType: string): string {
  const safeMime = mimeType || 'application/octet-stream';
  return `data:${safeMime};base64,${uint8ToBase64(bytes)}`;
}

function decodeBlobDataUri(dataUri: string, fallbackMimeType?: string): { bytes: Uint8Array; mimeType: string } {
  if (!dataUri || typeof dataUri !== 'string') {
    throw new Error('Corrupted blob record: missing base64 data.');
  }
  const sepIndex = dataUri.indexOf(';base64,');
  let mimeType = fallbackMimeType || 'image/png';
  let base64Part = dataUri;
  if (sepIndex !== -1) {
    const header = dataUri.slice(0, sepIndex);
    if (header.startsWith('data:')) {
      mimeType = header.slice(5) || mimeType;
    }
    base64Part = dataUri.slice(sepIndex + 8);
  }
  const bytes = base64ToUint8(base64Part);
  return { bytes, mimeType };
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Derive an AES-256-GCM key using PBKDF2-SHA256 and encrypt credentials cleanly via Web Crypto API.
 */
export async function encryptCredentialsAesGcm(
  payload: WorkspaceBackupCredentialPayload,
  passphrase: string
): Promise<EncryptedWorkspaceCredentials> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters to encrypt API credentials.');
  }
  const subtle = getSubtleCrypto();
  const salt = getRandomBytes(16);
  const iv = getRandomBytes(12);
  const keyMaterial = await subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(plaintext)
  );
  return {
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltBase64: uint8ToBase64(salt),
    ivBase64: uint8ToBase64(iv),
    ciphertextBase64: uint8ToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptCredentialsAesGcm(
  encrypted: EncryptedWorkspaceCredentials,
  passphrase: string
): Promise<WorkspaceBackupCredentialPayload> {
  if (!passphrase) {
    throw new Error('Passphrase is required to decrypt saved API credentials.');
  }
  if (
    encrypted.algorithm !== 'AES-256-GCM' ||
    encrypted.kdf !== 'PBKDF2-SHA256' ||
    !encrypted.saltBase64 ||
    !encrypted.ivBase64 ||
    !encrypted.ciphertextBase64
  ) {
    throw new Error('Unsupported or corrupted encrypted credential payload.');
  }
  const subtle = getSubtleCrypto();
  const salt = base64ToUint8(encrypted.saltBase64);
  const iv = base64ToUint8(encrypted.ivBase64);
  const ciphertext = base64ToUint8(encrypted.ciphertextBase64);
  const iterations = Number.isFinite(encrypted.iterations) && encrypted.iterations >= 10000
    ? encrypted.iterations
    : PBKDF2_ITERATIONS;

  const keyMaterial = await subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  try {
    const plaintextBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ciphertext)
    );
    const jsonStr = new TextDecoder().decode(plaintextBuf);
    const parsed = JSON.parse(jsonStr);
    return parsed as WorkspaceBackupCredentialPayload;
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted credential block.');
  }
}

export function sanitizeAiConfigForBackup(config?: AiProviderConfig | null): AiProviderConfig | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const clone: Record<string, any> = { ...config };
  delete clone.deepseekApiKey;
  delete clone.fishAudioApiKey;
  delete clone.geminiApiKey;
  delete clone.apiKey;
  return clone as AiProviderConfig;
}

function sanitizeBookForBackup(book: BookRecord): BookRecord {
  return {
    ...book,
    ...(book.aiConfiguration
      ? { aiConfiguration: sanitizeAiConfigForBackup(book.aiConfiguration) }
      : {}),
  };
}

function sanitizeSettingForBackup(key: string, value: any): any {
  if (key === 'ai_config' && value && typeof value === 'object') {
    return sanitizeAiConfigForBackup(value as AiProviderConfig);
  }
  return value;
}

function collectCharacterBlobIds(char: CharacterAsset, target: Set<string>): void {
  const collectSeasonal = (cfg?: CharacterAsset['seasonalOutfitConfig']) => {
    if (cfg?.winterOuterwear?.jacket?.blobId) target.add(cfg.winterOuterwear.jacket.blobId);
    if (cfg?.winterOuterwear?.scarf?.blobId) target.add(cfg.winterOuterwear.scarf.blobId);
  };
  collectSeasonal(char.seasonalOutfitConfig);

  for (const expr of Object.values(char.expressions || {})) {
    if (expr?.blobId) target.add(expr.blobId);
  }
  for (const entry of Object.values(char.ageAppearances || {})) {
    collectSeasonal(entry.seasonalOutfitConfig);
    for (const expr of Object.values(entry.expressions || {})) {
      if (expr?.blobId) target.add(expr.blobId);
    }
    for (const outfit of Object.values(entry.outfits || {})) {
      for (const expr of Object.values(outfit.expressions || {})) {
        if (expr?.blobId) target.add(expr.blobId);
      }
    }
    for (const variant of Object.values(entry.variants || {})) {
      collectSeasonal(variant.seasonalOutfitConfig);
      for (const expr of Object.values(variant.expressions || {})) {
        if (expr?.blobId) target.add(expr.blobId);
      }
      for (const outfit of Object.values(variant.outfits || {})) {
        for (const expr of Object.values(outfit.expressions || {})) {
          if (expr?.blobId) target.add(expr.blobId);
        }
      }
    }
  }
  for (const hist of char.appearanceHistory || []) {
    for (const expr of Object.values(hist.expressionsSnapshot || {})) {
      if (expr?.blobId) target.add(expr.blobId);
    }
    for (const outfit of Object.values(hist.outfitsSnapshot || {})) {
      for (const expr of Object.values(outfit.expressions || {})) {
        if (expr?.blobId) target.add(expr.blobId);
      }
    }
  }
}

function collectNovelCraftLocalStorage(storage: LocalStorageLike | null): Array<{ key: string; value: string }> {
  if (!storage) return [];
  const entries: Array<{ key: string; value: string }> = [];
  const seen = new Set<string>();

  const considerKey = (key: string | null) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    if (!key.startsWith('novelcraft_')) return;
    if (key === WORKSPACE_BACKUP_META_STORAGE_KEY) return;
    const val = storage.getItem(key);
    if (typeof val === 'string') {
      entries.push({ key, value: val });
    }
  };

  if (typeof storage.keys === 'function') {
    for (const k of storage.keys()) considerKey(k);
  } else if (typeof storage.length === 'number' && typeof storage.key === 'function') {
    for (let i = 0; i < storage.length; i++) {
      considerKey(storage.key(i));
    }
  } else {
    considerKey(FISH_AUDIO_SETTINGS_STORAGE_KEY);
    considerKey(`${PLAYER_PROFILE_STORAGE_KEY_PREFIX}_default`);
  }

  return entries.sort((a, b) => a.key.localeCompare(b.key));
}

async function readAllSettingsFromRepo(repo: IAssetRepository): Promise<Array<{ key: string; value: any }>> {
  if (typeof repo.getAllSettings === 'function') {
    const all = await repo.getAllSettings();
    return all.filter(
      (entry) =>
        !EXCLUDED_SETTING_KEYS.has(entry.key) &&
        !entry.key.startsWith('workspace_safety_backup_')
    );
  }

  const results: Array<{ key: string; value: any }> = [];
  for (const key of KNOWN_SETTING_KEYS) {
    const val = await repo.getSetting(key);
    if (val !== null && val !== undefined) {
      results.push({ key, value: val });
    }
  }
  return results;
}

/**
 * Streams a Blob/File line-by-line in 1 MB chunks to avoid loading huge backups into memory.
 */
export async function readBlobLines(
  blob: Blob,
  onLine: (line: string, lineIndex: number) => Promise<void> | void,
  chunkSizeBytes: number = 1024 * 1024
): Promise<void> {
  const decoder = new TextDecoder('utf-8');
  let offset = 0;
  let leftover = '';
  let lineIndex = 0;

  while (offset < blob.size) {
    const end = Math.min(blob.size, offset + chunkSizeBytes);
    const slice = blob.slice(offset, end);
    const bytes = await blobToUint8Array(slice);
    const isLast = end >= blob.size;
    const decoded = decoder.decode(bytes, { stream: !isLast });
    const combined = leftover + decoded;

    let start = 0;
    while (true) {
      const nlIdx = combined.indexOf('\n', start);
      if (nlIdx === -1) break;
      let line = combined.slice(start, nlIdx);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.trim().length > 0) {
        await onLine(line, lineIndex++);
      }
      start = nlIdx + 1;
    }

    leftover = combined.slice(start);
    offset = end;
  }

  const finalRemainder = leftover.endsWith('\r') ? leftover.slice(0, -1) : leftover;
  if (finalRemainder.trim().length > 0) {
    await onLine(finalRemainder, lineIndex++);
  }
}

export function formatWorkspaceFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

export function getLastWorkspaceBackupMetadata(
  storage?: LocalStorageLike | null
): WorkspaceBackupMetadata | null {
  const target = resolveLocalStorage(storage);
  if (!target) return null;
  try {
    const raw = target.getItem(WORKSPACE_BACKUP_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.lastExportedAt) return null;
    return parsed as WorkspaceBackupMetadata;
  } catch {
    return null;
  }
}

function saveLastWorkspaceBackupMetadata(
  meta: WorkspaceBackupMetadata,
  storage?: LocalStorageLike | null
): void {
  const target = resolveLocalStorage(storage);
  if (!target) return;
  try {
    target.setItem(WORKSPACE_BACKUP_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Exports the entire NovelCraft workspace (books, stories, sources, assets, blobs, settings,
 * and NovelCraft LocalStorage keys) into a single checksum-verified `.novelcraft` archive.
 * Processes blobs sequentially one-by-one to keep memory usage bounded.
 */
export async function exportFullWorkspaceBackup(
  options: ExportWorkspaceOptions = {}
): Promise<ExportWorkspaceOutput> {
  const repo = options.repo || assetRepository;
  const storage = resolveLocalStorage(options.storage);
  const emit = options.onProgress;

  emit?.({
    phase: 'preparing',
    percent: 5,
    message: 'Reading books, stories, assets, and workspace settings...',
  });

  const [
    books,
    stories,
    importedSources,
    backgrounds,
    characters,
    scenes,
    rawSettings,
    diaryEntries,
    customFonts,
    interactions,
    worldMaps,
    mapLocations,
    mapMarkers,
  ] = await Promise.all([
    repo.getBooks(),
    repo.getImportedStories(),
    repo.getImportedSources(),
    repo.getBackgrounds(),
    repo.getCharacters(),
    repo.getScenes(),
    readAllSettingsFromRepo(repo),
    getAllDiaryEntries(repo),
    listCustomFonts(repo),
    listAllInteractionAssets(repo),
    listAllWorldMaps(repo),
    listAllMapLocations(repo),
    listAllMapMarkers(repo),
  ]);

  const localStorageEntries = collectNovelCraftLocalStorage(storage);

  // Collect all unique blob IDs without loading any blob binary data yet
  const blobIdSet = new Set<string>();
  if (typeof repo.getAllBlobIds === 'function') {
    for (const id of await repo.getAllBlobIds()) {
      if (id) blobIdSet.add(id);
    }
  }
  for (const bg of backgrounds) {
    if (bg.blobId) blobIdSet.add(bg.blobId);
  }
  for (const char of characters) {
    collectCharacterBlobIds(char, blobIdSet);
  }
  for (const font of customFonts) {
    if (font.blobId) blobIdSet.add(font.blobId);
  }
  for (const bId of collectInteractionBlobIds(interactions)) {
    blobIdSet.add(bId);
  }
  for (const bId of collectWorldMapBlobIds(worldMaps)) {
    blobIdSet.add(bId);
  }
  for (const bk of books) {
    if (bk.diarySettings?.backgroundBlobId) {
      blobIdSet.add(bk.diarySettings.backgroundBlobId);
    }
  }
  if (await repo.getBlob(DEFAULT_PARCHMENT_BLOB_ID)) {
    blobIdSet.add(DEFAULT_PARCHMENT_BLOB_ID);
  }
  const allBlobIds = Array.from(blobIdSet).sort();

  // Optional encrypted credential export (strictly opt-in)
  let encryptedCredentialsBlock: EncryptedWorkspaceCredentials | null = null;
  const includeEncrypted = Boolean(options.includeEncryptedCredentials && options.passphrase);
  if (options.includeEncryptedCredentials && !options.passphrase) {
    throw new Error('Please enter a passphrase (at least 8 characters) to encrypt credentials.');
  }
  if (includeEncrypted && options.passphrase) {
    const globalAi = rawSettings.find((s) => s.key === 'ai_config')?.value as
      | AiProviderConfig
      | undefined;
    const credPayload: WorkspaceBackupCredentialPayload = {
      global: {
        ...(globalAi?.deepseekApiKey ? { deepseekApiKey: globalAi.deepseekApiKey } : {}),
        ...(globalAi?.fishAudioApiKey ? { fishAudioApiKey: globalAi.fishAudioApiKey } : {}),
      },
      books: {},
    };
    for (const b of books) {
      if (b.aiConfiguration?.deepseekApiKey || b.aiConfiguration?.fishAudioApiKey) {
        credPayload.books![b.id] = {
          ...(b.aiConfiguration.deepseekApiKey
            ? { deepseekApiKey: b.aiConfiguration.deepseekApiKey }
            : {}),
          ...(b.aiConfiguration.fishAudioApiKey
            ? { fishAudioApiKey: b.aiConfiguration.fishAudioApiKey }
            : {}),
        };
      }
    }
    encryptedCredentialsBlock = await encryptCredentialsAesGcm(credPayload, options.passphrase);
  }

  // Count actual present blobs while streaming them one by one
  const exportedAt = new Date().toISOString();
  const blobParts: Blob[] = [];
  const lineHashes: Uint8Array[] = [];
  let recordCount = 0;

  const appendRecordLine = async (obj: unknown) => {
    const line = JSON.stringify(obj);
    const utf8 = textEncoder.encode(line);
    const hash = await computeSha256Bytes(utf8);
    lineHashes.push(hash);
    blobParts.push(new Blob([line + '\n'], { type: 'application/x-ndjson' }));
    recordCount++;
  };

  // Pre-verify which blobs actually exist so header counts are 100% accurate
  // Note: we check/stream blobs sequentially after metadata, or build metadata lines first!
  // Let's write placeholder? No — header must be line 1 with accurate counts!
  // Let's stream blobs into temporary parts after counting? Wait: checking existence of blobs or counting as we stream:
  // If we stream blobs into a temporary `blobLineParts` array first, wait: `new Blob([line + '\n'])` is tiny ref,
  // OR even cleaner: check `presentBlobCount`? No, checking twice reads each blob twice. Instead:
  // Write all record lines first, keep `metadataLines` in order, stream blobs into `blobParts`, and PREPEND the header Blob part at index 0 after counts are finalized!
  // Look how clean that is: header line hash just goes at `lineHashes[0]`!

  const placeholderSlot = 0;
  blobParts.push(new Blob([])); // reserved for header
  lineHashes.push(new Uint8Array(32)); // reserved for header hash

  for (const book of books) {
    await appendRecordLine({ recordType: 'book', data: sanitizeBookForBackup(book) });
  }
  for (const story of stories) {
    await appendRecordLine({ recordType: 'story', data: story });
  }
  for (const src of importedSources) {
    await appendRecordLine({ recordType: 'imported_source', data: src });
  }
  for (const bg of backgrounds) {
    await appendRecordLine({ recordType: 'background', data: bg });
  }
  for (const char of characters) {
    await appendRecordLine({ recordType: 'character', data: char });
  }
  for (const scene of scenes) {
    await appendRecordLine({ recordType: 'scene', data: scene });
  }
  for (const entry of diaryEntries) {
    await appendRecordLine({ recordType: 'diary_entry', data: entry });
  }
  for (const font of customFonts) {
    await appendRecordLine({ recordType: 'custom_font', data: font });
  }
  for (const inter of interactions) {
    await appendRecordLine({ recordType: 'interaction', data: inter });
  }
  for (const wm of worldMaps) {
    await appendRecordLine({ recordType: 'world_map', data: wm });
  }
  for (const loc of mapLocations) {
    await appendRecordLine({ recordType: 'map_location', data: loc });
  }
  for (const marker of mapMarkers) {
    await appendRecordLine({ recordType: 'map_marker', data: marker });
  }
  for (const setting of rawSettings) {
    await appendRecordLine({
      recordType: 'setting',
      key: setting.key,
      value: sanitizeSettingForBackup(setting.key, setting.value),
    });
  }
  for (const ls of localStorageEntries) {
    await appendRecordLine({
      recordType: 'local_storage',
      key: ls.key,
      value: ls.value,
    });
  }
  if (encryptedCredentialsBlock) {
    await appendRecordLine({
      recordType: 'encrypted_credentials',
      data: encryptedCredentialsBlock,
    });
  }

  let exportedBlobCount = 0;
  for (let i = 0; i < allBlobIds.length; i++) {
    const blobId = allBlobIds[i];
    const pct =
      allBlobIds.length > 0
        ? 15 + Math.round(((i + 1) / allBlobIds.length) * 75)
        : 85;
    emit?.({
      phase: 'exporting_blobs',
      percent: pct,
      message: `Packaging media asset ${i + 1} of ${allBlobIds.length}...`,
      current: i + 1,
      total: allBlobIds.length,
    });

    const blob = await repo.getBlob(blobId);
    if (!blob) continue;
    const bytes = await blobToUint8Array(blob);
    const blobSha256 = await computeSha256Hex(bytes);
    const mimeType = blob.type || 'image/png';
    const base64Data = encodeBlobDataUri(bytes, mimeType);
    const blobRecord: WorkspaceBackupBlobRecord = {
      blobId,
      mimeType,
      size: bytes.byteLength,
      sha256: blobSha256,
      base64Data,
    };
    await appendRecordLine({ recordType: 'blob', data: blobRecord });
    exportedBlobCount++;
  }

  const counts: WorkspaceBackupCounts = {
    books: books.length,
    stories: stories.length,
    importedSources: importedSources.length,
    backgrounds: backgrounds.length,
    characters: characters.length,
    scenes: scenes.length,
    interactions: interactions.length,
    blobs: exportedBlobCount,
    settingsKeys: rawSettings.length,
    localStorageKeys: localStorageEntries.length,
    diaryEntries: diaryEntries.length,
    customFonts: customFonts.length,
    worldMaps: worldMaps.length,
    mapLocations: mapLocations.length,
    mapMarkers: mapMarkers.length,
  };

  const header: WorkspaceBackupHeader = {
    format: WORKSPACE_BACKUP_FORMAT,
    type: WORKSPACE_BACKUP_FORMAT,
    formatVersion: WORKSPACE_BACKUP_VERSION,
    appVersion: NOVELCRAFT_APP_VERSION,
    exportedAt,
    includesCredentials: includeEncrypted,
    hasEncryptedCredentials: Boolean(encryptedCredentialsBlock),
    counts,
    bookTitles: books.map((b) => b.title),
    excludedItems: [
      ...(includeEncrypted
        ? []
        : ['API keys (Gemini, DeepSeek, Fish Audio) excluded for security']),
      'Temporary blob: object URLs',
      'In-memory TTS audio playback cache',
      'Internal migration snapshots (backup_pre_book_migration)',
    ],
  };

  const headerLine = JSON.stringify(header);
  const headerHash = await computeSha256Bytes(textEncoder.encode(headerLine));
  blobParts[placeholderSlot] = new Blob([headerLine + '\n'], { type: 'application/x-ndjson' });
  lineHashes[placeholderSlot] = headerHash;
  recordCount += 1; // include header in recordCount

  emit?.({
    phase: 'hashing',
    percent: 94,
    message: 'Computing SHA-256 integrity checksum...',
  });

  const payloadSha256 = await computeSha256Hex(concatUint8Arrays(lineHashes));
  const footer: WorkspaceBackupFooter = {
    recordType: 'checksum',
    algorithm: 'SHA-256',
    payloadSha256,
    recordCount,
  };
  blobParts.push(new Blob([JSON.stringify(footer) + '\n'], { type: 'application/x-ndjson' }));

  const finalBlob = new Blob(blobParts, { type: 'application/x-ndjson' });
  const dateStr = exportedAt.slice(0, 10);
  const fileName = `novelcraft_workspace_backup_${dateStr}.novelcraft`;

  saveLastWorkspaceBackupMetadata(
    {
      lastExportedAt: exportedAt,
      fileName,
      fileSize: finalBlob.size,
      counts,
      hasEncryptedCredentials: Boolean(encryptedCredentialsBlock),
    },
    storage
  );

  emit?.({
    phase: 'complete',
    percent: 100,
    message: 'Full workspace backup exported successfully.',
  });

  return {
    blob: finalBlob,
    fileName,
    fileSize: finalBlob.size,
    header,
    counts,
  };
}

function classifyIncompatiblePackageError(obj: any): string | null {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.type === 'novelcraft_book_package' && obj.book && obj.story) {
    return 'This file is an Individual Book package (.novelcraft), not a Full Workspace Backup. Please use "Import Individual Book" instead.';
  }
  if (
    Array.isArray(obj.backgrounds) &&
    Array.isArray(obj.characters) &&
    Array.isArray(obj.scenes) &&
    !obj.format
  ) {
    return 'This file is an Assets-Only package (.novelcraft), not a Full Workspace Backup. Please use "Import Asset Pack" in Asset Library -> Storage.';
  }
  return null;
}

/**
 * Validates format, version, structure, per-blob SHA-256 hashes, and archive SHA-256 checksum
 * in bounded memory before any workspace mutation is allowed.
 */
export async function validateAndPreviewWorkspaceBackup(
  fileBlob: Blob,
  options?: {
    fileName?: string;
    onProgress?: (progress: WorkspaceBackupProgress) => void;
    verifyBlobHashes?: boolean;
  }
): Promise<WorkspaceBackupPreview> {
  if (!fileBlob || fileBlob.size === 0) {
    throw new Error('The selected backup file is empty.');
  }

  const verifyBlobHashes = options?.verifyBlobHashes !== false;
  const emit = options?.onProgress;
  emit?.({
    phase: 'validating',
    percent: 10,
    message: 'Validating backup header and integrity checksum...',
  });

  let header: WorkspaceBackupHeader | null = null;
  let footer: WorkspaceBackupFooter | null = null;
  const lineHashes: Uint8Array[] = [];
  let nonFooterCount = 0;
  let sawEncryptedCreds = false;
  const actualCounts: WorkspaceBackupCounts = {
    books: 0,
    stories: 0,
    importedSources: 0,
    backgrounds: 0,
    characters: 0,
    scenes: 0,
    interactions: 0,
    blobs: 0,
    settingsKeys: 0,
    localStorageKeys: 0,
    diaryEntries: 0,
    customFonts: 0,
    worldMaps: 0,
    mapLocations: 0,
    mapMarkers: 0,
  };
  const warnings: string[] = [];

  await readBlobLines(fileBlob, async (line, idx) => {
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`Corrupted backup file: invalid JSON syntax at record #${idx + 1}.`);
    }

    if (idx === 0) {
      const altErr = classifyIncompatiblePackageError(parsed);
      if (altErr) {
        throw new Error(altErr);
      }
      if (
        !parsed ||
        (parsed.format !== WORKSPACE_BACKUP_FORMAT &&
          parsed.type !== WORKSPACE_BACKUP_FORMAT)
      ) {
        throw new Error(
          'Unrecognized file format: expected a NovelCraft Full Workspace Backup (.novelcraft).'
        );
      }
      if (
        typeof parsed.formatVersion !== 'number' ||
        !Number.isInteger(parsed.formatVersion) ||
        parsed.formatVersion < 1 ||
        parsed.formatVersion > WORKSPACE_BACKUP_VERSION
      ) {
        throw new Error(
          `Incompatible backup version (${String(parsed.formatVersion)}). This version of NovelCraft supports workspace backup format v1–v${WORKSPACE_BACKUP_VERSION}.`
        );
      }
      if (!parsed.counts || typeof parsed.counts !== 'object') {
        throw new Error('Corrupted backup header: missing record counts metadata.');
      }
      header = parsed as WorkspaceBackupHeader;
      lineHashes.push(await computeSha256Bytes(textEncoder.encode(line)));
      nonFooterCount++;
      return;
    }

    if (footer) {
      throw new Error(
        'Corrupted backup file: unexpected trailing data after integrity checksum footer.'
      );
    }

    if (parsed && parsed.recordType === 'checksum') {
      footer = parsed as WorkspaceBackupFooter;
      return;
    }

    lineHashes.push(await computeSha256Bytes(textEncoder.encode(line)));
    nonFooterCount++;

    switch (parsed?.recordType) {
      case 'book':
        actualCounts.books++;
        break;
      case 'story':
        actualCounts.stories++;
        break;
      case 'imported_source':
        actualCounts.importedSources++;
        break;
      case 'background':
        actualCounts.backgrounds++;
        break;
      case 'character':
        actualCounts.characters++;
        break;
      case 'scene':
        actualCounts.scenes++;
        break;
      case 'interaction':
        actualCounts.interactions = (actualCounts.interactions || 0) + 1;
        break;
      case 'diary_entry':
        actualCounts.diaryEntries = (actualCounts.diaryEntries || 0) + 1;
        break;
      case 'custom_font':
        actualCounts.customFonts = (actualCounts.customFonts || 0) + 1;
        break;
      case 'world_map':
        actualCounts.worldMaps = (actualCounts.worldMaps || 0) + 1;
        break;
      case 'map_location':
        actualCounts.mapLocations = (actualCounts.mapLocations || 0) + 1;
        break;
      case 'map_marker':
        actualCounts.mapMarkers = (actualCounts.mapMarkers || 0) + 1;
        break;
      case 'setting':
        actualCounts.settingsKeys++;
        break;
      case 'local_storage':
        actualCounts.localStorageKeys++;
        break;
      case 'encrypted_credentials':
        sawEncryptedCreds = true;
        break;
      case 'blob': {
        actualCounts.blobs++;
        if (verifyBlobHashes && parsed.data) {
          const rec = parsed.data as WorkspaceBackupBlobRecord;
          const { bytes } = decodeBlobDataUri(rec.base64Data, rec.mimeType);
          const actualSha = await computeSha256Hex(bytes);
          if (rec.sha256 && actualSha !== rec.sha256) {
            throw new Error(
              `Corrupted media asset "${rec.blobId}": SHA-256 checksum mismatch.`
            );
          }
        }
        break;
      }
      default:
        warnings.push(
          `Ignored unsupported future record type "${String(parsed?.recordType)}".`
        );
    }
  });

  if (!header) {
    throw new Error('Corrupted backup file: missing workspace header.');
  }
  if (!footer) {
    throw new Error(
      'Corrupted or truncated backup file: missing SHA-256 integrity checksum footer.'
    );
  }
  const f = footer as WorkspaceBackupFooter;
  if (f.algorithm !== 'SHA-256' || !f.payloadSha256) {
    throw new Error('Corrupted backup footer: missing SHA-256 digest.');
  }
  if (f.recordCount !== nonFooterCount) {
    throw new Error(
      `Backup integrity check failed: expected ${f.recordCount} records, found ${nonFooterCount}.`
    );
  }

  const computedSha = await computeSha256Hex(concatUint8Arrays(lineHashes));
  if (computedSha !== f.payloadSha256) {
    throw new Error(
      'Backup integrity verification failed: SHA-256 checksum does not match file contents.'
    );
  }

  const h = header as WorkspaceBackupHeader;
  const countFields: (keyof WorkspaceBackupCounts)[] = [
    'books',
    'stories',
    'importedSources',
    'backgrounds',
    'characters',
    'scenes',
    'interactions',
    'blobs',
    'settingsKeys',
    'localStorageKeys',
    'diaryEntries',
    'customFonts',
    'worldMaps',
    'mapLocations',
    'mapMarkers',
  ];
  for (const field of countFields) {
    if (
      typeof h.counts[field] === 'number' &&
      h.counts[field] !== actualCounts[field]
    ) {
      throw new Error(
        `Backup record count mismatch for "${field}": header declares ${h.counts[field]}, archive contains ${actualCounts[field]}.`
      );
    }
  }

  emit?.({
    phase: 'validating',
    percent: 100,
    message: 'Backup integrity verified (SHA-256 valid).',
  });

  return {
    fileName: options?.fileName,
    fileSize: fileBlob.size,
    formatVersion: h.formatVersion,
    appVersion: h.appVersion || 'unknown',
    exportedAt: h.exportedAt || new Date().toISOString(),
    counts: actualCounts,
    bookTitles: Array.isArray(h.bookTitles) ? h.bookTitles : [],
    checksumValid: true,
    includesCredentials: Boolean(h.includesCredentials || sawEncryptedCreds),
    hasEncryptedCredentials: Boolean(h.hasEncryptedCredentials || sawEncryptedCreds),
    warnings,
  };
}

/**
 * Captures a complete safety snapshot of the active workspace (all IndexedDB stores + NovelCraft LocalStorage keys)
 * before destructive Replace operations so any failure rolls back cleanly.
 */
export async function createWorkspaceSafetySnapshot(
  repo: IAssetRepository = assetRepository,
  storage?: LocalStorageLike | null
): Promise<WorkspaceSafetySnapshot> {
  const targetStorage = resolveLocalStorage(storage);
  const [
    books,
    stories,
    importedSources,
    backgrounds,
    characters,
    scenes,
    settings,
    diaryEntries,
    customFonts,
    interactions,
    worldMaps,
    mapLocations,
    mapMarkers,
  ] = await Promise.all([
    repo.getBooks(),
    repo.getImportedStories(),
    repo.getImportedSources(),
    repo.getBackgrounds(),
    repo.getCharacters(),
    repo.getScenes(),
    readAllSettingsFromRepo(repo),
    getAllDiaryEntries(repo),
    listCustomFonts(repo),
    listAllInteractionAssets(repo),
    listAllWorldMaps(repo),
    listAllMapLocations(repo),
    listAllMapMarkers(repo),
  ]);

  const blobIds = new Set<string>();
  if (typeof repo.getAllBlobIds === 'function') {
    for (const id of await repo.getAllBlobIds()) {
      if (id) blobIds.add(id);
    }
  }
  for (const bg of backgrounds) {
    if (bg.blobId) blobIds.add(bg.blobId);
  }
  for (const char of characters) {
    collectCharacterBlobIds(char, blobIds);
  }
  for (const font of customFonts) {
    if (font.blobId) blobIds.add(font.blobId);
  }
  for (const bId of collectInteractionBlobIds(interactions)) {
    blobIds.add(bId);
  }
  for (const bId of collectWorldMapBlobIds(worldMaps)) {
    blobIds.add(bId);
  }
  for (const bk of books) {
    if (bk.diarySettings?.backgroundBlobId) {
      blobIds.add(bk.diarySettings.backgroundBlobId);
    }
  }
  if (await repo.getBlob(DEFAULT_PARCHMENT_BLOB_ID)) {
    blobIds.add(DEFAULT_PARCHMENT_BLOB_ID);
  }

  const blobs: Array<{ id: string; blob: Blob }> = [];
  for (const id of blobIds) {
    const b = await repo.getBlob(id);
    if (b) blobs.push({ id, blob: b });
  }

  return {
    capturedAt: Date.now(),
    books,
    stories,
    importedSources,
    backgrounds,
    characters,
    scenes,
    settings,
    blobs,
    localStorageEntries: collectNovelCraftLocalStorage(targetStorage),
    diaryEntries,
    customFonts,
    interactions,
    worldMaps,
    mapLocations,
    mapMarkers,
  };
}

async function clearAndPopulateRepoFallback(
  repo: IAssetRepository,
  data: {
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    scenes: SceneConfig[];
    imported_stories: ImportedStoryRecord[];
    imported_sources: ImportedSourceRecord[];
    books: BookRecord[];
    settings: Array<{ key: string; value: any }>;
    blobs: Array<{ id: string; blob: Blob }>;
    diary_entries?: DiaryEntry[];
    custom_fonts?: CustomFontAsset[];
    interactions?: InteractionAsset[];
    world_maps?: WorldMapRecord[];
    map_locations?: MapLocationRecord[];
    map_markers?: MapMarkerRecord[];
  }
): Promise<void> {
  if (typeof repo.replaceWorkspaceStores === 'function') {
    await repo.replaceWorkspaceStores(data);
    return;
  }

  // Fallback for mock/in-memory IAssetRepository implementations in tests
  const [
    oldBgs,
    oldChars,
    oldScenes,
    oldStories,
    oldSources,
    oldBooks,
    oldDiaryEntries,
    oldFonts,
    oldInteractions,
    oldWorldMaps,
    oldMapLocations,
    oldMapMarkers,
  ] = await Promise.all([
    repo.getBackgrounds(),
    repo.getCharacters(),
    repo.getScenes(),
    repo.getImportedStories(),
    repo.getImportedSources(),
    repo.getBooks(),
    getAllDiaryEntries(repo),
    listCustomFonts(repo),
    listAllInteractionAssets(repo),
    listAllWorldMaps(repo),
    listAllMapLocations(repo),
    listAllMapMarkers(repo),
  ]);

  const oldBlobIds = new Set<string>();
  if (typeof repo.getAllBlobIds === 'function') {
    for (const id of await repo.getAllBlobIds()) oldBlobIds.add(id);
  }
  for (const bg of oldBgs) if (bg.blobId) oldBlobIds.add(bg.blobId);
  for (const ch of oldChars) collectCharacterBlobIds(ch, oldBlobIds);
  for (const ft of oldFonts) if (ft.blobId) oldBlobIds.add(ft.blobId);
  for (const bId of collectInteractionBlobIds(oldInteractions)) oldBlobIds.add(bId);
  for (const bId of collectWorldMapBlobIds(oldWorldMaps)) oldBlobIds.add(bId);
  for (const bk of oldBooks) {
    if (bk.diarySettings?.backgroundBlobId) oldBlobIds.add(bk.diarySettings.backgroundBlobId);
  }

  for (const s of oldScenes) await repo.deleteScene(s.id);
  for (const src of oldSources) await repo.deleteImportedSource(src.id);
  for (const st of oldStories) await repo.deleteImportedStory(st.id);
  for (const b of oldBooks) await repo.deleteBook(b.id);
  for (const bg of oldBgs) await repo.deleteBackground(bg.id);
  for (const ch of oldChars) await repo.deleteCharacter(ch.id);
  for (const inter of oldInteractions) await deleteInteractionAsset(inter.id, repo);
  for (const d of oldDiaryEntries) await deleteDiaryEntryRecord(d.id, repo);
  for (const m of oldMapMarkers) await deleteMapMarkerRecordOnly(m.id, repo);
  for (const l of oldMapLocations) await deleteMapLocationRecordOnly(l.id, repo);
  for (const wm of oldWorldMaps) await deleteWorldMapRecordOnly(wm.id, repo);
  for (const ft of oldFonts) {
    if (typeof repo.deleteCustomFont === 'function') {
      await repo.deleteCustomFont(ft.id);
    }
  }
  for (const blobId of oldBlobIds) await repo.deleteBlob(blobId);
  if (typeof repo.deleteSetting === 'function') {
    for (const key of KNOWN_SETTING_KEYS) await repo.deleteSetting(key);
    await repo.deleteSetting(DIARY_ENTRIES_FALLBACK_SETTING_KEY);
    await repo.deleteSetting(CUSTOM_FONTS_FALLBACK_SETTING_KEY);
    await repo.deleteSetting(INTERACTION_ASSETS_FALLBACK_SETTING_KEY);
    await repo.deleteSetting(WORLD_MAPS_FALLBACK_SETTING_KEY);
    await repo.deleteSetting(MAP_LOCATIONS_FALLBACK_SETTING_KEY);
    await repo.deleteSetting(MAP_MARKERS_FALLBACK_SETTING_KEY);
  } else {
    await repo.setActiveBookId(null);
    await repo.setActiveStoryId(null);
  }

  for (const b of data.blobs) await repo.saveBlob(b.id, b.blob);
  for (const bg of data.backgrounds) await repo.saveBackground(bg);
  for (const ch of data.characters) await repo.saveCharacter(ch);
  for (const sc of data.scenes) await repo.saveScene(sc);
  for (const src of data.imported_sources) await repo.saveImportedSource(src);
  for (const st of data.imported_stories) await repo.saveImportedStory(st);
  for (const bk of data.books) await repo.saveBook(bk);
  for (const entry of data.settings) await repo.saveSetting(entry.key, entry.value);

  if (data.diary_entries?.length) {
    if (typeof repo.saveDiaryEntry === 'function') {
      for (const de of data.diary_entries) await repo.saveDiaryEntry(de);
    } else {
      await repo.saveSetting(DIARY_ENTRIES_FALLBACK_SETTING_KEY, data.diary_entries);
    }
  }
  if (data.custom_fonts?.length) {
    if (typeof repo.saveCustomFont === 'function') {
      for (const cf of data.custom_fonts) await repo.saveCustomFont(cf);
    } else {
      await repo.saveSetting(CUSTOM_FONTS_FALLBACK_SETTING_KEY, data.custom_fonts);
    }
  }
  if (data.interactions?.length) {
    for (const inter of data.interactions) {
      await saveInteractionAssetRecord(inter, undefined, repo);
    }
  }
  if (data.world_maps?.length) {
    for (const wm of data.world_maps) {
      await saveWorldMapRecord(wm, repo);
    }
  }
  if (data.map_locations?.length) {
    for (const loc of data.map_locations) {
      await saveMapLocationRecord(loc, repo);
    }
  }
  if (data.map_markers?.length) {
    for (const mkr of data.map_markers) {
      await saveMapMarkerRecord(mkr, repo);
    }
  }
}

function replaceLocalStorageEntries(
  entries: Array<{ key: string; value: string }>,
  storage: LocalStorageLike | null
): void {
  if (!storage) return;
  const current = collectNovelCraftLocalStorage(storage);
  for (const item of current) {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(item.key);
    } else {
      storage.setItem(item.key, '');
    }
  }
  for (const entry of entries) {
    if (entry.key !== WORKSPACE_BACKUP_META_STORAGE_KEY && entry.key.startsWith('novelcraft_')) {
      storage.setItem(entry.key, entry.value);
    }
  }
}

export async function restoreWorkspaceSafetySnapshot(
  repo: IAssetRepository,
  snapshot: WorkspaceSafetySnapshot,
  storage?: LocalStorageLike | null
): Promise<void> {
  const targetStorage = resolveLocalStorage(storage);
  await clearAndPopulateRepoFallback(repo, {
    backgrounds: snapshot.backgrounds,
    characters: snapshot.characters,
    scenes: snapshot.scenes,
    imported_stories: snapshot.stories,
    imported_sources: snapshot.importedSources,
    books: snapshot.books,
    settings: snapshot.settings,
    blobs: snapshot.blobs,
    diary_entries: snapshot.diaryEntries || [],
    custom_fonts: snapshot.customFonts || [],
    interactions: snapshot.interactions || [],
    world_maps: snapshot.worldMaps || [],
    map_locations: snapshot.mapLocations || [],
    map_markers: snapshot.mapMarkers || [],
  });
  replaceLocalStorageEntries(snapshot.localStorageEntries, targetStorage);
}

function emptyCategoryCounts(): WorkspaceRestoreCategoryCounts {
  return {
    books: 0,
    stories: 0,
    importedSources: 0,
    backgrounds: 0,
    characters: 0,
    scenes: 0,
    interactions: 0,
    blobs: 0,
    settingsKeys: 0,
    localStorageKeys: 0,
    diaryEntries: 0,
    customFonts: 0,
    worldMaps: 0,
    mapLocations: 0,
    mapMarkers: 0,
  };
}

function allocateUniqueId(base: string, usedIds: Set<string>, suffixPrefix = 'restored'): string {
  const cleanBase = base || 'item';
  let candidate = `${cleanBase}_${suffixPrefix}`;
  let counter = 1;
  while (usedIds.has(candidate)) {
    counter++;
    candidate = `${cleanBase}_${suffixPrefix}_${counter}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function remapExpressionMapBlobIds(
  exprs: Record<string, CharacterExpression> | undefined,
  blobIdMap: Map<string, string>
): Record<string, CharacterExpression> {
  if (!exprs) return {};
  const out: Record<string, CharacterExpression> = {};
  for (const [slug, expr] of Object.entries(exprs)) {
    if (!expr) continue;
    out[slug] = {
      ...expr,
      blobId: blobIdMap.get(expr.blobId) || expr.blobId,
    };
  }
  return out;
}

function remapCharacterAssetReferences(
  char: CharacterAsset,
  targetCharId: string,
  bookIdMap: Map<string, string>,
  blobIdMap: Map<string, string>
): CharacterAsset {
  const remappedBookId = char.bookId ? bookIdMap.get(char.bookId) || char.bookId : undefined;
  const remappedAges: CharacterAsset['ageAppearances'] = char.ageAppearances
    ? Object.fromEntries(
        Object.entries(char.ageAppearances).map(([ageKey, entry]) => [
          ageKey,
          {
            ...entry,
            expressions: remapExpressionMapBlobIds(entry.expressions, blobIdMap),
            ...(entry.outfits
              ? {
                  outfits: Object.fromEntries(
                    Object.entries(entry.outfits).map(([outfitId, outfit]) => [
                      outfitId,
                      {
                        ...outfit,
                        expressions: remapExpressionMapBlobIds(outfit.expressions, blobIdMap),
                      },
                    ])
                  ),
                }
              : {}),
            ...(entry.variants
              ? {
                  variants: Object.fromEntries(
                    Object.entries(entry.variants).map(([varId, variant]) => [
                      varId,
                      {
                        ...variant,
                        expressions: remapExpressionMapBlobIds(variant.expressions, blobIdMap),
                        ...(variant.outfits
                          ? {
                              outfits: Object.fromEntries(
                                Object.entries(variant.outfits).map(([outfitId, outfit]) => [
                                  outfitId,
                                  {
                                    ...outfit,
                                    expressions: remapExpressionMapBlobIds(
                                      outfit.expressions,
                                      blobIdMap
                                    ),
                                  },
                                ])
                              ),
                            }
                          : {}),
                      },
                    ])
                  ),
                }
              : {}),
          },
        ])
      )
    : undefined;

  const remappedHistory: CharacterAsset['appearanceHistory'] = char.appearanceHistory
    ? char.appearanceHistory.map((h) => ({
        ...h,
        expressionsSnapshot: remapExpressionMapBlobIds(h.expressionsSnapshot, blobIdMap),
        ...(h.outfitsSnapshot
          ? {
              outfitsSnapshot: Object.fromEntries(
                Object.entries(h.outfitsSnapshot).map(([outfitId, outfit]) => [
                  outfitId,
                  {
                    ...outfit,
                    expressions: remapExpressionMapBlobIds(outfit.expressions, blobIdMap),
                  },
                ])
              ),
            }
          : {}),
      }))
    : undefined;

  return {
    ...char,
    id: targetCharId,
    bookId: char.isShared ? undefined : remappedBookId,
    expressions: remapExpressionMapBlobIds(char.expressions, blobIdMap),
    ...(remappedAges ? { ageAppearances: remappedAges } : {}),
    ...(remappedHistory ? { appearanceHistory: remappedHistory } : {}),
  };
}

function normalizeCharacterForRestore(char: CharacterAsset): CharacterAsset {
  return {
    ...char,
    expressions: char.expressions || {},
    defaultExpression: char.defaultExpression || Object.keys(char.expressions || {})[0] || 'neutral',
    defaultScale: typeof char.defaultScale === 'number' ? char.defaultScale : 1.0,
    defaultPosition: char.defaultPosition || 'right',
    updatedAt: char.updatedAt || Date.now(),
  };
}

function normalizeBookForRestore(book: BookRecord): BookRecord {
  return {
    ...book,
    title: book.title || 'Untitled Book',
    universe: book.universe || 'Original',
    genre: book.genre || 'Fantasy',
    description: book.description || '',
    status: book.status || 'in_progress',
    characterIds: Array.isArray(book.characterIds) ? book.characterIds : [],
    backgroundIds: Array.isArray(book.backgroundIds) ? book.backgroundIds : [],
    sceneIds: Array.isArray(book.sceneIds) ? book.sceneIds : [],
    createdAt: book.createdAt || Date.now(),
    updatedAt: book.updatedAt || Date.now(),
    lastPlayedAt: book.lastPlayedAt || book.updatedAt || Date.now(),
  };
}

function normalizeStoryForRestore(story: ImportedStoryRecord): ImportedStoryRecord {
  return {
    ...story,
    title: story.title || 'Restored Story',
    parsedMessages: Array.isArray(story.parsedMessages) ? story.parsedMessages : [],
    extractedContinuityRules: Array.isArray(story.extractedContinuityRules)
      ? story.extractedContinuityRules
      : [],
    extractedCharacterProfiles: Array.isArray(story.extractedCharacterProfiles)
      ? story.extractedCharacterProfiles
      : [],
    detectedCharacters: Array.isArray(story.detectedCharacters) ? story.detectedCharacters : [],
    potentialConflicts: Array.isArray(story.potentialConflicts) ? story.potentialConflicts : [],
    originalStoryBibleText: story.originalStoryBibleText || '',
    editedStoryBibleText: story.editedStoryBibleText || '',
    editableSummary: story.editableSummary || '',
    createdAt: story.createdAt || Date.now(),
    updatedAt: story.updatedAt || Date.now(),
  };
}

/**
 * Restores a validated `.novelcraft` Full Workspace Backup using either:
 * - `merge`: Preserves existing workspace books/settings, deduplicates shared assets, remaps colliding IDs.
 * - `replace`: Creates an internal safety snapshot first, clears & replaces atomically/transactionally,
 *   and automatically rolls back to the prior workspace on any error.
 */
export async function restoreFullWorkspaceBackup(
  fileBlob: Blob,
  options: RestoreWorkspaceOptions
): Promise<WorkspaceRestoreResult> {
  const repo = options.repo || assetRepository;
  const storage = resolveLocalStorage(options.storage);
  const emit = options.onProgress;

  // 1. Validate format, version, record counts, and SHA-256 integrity BEFORE touching anything
  const preview = await validateAndPreviewWorkspaceBackup(fileBlob, {
    onProgress: emit,
    verifyBlobHashes: true,
  });

  // 2. Pass 1: Collect lightweight metadata records (skipping base64 blobs)
  emit?.({
    phase: 'reading',
    percent: 25,
    message: 'Reading workspace metadata & planning restoration...',
  });

  const backupBooks: BookRecord[] = [];
  const backupStories: ImportedStoryRecord[] = [];
  const backupSources: ImportedSourceRecord[] = [];
  const backupBackgrounds: BackgroundAsset[] = [];
  const backupCharacters: CharacterAsset[] = [];
  const backupScenes: SceneConfig[] = [];
  const backupDiaryEntries: DiaryEntry[] = [];
  const backupCustomFonts: CustomFontAsset[] = [];
  const backupInteractions: InteractionAsset[] = [];
  const backupWorldMaps: WorldMapRecord[] = [];
  const backupMapLocations: MapLocationRecord[] = [];
  const backupMapMarkers: MapMarkerRecord[] = [];
  const backupSettings: Array<{ key: string; value: any }> = [];
  const backupLocalStorage: Array<{ key: string; value: string }> = [];
  let encryptedCreds: EncryptedWorkspaceCredentials | null = null;
  const warnings: string[] = [...preview.warnings];

  await readBlobLines(fileBlob, async (line, idx) => {
    if (idx === 0) return;
    const parsed = JSON.parse(line);
    if (!parsed || parsed.recordType === 'checksum') return;
    switch (parsed.recordType) {
      case 'book':
        backupBooks.push(normalizeBookForRestore(parsed.data));
        break;
      case 'story':
        backupStories.push(normalizeStoryForRestore(parsed.data));
        break;
      case 'imported_source':
        backupSources.push(parsed.data as ImportedSourceRecord);
        break;
      case 'background':
        backupBackgrounds.push(parsed.data as BackgroundAsset);
        break;
      case 'character':
        backupCharacters.push(normalizeCharacterForRestore(parsed.data));
        break;
      case 'scene':
        backupScenes.push(parsed.data as SceneConfig);
        break;
      case 'interaction':
        backupInteractions.push(parsed.data as InteractionAsset);
        break;
      case 'diary_entry':
        backupDiaryEntries.push(parsed.data as DiaryEntry);
        break;
      case 'custom_font':
        backupCustomFonts.push(parsed.data as CustomFontAsset);
        break;
      case 'world_map':
        backupWorldMaps.push(parsed.data as WorldMapRecord);
        break;
      case 'map_location':
        backupMapLocations.push(parsed.data as MapLocationRecord);
        break;
      case 'map_marker':
        backupMapMarkers.push(parsed.data as MapMarkerRecord);
        break;
      case 'setting':
        if (
          typeof parsed.key === 'string' &&
          !EXCLUDED_SETTING_KEYS.has(parsed.key) &&
          !parsed.key.startsWith('workspace_safety_backup_')
        ) {
          backupSettings.push({
            key: parsed.key,
            value: sanitizeSettingForBackup(parsed.key, parsed.value),
          });
        }
        break;
      case 'local_storage':
        if (
          typeof parsed.key === 'string' &&
          typeof parsed.value === 'string' &&
          parsed.key.startsWith('novelcraft_') &&
          parsed.key !== WORKSPACE_BACKUP_META_STORAGE_KEY
        ) {
          backupLocalStorage.push({ key: parsed.key, value: parsed.value });
        }
        break;
      case 'encrypted_credentials':
        encryptedCreds = parsed.data as EncryptedWorkspaceCredentials;
        break;
      case 'blob':
      default:
        break;
    }
  });

  // Decrypt optional credentials before mutating any workspace state
  let decryptedCreds: WorkspaceBackupCredentialPayload | null = null;
  if (encryptedCreds && !options.skipEncryptedCredentials && options.passphrase) {
    decryptedCreds = await decryptCredentialsAesGcm(encryptedCreds, options.passphrase);
  }

  const imported = emptyCategoryCounts();
  const merged = emptyCategoryCounts();
  const duplicated = emptyCategoryCounts();
  const skipped = emptyCategoryCounts();

  // =========================================================================
  // MODE A: REPLACE ENTIRE WORKSPACE (with Safety Snapshot & Rollback)
  // =========================================================================
  if (options.mode === 'replace') {
    emit?.({
      phase: 'snapshotting',
      percent: 35,
      message: 'Creating safety snapshot of your current workspace...',
    });
    const safetySnapshot = await createWorkspaceSafetySnapshot(repo, storage);

    try {
      emit?.({
        phase: 'restoring_records',
        percent: 50,
        message: 'Restoring books, stories, scenes, and settings...',
      });

      // Apply decrypted credentials if user provided passphrase
      const finalSettings = backupSettings.map((entry) => {
        if (entry.key === 'ai_config' && decryptedCreds?.global && entry.value) {
          return {
            key: entry.key,
            value: {
              ...entry.value,
              ...decryptedCreds.global,
            },
          };
        }
        return entry;
      });

      // Ensure starter/migration flags don't re-seed over restored non-empty workspace
      if (backupBooks.length > 0) {
        if (!finalSettings.some((s) => s.key === 'starter_pack_seeded_v1')) {
          finalSettings.push({ key: 'starter_pack_seeded_v1', value: true });
        }
        if (!finalSettings.some((s) => s.key === 'book_migration_v1_complete')) {
          finalSettings.push({ key: 'book_migration_v1_complete', value: true });
        }
      }

      const finalBooks = backupBooks.map((book) => {
        const credsForBook = decryptedCreds?.books?.[book.id];
        if (credsForBook) {
          return {
            ...book,
            aiConfiguration: {
              ...(book.aiConfiguration || { provider: 'deepseek' }),
              ...credsForBook,
            },
          };
        }
        return book;
      });

      await clearAndPopulateRepoFallback(repo, {
        backgrounds: backupBackgrounds,
        characters: backupCharacters,
        scenes: backupScenes,
        imported_stories: backupStories,
        imported_sources: backupSources,
        books: finalBooks,
        settings: finalSettings,
        blobs: [],
        diary_entries: backupDiaryEntries,
        custom_fonts: backupCustomFonts,
        interactions: backupInteractions,
        world_maps: backupWorldMaps,
        map_locations: backupMapLocations,
        map_markers: backupMapMarkers,
      });

      if (options.__simulateFailureAfterClearForTest) {
        options.__simulateFailureAfterClearForTest();
      }

      // Pass 2: Stream blobs from backup file one-by-one directly into repo
      let restoredBlobCount = 0;
      const totalBlobs = preview.counts.blobs;
      await readBlobLines(fileBlob, async (line, idx) => {
        if (idx === 0) return;
        const parsed = JSON.parse(line);
        if (parsed?.recordType !== 'blob' || !parsed.data) return;
        const rec = parsed.data as WorkspaceBackupBlobRecord;
        const { bytes, mimeType } = decodeBlobDataUri(rec.base64Data, rec.mimeType);
        if (rec.sha256) {
          const digest = await computeSha256Hex(bytes);
          if (digest !== rec.sha256) {
            throw new Error(`Blob "${rec.blobId}" failed SHA-256 verification during restore.`);
          }
        }
        const blob = new Blob([toArrayBuffer(bytes)], { type: mimeType });
        await repo.saveBlob(rec.blobId, blob);
        restoredBlobCount++;
        const pct =
          totalBlobs > 0
            ? 55 + Math.round((restoredBlobCount / totalBlobs) * 40)
            : 95;
        emit?.({
          phase: 'restoring_blobs',
          percent: pct,
          message: `Restoring media asset ${restoredBlobCount} of ${totalBlobs}...`,
          current: restoredBlobCount,
          total: totalBlobs,
        });
      });

      replaceLocalStorageEntries(backupLocalStorage, storage);

      imported.books = finalBooks.length;
      imported.stories = backupStories.length;
      imported.importedSources = backupSources.length;
      imported.backgrounds = backupBackgrounds.length;
      imported.characters = backupCharacters.length;
      imported.scenes = backupScenes.length;
      imported.interactions = backupInteractions.length;
      imported.blobs = restoredBlobCount;
      imported.settingsKeys = finalSettings.length;
      imported.localStorageKeys = backupLocalStorage.length;
      imported.diaryEntries = backupDiaryEntries.length;
      imported.customFonts = backupCustomFonts.length;
      imported.worldMaps = backupWorldMaps.length;
      imported.mapLocations = backupMapLocations.length;
      imported.mapMarkers = backupMapMarkers.length;

      emit?.({
        phase: 'complete',
        percent: 100,
        message: 'Workspace replaced successfully.',
      });

      return {
        mode: 'replace',
        imported,
        merged,
        duplicated,
        skipped,
        credentialsRestored: Boolean(decryptedCreds),
        safetyBackupCreated: true,
        warnings,
      };
    } catch (err: any) {
      emit?.({
        phase: 'rolling_back',
        percent: 90,
        message: 'Restore failed — rolling back to your previous workspace...',
      });
      try {
        await restoreWorkspaceSafetySnapshot(repo, safetySnapshot, storage);
      } catch (rollbackErr: any) {
        throw new Error(
          `Workspace replace failed (${err?.message || 'Unknown error'}) and rollback encountered an error (${rollbackErr?.message || 'Unknown error'}).`
        );
      }
      throw new Error(
        `Workspace replace failed (${err?.message || 'Unknown error'}). Your previous workspace was safely restored from the automatic safety snapshot.`
      );
    }
  }

  // =========================================================================
  // MODE B: MERGE INTO EXISTING WORKSPACE (collision-safe, preserves existing)
  // =========================================================================
  emit?.({
    phase: 'restoring_records',
    percent: 40,
    message: 'Resolving IDs and merging books, stories, and shared assets...',
  });

  const [
    existingBooks,
    existingStories,
    existingSources,
    existingBackgrounds,
    existingCharacters,
    existingScenes,
    existingSettings,
    existingDiaryEntries,
    existingFonts,
    existingInteractions,
    existingWorldMaps,
    existingMapLocations,
    existingMapMarkers,
  ] = await Promise.all([
    repo.getBooks(),
    repo.getImportedStories(),
    repo.getImportedSources(),
    repo.getBackgrounds(),
    repo.getCharacters(),
    repo.getScenes(),
    readAllSettingsFromRepo(repo),
    getAllDiaryEntries(repo),
    listCustomFonts(repo),
    listAllInteractionAssets(repo),
    listAllWorldMaps(repo),
    listAllMapLocations(repo),
    listAllMapMarkers(repo),
  ]);

  const usedBookIds = new Set(existingBooks.map((b) => b.id));
  const usedStoryIds = new Set(existingStories.map((s) => s.id));
  const usedSourceIds = new Set(existingSources.map((s) => s.id));
  const usedBgIds = new Set(existingBackgrounds.map((b) => b.id));
  const usedCharIds = new Set(existingCharacters.map((c) => c.id));
  const usedSceneIds = new Set(existingScenes.map((s) => s.id));
  const usedInteractionIds = new Set(existingInteractions.map((i) => i.id));
  const usedDiaryIds = new Set(existingDiaryEntries.map((d) => d.id));
  const usedFontIds = new Set(existingFonts.map((f) => f.id));
  const usedWorldMapIds = new Set(existingWorldMaps.map((m) => m.id));
  const usedMapLocationIds = new Set(existingMapLocations.map((l) => l.id));
  const usedMapMarkerIds = new Set(existingMapMarkers.map((m) => m.id));
  const usedBlobIds = new Set<string>();
  if (typeof repo.getAllBlobIds === 'function') {
    for (const id of await repo.getAllBlobIds()) usedBlobIds.add(id);
  }
  for (const bg of existingBackgrounds) if (bg.blobId) usedBlobIds.add(bg.blobId);
  for (const ch of existingCharacters) collectCharacterBlobIds(ch, usedBlobIds);
  for (const ft of existingFonts) if (ft.blobId) usedBlobIds.add(ft.blobId);
  for (const bId of collectInteractionBlobIds(existingInteractions)) usedBlobIds.add(bId);
  for (const bId of collectWorldMapBlobIds(existingWorldMaps)) usedBlobIds.add(bId);

  // 1. Plan Book IDs (never overwrite existing books)
  const bookIdMap = new Map<string, string>();
  const bookWasDuplicated = new Set<string>();
  for (const b of backupBooks) {
    if (usedBookIds.has(b.id)) {
      const newId = allocateUniqueId(b.id, usedBookIds, 'restored');
      bookIdMap.set(b.id, newId);
      bookWasDuplicated.add(b.id);
      duplicated.books++;
    } else {
      usedBookIds.add(b.id);
      bookIdMap.set(b.id, b.id);
      imported.books++;
    }
  }

  // 2. Plan Story IDs (never overwrite existing stories)
  const storyIdMap = new Map<string, string>();
  for (const st of backupStories) {
    if (usedStoryIds.has(st.id)) {
      const newId = allocateUniqueId(st.id, usedStoryIds, 'restored');
      storyIdMap.set(st.id, newId);
      duplicated.stories++;
    } else {
      usedStoryIds.add(st.id);
      storyIdMap.set(st.id, st.id);
      imported.stories++;
    }
  }

  // 3. Plan Source IDs
  const sourceIdMap = new Map<string, string>();
  for (const src of backupSources) {
    if (usedSourceIds.has(src.id)) {
      const newId = allocateUniqueId(src.id, usedSourceIds, 'restored');
      sourceIdMap.set(src.id, newId);
      duplicated.importedSources++;
    } else {
      usedSourceIds.add(src.id);
      sourceIdMap.set(src.id, src.id);
      imported.importedSources++;
    }
  }

  // 4. Plan Background IDs & handle shared assets safely
  const bgIdMap = new Map<string, string>();
  const blobIdMap = new Map<string, string>();
  const neededTargetBlobIds = new Set<string>();
  const backgroundsToSave: BackgroundAsset[] = [];

  for (const bg of backupBackgrounds) {
    const matched = resolveBackgroundAsset(bg.id, bg.name, existingBackgrounds);
    const bothSharedSafe =
      Boolean(matched) && matched!.isShared !== false && bg.isShared !== false;

    if (bothSharedSafe && matched) {
      bgIdMap.set(bg.id, matched.id);
      const existingAliasSet = new Set(matched.aliases || []);
      const candidateAliases = [...(bg.aliases || []), bg.name].filter(
        (a) => a && a !== matched.name && !existingAliasSet.has(a)
      );
      const existingBlob = matched.blobId ? await repo.getBlob(matched.blobId) : null;
      if (candidateAliases.length > 0 || (!existingBlob && bg.blobId)) {
        const targetBlobId = matched.blobId || bg.blobId;
        if (!existingBlob && bg.blobId) {
          blobIdMap.set(bg.blobId, targetBlobId);
          neededTargetBlobIds.add(targetBlobId);
        }
        backgroundsToSave.push({
          ...matched,
          blobId: targetBlobId,
          aliases: Array.from(new Set([...(matched.aliases || []), ...candidateAliases])),
          updatedAt: Date.now(),
        });
        merged.backgrounds++;
      } else {
        skipped.backgrounds++;
      }
      continue;
    }

    let targetBgId = bg.id;
    if (usedBgIds.has(bg.id)) {
      targetBgId = allocateUniqueId(normalizeAssetSlug(bg.id) || bg.id, usedBgIds, 'restored');
      duplicated.backgrounds++;
    } else {
      usedBgIds.add(bg.id);
      imported.backgrounds++;
    }
    bgIdMap.set(bg.id, targetBgId);

    let targetBlobId = bg.blobId;
    if (targetBlobId) {
      if (blobIdMap.has(bg.blobId)) {
        targetBlobId = blobIdMap.get(bg.blobId)!;
      } else {
        if (usedBlobIds.has(targetBlobId)) {
          targetBlobId = allocateUniqueId(targetBlobId, usedBlobIds, 'restored');
        } else {
          usedBlobIds.add(targetBlobId);
        }
        blobIdMap.set(bg.blobId, targetBlobId);
        neededTargetBlobIds.add(targetBlobId);
      }
    }

    backgroundsToSave.push({
      ...bg,
      id: targetBgId,
      blobId: targetBlobId,
      bookId: bg.isShared ? undefined : bg.bookId ? bookIdMap.get(bg.bookId) || bg.bookId : undefined,
    });
  }

  // 5. Plan Character IDs & handle shared characters safely
  const charIdMap = new Map<string, string>();
  const charactersToSave: CharacterAsset[] = [];

  const ensureMappedBlobId = (origBlobId: string) => {
    if (!origBlobId) return origBlobId;
    if (blobIdMap.has(origBlobId)) return blobIdMap.get(origBlobId)!;
    const allocated = usedBlobIds.has(origBlobId)
      ? allocateUniqueId(origBlobId, usedBlobIds, 'restored')
      : (() => {
          usedBlobIds.add(origBlobId);
          return origBlobId;
        })();
    blobIdMap.set(origBlobId, allocated);
    neededTargetBlobIds.add(allocated);
    return allocated;
  };

  for (const char of backupCharacters) {
    const matched = resolveCharacterAsset(char.id, char.name, existingCharacters);
    const bothSharedSafe =
      Boolean(matched) && matched!.isShared !== false && char.isShared !== false;

    if (bothSharedSafe && matched) {
      charIdMap.set(char.id, matched.id);
      const existingAliasSet = new Set(matched.aliases || []);
      const newAliases = [...(char.aliases || []), char.name].filter(
        (a) => a && a !== matched.name && !existingAliasSet.has(a)
      );
      const missingExprs: Record<string, CharacterExpression> = {};
      for (const [slug, expr] of Object.entries(char.expressions || {})) {
        if (!matched.expressions?.[slug] && expr?.blobId) {
          const targetBlobId = ensureMappedBlobId(expr.blobId);
          missingExprs[slug] = { ...expr, blobId: targetBlobId };
        }
      }

      // Safely merge missing ageAppearances & variants without overwriting existing entries
      let mergedAgeAppearances = matched.ageAppearances
        ? { ...matched.ageAppearances }
        : undefined;
      let mergedNewAgeData = false;
      if (char.ageAppearances && Object.keys(char.ageAppearances).length > 0) {
        const remapEntryBlobs = (entry: NonNullable<CharacterAsset['ageAppearances']>[string]) => {
          const mappedExprs: Record<string, CharacterExpression> = {};
          for (const [slug, ex] of Object.entries(entry.expressions || {})) {
            if (ex?.blobId) {
              mappedExprs[slug] = { ...ex, blobId: ensureMappedBlobId(ex.blobId) };
            }
          }
          const mappedOutfits = entry.outfits
            ? Object.fromEntries(
                Object.entries(entry.outfits).map(([oId, o]) => [
                  oId,
                  {
                    ...o,
                    expressions: Object.fromEntries(
                      Object.entries(o.expressions || {}).map(([s, ex]) => [
                        s,
                        { ...ex, blobId: ensureMappedBlobId(ex.blobId) },
                      ])
                    ),
                  },
                ])
              )
            : undefined;
          const mappedVariants = entry.variants
            ? Object.fromEntries(
                Object.entries(entry.variants).map(([vId, v]) => [
                  vId,
                  {
                    ...v,
                    expressions: Object.fromEntries(
                      Object.entries(v.expressions || {}).map(([s, ex]) => [
                        s,
                        { ...ex, blobId: ensureMappedBlobId(ex.blobId) },
                      ])
                    ),
                    ...(v.outfits
                      ? {
                          outfits: Object.fromEntries(
                            Object.entries(v.outfits).map(([oId, o]) => [
                              oId,
                              {
                                ...o,
                                expressions: Object.fromEntries(
                                  Object.entries(o.expressions || {}).map(([s, ex]) => [
                                    s,
                                    { ...ex, blobId: ensureMappedBlobId(ex.blobId) },
                                  ])
                                ),
                              },
                            ])
                          ),
                        }
                      : {}),
                  },
                ])
              )
            : undefined;
          return {
            ...entry,
            expressions: mappedExprs,
            ...(mappedOutfits ? { outfits: mappedOutfits } : {}),
            ...(mappedVariants ? { variants: mappedVariants } : {}),
          };
        };

        mergedAgeAppearances = mergedAgeAppearances || {};
        for (const [ageKey, incomingEntry] of Object.entries(char.ageAppearances)) {
          if (!mergedAgeAppearances[ageKey]) {
            mergedAgeAppearances[ageKey] = remapEntryBlobs(incomingEntry);
            mergedNewAgeData = true;
          } else if (incomingEntry.variants) {
            const existingVariants = { ...(mergedAgeAppearances[ageKey].variants || {}) };
            let addedVar = false;
            const remapped = remapEntryBlobs(incomingEntry);
            for (const [vId, v] of Object.entries(remapped.variants || {})) {
              if (!existingVariants[vId]) {
                existingVariants[vId] = v;
                addedVar = true;
              }
            }
            if (addedVar) {
              mergedAgeAppearances[ageKey] = {
                ...mergedAgeAppearances[ageKey],
                variants: existingVariants,
              };
              mergedNewAgeData = true;
            }
          }
        }
      }

      if (newAliases.length > 0 || Object.keys(missingExprs).length > 0 || mergedNewAgeData) {
        charactersToSave.push({
          ...matched,
          aliases: Array.from(new Set([...(matched.aliases || []), ...newAliases])),
          expressions: { ...(matched.expressions || {}), ...missingExprs },
          ...(mergedAgeAppearances ? { ageAppearances: mergedAgeAppearances } : {}),
          updatedAt: Date.now(),
        });
        merged.characters++;
      } else {
        skipped.characters++;
      }
      continue;
    }

    let targetCharId = char.id;
    if (usedCharIds.has(char.id)) {
      targetCharId = allocateUniqueId(
        normalizeAssetSlug(char.id) || char.id,
        usedCharIds,
        'restored'
      );
      duplicated.characters++;
    } else {
      usedCharIds.add(char.id);
      imported.characters++;
    }
    charIdMap.set(char.id, targetCharId);

    const charBlobIds = new Set<string>();
    collectCharacterBlobIds(char, charBlobIds);
    for (const origBlobId of charBlobIds) {
      ensureMappedBlobId(origBlobId);
    }

    charactersToSave.push(
      remapCharacterAssetReferences(char, targetCharId, bookIdMap, blobIdMap)
    );
  }

  // 6. Plan Scene IDs & remap references
  const sceneIdMap = new Map<string, string>();
  const scenesToSave: SceneConfig[] = [];
  for (const scene of backupScenes) {
    let targetSceneId = scene.id;
    if (usedSceneIds.has(scene.id)) {
      targetSceneId = allocateUniqueId(scene.id, usedSceneIds, 'restored');
      duplicated.scenes++;
    } else {
      usedSceneIds.add(scene.id);
      imported.scenes++;
    }
    sceneIdMap.set(scene.id, targetSceneId);

    const remappedOverrides = scene.characterOverrides
      ? Object.fromEntries(
          Object.entries(scene.characterOverrides).map(([k, v]) => {
            const mapped = charIdMap.get(k) || k;
            const norm = normalizeAssetSlug(mapped) || mapped;
            return [norm, { ...v }];
          })
        )
      : undefined;

    scenesToSave.push({
      ...scene,
      id: targetSceneId,
      bookId: scene.bookId ? bookIdMap.get(scene.bookId) || scene.bookId : undefined,
      backgroundId: bgIdMap.get(scene.backgroundId) || scene.backgroundId,
      characters: (scene.characters || []).map((pl) => ({
        ...pl,
        characterId: charIdMap.get(pl.characterId) || pl.characterId,
      })),
      ...(remappedOverrides !== undefined ? { characterOverrides: remappedOverrides } : {}),
    });
  }

  // 6a. Plan Interaction Assets IDs & remap blob / book / participant references
  const interactionIdMap = new Map<string, string>();
  const interactionsToSave: InteractionAsset[] = [];
  const charIdMapObj: Record<string, string> = Object.fromEntries(charIdMap.entries());
  for (const inter of backupInteractions) {
    let targetInterId = inter.id;
    if (usedInteractionIds.has(inter.id)) {
      const existingMatch = existingInteractions.find((e) => e.id === inter.id);
      if (existingMatch && existingMatch.isShared === true && inter.isShared === true) {
        interactionIdMap.set(inter.id, existingMatch.id);
        skipped.interactions = (skipped.interactions || 0) + 1;
        continue;
      }
      targetInterId = allocateUniqueId(
        normalizeAssetSlug(inter.id) || inter.id,
        usedInteractionIds,
        'restored'
      );
      duplicated.interactions = (duplicated.interactions || 0) + 1;
    } else {
      usedInteractionIds.add(inter.id);
      imported.interactions = (imported.interactions || 0) + 1;
    }
    interactionIdMap.set(inter.id, targetInterId);

    const targetBlobId = ensureMappedBlobId(inter.blobId);
    interactionsToSave.push({
      ...inter,
      id: targetInterId,
      blobId: targetBlobId,
      bookId: inter.isShared ? undefined : inter.bookId ? bookIdMap.get(inter.bookId) || inter.bookId : undefined,
      participantIds: remapInteractionParticipantIds(inter.participantIds || [], charIdMapObj),
    });
  }

  // 6b. Plan Custom Fonts with SHA-256 deduplication & book diary background blobs
  const fontIdMap = new Map<string, string>();
  const fontsToSave: CustomFontAsset[] = [];
  const existingFontsBySha = new Map<string, CustomFontAsset>();
  for (const f of existingFonts) {
    if (f.sha256) existingFontsBySha.set(f.sha256, f);
  }

  for (const font of backupCustomFonts) {
    const matchedBySha = font.sha256 ? existingFontsBySha.get(font.sha256) : undefined;
    if (matchedBySha) {
      fontIdMap.set(font.id, matchedBySha.id);
      const existingBlob = matchedBySha.blobId ? await repo.getBlob(matchedBySha.blobId) : null;
      if (!existingBlob && font.blobId) {
        const targetBlobId = matchedBySha.blobId || font.blobId;
        blobIdMap.set(font.blobId, targetBlobId);
        neededTargetBlobIds.add(targetBlobId);
      }
      skipped.customFonts = (skipped.customFonts || 0) + 1;
      continue;
    }

    let targetFontId = font.id;
    let targetFamily = font.familyName;
    if (usedFontIds.has(font.id)) {
      targetFontId = allocateUniqueId(font.id, usedFontIds, 'restored');
      targetFamily = `${font.familyName}_restored_${Math.random().toString(36).slice(2, 6)}`;
      duplicated.customFonts = (duplicated.customFonts || 0) + 1;
    } else {
      usedFontIds.add(font.id);
      imported.customFonts = (imported.customFonts || 0) + 1;
    }
    fontIdMap.set(font.id, targetFontId);

    const targetBlobId = ensureMappedBlobId(font.blobId);
    const nextFont: CustomFontAsset = {
      ...font,
      id: targetFontId,
      familyName: targetFamily,
      blobId: targetBlobId,
    };
    if (nextFont.sha256) existingFontsBySha.set(nextFont.sha256, nextFont);
    fontsToSave.push(nextFont);
  }

  // 6c. Plan Hierarchical World Maps, Independent Locations, and Markers with book-scoped ID remapping
  const worldMapIdMap = new Map<string, string>();
  const mapLocationIdMap = new Map<string, string>();
  const worldMapsToSave: WorldMapRecord[] = [];
  const mapLocationsToSave: MapLocationRecord[] = [];
  const mapMarkersToSave: MapMarkerRecord[] = [];

  for (const wm of backupWorldMaps) {
    let targetId = wm.id;
    if (usedWorldMapIds.has(wm.id)) {
      targetId = allocateUniqueId(wm.id, usedWorldMapIds, 'restored');
      duplicated.worldMaps = (duplicated.worldMaps || 0) + 1;
    } else {
      usedWorldMapIds.add(wm.id);
      imported.worldMaps = (imported.worldMaps || 0) + 1;
    }
    worldMapIdMap.set(wm.id, targetId);
  }
  for (const loc of backupMapLocations) {
    let targetId = loc.id;
    if (usedMapLocationIds.has(loc.id)) {
      targetId = allocateUniqueId(loc.id, usedMapLocationIds, 'restored');
      duplicated.mapLocations = (duplicated.mapLocations || 0) + 1;
    } else {
      usedMapLocationIds.add(loc.id);
      imported.mapLocations = (imported.mapLocations || 0) + 1;
    }
    mapLocationIdMap.set(loc.id, targetId);
  }
  for (const wm of backupWorldMaps) {
    const targetBlobId = ensureMappedBlobId(wm.blobId);
    worldMapsToSave.push({
      ...wm,
      id: worldMapIdMap.get(wm.id) || wm.id,
      bookId: bookIdMap.get(wm.bookId) || wm.bookId,
      blobId: targetBlobId,
      parentMapId: wm.parentMapId ? worldMapIdMap.get(wm.parentMapId) || wm.parentMapId : null,
      parentLocationId: wm.parentLocationId
        ? mapLocationIdMap.get(wm.parentLocationId) || wm.parentLocationId
        : null,
    });
  }
  for (const loc of backupMapLocations) {
    mapLocationsToSave.push({
      ...loc,
      id: mapLocationIdMap.get(loc.id) || loc.id,
      bookId: bookIdMap.get(loc.bookId) || loc.bookId,
      parentLocationId: loc.parentLocationId
        ? mapLocationIdMap.get(loc.parentLocationId) || loc.parentLocationId
        : null,
      mapId: loc.mapId ? worldMapIdMap.get(loc.mapId) || loc.mapId : null,
      visualAssetId: loc.visualAssetId
        ? bgIdMap.get(loc.visualAssetId) || loc.visualAssetId
        : null,
      ...(loc.visualAssetIds?.length
        ? {
            visualAssetIds: Array.from(
              new Set(loc.visualAssetIds.map((bid) => bgIdMap.get(bid) || bid).filter(Boolean))
            ),
          }
        : {}),
      associatedSceneIds: (loc.associatedSceneIds || []).map((sid) => sceneIdMap.get(sid) || sid),
    });
  }
  for (const mkr of backupMapMarkers) {
    let targetId = mkr.id;
    if (usedMapMarkerIds.has(mkr.id)) {
      targetId = allocateUniqueId(mkr.id, usedMapMarkerIds, 'restored');
      duplicated.mapMarkers = (duplicated.mapMarkers || 0) + 1;
    } else {
      usedMapMarkerIds.add(mkr.id);
      imported.mapMarkers = (imported.mapMarkers || 0) + 1;
    }
    mapMarkersToSave.push({
      ...mkr,
      id: targetId,
      bookId: bookIdMap.get(mkr.bookId) || mkr.bookId,
      mapId: worldMapIdMap.get(mkr.mapId) || mkr.mapId,
      locationId: mapLocationIdMap.get(mkr.locationId) || mkr.locationId,
    });
  }

  for (const bk of backupBooks) {
    if (bk.diarySettings?.backgroundBlobId) {
      ensureMappedBlobId(bk.diarySettings.backgroundBlobId);
    }
  }
  if (!(await repo.getBlob(DEFAULT_PARCHMENT_BLOB_ID))) {
    blobIdMap.set(DEFAULT_PARCHMENT_BLOB_ID, DEFAULT_PARCHMENT_BLOB_ID);
    neededTargetBlobIds.add(DEFAULT_PARCHMENT_BLOB_ID);
  }

  // 7. Pass 2: Stream only needed blobs one-by-one into repository
  let savedBlobCount = 0;
  const totalBlobs = preview.counts.blobs;
  let seenBlobs = 0;
  await readBlobLines(fileBlob, async (line, idx) => {
    if (idx === 0) return;
    const parsed = JSON.parse(line);
    if (parsed?.recordType !== 'blob' || !parsed.data) return;
    seenBlobs++;
    const rec = parsed.data as WorkspaceBackupBlobRecord;
    const mappedBlobId = blobIdMap.get(rec.blobId);
    if (!mappedBlobId || !neededTargetBlobIds.has(mappedBlobId)) {
      skipped.blobs++;
      return;
    }
    const { bytes, mimeType } = decodeBlobDataUri(rec.base64Data, rec.mimeType);
    const blob = new Blob([toArrayBuffer(bytes)], { type: mimeType });
    await repo.saveBlob(mappedBlobId, blob);
    savedBlobCount++;
    if (mappedBlobId !== rec.blobId) {
      duplicated.blobs++;
    } else {
      imported.blobs++;
    }
    const pct = totalBlobs > 0 ? 50 + Math.round((seenBlobs / totalBlobs) * 35) : 85;
    emit?.({
      phase: 'restoring_blobs',
      percent: pct,
      message: `Merging media asset ${seenBlobs} of ${totalBlobs}...`,
      current: seenBlobs,
      total: totalBlobs,
    });
  });

  // 8. Save backgrounds, characters, scenes, sources, stories, books with full ID remapping
  for (const bg of backgroundsToSave) {
    await repo.saveBackground(bg);
  }
  for (const ch of charactersToSave) {
    await repo.saveCharacter(ch);
  }
  for (const sc of scenesToSave) {
    await repo.saveScene(sc);
  }
  for (const inter of interactionsToSave) {
    await saveInteractionAssetRecord(inter, undefined, repo);
  }
  for (const wm of worldMapsToSave) {
    await saveWorldMapRecord(wm, repo);
  }
  for (const loc of mapLocationsToSave) {
    await saveMapLocationRecord(loc, repo);
  }
  for (const mkr of mapMarkersToSave) {
    await saveMapMarkerRecord(mkr, repo);
  }
  for (const src of backupSources) {
    await repo.saveImportedSource({
      ...src,
      id: sourceIdMap.get(src.id) || src.id,
      bookId: bookIdMap.get(src.bookId) || src.bookId,
    });
  }
  for (const st of backupStories) {
    const targetStoryId = storyIdMap.get(st.id) || st.id;
    const origCpActiveInter = st.continuationPoint?.activeInteraction;
    const remappedCpActiveInter = origCpActiveInter
      ? {
          ...origCpActiveInter,
          interactionId:
            interactionIdMap.get(origCpActiveInter.interactionId) ||
            origCpActiveInter.interactionId,
          participantIds: remapInteractionParticipantIds(
            origCpActiveInter.participantIds || [],
            charIdMapObj
          ),
          ...(origCpActiveInter.previousSceneState
            ? {
                previousSceneState: {
                  ...origCpActiveInter.previousSceneState,
                  backgroundId:
                    bgIdMap.get(origCpActiveInter.previousSceneState.backgroundId) ||
                    origCpActiveInter.previousSceneState.backgroundId,
                  characters: (origCpActiveInter.previousSceneState.characters || []).map((c) => ({
                    ...c,
                    characterId: charIdMap.get(c.characterId) || c.characterId,
                  })),
                },
              }
            : {}),
        }
      : origCpActiveInter;

    const remappedCp = st.continuationPoint
      ? {
          ...st.continuationPoint,
          ...(st.continuationPoint.sceneId
            ? { sceneId: sceneIdMap.get(st.continuationPoint.sceneId) || st.continuationPoint.sceneId }
            : {}),
          backgroundId:
            bgIdMap.get(st.continuationPoint.backgroundId) || st.continuationPoint.backgroundId,
          characters: (st.continuationPoint.characters || []).map((c) => ({
            ...c,
            characterId: charIdMap.get(c.characterId) || c.characterId,
          })),
          ...(remappedCpActiveInter !== undefined
            ? { activeInteraction: remappedCpActiveInter }
            : {}),
        }
      : st.continuationPoint;

    await repo.saveImportedStory({
      ...st,
      id: targetStoryId,
      parsedMessages: (st.parsedMessages || []).map((m) =>
        m.sourceId ? { ...m, sourceId: sourceIdMap.get(m.sourceId) || m.sourceId } : m
      ),
      ...(st.importedSourceIds
        ? { importedSourceIds: st.importedSourceIds.map((id) => sourceIdMap.get(id) || id) }
        : {}),
      ...(st.canonSettings?.codex
        ? {
            canonSettings: {
              ...st.canonSettings,
              codex: remapBookCanonCodex(st.canonSettings.codex, charIdMap),
            },
          }
        : {}),
      continuationPoint: remappedCp,
    });
  }
  for (const bk of backupBooks) {
    const targetBookId = bookIdMap.get(bk.id) || bk.id;
    const wasDup = bookWasDuplicated.has(bk.id);
    const credsForBook = decryptedCreds?.books?.[bk.id];
    const remappedStaging = bk.characterStagingDefaults
      ? Object.fromEntries(
          Object.entries(bk.characterStagingDefaults).map(([k, v]) => {
            const mapped = charIdMap.get(k) || k;
            return [normalizeAssetSlug(mapped) || mapped, { ...v }];
          })
        )
      : undefined;

    const remappedAgeStates = bk.characterAgeStates
      ? Object.fromEntries(
          Object.entries(bk.characterAgeStates).map(([k, state]) => {
            const mappedCharId =
              charIdMap.get(state.characterId) || charIdMap.get(k) || state.characterId || k;
            const targetKey = charIdMap.get(k) || mappedCharId;
            return [
              targetKey,
              {
                ...state,
                characterId: mappedCharId,
              },
            ];
          })
        )
      : undefined;

    const remappedDiarySettings = bk.diarySettings
      ? {
          ...bk.diarySettings,
          ...(bk.diarySettings.selectedFontId
            ? {
                selectedFontId:
                  fontIdMap.get(bk.diarySettings.selectedFontId) ||
                  bk.diarySettings.selectedFontId,
              }
            : {}),
          ...(bk.diarySettings.backgroundBlobId
            ? {
                backgroundBlobId:
                  blobIdMap.get(bk.diarySettings.backgroundBlobId) ||
                  bk.diarySettings.backgroundBlobId,
              }
            : {}),
        }
      : undefined;

    const remappedVoiceRouting = remapBookVoiceRouting(bk.voiceRouting, charIdMap);
    const remappedWorldMapState = remapBookWorldMapState(bk.worldMapState, {
      targetBookId,
      locationIdMap: mapLocationIdMap,
      characterIdMap: charIdMap,
      regenerateConnectionIds: wasDup,
    });
    const remappedPlannedEvents = Array.isArray(bk.plannedEvents)
      ? bk.plannedEvents.map((ev) => ({
          ...ev,
          bookId: targetBookId,
          ...(ev.mapLocationId
            ? { mapLocationId: mapLocationIdMap.get(ev.mapLocationId) || ev.mapLocationId }
            : {}),
        }))
      : undefined;

    const remappedCanonSettings = bk.canonSettings
      ? {
          ...bk.canonSettings,
          ...(bk.canonSettings.codex
            ? { codex: remapBookCanonCodex(bk.canonSettings.codex, charIdMap) }
            : {}),
        }
      : undefined;

    await repo.saveBook({
      ...bk,
      ...(remappedCanonSettings ? { canonSettings: remappedCanonSettings } : {}),
      id: targetBookId,
      title: wasDup ? `${bk.title} (Restored)` : bk.title,
      activeStoryId: storyIdMap.get(bk.activeStoryId) || bk.activeStoryId,
      ...(bk.storyId ? { storyId: storyIdMap.get(bk.storyId) || bk.storyId } : {}),
      ...(bk.coverImageId
        ? {
            coverImageId:
              bgIdMap.get(bk.coverImageId) ||
              blobIdMap.get(bk.coverImageId) ||
              bk.coverImageId,
          }
        : {}),
      backgroundIds: (bk.backgroundIds || []).map((id) => bgIdMap.get(id) || id),
      characterIds: (bk.characterIds || []).map((id) => charIdMap.get(id) || id),
      sceneIds: (bk.sceneIds || []).map((id) => sceneIdMap.get(id) || id),
      ...(bk.interactionIds?.length
        ? {
            interactionIds: bk.interactionIds.map((id) => interactionIdMap.get(id) || id),
          }
        : {}),
      ...(bk.lastEditedSceneId
        ? { lastEditedSceneId: sceneIdMap.get(bk.lastEditedSceneId) || bk.lastEditedSceneId }
        : {}),
      ...(bk.authoritativeLocation
        ? {
            authoritativeLocation: {
              ...bk.authoritativeLocation,
              locationId:
                bgIdMap.get(bk.authoritativeLocation.locationId) ||
                bk.authoritativeLocation.locationId,
              ...(bk.authoritativeLocation.backgroundId
                ? {
                    backgroundId:
                      bgIdMap.get(bk.authoritativeLocation.backgroundId) ||
                      bk.authoritativeLocation.backgroundId,
                  }
                : {}),
              ...(bk.authoritativeLocation.sceneId
                ? {
                    sceneId:
                      sceneIdMap.get(bk.authoritativeLocation.sceneId) ||
                      bk.authoritativeLocation.sceneId,
                  }
                : {}),
              ...(bk.authoritativeLocation.mapLocationId
                ? {
                    mapLocationId:
                      mapLocationIdMap.get(bk.authoritativeLocation.mapLocationId) ||
                      bk.authoritativeLocation.mapLocationId,
                  }
                : {}),
            },
          }
        : {}),
      ...(remappedStaging ? { characterStagingDefaults: remappedStaging } : {}),
      ...(remappedAgeStates ? { characterAgeStates: remappedAgeStates } : {}),
      ...(remappedDiarySettings ? { diarySettings: remappedDiarySettings } : {}),
      ...(remappedVoiceRouting ? { voiceRouting: remappedVoiceRouting } : {}),
      ...(remappedWorldMapState ? { worldMapState: remappedWorldMapState } : {}),
      ...(remappedPlannedEvents ? { plannedEvents: remappedPlannedEvents } : {}),
      ...(credsForBook
        ? {
            aiConfiguration: {
              ...(bk.aiConfiguration || { provider: 'deepseek' }),
              ...credsForBook,
            },
          }
        : {}),
    });
  }

  // 8b. Save deduplicated Custom Fonts and book-scoped Personal Diary entries
  if (fontsToSave.length > 0) {
    if (typeof repo.saveCustomFont === 'function') {
      for (const ft of fontsToSave) {
        await repo.saveCustomFont(ft);
      }
    } else {
      const mergedFonts = [...fontsToSave, ...existingFonts];
      await repo.saveSetting(CUSTOM_FONTS_FALLBACK_SETTING_KEY, mergedFonts);
    }
  }

  for (const entry of backupDiaryEntries) {
    let targetEntryId = entry.id;
    if (usedDiaryIds.has(entry.id)) {
      targetEntryId = allocateUniqueId(entry.id, usedDiaryIds, 'restored');
      duplicated.diaryEntries = (duplicated.diaryEntries || 0) + 1;
    } else {
      usedDiaryIds.add(entry.id);
      imported.diaryEntries = (imported.diaryEntries || 0) + 1;
    }
    await saveDiaryEntryRecord(
      {
        ...entry,
        id: targetEntryId,
        bookId: bookIdMap.get(entry.bookId) || entry.bookId,
      },
      repo
    );
  }

  // 9. Merge Settings safely (never overwrite active book or existing AI config)
  const existingSettingsMap = new Map(existingSettings.map((s) => [s.key, s.value]));
  for (const entry of backupSettings) {
    if (entry.key === 'active_book_id') {
      if (!existingSettingsMap.get('active_book_id') && entry.value) {
        await repo.saveSetting('active_book_id', bookIdMap.get(entry.value) || entry.value);
        imported.settingsKeys++;
      } else {
        skipped.settingsKeys++;
      }
      continue;
    }
    if (entry.key === 'active_story_id') {
      if (!existingSettingsMap.get('active_story_id') && entry.value) {
        await repo.saveSetting('active_story_id', storyIdMap.get(entry.value) || entry.value);
        imported.settingsKeys++;
      } else {
        skipped.settingsKeys++;
      }
      continue;
    }
    if (!existingSettingsMap.has(entry.key)) {
      const val =
        entry.key === 'ai_config' && decryptedCreds?.global && entry.value
          ? { ...entry.value, ...decryptedCreds.global }
          : entry.value;
      await repo.saveSetting(entry.key, val);
      imported.settingsKeys++;
    } else {
      skipped.settingsKeys++;
    }
  }
  if (backupBooks.length > 0) {
    await repo.saveSetting('starter_pack_seeded_v1', true);
    await repo.saveSetting('book_migration_v1_complete', true);
  }

  // 10. Merge LocalStorage entries safely
  if (storage) {
    const profilePrefix = `${PLAYER_PROFILE_STORAGE_KEY_PREFIX}_`;
    for (const entry of backupLocalStorage) {
      if (entry.key === FISH_AUDIO_SETTINGS_STORAGE_KEY) {
        try {
          const incoming = JSON.parse(entry.value) as FishAudioStoredSettings;
          const existingRaw = storage.getItem(FISH_AUDIO_SETTINGS_STORAGE_KEY);
          if (!existingRaw) {
            storage.setItem(FISH_AUDIO_SETTINGS_STORAGE_KEY, entry.value);
            imported.localStorageKeys++;
          } else {
            const current = JSON.parse(existingRaw) as FishAudioStoredSettings;
            const mergedVoices = {
              ...(incoming.characterVoices || {}),
              ...(current.characterVoices || {}),
            };
            storage.setItem(
              FISH_AUDIO_SETTINGS_STORAGE_KEY,
              JSON.stringify({
                model: current.model || incoming.model,
                defaultVoiceId: current.defaultVoiceId || incoming.defaultVoiceId || '',
                narratorVoiceId: current.narratorVoiceId || incoming.narratorVoiceId || '',
                narrativeTtsEnabled:
                  typeof current.narrativeTtsEnabled === 'boolean'
                    ? current.narrativeTtsEnabled
                    : typeof incoming.narrativeTtsEnabled === 'boolean'
                    ? incoming.narrativeTtsEnabled
                    : true,
                dialogueTtsEnabled:
                  typeof current.dialogueTtsEnabled === 'boolean'
                    ? current.dialogueTtsEnabled
                    : typeof incoming.dialogueTtsEnabled === 'boolean'
                    ? incoming.dialogueTtsEnabled
                    : true,
                autoPlayNarrative:
                  typeof current.autoPlayNarrative === 'boolean'
                    ? current.autoPlayNarrative
                    : typeof incoming.autoPlayNarrative === 'boolean'
                    ? incoming.autoPlayNarrative
                    : true,
                ...(typeof current.autoEmotionEnabled === 'boolean'
                  ? { autoEmotionEnabled: current.autoEmotionEnabled }
                  : typeof incoming.autoEmotionEnabled === 'boolean'
                  ? { autoEmotionEnabled: incoming.autoEmotionEnabled }
                  : {}),
                ...(typeof current.inlineVocalCuesEnabled === 'boolean'
                  ? { inlineVocalCuesEnabled: current.inlineVocalCuesEnabled }
                  : typeof incoming.inlineVocalCuesEnabled === 'boolean'
                  ? { inlineVocalCuesEnabled: incoming.inlineVocalCuesEnabled }
                  : {}),
                characterVoices: mergedVoices,
              })
            );
            merged.localStorageKeys++;
          }
        } catch {
          skipped.localStorageKeys++;
        }
        continue;
      }

      if (entry.key.startsWith(profilePrefix)) {
        const origBookId = entry.key.slice(profilePrefix.length);
        if (origBookId === 'default') {
          if (!storage.getItem(entry.key)) {
            storage.setItem(entry.key, entry.value);
            imported.localStorageKeys++;
          } else {
            skipped.localStorageKeys++;
          }
          continue;
        }
        const targetBookId = bookIdMap.get(origBookId) || origBookId;
        const targetKey = `${profilePrefix}${targetBookId}`;
        if (!storage.getItem(targetKey)) {
          storage.setItem(targetKey, entry.value);
          imported.localStorageKeys++;
        } else {
          skipped.localStorageKeys++;
        }
        continue;
      }

      if (!storage.getItem(entry.key)) {
        storage.setItem(entry.key, entry.value);
        imported.localStorageKeys++;
      } else {
        skipped.localStorageKeys++;
      }
    }
  }

  emit?.({
    phase: 'complete',
    percent: 100,
    message: 'Workspace merged successfully.',
  });

  return {
    mode: 'merge',
    imported,
    merged,
    duplicated,
    skipped,
    credentialsRestored: Boolean(decryptedCreds),
    safetyBackupCreated: false,
    warnings,
  };
}
