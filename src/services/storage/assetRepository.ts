import {
  BackgroundAsset,
  CharacterAsset,
  CharacterExpression,
  SceneConfig,
  ExportPackage,
  AiProviderConfig,
  ImportedStoryRecord,
  ImportedSourceRecord,
  BookRecord,
  SerializedCharacterExport,
  DiaryEntry,
  CustomFontAsset,
  InteractionAsset,
} from '../../types/vn';
import { DeepSeekParser } from '../deepseekParser';
import {
  isBlobReferencedByCharacter,
  serializeCharacterForExport,
  deserializeCharacterFromImport,
} from '../characterAgeService';

/**
 * Storage abstraction interface.
 * Can be implemented by IndexedDBAssetRepository (client-side)
 * or later CloudStorageAssetRepository (S3 / Firebase / Supabase)
 * without altering any visual novel UI components.
 */
export interface IAssetRepository {
  // Backgrounds
  getBackgrounds(): Promise<BackgroundAsset[]>;
  getBackground(id: string): Promise<BackgroundAsset | null>;
  saveBackground(bg: BackgroundAsset, imageBlob?: Blob): Promise<void>;
  deleteBackground(id: string): Promise<void>;

  // Characters
  getCharacters(): Promise<CharacterAsset[]>;
  getCharacter(id: string): Promise<CharacterAsset | null>;
  saveCharacter(char: CharacterAsset): Promise<void>;
  saveCharacterExpression(
    characterId: string,
    expressionSlug: string,
    label: string,
    imageBlob: Blob
  ): Promise<void>;
  deleteCharacterExpression(characterId: string, expressionSlug: string): Promise<void>;
  deleteCharacter(id: string): Promise<void>;

  // Blobs
  getBlob(blobId: string): Promise<Blob | null>;
  getBlobUrl(blobId: string): Promise<string | null>;
  saveBlob(blobId: string, blob: Blob): Promise<void>;
  deleteBlob(blobId: string): Promise<void>;

  // Scenes
  getScenes(): Promise<SceneConfig[]>;
  getScene(id: string): Promise<SceneConfig | null>;
  saveScene(scene: SceneConfig): Promise<void>;
  deleteScene(id: string): Promise<void>;

  // Imported Stories & Story Bibles
  getImportedStories(): Promise<ImportedStoryRecord[]>;
  getImportedStory(id: string): Promise<ImportedStoryRecord | null>;
  saveImportedStory(story: ImportedStoryRecord): Promise<void>;
  deleteImportedStory(id: string): Promise<void>;
  getActiveStoryId(): Promise<string | null>;
  setActiveStoryId(id: string | null): Promise<void>;
  repairPollutedStories(): Promise<{ repairedCount: number }>;

  // Imported Sources (Raw backup & provenance tracking)
  getImportedSources(bookId?: string): Promise<ImportedSourceRecord[]>;
  getImportedSource(id: string): Promise<ImportedSourceRecord | null>;
  saveImportedSource(source: ImportedSourceRecord): Promise<void>;
  deleteImportedSource(id: string): Promise<void>;
  migrateToUnifiedBookSources(): Promise<{ migratedCount: number; backupKey: string }>;

  // Books
  getBooks(): Promise<BookRecord[]>;
  getBook(id: string): Promise<BookRecord | null>;
  saveBook(book: BookRecord): Promise<void>;
  deleteBook(id: string): Promise<void>;
  getActiveBookId(): Promise<string | null>;
  setActiveBookId(id: string | null): Promise<void>;
  backupPreMigration(): Promise<{ timestamp: number; storyCount: number; backupKey: string }>;
  getPreMigrationBackup(): Promise<any | null>;
  migrateExistingStoryToBook1(): Promise<BookRecord | null>;

  // Settings & Key-Value
  getAiSettings(): Promise<AiProviderConfig | null>;
  saveAiSettings(settings: AiProviderConfig): Promise<void>;
  getSetting<T = any>(key: string): Promise<T | null>;
  saveSetting<T = any>(key: string, value: T): Promise<void>;
  getAllSettings?(): Promise<Array<{ key: string; value: any }>>;
  deleteSetting?(key: string): Promise<void>;
  getAllBlobIds?(): Promise<string[]>;
  // Personal Diary & Custom Fonts (optional on mock IAssetRepository implementations)
  getDiaryEntries?(bookId?: string): Promise<DiaryEntry[]>;
  saveDiaryEntry?(entry: DiaryEntry): Promise<void>;
  deleteDiaryEntry?(id: string): Promise<void>;
  getCustomFonts?(): Promise<CustomFontAsset[]>;
  saveCustomFont?(font: CustomFontAsset): Promise<void>;
  deleteCustomFont?(id: string): Promise<void>;
  getInteractions?(bookId?: string): Promise<InteractionAsset[]>;
  getInteraction?(id: string): Promise<InteractionAsset | null>;
  saveInteraction?(interaction: InteractionAsset, imageBlob?: Blob): Promise<void>;
  deleteInteraction?(id: string): Promise<void>;

  replaceWorkspaceStores?(data: {
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    scenes: SceneConfig[];
    imported_stories: ImportedStoryRecord[];
    imported_sources: ImportedSourceRecord[];
    books: BookRecord[];
    settings: Array<{ key: string; value: any }>;
    blobs?: Array<{ id: string; blob: Blob }>;
    diary_entries?: DiaryEntry[];
    custom_fonts?: CustomFontAsset[];
    interactions?: InteractionAsset[];
  }): Promise<void>;

  // Export / Import
  exportPackage(): Promise<ExportPackage>;
  importPackage(data: ExportPackage): Promise<{ importedBgs: number; importedChars: number; importedScenes: number }>;

  // Storage Stats
  getStorageEstimate(): Promise<{ usedBytes: number; quotaBytes: number; percent: number }>;

  // Reset
  clearAll(): Promise<void>;
}

const DB_NAME = 'novelcraft_engine_db';
const DB_VERSION = 6;

export class IndexedDBAssetRepository implements IAssetRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private urlCache: Map<string, string> = new Map();

  private getDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs');
        }
        if (!db.objectStoreNames.contains('backgrounds')) {
          db.createObjectStore('backgrounds', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('characters')) {
          db.createObjectStore('characters', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('scenes')) {
          db.createObjectStore('scenes', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('imported_stories')) {
          db.createObjectStore('imported_stories', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
        if (!db.objectStoreNames.contains('books')) {
          db.createObjectStore('books', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('imported_sources')) {
          db.createObjectStore('imported_sources', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('diary_entries')) {
          const diaryStore = db.createObjectStore('diary_entries', { keyPath: 'id' });
          diaryStore.createIndex('by_bookId', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains('custom_fonts')) {
          db.createObjectStore('custom_fonts', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('interactions')) {
          const interStore = db.createObjectStore('interactions', { keyPath: 'id' });
          interStore.createIndex('by_bookId', 'bookId', { unique: false });
          interStore.createIndex('by_type', 'type', { unique: false });
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });

    return this.dbPromise;
  }

  private waitTransaction(tx: IDBTransaction, req: IDBRequest | null, context: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err: any) => {
        if (settled) return;
        settled = true;
        reject(err || new Error(`IndexedDB ${context} failed.`));
      };
      if (req) {
        req.onerror = () => fail(req.error || tx.error);
      }
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      tx.onerror = () => fail(tx.error || req?.error);
      tx.onabort = () => fail(tx.error || req?.error || new Error(`IndexedDB ${context} transaction aborted.`));
    });
  }

  // --- Backgrounds ---
  async getBackgrounds(): Promise<BackgroundAsset[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('backgrounds', 'readonly');
      const store = tx.objectStore('backgrounds');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getBackground(id: string): Promise<BackgroundAsset | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('backgrounds', 'readonly');
      const store = tx.objectStore('backgrounds');
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveBackground(bg: BackgroundAsset, imageBlob?: Blob): Promise<void> {
    const db = await this.getDB();
    if (imageBlob) {
      await this.saveBlob(bg.blobId, imageBlob);
    }
    const tx = db.transaction('backgrounds', 'readwrite');
    const store = tx.objectStore('backgrounds');
    const req = store.put(bg);
    return this.waitTransaction(tx, req, `saveBackground(${bg.id})`);
  }

  async deleteBackground(id: string): Promise<void> {
    const bg = await this.getBackground(id);
    if (!bg) {
      throw new Error(`Scene background "${id}" does not exist in IndexedDB.`);
    }

    const allBgs = await this.getBackgrounds();
    const isBlobShared = bg.blobId
      ? allBgs.some((other) => other.id !== id && other.blobId === bg.blobId)
      : false;

    const db = await this.getDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('backgrounds', 'readwrite');
      const store = tx.objectStore('backgrounds');
      const req = store.delete(id);
      req.onerror = () =>
        reject(req.error || new Error(`Failed to delete background "${id}" from IndexedDB.`));
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error || new Error(`IndexedDB transaction error deleting "${id}".`));
      tx.onabort = () =>
        reject(tx.error || new Error(`IndexedDB transaction aborted deleting "${id}".`));
    });

    if (bg.blobId && !isBlobShared) {
      await this.deleteBlob(bg.blobId);
    }
  }

  // --- Characters ---
  async getCharacters(): Promise<CharacterAsset[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('characters', 'readonly');
      const store = tx.objectStore('characters');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getCharacter(id: string): Promise<CharacterAsset | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('characters', 'readonly');
      const store = tx.objectStore('characters');
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveCharacter(char: CharacterAsset): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('characters', 'readwrite');
    const store = tx.objectStore('characters');
    const req = store.put(char);
    return this.waitTransaction(tx, req, `saveCharacter(${char.id})`);
  }

  async saveCharacterExpression(
    characterId: string,
    expressionSlug: string,
    label: string,
    imageBlob: Blob
  ): Promise<void> {
    const char = await this.getCharacter(characterId);
    if (!char) {
      throw new Error(`Character "${characterId}" does not exist.`);
    }

    const blobId = `char_${characterId}_${expressionSlug}_${Date.now()}`;
    await this.saveBlob(blobId, imageBlob);

    // If an old expression had a blob, delete old blob only if unused by ageAppearances/history
    const oldExpr = char.expressions[expressionSlug];
    if (
      oldExpr &&
      oldExpr.blobId &&
      oldExpr.blobId !== blobId &&
      !isBlobReferencedByCharacter(char, oldExpr.blobId, {
        ignoreTopLevelExprSlug: expressionSlug,
      })
    ) {
      await this.deleteBlob(oldExpr.blobId);
    }

    const updatedExpressions: Record<string, CharacterExpression> = {
      ...char.expressions,
      [expressionSlug]: {
        expression: expressionSlug,
        blobId,
        label: label || expressionSlug,
        mimeType: imageBlob.type || 'image/png',
        updatedAt: Date.now(),
      },
    };

    const updatedChar: CharacterAsset = {
      ...char,
      expressions: updatedExpressions,
      defaultExpression: char.defaultExpression || expressionSlug,
      updatedAt: Date.now(),
    };

    await this.saveCharacter(updatedChar);
  }

  async deleteCharacterExpression(characterId: string, expressionSlug: string): Promise<void> {
    const char = await this.getCharacter(characterId);
    if (!char) return;

    const expr = char.expressions[expressionSlug];
    if (
      expr?.blobId &&
      !isBlobReferencedByCharacter(char, expr.blobId, {
        ignoreTopLevelExprSlug: expressionSlug,
      })
    ) {
      await this.deleteBlob(expr.blobId);
    }

    const newExpressions = { ...char.expressions };
    delete newExpressions[expressionSlug];

    const remainingKeys = Object.keys(newExpressions);
    let newDefault = char.defaultExpression;
    if (newDefault === expressionSlug) {
      newDefault = remainingKeys[0] || '';
    }

    await this.saveCharacter({
      ...char,
      expressions: newExpressions,
      defaultExpression: newDefault,
      updatedAt: Date.now(),
    });
  }

  async deleteCharacter(id: string): Promise<void> {
    const char = await this.getCharacter(id);
    if (char) {
      const blobIds = new Set<string>();
      for (const expr of Object.values(char.expressions || {})) {
        if (expr?.blobId) blobIds.add(expr.blobId);
      }
      for (const entry of Object.values(char.ageAppearances || {})) {
        for (const expr of Object.values(entry.expressions || {})) {
          if (expr?.blobId) blobIds.add(expr.blobId);
        }
        for (const outfit of Object.values(entry.outfits || {})) {
          for (const expr of Object.values(outfit.expressions || {})) {
            if (expr?.blobId) blobIds.add(expr.blobId);
          }
        }
      }
      for (const hist of char.appearanceHistory || []) {
        for (const expr of Object.values(hist.expressionsSnapshot || {})) {
          if (expr?.blobId) blobIds.add(expr.blobId);
        }
        for (const outfit of Object.values(hist.outfitsSnapshot || {})) {
          for (const expr of Object.values(outfit.expressions || {})) {
            if (expr?.blobId) blobIds.add(expr.blobId);
          }
        }
      }
      for (const blobId of blobIds) {
        await this.deleteBlob(blobId);
      }
    }
    const db = await this.getDB();
    const tx = db.transaction('characters', 'readwrite');
    const store = tx.objectStore('characters');
    const req = store.delete(id);
    return this.waitTransaction(tx, req, `deleteCharacter(${id})`);
  }

  // --- Blobs ---
  async getBlob(blobId: string): Promise<Blob | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readonly');
      const store = tx.objectStore('blobs');
      const req = store.get(blobId);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
  }

  async getBlobUrl(blobId: string): Promise<string | null> {
    if (this.urlCache.has(blobId)) {
      return this.urlCache.get(blobId)!;
    }
    const blob = await this.getBlob(blobId);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    this.urlCache.set(blobId, url);
    return url;
  }

  async saveBlob(blobId: string, blob: Blob): Promise<void> {
    const db = await this.getDB();
    // Revoke cached URL if it exists
    if (this.urlCache.has(blobId)) {
      URL.revokeObjectURL(this.urlCache.get(blobId)!);
      this.urlCache.delete(blobId);
    }
    const tx = db.transaction('blobs', 'readwrite');
    const store = tx.objectStore('blobs');
    const req = store.put(blob, blobId);
    return this.waitTransaction(tx, req, `saveBlob(${blobId})`);
  }

  async deleteBlob(blobId: string): Promise<void> {
    if (this.urlCache.has(blobId)) {
      URL.revokeObjectURL(this.urlCache.get(blobId)!);
      this.urlCache.delete(blobId);
    }
    const db = await this.getDB();
    const tx = db.transaction('blobs', 'readwrite');
    const store = tx.objectStore('blobs');
    const req = store.delete(blobId);
    return this.waitTransaction(tx, req, `deleteBlob(${blobId})`);
  }

  async getAllBlobIds(): Promise<string[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readonly');
      const store = tx.objectStore('blobs');
      const req = store.getAllKeys();
      req.onsuccess = () => resolve((req.result || []).map((k) => String(k)));
      req.onerror = () => reject(req.error);
    });
  }

  // --- Scenes ---
  async getScenes(): Promise<SceneConfig[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('scenes', 'readonly');
      const store = tx.objectStore('scenes');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getScene(id: string): Promise<SceneConfig | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('scenes', 'readonly');
      const store = tx.objectStore('scenes');
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveScene(scene: SceneConfig): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('scenes', 'readwrite');
    const store = tx.objectStore('scenes');
    const req = store.put(scene);
    return this.waitTransaction(tx, req, `saveScene(${scene.id})`);
  }

  async deleteScene(id: string): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('scenes', 'readwrite');
    const store = tx.objectStore('scenes');
    const req = store.delete(id);
    return this.waitTransaction(tx, req, `deleteScene(${id})`);
  }

  // --- Imported Stories & Story Bibles ---
  async getImportedStories(): Promise<ImportedStoryRecord[]> {
    const db = await this.getDB();
    const stories: ImportedStoryRecord[] = await new Promise((resolve, reject) => {
      const tx = db.transaction('imported_stories', 'readonly');
      const store = tx.objectStore('imported_stories');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    // Automatic migration: repair any polluted stories in-place
    const sanitizedStories: ImportedStoryRecord[] = [];
    for (const story of stories) {
      const { repairedStory, wasRepaired } = DeepSeekParser.sanitizeStoryRecord(story);
      if (wasRepaired) {
        // Save back to preserve clean state in IndexedDB
        await this.saveImportedStory(repairedStory);
        sanitizedStories.push(repairedStory);
      } else {
        sanitizedStories.push(story);
      }
    }

    return sanitizedStories;
  }

  async getImportedStory(id: string): Promise<ImportedStoryRecord | null> {
    const db = await this.getDB();
    const story: ImportedStoryRecord | null = await new Promise((resolve, reject) => {
      const tx = db.transaction('imported_stories', 'readonly');
      const store = tx.objectStore('imported_stories');
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });

    if (!story) return null;

    const { repairedStory, wasRepaired } = DeepSeekParser.sanitizeStoryRecord(story);
    if (wasRepaired) {
      await this.saveImportedStory(repairedStory);
      return repairedStory;
    }
    return story;
  }

  async repairPollutedStories(): Promise<{ repairedCount: number }> {
    const db = await this.getDB();
    const rawStories: ImportedStoryRecord[] = await new Promise((resolve, reject) => {
      const tx = db.transaction('imported_stories', 'readonly');
      const store = tx.objectStore('imported_stories');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    let repairedCount = 0;
    for (const story of rawStories) {
      const { repairedStory, wasRepaired } = DeepSeekParser.sanitizeStoryRecord(story);
      if (wasRepaired) {
        await this.saveImportedStory(repairedStory);
        repairedCount++;
      }
    }
    return { repairedCount };
  }


  async saveImportedStory(story: ImportedStoryRecord): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('imported_stories', 'readwrite');
    const store = tx.objectStore('imported_stories');
    const req = store.put(story);
    return this.waitTransaction(tx, req, `saveImportedStory(${story.id})`);
  }

  async deleteImportedStory(id: string): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('imported_stories', 'readwrite');
    const store = tx.objectStore('imported_stories');
    const req = store.delete(id);
    return this.waitTransaction(tx, req, `deleteImportedStory(${id})`);
  }

  async getActiveStoryId(): Promise<string | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readonly');
      const store = tx.objectStore('settings');
      const req = store.get('active_story_id');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async setActiveStoryId(id: string | null): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    const req = id ? store.put(id, 'active_story_id') : store.delete('active_story_id');
    return this.waitTransaction(tx, req, `setActiveStoryId(${id})`);
  }

  // --- Imported Sources (Raw backup & provenance tracking) ---
  async getImportedSources(bookId?: string): Promise<ImportedSourceRecord[]> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('imported_sources')) {
      // Graceful fallback to settings if store not yet created in older instance
      const sourcesList = (await this.getSetting<ImportedSourceRecord[]>('app_imported_sources_fallback')) || [];
      if (bookId) return sourcesList.filter((s) => s.bookId === bookId);
      return sourcesList;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction('imported_sources', 'readonly');
      const store = tx.objectStore('imported_sources');
      const req = store.getAll();
      req.onsuccess = () => {
        let sources = (req.result || []) as ImportedSourceRecord[];
        if (bookId) {
          sources = sources.filter((s) => s.bookId === bookId);
        }
        sources.sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));
        resolve(sources);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getImportedSource(id: string): Promise<ImportedSourceRecord | null> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('imported_sources')) {
      const list = (await this.getSetting<ImportedSourceRecord[]>('app_imported_sources_fallback')) || [];
      return list.find((s) => s.id === id) || null;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction('imported_sources', 'readonly');
      const store = tx.objectStore('imported_sources');
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as ImportedSourceRecord) || null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveImportedSource(source: ImportedSourceRecord): Promise<void> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('imported_sources')) {
      const list = (await this.getSetting<ImportedSourceRecord[]>('app_imported_sources_fallback')) || [];
      const idx = list.findIndex((s) => s.id === source.id);
      if (idx >= 0) list[idx] = source;
      else list.push(source);
      await this.saveSetting('app_imported_sources_fallback', list);
      return;
    }

    const tx = db.transaction('imported_sources', 'readwrite');
    const store = tx.objectStore('imported_sources');
    const req = store.put(source);
    return this.waitTransaction(tx, req, `saveImportedSource(${source.id})`);
  }

  async deleteImportedSource(id: string): Promise<void> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('imported_sources')) {
      const list = (await this.getSetting<ImportedSourceRecord[]>('app_imported_sources_fallback')) || [];
      const filtered = list.filter((s) => s.id !== id);
      await this.saveSetting('app_imported_sources_fallback', filtered);
      return;
    }

    const tx = db.transaction('imported_sources', 'readwrite');
    const store = tx.objectStore('imported_sources');
    const req = store.delete(id);
    return this.waitTransaction(tx, req, `deleteImportedSource(${id})`);
  }

  async migrateToUnifiedBookSources(): Promise<{ migratedCount: number; backupKey: string }> {
    const isDone = await this.getSetting<boolean>('unified_sources_migration_v1_complete');
    if (isDone) {
      return { migratedCount: 0, backupKey: 'already_migrated' };
    }

    const backup = await this.backupPreMigration();
    const allStories = await this.getImportedStories();
    const allBooks = await this.getBooks();
    const activeBookId = await this.getActiveBookId();
    const primaryBook = (activeBookId ? allBooks.find((b) => b.id === activeBookId) : null) || allBooks[0];

    let migratedCount = 0;
    if (primaryBook) {
      const primaryStory = await this.getImportedStory(primaryBook.activeStoryId);
      if (primaryStory) {
        const existingSources = await this.getImportedSources(primaryBook.id);
        const primarySourceId = `source_primary_${primaryStory.id}`;
        const hasPrimarySource = existingSources.some(
          (s) => s.id === primarySourceId || s.fileName === primaryStory.transcriptFileName
        );

        if (!hasPrimarySource && (primaryStory.transcriptFileName || primaryStory.parsedMessages?.length > 0)) {
          const sourceRec: ImportedSourceRecord = {
            id: primarySourceId,
            bookId: primaryBook.id,
            fileName: primaryStory.transcriptFileName || 'original_transcript.json',
            importedAt: primaryStory.createdAt,
            sourceType: primaryStory.hasStoryBible ? 'combined' : 'transcript',
            rawContent: primaryStory.originalTranscriptJson || JSON.stringify(primaryStory.parsedMessages || []),
            messageCount: primaryStory.parsedMessages?.length || 0,
            isIncorporated: true,
            importedMessageIds: (primaryStory.parsedMessages || []).map((m) => m.id),
            summary: primaryStory.editableSummary,
            storyBibleExtracted: primaryStory.hasStoryBible,
          };
          await this.saveImportedSource(sourceRec);

          // Tag existing messages with sourceId
          let messagesUpdated = false;
          const updatedMessages = (primaryStory.parsedMessages || []).map((m) => {
            if (!m.sourceId) {
              messagesUpdated = true;
              return { ...m, sourceId: primarySourceId };
            }
            return m;
          });
          if (messagesUpdated) {
            primaryStory.parsedMessages = updatedMessages;
            primaryStory.importedSourceIds = [primarySourceId];
            await this.saveImportedStory(primaryStory);
          }
          migratedCount++;
        }

        // Scan all other imported_stories records (test conversations uploaded during testing)
        for (const story of allStories) {
          if (story.id === primaryStory.id) continue;
          const sourceId = `source_${story.id}`;
          const alreadyConverted = existingSources.some(
            (s) => s.id === sourceId || (s.fileName === story.transcriptFileName && s.importedAt === story.createdAt)
          );
          if (!alreadyConverted && (story.originalTranscriptJson || (story.parsedMessages && story.parsedMessages.length > 0))) {
            const sourceRec: ImportedSourceRecord = {
              id: sourceId,
              bookId: primaryBook.id,
              fileName: story.transcriptFileName || `${story.title}.json`,
              importedAt: story.createdAt || Date.now(),
              sourceType: story.hasStoryBible ? 'combined' : 'transcript',
              rawContent: story.originalTranscriptJson || JSON.stringify(story.parsedMessages || []),
              messageCount: story.parsedMessages?.length || 0,
              isIncorporated: false,
              importedMessageIds: (story.parsedMessages || []).map((m) => m.id),
              summary: story.editableSummary || story.title,
              storyBibleExtracted: story.hasStoryBible,
            };
            await this.saveImportedSource(sourceRec);
            migratedCount++;
          }
        }
      }
    }

    await this.saveSetting('unified_sources_migration_v1_complete', true);
    return { migratedCount, backupKey: backup.backupKey };
  }

  // --- Books ---
  async getBooks(): Promise<BookRecord[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('books', 'readonly');
      const store = tx.objectStore('books');
      const req = store.getAll();
      req.onsuccess = () => {
        const books = (req.result || []) as BookRecord[];
        // Sort by lastPlayedAt descending, then updatedAt descending
        books.sort((a, b) => (b.lastPlayedAt || b.updatedAt || 0) - (a.lastPlayedAt || a.updatedAt || 0));
        resolve(books);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getBook(id: string): Promise<BookRecord | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('books', 'readonly');
      const store = tx.objectStore('books');
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as BookRecord) || null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveBook(book: BookRecord): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('books', 'readwrite');
    const store = tx.objectStore('books');
    const req = store.put(book);
    return this.waitTransaction(tx, req, `saveBook(${book.id})`);
  }

  async deleteBook(id: string): Promise<void> {
    const db = await this.getDB();
    const activeId = await this.getActiveBookId();
    if (activeId === id) {
      await this.setActiveBookId(null);
    }
    const tx = db.transaction('books', 'readwrite');
    const store = tx.objectStore('books');
    const req = store.delete(id);
    return this.waitTransaction(tx, req, `deleteBook(${id})`);
  }

  async getActiveBookId(): Promise<string | null> {
    return this.getSetting<string>('active_book_id');
  }

  async setActiveBookId(id: string | null): Promise<void> {
    if (id) {
      await this.saveSetting('active_book_id', id);
    } else {
      const db = await this.getDB();
      const tx = db.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const req = store.delete('active_book_id');
      await this.waitTransaction(tx, req, 'deleteActiveBookId');
    }
  }

  // --- Key-Value Settings ---
  async getSetting<T = any>(key: string): Promise<T | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readonly');
      const store = tx.objectStore('settings');
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result !== undefined ? (req.result as T) : null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveSetting<T = any>(key: string, value: T): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    const req = store.put(value, key);
    return this.waitTransaction(tx, req, `saveSetting(${key})`);
  }

  async getAllSettings(): Promise<Array<{ key: string; value: any }>> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readonly');
      const store = tx.objectStore('settings');
      const entries: Array<{ key: string; value: any }> = [];
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          entries.push({ key: String(cursor.key), value: cursor.value });
          cursor.continue();
        } else {
          resolve(entries);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  async deleteSetting(key: string): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    const req = store.delete(key);
    return this.waitTransaction(tx, req, `deleteSetting(${key})`);
  }

  // --- Personal Diary Entries & Custom Fonts ---
  async getDiaryEntries(bookId?: string): Promise<DiaryEntry[]> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('diary_entries')) return [];
    return new Promise((resolve, reject) => {
      const tx = db.transaction('diary_entries', 'readonly');
      const store = tx.objectStore('diary_entries');
      const req = bookId && store.indexNames.contains('by_bookId')
        ? store.index('by_bookId').getAll(bookId)
        : store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as DiaryEntry[];
        resolve(bookId ? rows.filter((r) => r.bookId === bookId) : rows);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async saveDiaryEntry(entry: DiaryEntry): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('diary_entries', 'readwrite');
    const store = tx.objectStore('diary_entries');
    const req = store.put(entry);
    return this.waitTransaction(tx, req, `saveDiaryEntry(${entry.id})`);
  }

  async deleteDiaryEntry(id: string): Promise<void> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('diary_entries')) return;
    const tx = db.transaction('diary_entries', 'readwrite');
    const store = tx.objectStore('diary_entries');
    const req = store.delete(id);
    return this.waitTransaction(tx, req, `deleteDiaryEntry(${id})`);
  }

  async getCustomFonts(): Promise<CustomFontAsset[]> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('custom_fonts')) return [];
    return new Promise((resolve, reject) => {
      const tx = db.transaction('custom_fonts', 'readonly');
      const store = tx.objectStore('custom_fonts');
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result || []) as CustomFontAsset[]);
      req.onerror = () => reject(req.error);
    });
  }

  async saveCustomFont(font: CustomFontAsset): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('custom_fonts', 'readwrite');
    const store = tx.objectStore('custom_fonts');
    const req = store.put(font);
    return this.waitTransaction(tx, req, `saveCustomFont(${font.id})`);
  }

  async deleteCustomFont(id: string): Promise<void> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('custom_fonts')) return;
    const tx = db.transaction('custom_fonts', 'readwrite');
    const store = tx.objectStore('custom_fonts');
    const req = store.delete(id);
    return this.waitTransaction(tx, req, `deleteCustomFont(${id})`);
  }

  // --- Interaction Assets (Type A Character Sprites & Type B Full Scene Compositions) ---
  async getInteractions(bookId?: string): Promise<InteractionAsset[]> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('interactions')) return [];
    return new Promise((resolve, reject) => {
      const tx = db.transaction('interactions', 'readonly');
      const store = tx.objectStore('interactions');
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as InteractionAsset[];
        if (!bookId) {
          resolve(rows);
          return;
        }
        resolve(rows.filter((r) => r.isShared === true || r.bookId === bookId || (!r.bookId && r.isShared !== false)));
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getInteraction(id: string): Promise<InteractionAsset | null> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('interactions')) return null;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('interactions', 'readonly');
      const store = tx.objectStore('interactions');
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as InteractionAsset) || null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveInteraction(interaction: InteractionAsset, imageBlob?: Blob): Promise<void> {
    const db = await this.getDB();
    if (imageBlob) {
      await this.saveBlob(interaction.blobId, imageBlob);
    }
    const tx = db.transaction('interactions', 'readwrite');
    const store = tx.objectStore('interactions');
    const req = store.put(interaction);
    return this.waitTransaction(tx, req, `saveInteraction(${interaction.id})`);
  }

  async deleteInteraction(id: string): Promise<void> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('interactions')) return;
    const existing = await this.getInteraction(id);
    if (!existing) return;

    const all = await this.getInteractions();
    const isBlobShared = existing.blobId
      ? all.some((other) => other.id !== id && other.blobId === existing.blobId)
      : false;

    const tx = db.transaction('interactions', 'readwrite');
    const store = tx.objectStore('interactions');
    const req = store.delete(id);
    await this.waitTransaction(tx, req, `deleteInteraction(${id})`);

    if (existing.blobId && !isBlobShared) {
      await this.deleteBlob(existing.blobId);
    }
  }

  async replaceWorkspaceStores(data: {
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    scenes: SceneConfig[];
    imported_stories: ImportedStoryRecord[];
    imported_sources: ImportedSourceRecord[];
    books: BookRecord[];
    settings: Array<{ key: string; value: any }>;
    blobs?: Array<{ id: string; blob: Blob }>;
    diary_entries?: DiaryEntry[];
    custom_fonts?: CustomFontAsset[];
    interactions?: InteractionAsset[];
  }): Promise<void> {
    const db = await this.getDB();
    const storeNames = [
      'blobs',
      'backgrounds',
      'characters',
      'scenes',
      'imported_stories',
      'settings',
      'books',
      'imported_sources',
      'diary_entries',
      'custom_fonts',
      'interactions',
    ].filter((name) => db.objectStoreNames.contains(name));

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      let settled = false;
      const fail = (err: any) => {
        if (settled) return;
        settled = true;
        reject(err || new Error('Transactional workspace restore failed.'));
      };
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      tx.onerror = () => fail(tx.error);
      tx.onabort = () => fail(tx.error || new Error('Workspace restore transaction aborted.'));

      try {
        for (const name of storeNames) {
          tx.objectStore(name).clear();
        }
        if (storeNames.includes('backgrounds')) {
          const s = tx.objectStore('backgrounds');
          for (const item of data.backgrounds) s.put(item);
        }
        if (storeNames.includes('characters')) {
          const s = tx.objectStore('characters');
          for (const item of data.characters) s.put(item);
        }
        if (storeNames.includes('scenes')) {
          const s = tx.objectStore('scenes');
          for (const item of data.scenes) s.put(item);
        }
        if (storeNames.includes('imported_stories')) {
          const s = tx.objectStore('imported_stories');
          for (const item of data.imported_stories) s.put(item);
        }
        if (storeNames.includes('imported_sources')) {
          const s = tx.objectStore('imported_sources');
          for (const item of data.imported_sources) s.put(item);
        }
        if (storeNames.includes('books')) {
          const s = tx.objectStore('books');
          for (const item of data.books) s.put(item);
        }
        if (storeNames.includes('settings')) {
          const s = tx.objectStore('settings');
          for (const entry of data.settings) s.put(entry.value, entry.key);
        }
        if (data.blobs && storeNames.includes('blobs')) {
          const s = tx.objectStore('blobs');
          for (const b of data.blobs) s.put(b.blob, b.id);
        }
        if (data.diary_entries && storeNames.includes('diary_entries')) {
          const s = tx.objectStore('diary_entries');
          for (const item of data.diary_entries) s.put(item);
        }
        if (data.custom_fonts && storeNames.includes('custom_fonts')) {
          const s = tx.objectStore('custom_fonts');
          for (const item of data.custom_fonts) s.put(item);
        }
        if (data.interactions && storeNames.includes('interactions')) {
          const s = tx.objectStore('interactions');
          for (const item of data.interactions) s.put(item);
        }
      } catch (err) {
        try {
          tx.abort();
        } catch {
          // ignore abort error
        }
        fail(err);
      }
    });

    this.urlCache.forEach((url) => URL.revokeObjectURL(url));
    this.urlCache.clear();
  }

  // --- Safe Pre-Migration Backup & Migration ---
  async backupPreMigration(): Promise<{ timestamp: number; storyCount: number; backupKey: string }> {
    const db = await this.getDB();
    const stores = ['imported_stories', 'backgrounds', 'characters', 'scenes', 'settings'];
    const snapshot: Record<string, any[]> = {};

    for (const sName of stores) {
      snapshot[sName] = await new Promise((resolve) => {
        try {
          const tx = db.transaction(sName, 'readonly');
          const store = tx.objectStore(sName);
          const req = store.getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
    }

    const backupKey = 'backup_pre_book_migration';
    const backupData = {
      timestamp: Date.now(),
      version: DB_VERSION,
      snapshot,
    };

    await this.saveSetting(backupKey, backupData);
    return {
      timestamp: backupData.timestamp,
      storyCount: snapshot['imported_stories']?.length || 0,
      backupKey,
    };
  }

  async getPreMigrationBackup(): Promise<any | null> {
    return this.getSetting('backup_pre_book_migration');
  }

  async migrateExistingStoryToBook1(): Promise<BookRecord | null> {
    // Idempotency check: reload must never duplicate or re-run migration
    const isMigrated = await this.getSetting<boolean>('book_migration_v1_complete');
    if (isMigrated) {
      const existingBooks = await this.getBooks();
      const activeId = await this.getActiveBookId();
      if (activeId) {
        const activeBook = existingBooks.find((b) => b.id === activeId);
        if (activeBook) return activeBook;
      }
      return existingBooks[0] || null;
    }

    // 1. Create safe pre-migration backup before touching anything
    await this.backupPreMigration();

    // 2. Discover existing HP story in storage
    const stories = await this.getImportedStories();
    let primaryStory = stories.find((s) => {
      const titleLower = (s.title || '').toLowerCase();
      return (
        titleLower.includes('draco') ||
        titleLower.includes('hospital wing') ||
        titleLower.includes('grey line') ||
        titleLower.includes('hogwarts')
      );
    }) || stories[0];

    // If no stories exist at all, construct starter HP (1) story record
    if (!primaryStory) {
      const storyBibleText = `# STORY BIBLE: HOGWARTS CHRONICLES (AUTHORITATIVE CANON)
## CONTINUITY RULES
- The Hospital Wing is patrolled by Madam Pomfrey until midnight.
- Draco Malfoy is secretly recovering from a cursed artifact accident, hiding the truth from his family.
- The player character is a trusted confidant who stayed by his side despite curfew warnings.
- The Slytherin common room must remain unaware of his injury.

## CHARACTER PROFILES
### Draco Malfoy
- Personality: Guarded, cynical, defensive, yet quiet and vulnerable when alone in the dark.
- Facts: Recovering in the corner bed of the Hospital Wing; wand hidden under his pillow; refuses to return to the Slytherin common room until the dark marks fade.`;

      primaryStory = {
        id: `story_the_grey_line_${Date.now()}`,
        title: 'The Grey Line: Chapter One',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        transcriptFileName: 'deepseek_draco_hospital_wing.json',
        originalTranscriptJson: JSON.stringify({
          messages: [
            {
              message_id: 3273,
              role: 'user',
              content: 'You stay silent, pulling up a wooden chair beside his hospital bed instead of arguing.',
            },
            {
              message_id: 3274,
              role: 'assistant',
              content:
                'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.',
            },
          ],
        }),
        parsedMessages: [
          {
            id: 'msg_demo_1',
            role: 'user',
            speaker: 'Player',
            content: 'You stay silent, pulling up a wooden chair beside his hospital bed instead of arguing.',
            timestamp: Date.now() - 60000,
          },
          {
            id: 'msg_demo_2',
            role: 'assistant',
            speaker: 'Narrator',
            content:
              'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.',
            timestamp: Date.now(),
          },
        ],
        hasStoryBible: true,
        storyBibleFileName: 'Story_Bible_Hogwarts.txt',
        originalStoryBibleText: storyBibleText,
        editedStoryBibleText: storyBibleText,
        editableSummary:
          'The player remained in the Hospital Wing past curfew to sit vigil beside Draco Malfoy while he recovers from a dark magic accident.',
        extractedContinuityRules: [
          'The Hospital Wing is patrolled by Madam Pomfrey until midnight.',
          'Draco Malfoy is secretly recovering from a cursed artifact accident, hiding the truth from his family.',
          'The player character is a trusted confidant who stayed by his side despite curfew warnings.',
        ],
        extractedCharacterProfiles: [
          {
            name: 'Draco Malfoy',
            personality: 'Guarded, cynical, defensive, yet quiet and vulnerable when alone in the dark.',
            facts: [
              'Recovering in the corner bed of the Hospital Wing',
              'Wand hidden under his pillow',
              'Refuses to return to the Slytherin common room until the dark marks fade',
            ],
          },
        ],
        detectedCharacters: ['Draco Malfoy'],
        potentialConflicts: [],
        continuationPoint: {
          lastSpeaker: 'Narrator',
          lastDialogue:
            'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.',
          narration: 'Pale silver moonlight stretches long shadows across the empty infirmary beds.',
          backgroundId: 'hospital_wing',
          characters: [
            {
              characterId: 'draco',
              expression: 'uncertain',
              position: 'right',
              isSpeaking: false,
            },
          ],
          choices: [
            {
              id: 'c1',
              text: 'Reach out and place a hand gently over his',
              promptHint: 'Reach out gently to Draco',
            },
            {
              id: 'c2',
              text: 'Break the silence and ask what really happened',
              promptHint: 'Ask him what caused the curse injury',
            },
            {
              id: 'c3',
              text: 'Stand up to check if Madam Pomfrey is patrolling the corridor',
              promptHint: 'Check the infirmary door cautiously',
            },
          ],
        },
      };

      await this.saveImportedStory(primaryStory);
    }

    // 3. Construct Book 1 record
    const book1Id = 'book_the_grey_line';
    const book1: BookRecord = {
      id: book1Id,
      title: 'The Grey Line',
      description:
        'An interactive Hogwarts drama focusing on Draco Malfoy, ancient magic, and difficult choices in the Slytherin shadows.',
      universe: 'Harry Potter',
      genre: 'Dark Fantasy / Drama',
      status: 'in_progress',
      coverGradient: 'from-emerald-950 via-slate-900 to-amber-950',
      createdAt: primaryStory.createdAt || Date.now(),
      updatedAt: Date.now(),
      lastPlayedAt: primaryStory.updatedAt || Date.now(),
      currentChapter: 'Chapter 1: The Grey Line',
      activeStoryId: primaryStory.id,
      characterIds: ['draco', 'hermione', 'ron'],
      backgroundIds: ['hospital_wing', 'bedroom_night', 'great_hall', 'potions_dungeon', 'forbidden_forest'],
      narrativeSettings: {
        pov: 'second_person',
        writingStyle:
          'Gothic fantasy, atmospheric sensory descriptions, tense emotional dialogue, choice-driven roleplay',
        tone: 'Mysterious, guarded, immersive',
      },
    };

    // 4. Save Book 1 and set active references
    await this.saveBook(book1);
    await this.setActiveBookId(book1.id);
    await this.setActiveStoryId(primaryStory.id);

    // 5. Mark migration complete so it never runs repeatedly
    await this.saveSetting('book_migration_v1_complete', true);

    // 6. Verify read-back from storage
    const verified = await this.getBook(book1.id);
    if (!verified) {
      throw new Error('Migration verification failed: Could not retrieve migrated Book 1 from storage.');
    }

    return verified;
  }

  // --- Settings ---
  async getAiSettings(): Promise<AiProviderConfig | null> {
    return this.getSetting<AiProviderConfig>('ai_config');
  }

  async saveAiSettings(settings: AiProviderConfig): Promise<void> {
    return this.saveSetting('ai_config', settings);
  }

  // --- Export & Import ---
  private async blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve(reader.result as string);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  private base64ToBlob(base64: string): Blob {
    const parts = base64.split(';base64,');
    const contentType = parts[0].split(':')[1] || 'image/png';
    const raw = window.atob(parts[1]);
    const rawLength = raw.length;
    const uInt8Array = new Uint8Array(rawLength);
    for (let i = 0; i < rawLength; ++i) {
      uInt8Array[i] = raw.charCodeAt(i);
    }
    return new Blob([uInt8Array], { type: contentType });
  }

  async exportPackage(): Promise<ExportPackage> {
    const backgrounds = await this.getBackgrounds();
    const characters = await this.getCharacters();
    const scenes = await this.getScenes();

    const packagedBackgrounds = await Promise.all(
      backgrounds.map(async (bg) => {
        const blob = await this.getBlob(bg.blobId);
        const base64Data = blob ? await this.blobToBase64(blob) : '';
        const { blobId: _, ...rest } = bg;
        return { ...rest, base64Data };
      })
    );

    const packagedCharacters: SerializedCharacterExport[] = await Promise.all(
      characters.map((char) =>
        serializeCharacterForExport(char, this, this.blobToBase64.bind(this))
      )
    );

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      backgrounds: packagedBackgrounds,
      characters: packagedCharacters,
      scenes,
    };
  }

  async importPackage(data: ExportPackage): Promise<{
    importedBgs: number;
    importedChars: number;
    importedScenes: number;
  }> {
    let importedBgs = 0;
    let importedChars = 0;
    let importedScenes = 0;

    // Import Backgrounds
    for (const bg of data.backgrounds || []) {
      const blobId = `bg_${bg.id}_${Date.now()}`;
      if (bg.base64Data) {
        const blob = this.base64ToBlob(bg.base64Data);
        await this.saveBlob(blobId, blob);
      }
      const { base64Data: _, ...bgMeta } = bg;
      await this.saveBackground({
        ...bgMeta,
        blobId,
        updatedAt: Date.now(),
      });
      importedBgs++;
    }

    // Import Characters
    const importTimestamp = Date.now();
    for (const char of data.characters || []) {
      const restored = await deserializeCharacterFromImport(
        char,
        char.id,
        importTimestamp,
        this,
        this.base64ToBlob.bind(this)
      );
      await this.saveCharacter(restored);
      importedChars++;
    }

    // Import Scenes
    for (const scene of data.scenes || []) {
      await this.saveScene({
        ...scene,
        updatedAt: Date.now(),
      });
      importedScenes++;
    }

    return { importedBgs, importedChars, importedScenes };
  }

  async getStorageEstimate(): Promise<{ usedBytes: number; quotaBytes: number; percent: number }> {
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const estimate = await navigator.storage.estimate();
        const used = estimate.usage || 0;
        const quota = estimate.quota || 1024 * 1024 * 500; // fallback 500MB
        return {
          usedBytes: used,
          quotaBytes: quota,
          percent: Math.min(100, Math.round((used / quota) * 100)),
        };
      } catch {
        // ignore
      }
    }
    return { usedBytes: 0, quotaBytes: 1024 * 1024 * 500, percent: 0 };
  }

  async clearAll(): Promise<void> {
    const db = await this.getDB();
    const storesToClear = [
      'blobs',
      'backgrounds',
      'characters',
      'scenes',
      'settings',
      'imported_stories',
      'books',
      'imported_sources',
      'diary_entries',
      'custom_fonts',
      'interactions',
    ].filter((name) => db.objectStoreNames.contains(name));
    for (const storeName of storesToClear) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.clear();
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    }
    this.urlCache.forEach((url) => URL.revokeObjectURL(url));
    this.urlCache.clear();
  }
}

// Singleton repository instance
export const assetRepository: IAssetRepository = new IndexedDBAssetRepository();
