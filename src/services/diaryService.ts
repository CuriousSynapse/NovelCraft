import { BookDiarySettings, BookRecord, DiaryEntry } from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import {
  DEFAULT_PARCHMENT_BLOB_ID,
  DEFAULT_PARCHMENT_IMAGE_PATH,
} from './diaryTimelineService';

export const DIARY_ENTRIES_FALLBACK_SETTING_KEY = 'diary_entries_v1';

export async function getAllDiaryEntries(
  repo: IAssetRepository = assetRepository
): Promise<DiaryEntry[]> {
  if (typeof repo?.getDiaryEntries === 'function') {
    return repo.getDiaryEntries();
  }
  if (typeof repo?.getSetting !== 'function') {
    return [];
  }
  const fallback = await repo.getSetting<DiaryEntry[]>(DIARY_ENTRIES_FALLBACK_SETTING_KEY);
  return Array.isArray(fallback) ? fallback : [];
}

/**
 * Fetches all diary entries belonging exclusively to `bookId`,
 * sorted newest-created first (with updatedAt tie-breaker).
 */
export async function getBookDiaryEntries(
  bookId: string,
  repo: IAssetRepository = assetRepository
): Promise<DiaryEntry[]> {
  if (!bookId) return [];
  const entries =
    typeof repo.getDiaryEntries === 'function'
      ? await repo.getDiaryEntries(bookId)
      : (await getAllDiaryEntries(repo)).filter((e) => e.bookId === bookId);

  return entries
    .filter((e) => e.bookId === bookId)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function saveDiaryEntryRecord(
  entry: DiaryEntry,
  repo: IAssetRepository = assetRepository
): Promise<DiaryEntry> {
  const normalized: DiaryEntry = {
    ...entry,
    title: entry.title !== undefined ? entry.title : '',
    content: entry.content !== undefined ? entry.content : '',
    updatedAt: Date.now(),
  };

  if (typeof repo?.saveDiaryEntry === 'function') {
    await repo.saveDiaryEntry(normalized);
  } else if (typeof repo?.saveSetting === 'function') {
    const existing = await getAllDiaryEntries(repo);
    const next = existing.some((e) => e.id === normalized.id)
      ? existing.map((e) => (e.id === normalized.id ? normalized : e))
      : [normalized, ...existing];
    await repo.saveSetting(DIARY_ENTRIES_FALLBACK_SETTING_KEY, next);
  }

  return normalized;
}

export async function createDiaryEntry(
  bookId: string,
  initial?: {
    title?: string;
    content?: string;
    inBookDateTime?: string;
    createdAt?: number;
  },
  repo: IAssetRepository = assetRepository
): Promise<DiaryEntry> {
  if (!bookId) {
    throw new Error('Cannot create a diary entry without an active book.');
  }
  const now = initial?.createdAt || Date.now();
  const entry: DiaryEntry = {
    id: `diary_${bookId}_${now}_${Math.random().toString(36).slice(2, 7)}`,
    bookId,
    title: initial?.title || '',
    content: initial?.content || '',
    inBookDateTime: initial?.inBookDateTime,
    createdAt: now,
    updatedAt: now,
  };
  return saveDiaryEntryRecord(entry, repo);
}

export async function deleteDiaryEntryRecord(
  entryId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (typeof repo?.deleteDiaryEntry === 'function') {
    await repo.deleteDiaryEntry(entryId);
    return;
  }
  if (typeof repo?.saveSetting !== 'function') return;
  const existing = await getAllDiaryEntries(repo);
  await repo.saveSetting(
    DIARY_ENTRIES_FALLBACK_SETTING_KEY,
    existing.filter((e) => e.id !== entryId)
  );
}

export async function deleteAllDiaryEntriesForBook(
  bookId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  const entries = await getBookDiaryEntries(bookId, repo);
  for (const entry of entries) {
    await deleteDiaryEntryRecord(entry.id, repo);
  }
}

export function searchDiaryEntries(entries: DiaryEntry[], query: string): DiaryEntry[] {
  const q = (query || '').trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((entry) => {
    const titleMatch = (entry.title || '').toLowerCase().includes(q);
    const contentMatch = (entry.content || '').toLowerCase().includes(q);
    const dateMatch = (entry.inBookDateTime || '').toLowerCase().includes(q);
    return titleMatch || contentMatch || dateMatch;
  });
}

export function getBookDiarySettings(book?: BookRecord | null): BookDiarySettings {
  return {
    selectedFontId: book?.diarySettings?.selectedFontId ?? null,
    fontSizePx: book?.diarySettings?.fontSizePx ?? 20,
    lineHeight: book?.diarySettings?.lineHeight ?? 1.65,
    backgroundBlobId: book?.diarySettings?.backgroundBlobId ?? null,
    backgroundMimeType: book?.diarySettings?.backgroundMimeType ?? 'image/jpeg',
  };
}

export async function updateBookDiarySettings(
  bookId: string,
  patch: Partial<BookDiarySettings>,
  repo: IAssetRepository = assetRepository
): Promise<BookRecord | null> {
  const book = await repo.getBook(bookId);
  if (!book) return null;

  const updated: BookRecord = {
    ...book,
    diarySettings: {
      ...getBookDiarySettings(book),
      ...patch,
    },
    updatedAt: Date.now(),
  };
  await repo.saveBook(updated);
  return updated;
}

/**
 * Ensures the uploaded default parchment image is persistently cached in IndexedDB `blobs`
 * for offline persistence, exports, and backups, while returning the exact image URL for rendering.
 */
export async function ensureDefaultParchmentBlob(
  repo: IAssetRepository = assetRepository
): Promise<Blob | null> {
  try {
    if (typeof repo?.getBlob !== 'function' || typeof repo?.saveBlob !== 'function') {
      return null;
    }
    const existing = await repo.getBlob(DEFAULT_PARCHMENT_BLOB_ID);
    if (existing) return existing;

    if (typeof fetch !== 'function') return null;
    const response = await fetch(DEFAULT_PARCHMENT_IMAGE_PATH);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.size > 0) {
      await repo.saveBlob(DEFAULT_PARCHMENT_BLOB_ID, blob);
      return blob;
    }
    return null;
  } catch {
    return null;
  }
}

export async function resolveDiaryBackgroundUrl(
  book?: BookRecord | null,
  repo: IAssetRepository = assetRepository
): Promise<string> {
  const customBlobId = book?.diarySettings?.backgroundBlobId;
  if (customBlobId) {
    const url = await repo.getBlobUrl(customBlobId);
    if (url) return url;
  }

  // Try persisted default parchment blob in IndexedDB first, otherwise direct static asset URL
  await ensureDefaultParchmentBlob(repo);
  const persistedDefaultUrl = await repo.getBlobUrl(DEFAULT_PARCHMENT_BLOB_ID);
  return persistedDefaultUrl || DEFAULT_PARCHMENT_IMAGE_PATH;
}
