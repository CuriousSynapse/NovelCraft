import type { IAssetRepository } from './storage/assetRepository';
import type { SyncTrackedEntityType } from './syncStateStore';
import { isSettingKeySyncable } from './syncSecretSanitizer';

export interface LocalMutationEvent {
  entityType: SyncTrackedEntityType;
  entityId: string;
  operation: 'upsert' | 'delete';
  timestamp: number;
}

export type LocalMutationListener = (event: LocalMutationEvent) => void | Promise<void>;

let suppressionDepth = 0;

/**
 * Executes an async operation while temporarily suppressing local sync mutation tracking.
 * Used when the cloud sync engine applies remote changes into IndexedDB to prevent echo loops.
 */
export async function runWithSyncTrackingSuppressed<T>(fn: () => Promise<T>): Promise<T> {
  suppressionDepth++;
  try {
    return await fn();
  } finally {
    suppressionDepth = Math.max(0, suppressionDepth - 1);
  }
}

export function isSyncTrackingSuppressed(): boolean {
  return suppressionDepth > 0;
}

class GlobalSyncMutationBus {
  private listeners = new Set<LocalMutationListener>();

  subscribe(listener: LocalMutationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async emit(event: LocalMutationEvent): Promise<void> {
    if (isSyncTrackingSuppressed()) return;
    if (event.entityType === 'user_settings' && !isSettingKeySyncable(event.entityId)) {
      return;
    }
    const tasks: Promise<void>[] = [];
    for (const listener of this.listeners) {
      try {
        const result = listener(event);
        if (result && typeof (result as Promise<void>).then === 'function') {
          tasks.push(
            (result as Promise<void>).catch((err) => {
              console.error('[NovelCraft SyncTracker] Async listener error:', err);
            })
          );
        }
      } catch (err) {
        console.error('[NovelCraft SyncTracker] Listener error:', err);
      }
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }
}

export const syncMutationBus = new GlobalSyncMutationBus();

/**
 * Wraps any IAssetRepository so every successful write/delete emits a structured
 * LocalMutationEvent (unless sync tracking is suppressed). Never alters read behavior
 * or causes underlying IndexedDB transactions to fail.
 */
export function wrapRepositoryWithSyncTracking(
  inner: IAssetRepository,
  emit: LocalMutationListener = (ev) => syncMutationBus.emit(ev)
): IAssetRepository {
  const notify = async (
    entityType: SyncTrackedEntityType,
    entityId: string,
    operation: 'upsert' | 'delete'
  ) => {
    if (!entityId || isSyncTrackingSuppressed()) return;
    if (entityType === 'user_settings' && !isSettingKeySyncable(entityId)) return;
    try {
      await emit({
        entityType,
        entityId,
        operation,
        timestamp: Date.now(),
      });
    } catch (err) {
      console.error('[NovelCraft SyncTracker] Failed to queue local mutation:', err);
    }
  };

  return new Proxy(inner, {
    get(target, prop, receiver) {
      const orig = Reflect.get(target, prop, receiver);
      if (typeof orig !== 'function') return orig;

      switch (prop) {
        case 'saveBackground':
          return async (bg: any, imageBlob?: Blob) => {
            await orig.call(target, bg, imageBlob);
            if (imageBlob && bg?.blobId) await notify('asset_blobs', bg.blobId, 'upsert');
            if (bg?.id) await notify('backgrounds', bg.id, 'upsert');
          };
        case 'deleteBackground':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('backgrounds', id, 'delete');
          };
        case 'saveCharacter':
          return async (char: any) => {
            await orig.call(target, char);
            if (char?.id) await notify('characters', char.id, 'upsert');
          };
        case 'saveCharacterExpression':
          return async (
            characterId: string,
            expressionSlug: string,
            label: string,
            imageBlob: Blob
          ) => {
            await orig.call(target, characterId, expressionSlug, label, imageBlob);
            const updated = await target.getCharacter(characterId);
            const blobId = updated?.expressions?.[expressionSlug]?.blobId;
            if (blobId) await notify('asset_blobs', blobId, 'upsert');
            await notify('characters', characterId, 'upsert');
          };
        case 'deleteCharacterExpression':
          return async (characterId: string, expressionSlug: string) => {
            await orig.call(target, characterId, expressionSlug);
            await notify('characters', characterId, 'upsert');
          };
        case 'deleteCharacter':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('characters', id, 'delete');
          };
        case 'saveBlob':
          return async (blobId: string, blob: Blob) => {
            await orig.call(target, blobId, blob);
            await notify('asset_blobs', blobId, 'upsert');
          };
        case 'deleteBlob':
          return async (blobId: string) => {
            await orig.call(target, blobId);
            await notify('asset_blobs', blobId, 'delete');
          };
        case 'saveScene':
          return async (scene: any) => {
            await orig.call(target, scene);
            if (scene?.id) await notify('scenes', scene.id, 'upsert');
          };
        case 'deleteScene':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('scenes', id, 'delete');
          };
        case 'saveImportedStory':
          return async (story: any) => {
            await orig.call(target, story);
            if (story?.id) await notify('stories', story.id, 'upsert');
          };
        case 'deleteImportedStory':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('stories', id, 'delete');
          };
        case 'saveImportedSource':
          return async (source: any) => {
            await orig.call(target, source);
            if (source?.id) await notify('imported_sources', source.id, 'upsert');
          };
        case 'deleteImportedSource':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('imported_sources', id, 'delete');
          };
        case 'saveBook':
          return async (book: any) => {
            await orig.call(target, book);
            if (book?.id) await notify('books', book.id, 'upsert');
          };
        case 'deleteBook':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('books', id, 'delete');
          };
        case 'saveDiaryEntry':
          return async (entry: any) => {
            await orig.call(target, entry);
            if (entry?.id) await notify('diary_entries', entry.id, 'upsert');
          };
        case 'deleteDiaryEntry':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('diary_entries', id, 'delete');
          };
        case 'saveCustomFont':
          return async (font: any) => {
            await orig.call(target, font);
            if (font?.id) await notify('custom_fonts', font.id, 'upsert');
          };
        case 'deleteCustomFont':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('custom_fonts', id, 'delete');
          };
        case 'saveInteraction':
          return async (interaction: any, imageBlob?: Blob) => {
            await orig.call(target, interaction, imageBlob);
            if (imageBlob && interaction?.blobId) {
              await notify('asset_blobs', interaction.blobId, 'upsert');
            }
            if (interaction?.id) await notify('interactions', interaction.id, 'upsert');
          };
        case 'deleteInteraction':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('interactions', id, 'delete');
          };
        case 'saveWorldMap':
          return async (map: any) => {
            await orig.call(target, map);
            if (map?.id) await notify('world_maps', map.id, 'upsert');
          };
        case 'deleteWorldMap':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('world_maps', id, 'delete');
          };
        case 'saveMapLocation':
          return async (loc: any) => {
            await orig.call(target, loc);
            if (loc?.id) await notify('map_locations', loc.id, 'upsert');
          };
        case 'deleteMapLocation':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('map_locations', id, 'delete');
          };
        case 'saveMapMarker':
          return async (marker: any) => {
            await orig.call(target, marker);
            if (marker?.id) await notify('map_markers', marker.id, 'upsert');
          };
        case 'deleteMapMarker':
          return async (id: string) => {
            await orig.call(target, id);
            await notify('map_markers', id, 'delete');
          };
        case 'saveAiSettings':
          return async (settings: any) => {
            await orig.call(target, settings);
            await notify('user_settings', 'ai_config', 'upsert');
          };
        case 'saveSetting':
          return async (key: string, value: any) => {
            await orig.call(target, key, value);
            if (isSettingKeySyncable(key)) {
              await notify('user_settings', key, 'upsert');
            }
          };
        case 'deleteSetting':
          return async (key: string) => {
            await orig.call(target, key);
            if (isSettingKeySyncable(key)) {
              await notify('user_settings', key, 'delete');
            }
          };
        default:
          return orig.bind(target);
      }
    },
  });
}
