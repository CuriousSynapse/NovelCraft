import {
  BookRecord,
  CharacterAsset,
  InteractionAsset,
  InteractionAssetType,
  InteractionPositioning,
  PlayerCharacterProfile,
  SceneEnvironmentType,
  SerializedInteractionAssetExport,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import { normalizeAssetSlug, normalizeComparisonKey, resolveCharacterAsset } from './assetMatcher';

export const INTERACTION_ASSETS_FALLBACK_SETTING_KEY = 'app_interaction_assets_fallback';
export const PROTAGONIST_PARTICIPANT_ID = 'protagonist';

export function isProtagonistParticipantRef(
  participantIdOrName?: string | null,
  protagonistChar?: CharacterAsset | null,
  playerProfile?: PlayerCharacterProfile | null
): boolean {
  if (!participantIdOrName || typeof participantIdOrName !== 'string') return false;
  const trimmed = participantIdOrName.trim();
  if (!trimmed) return false;
  const normSlug = normalizeAssetSlug(trimmed);
  const normKey = normalizeComparisonKey(trimmed);

  if (
    normSlug === 'protagonist' ||
    normSlug === 'player' ||
    normSlug === 'mc' ||
    normSlug === 'player_character'
  ) {
    return true;
  }

  if (protagonistChar) {
    if (
      protagonistChar.id === trimmed ||
      normalizeAssetSlug(protagonistChar.id) === normSlug ||
      normalizeComparisonKey(protagonistChar.name) === normKey ||
      (protagonistChar.aliases || []).some((a) => normalizeComparisonKey(a) === normKey)
    ) {
      return true;
    }
  }

  if (playerProfile?.name) {
    const pKey = normalizeComparisonKey(playerProfile.name);
    const pFirst = pKey.split(' ')[0];
    if (pKey && (normKey === pKey || (pFirst && pFirst.length >= 3 && normKey === pFirst))) {
      return true;
    }
  }

  return false;
}

export function isInteractionAccessibleToBook(
  interaction: InteractionAsset,
  book?: BookRecord | null
): boolean {
  if (!book) return true;
  if (interaction.isShared === true) return true;
  if (interaction.bookId === book.id) return true;
  if (book.interactionIds && book.interactionIds.includes(interaction.id)) return true;
  if (!interaction.bookId && interaction.isShared !== false) return true;
  return false;
}

export function filterInteractionsForBook(
  allInteractions: InteractionAsset[],
  book?: BookRecord | null,
  options?: { enabledOnly?: boolean }
): InteractionAsset[] {
  return (allInteractions || []).filter((item) => {
    if (!isInteractionAccessibleToBook(item, book)) return false;
    if (options?.enabledOnly && item.enabled === false) return false;
    return true;
  });
}

export async function listAllInteractionAssets(
  repo: IAssetRepository = assetRepository
): Promise<InteractionAsset[]> {
  if (typeof repo.getInteractions === 'function') {
    const rows = await repo.getInteractions();
    if (rows && rows.length > 0) {
      return [...rows].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
  }
  const fallback =
    typeof repo.getSetting === 'function'
      ? (await repo.getSetting<InteractionAsset[]>(INTERACTION_ASSETS_FALLBACK_SETTING_KEY)) || []
      : [];
  return [...fallback].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function listInteractionsForBook(
  book?: BookRecord | null,
  repo: IAssetRepository = assetRepository,
  options?: { enabledOnly?: boolean }
): Promise<InteractionAsset[]> {
  const all = await listAllInteractionAssets(repo);
  return filterInteractionsForBook(all, book, options);
}

export async function getInteractionAssetById(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<InteractionAsset | null> {
  if (typeof repo.getInteraction === 'function') {
    const row = await repo.getInteraction(id);
    if (row) return row;
  }
  const fallback =
    typeof repo.getSetting === 'function'
      ? (await repo.getSetting<InteractionAsset[]>(INTERACTION_ASSETS_FALLBACK_SETTING_KEY)) || []
      : [];
  return fallback.find((item) => item.id === id) || null;
}

export async function saveInteractionAssetRecord(
  interaction: InteractionAsset,
  imageBlob?: Blob,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  if (imageBlob) {
    await repo.saveBlob(interaction.blobId, imageBlob);
  }
  if (typeof repo.saveInteraction === 'function') {
    await repo.saveInteraction(interaction);
  } else if (typeof repo.getSetting === 'function' && typeof repo.saveSetting === 'function') {
    const existing =
      (await repo.getSetting<InteractionAsset[]>(INTERACTION_ASSETS_FALLBACK_SETTING_KEY)) || [];
    const idx = existing.findIndex((i) => i.id === interaction.id);
    const next = [...existing];
    if (idx >= 0) {
      next[idx] = interaction;
    } else {
      next.push(interaction);
    }
    await repo.saveSetting(INTERACTION_ASSETS_FALLBACK_SETTING_KEY, next);
  }
}

export interface CreateInteractionAssetInput {
  id?: string;
  name: string;
  type: InteractionAssetType;
  description: string;
  location?: string;
  participantIds: string[];
  triggerTags?: string[];
  positioning?: InteractionPositioning;
  enabled?: boolean;
  bookId?: string;
  isShared?: boolean;
  environment?: SceneEnvironmentType;
  receiveEnvironmentalLighting?: boolean;
  imageBlob: Blob;
  width?: number;
  height?: number;
}

export async function createInteractionAsset(
  input: CreateInteractionAssetInput,
  repo: IAssetRepository = assetRepository
): Promise<InteractionAsset> {
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('Interaction name is required.');
  }
  const uniqueParticipants = Array.from(
    new Set((input.participantIds || []).map((p) => p.trim()).filter(Boolean))
  );
  if (uniqueParticipants.length < 2) {
    throw new Error('Please associate at least two participating characters with this interaction.');
  }

  const now = Date.now();
  const baseSlug = normalizeAssetSlug(cleanName) || 'interaction';
  const id = input.id?.trim() || `inter_${baseSlug}_${now}_${Math.random().toString(36).slice(2, 6)}`;
  const blobId = `inter_blob_${id}_${now}`;

  const record: InteractionAsset = {
    id,
    name: cleanName,
    type: input.type,
    blobId,
    description: (input.description || '').trim(),
    ...(input.location && input.location.trim() ? { location: input.location.trim() } : {}),
    participantIds: uniqueParticipants,
    triggerTags: (input.triggerTags || []).map((t) => t.trim()).filter(Boolean),
    positioning: input.positioning
      ? { ...input.positioning }
      : input.type === 'character_sprite'
      ? { x: 50, y: 56, scale: 1.0, flipped: false }
      : { scaleMode: 'cover' },
    enabled: input.enabled !== false,
    mimeType: input.imageBlob.type || 'image/png',
    fileSize: input.imageBlob.size,
    ...(typeof input.width === 'number' ? { width: input.width } : {}),
    ...(typeof input.height === 'number' ? { height: input.height } : {}),
    ...(input.isShared ? { isShared: true } : { isShared: false, ...(input.bookId ? { bookId: input.bookId } : {}) }),
    ...(input.environment && input.environment !== 'unknown'
      ? { environment: input.environment }
      : {}),
    ...(input.type === 'full_scene' &&
    input.environment === 'outdoor' &&
    input.receiveEnvironmentalLighting
      ? { receiveEnvironmentalLighting: true }
      : {}),
    createdAt: now,
    updatedAt: now,
  };

  await saveInteractionAssetRecord(record, input.imageBlob, repo);

  if (record.bookId && !record.isShared) {
    const book = await repo.getBook(record.bookId);
    if (book) {
      const nextIds = Array.from(new Set([...(book.interactionIds || []), record.id]));
      await repo.saveBook({
        ...book,
        interactionIds: nextIds,
        updatedAt: now,
      });
    }
  }

  return record;
}

export async function updateInteractionAsset(
  id: string,
  updates: Partial<Omit<InteractionAsset, 'id' | 'createdAt'>>,
  newImageBlob?: Blob,
  repo: IAssetRepository = assetRepository
): Promise<InteractionAsset> {
  const existing = await getInteractionAssetById(id, repo);
  if (!existing) {
    throw new Error(`Interaction asset "${id}" does not exist.`);
  }

  const now = Date.now();
  let nextBlobId = existing.blobId;
  const oldBlobId = existing.blobId;

  if (newImageBlob) {
    nextBlobId = `inter_blob_${id}_${now}`;
    await repo.saveBlob(nextBlobId, newImageBlob);
  }

  const nextParticipants = updates.participantIds
    ? Array.from(new Set(updates.participantIds.map((p) => p.trim()).filter(Boolean)))
    : existing.participantIds;

  if (nextParticipants.length < 2) {
    throw new Error('At least two participating characters are required for an interaction.');
  }

  const updated: InteractionAsset = {
    ...existing,
    ...updates,
    id: existing.id,
    blobId: nextBlobId,
    name: (updates.name ?? existing.name).trim(),
    description: (updates.description ?? existing.description).trim(),
    location:
      updates.location !== undefined
        ? updates.location.trim() || undefined
        : existing.location,
    participantIds: nextParticipants,
    triggerTags: updates.triggerTags
      ? updates.triggerTags.map((t) => t.trim()).filter(Boolean)
      : existing.triggerTags,
    ...(newImageBlob
      ? {
          mimeType: newImageBlob.type || 'image/png',
          fileSize: newImageBlob.size,
        }
      : {}),
    updatedAt: now,
  };

  await saveInteractionAssetRecord(updated, undefined, repo);

  if (newImageBlob && oldBlobId && oldBlobId !== nextBlobId) {
    const all = await listAllInteractionAssets(repo);
    const stillUsed = all.some((item) => item.id !== id && item.blobId === oldBlobId);
    if (!stillUsed) {
      try {
        await repo.deleteBlob(oldBlobId);
      } catch {
        // ignore stale blob cleanup error
      }
    }
  }

  return updated;
}

/**
 * Deletes ONLY the interaction asset and its dedicated blob.
 * NEVER deletes associated character records, expressions, outfits, or backgrounds.
 */
export async function deleteInteractionAsset(
  id: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  const existing = await getInteractionAssetById(id, repo);
  if (!existing) return;

  if (typeof repo.deleteInteraction === 'function') {
    await repo.deleteInteraction(id);
  } else if (typeof repo.getSetting === 'function' && typeof repo.saveSetting === 'function') {
    const list =
      (await repo.getSetting<InteractionAsset[]>(INTERACTION_ASSETS_FALLBACK_SETTING_KEY)) || [];
    const next = list.filter((item) => item.id !== id);
    await repo.saveSetting(INTERACTION_ASSETS_FALLBACK_SETTING_KEY, next);
    const isBlobShared = existing.blobId
      ? next.some((item) => item.blobId === existing.blobId)
      : false;
    if (existing.blobId && !isBlobShared) {
      try {
        await repo.deleteBlob(existing.blobId);
      } catch {
        // ignore missing blob
      }
    }
  }

  if (existing.bookId) {
    const book = await repo.getBook(existing.bookId);
    if (book && Array.isArray(book.interactionIds) && book.interactionIds.includes(id)) {
      await repo.saveBook({
        ...book,
        interactionIds: book.interactionIds.filter((itemId) => itemId !== id),
        updatedAt: Date.now(),
      });
    }
  }
}

export async function deleteBookPrivateInteractions(
  bookId: string,
  repo: IAssetRepository = assetRepository
): Promise<void> {
  const all = await listAllInteractionAssets(repo);
  const toDelete = all.filter((item) => item.bookId === bookId && !item.isShared);
  for (const item of toDelete) {
    await deleteInteractionAsset(item.id, repo);
  }
}

export function collectInteractionBlobIds(interactions: InteractionAsset[]): Set<string> {
  const ids = new Set<string>();
  for (const item of interactions || []) {
    if (item.blobId) ids.add(item.blobId);
  }
  return ids;
}

export function remapInteractionParticipantIds(
  participantIds: string[],
  charIdMap: Record<string, string>,
  allCharacters?: CharacterAsset[]
): string[] {
  return Array.from(
    new Set(
      (participantIds || []).map((pid) => {
        if (pid === PROTAGONIST_PARTICIPANT_ID) return PROTAGONIST_PARTICIPANT_ID;
        if (charIdMap[pid]) return charIdMap[pid];
        if (allCharacters?.length) {
          const matched = resolveCharacterAsset(pid, pid, allCharacters);
          if (matched) return charIdMap[matched.id] || matched.id;
        }
        return pid;
      })
    )
  );
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  if (typeof blob.arrayBuffer === 'function') {
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    const mime = blob.type || 'image/png';
    if (typeof Buffer !== 'undefined') {
      return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return `data:${mime};base64,${btoa(binary)}`;
  }
  return '';
}

function dataUrlToBlob(dataUrl: string, fallbackMime?: string): Blob {
  const parts = dataUrl.split(';base64,');
  const mimeType = parts[0]?.startsWith('data:') ? parts[0].slice(5) : fallbackMime || 'image/png';
  const base64 = parts.length > 1 ? parts[1] : dataUrl;
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Blob([buf], { type: mimeType });
  }
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

export async function serializeInteractionForExport(
  interaction: InteractionAsset,
  repo: IAssetRepository = assetRepository
): Promise<SerializedInteractionAssetExport | null> {
  const blob = await repo.getBlob(interaction.blobId);
  if (!blob) return null;
  const base64Data = await blobToDataUrl(blob);
  const { blobId: _ignored, ...rest } = interaction;
  return {
    ...rest,
    base64Data,
  };
}

export async function deserializeInteractionFromImport(
  pkgInteraction: SerializedInteractionAssetExport,
  options: {
    targetBookId: string;
    targetId?: string;
    charIdMap?: Record<string, string>;
    timestamp?: number;
  },
  repo: IAssetRepository = assetRepository
): Promise<InteractionAsset> {
  const timestamp = options.timestamp || Date.now();
  const targetId = options.targetId || pkgInteraction.id;
  const blobId = `inter_blob_${targetId}_${timestamp}`;
  const blob = dataUrlToBlob(pkgInteraction.base64Data, pkgInteraction.mimeType);
  await repo.saveBlob(blobId, blob);

  const { base64Data: _ignored, ...meta } = pkgInteraction;
  const restored: InteractionAsset = {
    ...meta,
    id: targetId,
    blobId,
    participantIds: remapInteractionParticipantIds(
      pkgInteraction.participantIds || [],
      options.charIdMap || {}
    ),
    bookId: meta.isShared ? undefined : options.targetBookId,
    isShared: Boolean(meta.isShared),
    enabled: meta.enabled !== false,
    createdAt: meta.createdAt || timestamp,
    updatedAt: timestamp,
  };

  await saveInteractionAssetRecord(restored, undefined, repo);
  return restored;
}
