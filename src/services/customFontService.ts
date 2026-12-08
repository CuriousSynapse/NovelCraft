import {
  CustomFontAsset,
  CustomFontFormat,
  SerializedCustomFontExport,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';

export const CUSTOM_FONTS_FALLBACK_SETTING_KEY = 'diary_custom_fonts_v1';
export const MAX_FONT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const SUPPORTED_FONT_FORMATS: CustomFontFormat[] = ['ttf', 'otf', 'woff2'];

export const DIARY_CURSIVE_FALLBACK_STACK =
  "'Brush Script MT', 'Segoe Script', 'Snell Roundhand', 'Apple Chancery', 'Bradley Hand', cursive";

const FONT_FORMAT_MIME_TYPES: Record<CustomFontFormat, string> = {
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff2: 'font/woff2',
};

const loadedFontFamilies = new Set<string>();
const loadedFontFaces = new Map<string, FontFace>();

export interface FontValidationResult {
  valid: boolean;
  format?: CustomFontFormat;
  mimeType?: string;
  error?: string;
}

function getFileExtension(fileName: string): string {
  const trimmed = (fileName || '').trim().toLowerCase();
  const lastDot = trimmed.lastIndexOf('.');
  return lastDot >= 0 ? trimmed.slice(lastDot + 1) : '';
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readAscii4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
}

/**
 * Validates extension, non-empty size bounds, and SFNT / WOFF2 binary header signature.
 */
export function validateFontBinary(fileName: string, bytes: Uint8Array): FontValidationResult {
  const ext = getFileExtension(fileName);
  if (!SUPPORTED_FONT_FORMATS.includes(ext as CustomFontFormat)) {
    return {
      valid: false,
      error: `Unsupported font format "${ext ? `.${ext}` : 'unknown'}". Please upload a .ttf, .otf, or .woff2 file.`,
    };
  }

  const format = ext as CustomFontFormat;
  if (!bytes || bytes.byteLength < 12) {
    return {
      valid: false,
      error: 'The selected font file is empty or too small to be a valid font.',
    };
  }
  if (bytes.byteLength > MAX_FONT_FILE_BYTES) {
    return {
      valid: false,
      error: 'Font file exceeds the 25 MB limit.',
    };
  }

  // Reject obvious text / HTML / JSON / SVG payloads masquerading with a font extension
  const headText = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, Math.min(64, bytes.byteLength)))
    .trimStart()
    .toLowerCase();
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<svg') ||
    headText.startsWith('{') ||
    headText.startsWith('[')
  ) {
    return {
      valid: false,
      error: 'Invalid or corrupted font file: file contains markup or text instead of font binary data.',
    };
  }

  const sigHex = readUint32BE(bytes, 0);
  const sigAscii = readAscii4(bytes, 0);

  if (format === 'woff2') {
    if (sigAscii !== 'wOF2') {
      return {
        valid: false,
        error: 'Invalid or corrupted WOFF2 font file (missing wOF2 signature).',
      };
    }
  } else if (format === 'otf') {
    const validOtf = sigAscii === 'OTTO' || sigHex === 0x00010000;
    if (!validOtf) {
      return {
        valid: false,
        error: 'Invalid or corrupted OTF font file (missing OpenType header).',
      };
    }
  } else if (format === 'ttf') {
    const validTtf =
      sigHex === 0x00010000 ||
      sigAscii === 'true' ||
      sigAscii === 'typ1' ||
      sigAscii === 'OTTO';
    if (!validTtf) {
      return {
        valid: false,
        error: 'Invalid or corrupted TTF font file (missing TrueType/SFNT header).',
      };
    }
  }

  return {
    valid: true,
    format,
    mimeType: FONT_FORMAT_MIME_TYPES[format],
  };
}

export function deriveFontDisplayName(fileName: string): string {
  const base = (fileName || 'Custom Font').replace(/\.[^.]+$/, '');
  const cleaned = base
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Custom Handwriting Font';
}

function toCopyArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function computeFontSha256Hex(bytes: Uint8Array): Promise<string> {
  const c =
    (typeof globalThis !== 'undefined' && globalThis.crypto) ||
    (typeof window !== 'undefined' && window.crypto);
  if (c && c.subtle) {
    const digest = await c.subtle.digest('SHA-256', toCopyArrayBuffer(bytes));
    const outBytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < outBytes.length; i++) {
      hex += outBytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  // Deterministic fallback hash if SubtleCrypto is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ bytes[i], 0x85ebca6b) >>> 0;
  }
  return `${bytes.byteLength.toString(16)}_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== 'undefined') {
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error || new Error('Failed to read font blob'));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(ab);
  }
  throw new Error('Unable to read font binary in this environment.');
}

export async function listCustomFonts(
  repo: IAssetRepository = assetRepository
): Promise<CustomFontAsset[]> {
  if (typeof repo?.getCustomFonts === 'function') {
    const fonts = await repo.getCustomFonts();
    return [...fonts].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }
  if (typeof repo?.getSetting !== 'function') {
    return [];
  }
  const fallback = await repo.getSetting<CustomFontAsset[]>(CUSTOM_FONTS_FALLBACK_SETTING_KEY);
  return Array.isArray(fallback)
    ? [...fallback].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    : [];
}

async function saveCustomFontMetadata(
  font: CustomFontAsset,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo?.saveCustomFont === 'function') {
    await repo.saveCustomFont(font);
    return;
  }
  if (typeof repo?.saveSetting !== 'function') return;
  const existing = await listCustomFonts(repo);
  const next = existing.some((f) => f.id === font.id)
    ? existing.map((f) => (f.id === font.id ? font : f))
    : [font, ...existing];
  await repo.saveSetting(CUSTOM_FONTS_FALLBACK_SETTING_KEY, next);
}

async function removeCustomFontMetadata(
  fontId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo?.deleteCustomFont === 'function') {
    await repo.deleteCustomFont(fontId);
    return;
  }
  if (typeof repo?.saveSetting !== 'function') return;
  const existing = await listCustomFonts(repo);
  await repo.saveSetting(
    CUSTOM_FONTS_FALLBACK_SETTING_KEY,
    existing.filter((f) => f.id !== fontId)
  );
}

/**
 * Registers a CustomFontAsset's binary data via browser FontFace API (`document.fonts`).
 * Returns false gracefully in headless/Node test environments or if a font fails to parse.
 */
export async function registerCustomFontFace(
  font: CustomFontAsset,
  repo: IAssetRepository = assetRepository,
  preloadedBytes?: Uint8Array
): Promise<boolean> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    return false;
  }
  if (loadedFontFamilies.has(font.familyName)) {
    return true;
  }

  try {
    let bytes = preloadedBytes;
    if (!bytes) {
      const blob = await repo.getBlob(font.blobId);
      if (!blob) return false;
      bytes = await readBlobBytes(blob);
    }

    const face = new FontFace(font.familyName, toCopyArrayBuffer(bytes));
    const loaded = await face.load();
    document.fonts.add(loaded);
    loadedFontFamilies.add(font.familyName);
    loadedFontFaces.set(font.id, loaded);
    return true;
  } catch (err) {
    console.warn(`Failed to register font face "${font.displayName}":`, err);
    return false;
  }
}

export function unregisterCustomFontFace(font: CustomFontAsset): void {
  if (typeof document !== 'undefined' && document.fonts) {
    const face = loadedFontFaces.get(font.id);
    if (face) {
      try {
        document.fonts.delete(face);
      } catch {
        // ignore cleanup error
      }
      loadedFontFaces.delete(font.id);
    }
  }
  loadedFontFamilies.delete(font.familyName);
}

/**
 * Restores and registers all persisted custom fonts on app startup or page refresh.
 */
export async function restoreAllCustomFonts(
  repo: IAssetRepository = assetRepository
): Promise<CustomFontAsset[]> {
  const fonts = await listCustomFonts(repo);
  for (const font of fonts) {
    await registerCustomFontFace(font, repo);
  }
  return fonts;
}

export interface UploadFontResult {
  font: CustomFontAsset;
  deduplicated: boolean;
  fontFaceLoaded: boolean;
}

/**
 * Validates, deduplicates (by SHA-256), loads via FontFace (in browser), and persists
 * a user-uploaded font file (.ttf / .otf / .woff2) cleanly in IndexedDB.
 */
export async function uploadCustomFontFromFile(
  file: { name: string; size?: number; arrayBuffer: () => Promise<ArrayBuffer> },
  repo: IAssetRepository = assetRepository
): Promise<UploadFontResult> {
  const arrayBuf = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuf);
  const validation = validateFontBinary(file.name, bytes);
  if (!validation.valid || !validation.format || !validation.mimeType) {
    throw new Error(validation.error || 'Unsupported or invalid font file.');
  }

  const sha256 = await computeFontSha256Hex(bytes);
  const existingFonts = await listCustomFonts(repo);
  const existingMatch = existingFonts.find((f) => f.sha256 === sha256);

  if (existingMatch) {
    const existingBlob = await repo.getBlob(existingMatch.blobId);
    if (!existingBlob) {
      await repo.saveBlob(
        existingMatch.blobId,
        new Blob([toCopyArrayBuffer(bytes)], { type: validation.mimeType })
      );
    }
    const fontFaceLoaded = await registerCustomFontFace(existingMatch, repo, bytes);
    return {
      font: existingMatch,
      deduplicated: true,
      fontFaceLoaded,
    };
  }

  const timestamp = Date.now();
  const uid = Math.random().toString(36).slice(2, 8);
  const id = `font_${timestamp}_${uid}`;
  const familyName = `NovelCraftDiaryFont_${timestamp}_${uid}`;
  const blobId = `font_blob_${id}`;

  // Verify the browser can actually parse the uploaded font before saving it persistently
  let fontFaceLoaded = false;
  if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && document.fonts) {
    try {
      const testFace = new FontFace(familyName, toCopyArrayBuffer(bytes));
      const loaded = await testFace.load();
      document.fonts.add(loaded);
      loadedFontFamilies.add(familyName);
      loadedFontFaces.set(id, loaded);
      fontFaceLoaded = true;
    } catch {
      throw new Error(
        `Unable to load "${file.name}". The font file appears corrupted or unsupported by the browser.`
      );
    }
  }

  const blob = new Blob([toCopyArrayBuffer(bytes)], { type: validation.mimeType });
  await repo.saveBlob(blobId, blob);

  const asset: CustomFontAsset = {
    id,
    familyName,
    displayName: deriveFontDisplayName(file.name),
    fileName: file.name,
    format: validation.format,
    mimeType: validation.mimeType,
    blobId,
    sha256,
    sizeBytes: bytes.byteLength,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  await saveCustomFontMetadata(asset, repo);
  return {
    font: asset,
    deduplicated: false,
    fontFaceLoaded,
  };
}

/**
 * Deletes an uploaded font safely:
 * - Unregisters browser FontFace
 * - Removes font metadata
 * - Deletes binary blob only if no other font references it
 * - Clears dangling `diarySettings.selectedFontId` on any books using this font
 */
export async function deleteCustomFontAsset(
  fontId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  const fonts = await listCustomFonts(repo);
  const target = fonts.find((f) => f.id === fontId);
  if (!target) return;

  unregisterCustomFontFace(target);
  await removeCustomFontMetadata(fontId, repo);

  const remainingFonts = fonts.filter((f) => f.id !== fontId);
  const blobStillReferenced = remainingFonts.some((f) => f.blobId === target.blobId);
  if (!blobStillReferenced && target.blobId) {
    try {
      await repo.deleteBlob(target.blobId);
    } catch {
      // ignore missing blob
    }
  }

  const books = await repo.getBooks();
  for (const book of books) {
    if (book.diarySettings?.selectedFontId === fontId) {
      await repo.saveBook({
        ...book,
        diarySettings: {
          ...book.diarySettings,
          selectedFontId: null,
        },
        updatedAt: Date.now(),
      });
    }
  }
}

export function getDiaryFontFamilyCss(font?: CustomFontAsset | null): string {
  if (!font || !font.familyName) {
    return DIARY_CURSIVE_FALLBACK_STACK;
  }
  return `"${font.familyName}", ${DIARY_CURSIVE_FALLBACK_STACK}`;
}

export function formatFontFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, bytes.length)));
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

export async function serializeCustomFontForExport(
  font: CustomFontAsset,
  repo: IAssetRepository = assetRepository
): Promise<SerializedCustomFontExport | null> {
  const blob = await repo.getBlob(font.blobId);
  if (!blob) return null;
  const bytes = await readBlobBytes(blob);
  const { blobId: _, ...rest } = font;
  return {
    ...rest,
    base64Data: `data:${font.mimeType || 'application/octet-stream'};base64,${uint8ToBase64(bytes)}`,
  };
}

/**
 * Imports a serialized custom font from a `.novelcraft` book package,
 * deduplicating by SHA-256 against already-installed workspace fonts.
 */
export async function importSerializedCustomFont(
  serialized: SerializedCustomFontExport,
  repo: IAssetRepository = assetRepository
): Promise<CustomFontAsset> {
  const sep = serialized.base64Data.indexOf(';base64,');
  const base64Body = sep !== -1 ? serialized.base64Data.slice(sep + 8) : serialized.base64Data;
  const mimeType =
    serialized.mimeType ||
    (sep !== -1 ? serialized.base64Data.slice(5, sep) : 'font/ttf');
  const bytes = base64ToUint8(base64Body);
  const sha256 = serialized.sha256 || (await computeFontSha256Hex(bytes));

  const existingFonts = await listCustomFonts(repo);
  const bySha = existingFonts.find((f) => f.sha256 === sha256);
  if (bySha) {
    const existingBlob = await repo.getBlob(bySha.blobId);
    if (!existingBlob) {
      await repo.saveBlob(
        bySha.blobId,
        new Blob([toCopyArrayBuffer(bytes)], { type: mimeType })
      );
    }
    await registerCustomFontFace(bySha, repo, bytes);
    return bySha;
  }

  const idCollision = existingFonts.some((f) => f.id === serialized.id);
  const timestamp = Date.now();
  const targetId = idCollision
    ? `font_imp_${timestamp}_${Math.random().toString(36).slice(2, 7)}`
    : serialized.id;
  const familyName = idCollision
    ? `NovelCraftDiaryFont_${timestamp}_${Math.random().toString(36).slice(2, 7)}`
    : serialized.familyName;
  const blobId = `font_blob_${targetId}`;

  await repo.saveBlob(blobId, new Blob([toCopyArrayBuffer(bytes)], { type: mimeType }));

  const restored: CustomFontAsset = {
    id: targetId,
    familyName,
    displayName: serialized.displayName,
    fileName: serialized.fileName,
    format: serialized.format,
    mimeType,
    blobId,
    sha256,
    sizeBytes: serialized.sizeBytes || bytes.byteLength,
    createdAt: serialized.createdAt || timestamp,
    updatedAt: timestamp,
  };

  await saveCustomFontMetadata(restored, repo);
  await registerCustomFontFace(restored, repo, bytes);
  return restored;
}
