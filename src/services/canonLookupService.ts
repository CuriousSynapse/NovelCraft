import {
  CanonCollection,
  CanonEntityCategory,
  CanonEntityEntry,
  CanonExternalLookupCacheEntry,
  CanonSourceReference,
  CanonVerificationStatus,
} from '../types/vn';
import { searchCanonEntries } from './canonKnowledgeService';
import { assetRepository, IAssetRepository } from './storage/assetRepository';

export const CANON_EXTERNAL_CACHE_SETTING_KEY = 'canon_external_cache_v1';

export interface ExternalCanonLookupResult {
  hitSource: 'local_verified' | 'cache' | 'web_search';
  webSearchCalled: boolean;
  entry: CanonEntityEntry;
  uncertainNotes?: string;
}

function buildCacheKey(universeSlug: string, query: string): string {
  return `${universeSlug.toLowerCase().trim()}::${query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()}`;
}

export async function loadExternalCanonCache(
  repository: Pick<IAssetRepository, 'getSetting'> = assetRepository
): Promise<Record<string, CanonExternalLookupCacheEntry>> {
  try {
    const cached = await repository.getSetting<Record<string, CanonExternalLookupCacheEntry>>(
      CANON_EXTERNAL_CACHE_SETTING_KEY
    );
    return cached && typeof cached === 'object' ? cached : {};
  } catch {
    return {};
  }
}

export async function saveExternalCanonCache(
  cache: Record<string, CanonExternalLookupCacheEntry>,
  repository: Pick<IAssetRepository, 'saveSetting'> = assetRepository
): Promise<void> {
  // Bound cache size cleanly (keep most recent 120 entries)
  const entries = Object.entries(cache).sort((a, b) => b[1].cachedAt - a[1].cachedAt).slice(0, 120);
  await repository.saveSetting(CANON_EXTERNAL_CACHE_SETTING_KEY, Object.fromEntries(entries));
}

function cacheEntryToCanonEntity(
  cached: CanonExternalLookupCacheEntry,
  universeId: string
): CanonEntityEntry {
  return {
    id: `ext_${cached.cacheKey.replace(/[^a-z0-9]+/g, '_')}`,
    universeId,
    category: cached.category,
    canonicalName: cached.canonicalName,
    aliases: [],
    attributes: cached.attributes || {},
    description: cached.summary || '',
    sourceReferences: cached.sourceReferences || [],
    verificationStatus: cached.verificationStatus,
    createdAt: cached.cachedAt,
    updatedAt: cached.cachedAt,
  };
}

/**
 * Looks up canon facts for a character, location, spell, or event:
 * 1. Returns immediately if already stored and verified in `collection` (0 web calls).
 * 2. Returns cached external lookup result if already searched previously (0 web calls).
 * 3. Otherwise invokes server-side `/api/canon/lookup` (Gemini + Google Search Grounding),
 *    preserving source citations and marking unverified/community info as `uncertain_needs_review`.
 */
export async function lookupExternalCanonReference(params: {
  query: string;
  collection: CanonCollection;
  forceRefresh?: boolean;
  repository?: Pick<IAssetRepository, 'getSetting' | 'saveSetting'>;
  fetchImpl?: typeof fetch;
}): Promise<ExternalCanonLookupResult> {
  const repo = params.repository || assetRepository;
  const fetchFn = params.fetchImpl || fetch;
  const cleanQuery = params.query.trim();
  if (!cleanQuery) {
    throw new Error('Please enter a character, location, spell, or event name to look up.');
  }

  // 1. Check local canon database first — avoid unnecessary web search!
  if (!params.forceRefresh) {
    const localMatches = searchCanonEntries(params.collection, cleanQuery);
    const exactOrVerified = localMatches.find(
      (e) =>
        (e.verificationStatus === 'verified_canon' ||
          e.verificationStatus === 'external_cached' ||
          e.verificationStatus === 'user_custom') &&
        (e.canonicalName.toLowerCase() === cleanQuery.toLowerCase() ||
          e.aliases.some((a) => a.toLowerCase() === cleanQuery.toLowerCase()))
    );
    if (exactOrVerified) {
      return {
        hitSource: 'local_verified',
        webSearchCalled: false,
        entry: exactOrVerified,
      };
    }
  }

  // 2. Check persistent external lookup cache
  const cacheKey = buildCacheKey(params.collection.universeSlug, cleanQuery);
  const cache = await loadExternalCanonCache(repo);
  if (!params.forceRefresh && cache[cacheKey]) {
    return {
      hitSource: 'cache',
      webSearchCalled: false,
      entry: cacheEntryToCanonEntity(cache[cacheKey], params.collection.id),
      uncertainNotes: cache[cacheKey].uncertainNotes,
    };
  }

  // 3. Call server-side Google Search Grounding endpoint
  const response = await fetchFn('/api/canon/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: cleanQuery,
      universeName: params.collection.name,
      preferredSources: params.collection.authoritativeSources,
    }),
  });

  if (!response.ok) {
    const errPayload = await response.json().catch(() => ({}));
    let message =
      typeof errPayload?.error === 'string' && errPayload.error.trim()
        ? errPayload.error.trim()
        : `External canon lookup failed (HTTP ${response.status}).`;

    // Defensive unwrap in case an upstream error string contains raw JSON
    if (message.startsWith('{')) {
      try {
        const parsed = JSON.parse(message);
        const inner = parsed?.error?.message || parsed?.message;
        if (typeof inner === 'string' && inner.trim()) {
          message = inner.trim();
        }
      } catch {
        // Keep message as-is
      }
    }

    const err: any = new Error(message);
    err.status = response.status;
    err.errorCode = errPayload?.errorCode;
    err.isInsufficientBalance = Boolean(
      errPayload?.isInsufficientBalance || response.status === 402
    );
    err.unavailable = Boolean(errPayload?.unavailable);
    throw err;
  }

  const data = await response.json();
  const sourceRefs: CanonSourceReference[] = Array.isArray(data.sourceReferences)
    ? data.sourceReferences
    : [];
  const hasAuthoritativeOrSecondary = sourceRefs.some(
    (s) => s.reliability === 'authoritative' || s.reliability === 'secondary'
  );
  const verificationStatus: CanonVerificationStatus =
    data.isCertain && hasAuthoritativeOrSecondary ? 'external_cached' : 'uncertain_needs_review';

  const validCategory: CanonEntityCategory = (
    ['character', 'house', 'family', 'location', 'object_spell', 'historical_event', 'timeline'].includes(
      data.category
    )
      ? data.category
      : 'character'
  ) as CanonEntityCategory;

  const cacheRecord: CanonExternalLookupCacheEntry = {
    cacheKey,
    universeSlug: params.collection.universeSlug,
    query: cleanQuery,
    canonicalName: String(data.canonicalName || cleanQuery),
    category: validCategory,
    summary: String(data.summary || ''),
    attributes: data.attributes && typeof data.attributes === 'object' ? data.attributes : {},
    sourceReferences: sourceRefs,
    verificationStatus,
    ...(data.uncertainNotes ? { uncertainNotes: String(data.uncertainNotes) } : {}),
    cachedAt: Date.now(),
  };

  cache[cacheKey] = cacheRecord;
  await saveExternalCanonCache(cache, repo);

  return {
    hitSource: 'web_search',
    webSearchCalled: true,
    entry: cacheEntryToCanonEntity(cacheRecord, params.collection.id),
    uncertainNotes: cacheRecord.uncertainNotes,
  };
}
