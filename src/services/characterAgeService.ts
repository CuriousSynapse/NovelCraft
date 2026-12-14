import {
  AgeAppearanceEntry,
  AgeAppearanceHistoryEntry,
  AgeAppearanceVariant,
  AgeOutfitAsset,
  AgePendingResolutionStatus,
  AgeProgressionPolicy,
  BookCharacterAgeState,
  BookCharacterAgeStatus,
  BookCharacterOutfitState,
  BookDetectedAgeSuggestion,
  BookRecord,
  CharacterAsset,
  CharacterExpression,
  CharacterOuterwearLayerAsset,
  CharacterSeasonalOutfitConfig,
  OutfitCategory,
  SerializedAgeAppearanceEntry,
  SerializedAgeAppearanceHistoryEntry,
  SerializedAgeAppearanceVariant,
  SerializedAgeOutfitAsset,
  SerializedCharacterExport,
  SerializedCharacterExpression,
  SerializedCharacterOuterwearLayerAsset,
  SerializedCharacterSeasonalOutfitConfig,
  StorySeason,
  StoryTimelineConfig,
  StoryTimelineEvent,
} from '../types/vn';
import type { IAssetRepository } from './storage/assetRepository';
import { assetRepository } from './storage/assetRepository';
import { normalizeAssetSlug } from './assetMatcher';

/**
 * Sentinel passed to `resolveCharacterSpriteForStage` when callers explicitly want
 * the character's designated default outfit (explicit defaultOutfitId if set, else base expressions)
 * without applying any active book outfit override.
 */
export const DEFAULT_OUTFIT_SENTINEL = '__default_outfit__';

export interface ResolvedCharacterSprite {
  status: 'resolved' | 'silhouette';
  imageBlobId: string | null;
  expressionUsed: string | null;
  outfitUsed?: string;
  displayAppearanceAge: number | null;
  displayAppearanceVariantId?: string | null;
  targetCurrentAge: number | null;
  availableExpressionsForActiveAge: string[];
  availableOutfitsForActiveAge: AgeOutfitAsset[];
  reason?:
    | 'no_character'
    | 'no_base_sprites'
    | 'no_sprite_for_age'
    | 'pending_initialization'
    | 'ask_user'
    | 'decide_later'
    | 'ambiguous_review';
}

export interface ResolvedBookCharacterAgeState {
  characterId: string;
  currentAge?: number;
  ageStatus: BookCharacterAgeStatus;
  activeAppearanceId?: string;
  activeOutfitId?: string;
  outfitState?: BookCharacterOutfitState;
  currentAppearanceAge?: number;
  pendingAppearanceAge?: number;
  pendingAppearanceStatus: AgePendingResolutionStatus;
  ageProgressionPolicy: AgeProgressionPolicy;
  detectedAgeSuggestion?: BookDetectedAgeSuggestion;
  source: 'book_state' | 'book_private' | 'legacy_global' | 'ambiguous_shared' | 'unspecified';
}

export interface SpriteResolutionContext {
  book?: BookRecord | null;
  bookAgeState?: BookCharacterAgeState | null;
  appearanceId?: string;
  allBooks?: BookRecord[];
}

function normalizeAgeKeySlug(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Parses an unambiguous numeric age from a number or legacy string (e.g. "11", "17 years old").
 * Returns undefined for ranges ("14-16"), blanks, or unknown values.
 */
export function parseNumericAge(value?: string | number | null): number | undefined {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value >= 0 && value <= 999) {
      return Math.floor(value);
    }
    return undefined;
  }
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/\d\s*[-–—]\s*\d/.test(trimmed)) return undefined;
  const exactMatch = trimmed.match(/^(?:age\s*:?\s*)?(\d{1,3})(?:\s*(?:years?\s*old|yrs?|yo))?$/i);
  if (!exactMatch) return undefined;
  const parsed = parseInt(exactMatch[1], 10);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 999) {
    return parsed;
  }
  return undefined;
}

/**
 * Returns sorted numeric ages stored in character.ageAppearances.
 */
export function getSortedAppearanceAges(char: CharacterAsset): number[] {
  if (!char.ageAppearances) return [];
  return Object.keys(char.ageAppearances)
    .map((k) => Number(k))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
}

/**
 * Returns sorted AgeAppearanceEntry records.
 */
export function getAgeAppearanceEntries(char: CharacterAsset): AgeAppearanceEntry[] {
  return getSortedAppearanceAges(char)
    .map((age) => char.ageAppearances![String(age)])
    .filter(Boolean);
}

function hasVariantSprites(variant?: AgeAppearanceVariant | null): boolean {
  if (!variant) return false;
  if (variant.expressions && Object.values(variant.expressions).some((e) => Boolean(e?.blobId))) {
    return true;
  }
  if (variant.outfits) {
    for (const outfit of Object.values(variant.outfits)) {
      if (outfit?.expressions && Object.values(outfit.expressions).some((e) => Boolean(e?.blobId))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true when an AgeAppearanceEntry has at least one usable expression, variant, or outfit sprite.
 */
export function hasEntrySprites(entry?: AgeAppearanceEntry | null): boolean {
  if (!entry) return false;
  if (entry.expressions && Object.values(entry.expressions).some((e) => Boolean(e?.blobId))) {
    return true;
  }
  if (entry.outfits) {
    for (const outfit of Object.values(entry.outfits)) {
      if (outfit?.expressions && Object.values(outfit.expressions).some((e) => Boolean(e?.blobId))) {
        return true;
      }
    }
  }
  if (entry.variants) {
    for (const variant of Object.values(entry.variants)) {
      if (hasVariantSprites(variant)) return true;
    }
  }
  return false;
}

/**
 * Returns normalized list of appearance variants for an AgeAppearanceEntry.
 * Preserves backward compatibility with legacy single-appearance entries by exposing
 * the primary entry expressions/outfits as the 'default' variant when needed.
 */
export function getAppearanceVariantsForAge(
  entry?: AgeAppearanceEntry | null
): AgeAppearanceVariant[] {
  if (!entry) return [];
  const variantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };

  const hasTopLevelPrimary =
    Object.values(entry.expressions || {}).some((e) => Boolean(e?.blobId)) ||
    Object.values(entry.outfits || {}).some((o) =>
      Object.values(o?.expressions || {}).some((e) => Boolean(e?.blobId))
    );

  if (Object.keys(variantsMap).length === 0) {
    if (!hasTopLevelPrimary) return [];
    return [
      {
        id: entry.defaultVariantId || 'default',
        name: entry.label || `Default (Age ${entry.age})`,
        appearanceDescription: entry.appearanceDescription,
        expressions: entry.expressions || {},
        defaultExpression: entry.defaultExpression || Object.keys(entry.expressions || {})[0] || 'neutral',
        outfits: entry.outfits,
        activeOutfitId: entry.activeOutfitId,
        defaultOutfitId: entry.defaultOutfitId,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      },
    ];
  }

  return Object.values(variantsMap).sort((a, b) => {
    const defId = entry.defaultVariantId || 'default';
    if (a.id === defId && b.id !== defId) return -1;
    if (b.id === defId && a.id !== defId) return 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

/**
 * Resolves the effective AgeAppearanceVariant for a specific age entry,
 * honoring book-selected appearanceId first, then the age's defaultVariantId.
 */
export function resolveActiveVariantForAgeEntry(
  entry?: AgeAppearanceEntry | null,
  preferredAppearanceId?: string
): AgeAppearanceVariant | null {
  if (!entry) return null;
  const variants = getAppearanceVariantsForAge(entry);
  if (variants.length === 0) return null;

  if (preferredAppearanceId) {
    const exact =
      entry.variants?.[preferredAppearanceId] ||
      variants.find((v) => v.id === preferredAppearanceId);
    if (exact && hasVariantSprites(exact)) {
      return exact;
    }
  }

  if (entry.defaultVariantId) {
    const defVar =
      entry.variants?.[entry.defaultVariantId] ||
      variants.find((v) => v.id === entry.defaultVariantId);
    if (defVar && hasVariantSprites(defVar)) {
      return defVar;
    }
  }

  if (entry.variants?.default && hasVariantSprites(entry.variants.default)) {
    return entry.variants.default;
  }

  return variants.find((v) => hasVariantSprites(v)) || variants[0] || null;
}

/**
 * Finds a character's stored BookCharacterAgeState in a BookRecord (matching raw ID or canonical slug).
 */
export function findBookCharacterAgeState(
  book: BookRecord | null | undefined,
  char: CharacterAsset | string | null | undefined
): BookCharacterAgeState | undefined {
  if (!book?.characterAgeStates || !char) return undefined;
  const charId = typeof char === 'string' ? char : char.id;
  if (book.characterAgeStates[charId]) {
    return book.characterAgeStates[charId];
  }
  const canonicalId = normalizeAgeKeySlug(charId);
  if (canonicalId && book.characterAgeStates[canonicalId]) {
    return book.characterAgeStates[canonicalId];
  }
  for (const [key, val] of Object.entries(book.characterAgeStates)) {
    if (
      normalizeAgeKeySlug(key) === canonicalId ||
      normalizeAgeKeySlug(val.characterId) === canonicalId
    ) {
      return val;
    }
  }
  return undefined;
}

function getStorageAgeStateKey(
  book: BookRecord | null | undefined,
  char: CharacterAsset
): string {
  if (book?.characterAgeStates?.[char.id]) return char.id;
  const canonicalId = normalizeAgeKeySlug(char.id);
  if (book?.characterAgeStates) {
    for (const key of Object.keys(book.characterAgeStates)) {
      if (normalizeAgeKeySlug(key) === canonicalId) return key;
    }
  }
  return char.id;
}

function doesBookReferenceOrAccessCharacter(book: BookRecord, char: CharacterAsset): boolean {
  if (char.bookId && char.bookId === book.id) return true;
  if (findBookCharacterAgeState(book, char)) return true;
  if (book.characterIds?.includes(char.id)) return true;
  if (book.characterIds?.some((id) => normalizeAgeKeySlug(id) === normalizeAgeKeySlug(char.id))) {
    return true;
  }
  // Shared characters without book characterIds restrictions are accessible to other books
  if (char.isShared !== false && (!book.characterIds || book.characterIds.length === 0)) {
    return true;
  }
  return false;
}

/**
 * Resolves a character's effective age state specifically for `book`.
 * - Strictly prefers `book.characterAgeStates[char.id]` when present.
 * - Uses book-private `char.currentAge` safely when `char.isShared === false && char.bookId === book.id`.
 * - Flags unmigrated shared characters across multiple books as `ambiguous_review` instead of guessing.
 * - Falls back to global `char` fields only when `book` is omitted (legacy bookless calls) or single-book unambiguous legacy data.
 */
export function getBookCharacterAgeState(
  book: BookRecord | null | undefined,
  char: CharacterAsset | null | undefined,
  allBooks?: BookRecord[]
): ResolvedBookCharacterAgeState {
  if (!char) {
    return {
      characterId: '',
      currentAge: undefined,
      ageStatus: 'unspecified',
      pendingAppearanceStatus: 'none',
      ageProgressionPolicy: 'require_new',
      source: 'unspecified',
    };
  }

  const globalNumericAge =
    typeof char.currentAge === 'number' ? char.currentAge : parseNumericAge(char.age);

  if (!book) {
    return {
      characterId: char.id,
      currentAge: globalNumericAge,
      ageStatus: globalNumericAge !== undefined ? 'known' : 'unspecified',
      currentAppearanceAge: char.currentAppearanceAge,
      pendingAppearanceAge: char.pendingAppearanceAge,
      pendingAppearanceStatus: char.pendingAppearanceStatus || 'none',
      ageProgressionPolicy: char.ageProgressionPolicy || 'require_new',
      source: globalNumericAge !== undefined ? 'legacy_global' : 'unspecified',
    };
  }

  const explicit = findBookCharacterAgeState(book, char);
  if (explicit) {
    const resolvedAge =
      typeof explicit.currentAge === 'number' ? explicit.currentAge : undefined;
    const status: BookCharacterAgeStatus =
      explicit.ageStatus ||
      (resolvedAge !== undefined ? 'known' : 'unspecified');
    return {
      characterId: char.id,
      currentAge: resolvedAge,
      ageStatus: status,
      activeAppearanceId: explicit.activeAppearanceId,
      activeOutfitId: explicit.activeOutfitId,
      outfitState: explicit.outfitState,
      currentAppearanceAge: explicit.currentAppearanceAge,
      pendingAppearanceAge: explicit.pendingAppearanceAge,
      pendingAppearanceStatus: explicit.pendingAppearanceStatus || 'none',
      ageProgressionPolicy: explicit.ageProgressionPolicy || char.ageProgressionPolicy || 'require_new',
      detectedAgeSuggestion: explicit.detectedAgeSuggestion,
      source: 'book_state',
    };
  }

  // Book-private character: safely derive from its own CharacterAsset fields
  if (char.isShared === false && char.bookId === book.id) {
    return {
      characterId: char.id,
      currentAge: globalNumericAge,
      ageStatus: globalNumericAge !== undefined ? 'known' : 'unspecified',
      currentAppearanceAge: char.currentAppearanceAge,
      pendingAppearanceAge: char.pendingAppearanceAge,
      pendingAppearanceStatus: char.pendingAppearanceStatus || 'none',
      ageProgressionPolicy: char.ageProgressionPolicy || 'require_new',
      source: 'book_private',
    };
  }

  // Shared character without a book-specific record yet:
  const appearanceAges = getSortedAppearanceAges(char);
  const hasAnyGlobalAgeSignal =
    globalNumericAge !== undefined || appearanceAges.length > 0;

  if (!hasAnyGlobalAgeSignal) {
    return {
      characterId: char.id,
      currentAge: undefined,
      ageStatus: 'unspecified',
      pendingAppearanceStatus: 'none',
      ageProgressionPolicy: char.ageProgressionPolicy || 'require_new',
      source: 'unspecified',
    };
  }

  // Check if multiple books exist or another book already holds an explicit age state
  // or if the character has multiple ageAppearances on a shared character record with no book state
  const otherBooks = (allBooks || []).filter((b) => b.id !== book.id);
  const anotherBookHasExplicitState = otherBooks.some((b) =>
    Boolean(findBookCharacterAgeState(b, char))
  );
  const multipleBooksUseChar =
    otherBooks.filter((b) => doesBookReferenceOrAccessCharacter(b, char)).length > 0 ||
    otherBooks.some((b) => (b.characterIds || []).includes(char.id));
  const hasMultipleAgesWithoutBookState = appearanceAges.length > 1;

  if (
    char.isShared !== false &&
    (anotherBookHasExplicitState || multipleBooksUseChar || hasMultipleAgesWithoutBookState)
  ) {
    return {
      characterId: char.id,
      currentAge: undefined,
      ageStatus: 'ambiguous_review',
      currentAppearanceAge: undefined,
      pendingAppearanceAge: undefined,
      pendingAppearanceStatus: 'none',
      ageProgressionPolicy: char.ageProgressionPolicy || 'require_new',
      source: 'ambiguous_shared',
    };
  }

  // Single-book legacy shared character (unambiguous): read legacy global age safely
  return {
    characterId: char.id,
    currentAge: globalNumericAge,
    ageStatus: globalNumericAge !== undefined ? 'known' : 'unspecified',
    currentAppearanceAge: char.currentAppearanceAge,
    pendingAppearanceAge: char.pendingAppearanceAge,
    pendingAppearanceStatus: char.pendingAppearanceStatus || 'none',
    ageProgressionPolicy: char.ageProgressionPolicy || 'require_new',
    source: globalNumericAge !== undefined ? 'legacy_global' : 'unspecified',
  };
}

/**
 * Checks whether a blobId is still referenced anywhere inside a CharacterAsset
 * (top-level expressions, any ageAppearances entry/variant/outfit, or any appearanceHistory snapshot).
 */
export function isBlobReferencedByCharacter(
  char: CharacterAsset,
  blobId: string,
  options?: { ignoreTopLevelExprSlug?: string; ignoreAge?: number }
): boolean {
  if (!blobId) return false;

  for (const [slug, expr] of Object.entries(char.expressions || {})) {
    if (options?.ignoreTopLevelExprSlug === slug) continue;
    if (expr?.blobId === blobId) return true;
  }

  const checkSeasonalConfig = (cfg?: CharacterSeasonalOutfitConfig): boolean => {
    if (!cfg?.winterOuterwear) return false;
    return (
      cfg.winterOuterwear.jacket?.blobId === blobId ||
      cfg.winterOuterwear.scarf?.blobId === blobId
    );
  };

  if (checkSeasonalConfig(char.seasonalOutfitConfig)) return true;

  for (const [ageKey, entry] of Object.entries(char.ageAppearances || {})) {
    if (options?.ignoreAge !== undefined && String(options.ignoreAge) === ageKey) {
      continue;
    }
    if (checkSeasonalConfig(entry.seasonalOutfitConfig)) return true;
    for (const expr of Object.values(entry.expressions || {})) {
      if (expr?.blobId === blobId) return true;
    }
    for (const outfit of Object.values(entry.outfits || {})) {
      for (const expr of Object.values(outfit.expressions || {})) {
        if (expr?.blobId === blobId) return true;
      }
    }
    for (const variant of Object.values(entry.variants || {})) {
      if (checkSeasonalConfig(variant.seasonalOutfitConfig)) return true;
      for (const expr of Object.values(variant.expressions || {})) {
        if (expr?.blobId === blobId) return true;
      }
      for (const outfit of Object.values(variant.outfits || {})) {
        for (const expr of Object.values(outfit.expressions || {})) {
          if (expr?.blobId === blobId) return true;
        }
      }
    }
  }

  for (const hist of char.appearanceHistory || []) {
    for (const expr of Object.values(hist.expressionsSnapshot || {})) {
      if (expr?.blobId === blobId) return true;
    }
    for (const outfit of Object.values(hist.outfitsSnapshot || {})) {
      for (const expr of Object.values(outfit.expressions || {})) {
        if (expr?.blobId === blobId) return true;
      }
    }
  }

  return false;
}

/**
 * Picks an expression from a single expression map cleanly (never crosses ages).
 */
function pickExpressionFromMap(
  expressions: Record<string, CharacterExpression> | undefined,
  defaultExpression: string | undefined,
  requestedExpression?: string
): { expr: CharacterExpression | null; slug: string | null } {
  if (!expressions) return { expr: null, slug: null };
  const keys = Object.keys(expressions).filter((k) => Boolean(expressions[k]?.blobId));
  if (keys.length === 0) return { expr: null, slug: null };

  if (requestedExpression) {
    if (expressions[requestedExpression]?.blobId) {
      return { expr: expressions[requestedExpression], slug: requestedExpression };
    }
    const lowerReq = requestedExpression.trim().toLowerCase();
    const matchedKey = keys.find((k) => k.toLowerCase() === lowerReq);
    if (matchedKey) {
      return { expr: expressions[matchedKey], slug: matchedKey };
    }
    const slugReq = normalizeAssetSlug(lowerReq);
    if (slugReq) {
      const byNormalizedSlug = keys.find((k) => normalizeAssetSlug(k) === slugReq);
      if (byNormalizedSlug) {
        return { expr: expressions[byNormalizedSlug], slug: byNormalizedSlug };
      }
      const byLabel = keys.find((k) => {
        const lbl = expressions[k]?.label?.trim().toLowerCase();
        return lbl ? lbl === lowerReq || normalizeAssetSlug(lbl) === slugReq : false;
      });
      if (byLabel) {
        return { expr: expressions[byLabel], slug: byLabel };
      }
    }
  }

  if (expressions.neutral?.blobId && (!defaultExpression || defaultExpression === 'neutral')) {
    return { expr: expressions.neutral, slug: 'neutral' };
  }

  if (defaultExpression && expressions[defaultExpression]?.blobId) {
    return { expr: expressions[defaultExpression], slug: defaultExpression };
  }

  if (expressions.neutral?.blobId) {
    return { expr: expressions.neutral, slug: 'neutral' };
  }

  const firstKey = keys[0];
  return { expr: expressions[firstKey], slug: firstKey };
}

function resolveFromAgeEntry(
  entry: AgeAppearanceEntry,
  requestedExpression?: string,
  requestedOutfitId?: string,
  targetCurrentAge: number | null = null,
  preferredAppearanceId?: string
): ResolvedCharacterSprite | null {
  const activeVariant = resolveActiveVariantForAgeEntry(entry, preferredAppearanceId);
  const effectiveExpressions = activeVariant?.expressions || entry.expressions;
  const effectiveDefaultExpr = activeVariant?.defaultExpression || entry.defaultExpression;
  const effectiveOutfitsMap = activeVariant?.outfits || entry.outfits || {};
  const outfitsList = Object.values(effectiveOutfitsMap);
  const explicitDefaultOutfitId =
    activeVariant?.defaultOutfitId ||
    entry.defaultOutfitId ||
    outfitsList.find((o) => o.isDefault)?.id;
  // Never fall back globally to activeVariant.activeOutfitId / entry.activeOutfitId!
  // Outfits must be either explicitly requested (contextual / book state) or the designated default outfit.
  const targetOutfitId =
    requestedOutfitId === DEFAULT_OUTFIT_SENTINEL
      ? explicitDefaultOutfitId
      : requestedOutfitId || explicitDefaultOutfitId;
  const activeOutfit = targetOutfitId ? effectiveOutfitsMap[targetOutfitId] : undefined;

  if (activeOutfit) {
    const pickedOutfitExpr = pickExpressionFromMap(
      activeOutfit.expressions,
      activeOutfit.defaultExpression,
      requestedExpression
    );
    if (pickedOutfitExpr.expr?.blobId) {
      return {
        status: 'resolved',
        imageBlobId: pickedOutfitExpr.expr.blobId,
        expressionUsed: pickedOutfitExpr.slug,
        outfitUsed: activeOutfit.id,
        displayAppearanceAge: entry.age,
        displayAppearanceVariantId: activeVariant?.id || null,
        targetCurrentAge,
        availableExpressionsForActiveAge: Object.keys(activeOutfit.expressions).filter((k) =>
          Boolean(activeOutfit.expressions[k]?.blobId)
        ),
        availableOutfitsForActiveAge: outfitsList,
      };
    }
  }

  const pickedBase = pickExpressionFromMap(
    effectiveExpressions,
    effectiveDefaultExpr,
    requestedExpression
  );
  if (pickedBase.expr?.blobId) {
    return {
      status: 'resolved',
      imageBlobId: pickedBase.expr.blobId,
      expressionUsed: pickedBase.slug,
      displayAppearanceAge: entry.age,
      displayAppearanceVariantId: activeVariant?.id || null,
      targetCurrentAge,
      availableExpressionsForActiveAge: Object.keys(effectiveExpressions || {}).filter((k) =>
        Boolean(effectiveExpressions?.[k]?.blobId)
      ),
      availableOutfitsForActiveAge: outfitsList,
    };
  }

  // Fallback to first populated outfit within the SAME variant/age entry if base expressions map is empty
  for (const outfit of outfitsList) {
    const picked = pickExpressionFromMap(
      outfit.expressions,
      outfit.defaultExpression,
      requestedExpression
    );
    if (picked.expr?.blobId) {
      return {
        status: 'resolved',
        imageBlobId: picked.expr.blobId,
        expressionUsed: picked.slug,
        outfitUsed: outfit.id,
        displayAppearanceAge: entry.age,
        displayAppearanceVariantId: activeVariant?.id || null,
        targetCurrentAge,
        availableExpressionsForActiveAge: Object.keys(outfit.expressions).filter((k) =>
          Boolean(outfit.expressions[k]?.blobId)
        ),
        availableOutfitsForActiveAge: outfitsList,
      };
    }
  }

  return null;
}

/**
 * Finds the best previous appearance entry (equal to currentAppearanceAge or nearest <= targetAge).
 */
export function findPreviousAppearanceEntry(
  char: CharacterAsset,
  maxAge?: number,
  explicitCurrentAppearanceAge?: number | null
): AgeAppearanceEntry | null {
  if (!char.ageAppearances) return null;

  const activeAppearanceAge =
    explicitCurrentAppearanceAge !== undefined
      ? explicitCurrentAppearanceAge
      : char.currentAppearanceAge;

  if (
    activeAppearanceAge !== undefined &&
    activeAppearanceAge !== null &&
    hasEntrySprites(char.ageAppearances[String(activeAppearanceAge)])
  ) {
    return char.ageAppearances[String(activeAppearanceAge)];
  }

  const sortedAges = getSortedAppearanceAges(char).filter((age) =>
    hasEntrySprites(char.ageAppearances?.[String(age)])
  );
  if (sortedAges.length === 0) return null;

  if (maxAge !== undefined) {
    const prior = sortedAges.filter((a) => a <= maxAge);
    if (prior.length > 0) {
      return char.ageAppearances[String(prior[prior.length - 1])];
    }
  }

  return char.ageAppearances[String(sortedAges[sortedAges.length - 1])];
}

/**
 * Deterministic book-aware sprite resolver used by StageRenderer, SceneEditor, StoryStageDirector,
 * AiOrchestrator, CharacterLibrary preview, and tests.
 *
 * Rules enforced:
 *  - When `context.book` or `context.bookAgeState` is provided, reads character age & selected
 *    appearance/outfit strictly from that book's isolated state (`book.characterAgeStates`).
 *  - Unaged character (currentAge unspecified & not ambiguous): renders base expressions cleanly.
 *  - Ambiguous legacy shared character across books without book state: renders neutral silhouette
 *    with reason `'ambiguous_review'` instead of guessing another book's age.
 *  - Aged character: checks `ageAppearances[bookCurrentAge]`.
 *    - If present with sprites: renders ONLY from that age (+ selected/default variant & outfit).
 *      Expression fallback stays strictly within that age appearance.
 *    - If missing for bookCurrentAge:
 *      - Never automatically falls back to another age's sprite!
 *      - Only uses previous age sprite when explicitly confirmed via `'keep_previous'` decision/policy.
 *      - Otherwise returns `status: 'silhouette'`.
 */
export function resolveCharacterSpriteForStage(
  char: CharacterAsset | null | undefined,
  requestedExpression?: string,
  requestedOutfitId?: string,
  context?: SpriteResolutionContext
): ResolvedCharacterSprite {
  if (!char) {
    return {
      status: 'silhouette',
      imageBlobId: null,
      expressionUsed: null,
      displayAppearanceAge: null,
      displayAppearanceVariantId: null,
      targetCurrentAge: null,
      availableExpressionsForActiveAge: [],
      availableOutfitsForActiveAge: [],
      reason: 'no_character',
    };
  }

  const bookState: ResolvedBookCharacterAgeState = context?.bookAgeState
    ? {
        characterId: char.id,
        currentAge: context.bookAgeState.currentAge,
        ageStatus:
          context.bookAgeState.ageStatus ||
          (context.bookAgeState.currentAge !== undefined ? 'known' : 'unspecified'),
        activeAppearanceId: context.bookAgeState.activeAppearanceId,
        activeOutfitId: context.bookAgeState.activeOutfitId,
        outfitState: context.bookAgeState.outfitState,
        currentAppearanceAge: context.bookAgeState.currentAppearanceAge,
        pendingAppearanceAge: context.bookAgeState.pendingAppearanceAge,
        pendingAppearanceStatus: context.bookAgeState.pendingAppearanceStatus || 'none',
        ageProgressionPolicy:
          context.bookAgeState.ageProgressionPolicy || char.ageProgressionPolicy || 'require_new',
        detectedAgeSuggestion: context.bookAgeState.detectedAgeSuggestion,
        source: 'book_state',
      }
    : getBookCharacterAgeState(context?.book, char, context?.allBooks);

  // Ambiguous shared character without book age confirmation -> silhouette review
  if (bookState.ageStatus === 'ambiguous_review') {
    return {
      status: 'silhouette',
      imageBlobId: null,
      expressionUsed: null,
      displayAppearanceAge: null,
      displayAppearanceVariantId: null,
      targetCurrentAge: null,
      availableExpressionsForActiveAge: [],
      availableOutfitsForActiveAge: [],
      reason: 'ambiguous_review',
    };
  }

  const targetAge = typeof bookState.currentAge === 'number' ? bookState.currentAge : null;
  const effectiveOutfitId =
    requestedOutfitId === DEFAULT_OUTFIT_SENTINEL
      ? DEFAULT_OUTFIT_SENTINEL
      : requestedOutfitId || bookState.activeOutfitId;
  const effectiveAppearanceId = context?.appearanceId || bookState.activeAppearanceId;

  // Case 1: Character without a known numeric age in this book -> seamless unaged rendering
  if (targetAge === null) {
    if (
      bookState.currentAppearanceAge !== undefined &&
      bookState.currentAppearanceAge !== null &&
      char.ageAppearances?.[String(bookState.currentAppearanceAge)]
    ) {
      const fromEntry = resolveFromAgeEntry(
        char.ageAppearances[String(bookState.currentAppearanceAge)],
        requestedExpression,
        effectiveOutfitId,
        null,
        effectiveAppearanceId
      );
      if (fromEntry) return fromEntry;
    }

    const basePicked = pickExpressionFromMap(
      char.expressions,
      char.defaultExpression,
      requestedExpression
    );
    if (basePicked.expr?.blobId) {
      return {
        status: 'resolved',
        imageBlobId: basePicked.expr.blobId,
        expressionUsed: basePicked.slug,
        displayAppearanceAge: bookState.currentAppearanceAge ?? null,
        displayAppearanceVariantId: null,
        targetCurrentAge: null,
        availableExpressionsForActiveAge: Object.keys(char.expressions || {}),
        availableOutfitsForActiveAge: [],
      };
    }

    return {
      status: 'silhouette',
      imageBlobId: null,
      expressionUsed: null,
      displayAppearanceAge: null,
      displayAppearanceVariantId: null,
      targetCurrentAge: null,
      availableExpressionsForActiveAge: [],
      availableOutfitsForActiveAge: [],
      reason: 'no_base_sprites',
    };
  }

  // Case 2: Character WITH a known numeric age in this book
  const ageEntry = char.ageAppearances?.[String(targetAge)];
  if (hasEntrySprites(ageEntry)) {
    const resolved = resolveFromAgeEntry(
      ageEntry!,
      requestedExpression,
      effectiveOutfitId,
      targetAge,
      effectiveAppearanceId
    );
    if (resolved) return resolved;
  }

  // Backward compatibility ONLY when a legacy character has base expressions, no ageAppearances map yet,
  // and has not entered a pending/aged-up state (never duplicates blobs or crosses ages).
  const hasAnyAgeEntries = getSortedAppearanceAges(char).length > 0;
  const isUnmigratedLegacyBase =
    !hasAnyAgeEntries &&
    Object.keys(char.expressions || {}).length > 0 &&
    bookState.pendingAppearanceAge !== targetAge &&
    bookState.pendingAppearanceStatus !== 'needs_initialization' &&
    bookState.pendingAppearanceStatus !== 'ask_user' &&
    bookState.pendingAppearanceStatus !== 'decide_later' &&
    (bookState.currentAppearanceAge === undefined ||
      bookState.currentAppearanceAge === null ||
      bookState.currentAppearanceAge === targetAge);

  if (isUnmigratedLegacyBase) {
    const basePicked = pickExpressionFromMap(
      char.expressions,
      char.defaultExpression,
      requestedExpression
    );
    if (basePicked.expr?.blobId) {
      return {
        status: 'resolved',
        imageBlobId: basePicked.expr.blobId,
        expressionUsed: basePicked.slug,
        displayAppearanceAge: targetAge,
        displayAppearanceVariantId: null,
        targetCurrentAge: targetAge,
        availableExpressionsForActiveAge: Object.keys(char.expressions || {}),
        availableOutfitsForActiveAge: [],
      };
    }
  }

  // No sprite initialized specifically for targetAge -> evaluate policy / explicit user decision
  const policy: AgeProgressionPolicy = bookState.ageProgressionPolicy || 'require_new';
  const pendingStatus = bookState.pendingAppearanceStatus;
  const shouldKeepPrevious =
    pendingStatus === 'keep_previous' ||
    (policy === 'keep_previous' &&
      pendingStatus !== 'decide_later' &&
      pendingStatus !== 'needs_initialization' &&
      pendingStatus !== 'ask_user');

  if (shouldKeepPrevious) {
    const prevEntry = findPreviousAppearanceEntry(
      char,
      targetAge,
      bookState.currentAppearanceAge
    );
    if (prevEntry) {
      const resolvedPrev = resolveFromAgeEntry(
        prevEntry,
        requestedExpression,
        effectiveOutfitId,
        targetAge,
        effectiveAppearanceId
      );
      if (resolvedPrev) return resolvedPrev;
    }

    const basePicked = pickExpressionFromMap(
      char.expressions,
      char.defaultExpression,
      requestedExpression
    );
    if (basePicked.expr?.blobId) {
      return {
        status: 'resolved',
        imageBlobId: basePicked.expr.blobId,
        expressionUsed: basePicked.slug,
        displayAppearanceAge: bookState.currentAppearanceAge ?? null,
        displayAppearanceVariantId: null,
        targetCurrentAge: targetAge,
        availableExpressionsForActiveAge: Object.keys(char.expressions || {}),
        availableOutfitsForActiveAge: [],
      };
    }
  }

  const silhouetteReason: ResolvedCharacterSprite['reason'] =
    pendingStatus === 'ask_user' || policy === 'ask'
      ? 'ask_user'
      : pendingStatus === 'decide_later'
      ? 'decide_later'
      : pendingStatus === 'needs_initialization'
      ? 'pending_initialization'
      : 'no_sprite_for_age';

  return {
    status: 'silhouette',
    imageBlobId: null,
    expressionUsed: null,
    displayAppearanceAge: bookState.currentAppearanceAge ?? null,
    displayAppearanceVariantId: null,
    targetCurrentAge: targetAge,
    availableExpressionsForActiveAge: [],
    availableOutfitsForActiveAge: [],
    reason: silhouetteReason,
  };
}

/**
 * Safely links an unmigrated character's existing base expressions into ageAppearances[currentAge]
 * WITHOUT duplicating blobs. If no age is set, leaves currentAge unspecified.
 */
export function ensureBaseSpritesLinkedToAge(
  char: CharacterAsset,
  age: number
): CharacterAsset {
  const ageKey = String(age);
  const existingEntry = char.ageAppearances?.[ageKey];
  if (hasEntrySprites(existingEntry)) {
    return {
      ...char,
      currentAge: char.currentAge ?? age,
      currentAppearanceAge: char.currentAppearanceAge ?? age,
    };
  }

  const hasBase = Object.values(char.expressions || {}).some((e) => Boolean(e?.blobId));
  if (!hasBase) {
    return {
      ...char,
      currentAge: char.currentAge ?? age,
    };
  }

  const now = Date.now();
  const defExpr = char.defaultExpression || Object.keys(char.expressions)[0] || 'neutral';
  const defaultVariant: AgeAppearanceVariant = {
    id: 'default',
    name: `Default (Age ${age})`,
    appearanceDescription: char.appearance,
    expressions: { ...char.expressions },
    defaultExpression: defExpr,
    createdAt: char.createdAt || now,
    updatedAt: now,
  };

  const nextEntry: AgeAppearanceEntry = {
    age,
    label: `Age ${age}`,
    appearanceDescription: char.appearance,
    expressions: { ...char.expressions },
    defaultExpression: defExpr,
    defaultVariantId: 'default',
    variants: { default: defaultVariant },
    createdAt: char.createdAt || now,
    updatedAt: now,
  };

  return {
    ...char,
    currentAge: char.currentAge ?? age,
    currentAppearanceAge: char.currentAppearanceAge ?? age,
    ageAppearances: {
      ...(char.ageAppearances || {}),
      [ageKey]: nextEntry,
    },
  };
}

/**
 * Creates a shallow snapshot entry for appearanceHistory before an appearance changes or character ages up.
 */
function buildHistorySnapshot(
  char: CharacterAsset,
  reason: AgeAppearanceHistoryEntry['reason'],
  explicitSourceAge?: number | null
): AgeAppearanceHistoryEntry | null {
  const sourceAge =
    explicitSourceAge !== undefined
      ? explicitSourceAge
      : char.currentAppearanceAge ??
        char.currentAge ??
        parseNumericAge(char.age) ??
        null;

  const entry =
    sourceAge !== null ? char.ageAppearances?.[String(sourceAge)] : undefined;

  const exprs = hasEntrySprites(entry)
    ? { ...(resolveActiveVariantForAgeEntry(entry)?.expressions || entry!.expressions) }
    : Object.keys(char.expressions || {}).length > 0
    ? { ...char.expressions }
    : null;

  if (!exprs) return null;

  return {
    id: `hist_${char.id}_${sourceAge ?? 'base'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    age: sourceAge,
    label: entry?.label || (sourceAge !== null ? `Age ${sourceAge}` : 'Base Appearance'),
    appearanceDescription: entry?.appearanceDescription || char.appearance,
    expressionsSnapshot: exprs,
    defaultExpression:
      entry?.defaultExpression || char.defaultExpression || Object.keys(exprs)[0] || 'neutral',
    outfitsSnapshot: entry?.outfits ? { ...entry.outfits } : undefined,
    archivedAt: Date.now(),
    reason,
  };
}

/**
 * Checks whether two history entries refer to the same age + exact same blob signature to avoid noisy duplicates.
 */
function appendHistorySafely(
  existingHistory: AgeAppearanceHistoryEntry[] | undefined,
  snapshot: AgeAppearanceHistoryEntry | null
): AgeAppearanceHistoryEntry[] {
  const list = existingHistory ? [...existingHistory] : [];
  if (!snapshot) return list;

  const sig = (s: Record<string, CharacterExpression>) =>
    Object.entries(s)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${v.blobId}`)
      .join('|');

  const newSig = sig(snapshot.expressionsSnapshot);
  const alreadyRecorded = list.some(
    (h) => h.age === snapshot.age && sig(h.expressionsSnapshot) === newSig
  );
  if (!alreadyRecorded) {
    list.push(snapshot);
  }
  return list;
}

/**
 * Computes a BookCharacterAgeState transition for a single book without mutating other books
 * or deleting old age sprites.
 */
export function computeNextBookCharacterAgeState(
  book: BookRecord,
  char: CharacterAsset,
  newAgeRaw: number,
  options?: { policyOverride?: AgeProgressionPolicy; preserveBookAppearanceId?: boolean },
  allBooks?: BookRecord[]
): BookCharacterAgeState {
  const newAge = Math.max(0, Math.floor(newAgeRaw));
  const currentState = getBookCharacterAgeState(book, char, allBooks);
  const previousAge = currentState.currentAge;
  const now = Date.now();
  const policy: AgeProgressionPolicy =
    options?.policyOverride || currentState.ageProgressionPolicy || 'require_new';

  const targetEntry = char.ageAppearances?.[String(newAge)];
  const hasNewAgeSprite = hasEntrySprites(targetEntry);

  if (hasNewAgeSprite && targetEntry) {
    const defaultVariant = resolveActiveVariantForAgeEntry(targetEntry);
    return {
      characterId: char.id,
      currentAge: newAge,
      ageStatus: 'known',
      activeAppearanceId:
        options?.preserveBookAppearanceId && previousAge === newAge
          ? currentState.activeAppearanceId || defaultVariant?.id || targetEntry.defaultVariantId || 'default'
          : defaultVariant?.id || targetEntry.defaultVariantId || 'default',
      activeOutfitId:
        previousAge === newAge ? currentState.activeOutfitId : targetEntry.activeOutfitId,
      currentAppearanceAge: newAge,
      pendingAppearanceAge: undefined,
      pendingAppearanceStatus: 'none',
      ageProgressionPolicy: policy,
      updatedAt: now,
    };
  }

  // No sprite for newAge in character library
  const preservedAppearanceAge =
    currentState.currentAppearanceAge ??
    findPreviousAppearanceEntry(char, previousAge, currentState.currentAppearanceAge)?.age ??
    previousAge;

  let nextPendingStatus: AgePendingResolutionStatus = 'needs_initialization';
  if (policy === 'keep_previous') {
    nextPendingStatus = 'keep_previous';
  } else if (policy === 'ask') {
    nextPendingStatus = 'ask_user';
  }

  return {
    characterId: char.id,
    currentAge: newAge,
    ageStatus: 'known',
    currentAppearanceAge: preservedAppearanceAge,
    pendingAppearanceAge: newAge,
    pendingAppearanceStatus: nextPendingStatus,
    ageProgressionPolicy: policy,
    updatedAt: now,
  };
}

/**
 * Transitions a character to a new chronological age without deleting old sprites.
 * Used directly for single/book-private CharacterAsset mutations and backward-compatible unit calls.
 * For book-isolated age changes, prefer `setBookCharacterAge`!
 */
export function advanceCharacterAge(
  char: CharacterAsset,
  newAgeRaw: number,
  options?: { policyOverride?: AgeProgressionPolicy }
): CharacterAsset {
  const newAge = Math.max(0, Math.floor(newAgeRaw));
  const previousCurrentAge =
    typeof char.currentAge === 'number' ? char.currentAge : parseNumericAge(char.age);

  let working = char;
  if (
    previousCurrentAge !== undefined &&
    previousCurrentAge !== newAge &&
    getSortedAppearanceAges(working).length === 0 &&
    Object.keys(working.expressions || {}).length > 0
  ) {
    working = ensureBaseSpritesLinkedToAge(working, previousCurrentAge);
  }

  if (previousCurrentAge === newAge && working.currentAge === newAge) {
    return working;
  }

  const now = Date.now();
  const policy: AgeProgressionPolicy =
    options?.policyOverride || working.ageProgressionPolicy || 'require_new';

  const snapshot = buildHistorySnapshot(working, 'aged_up');
  const nextHistory = appendHistorySafely(working.appearanceHistory, snapshot);

  const targetEntry = working.ageAppearances?.[String(newAge)];
  const hasNewAgeSprite = hasEntrySprites(targetEntry);

  if (hasNewAgeSprite && targetEntry) {
    const activeVar = resolveActiveVariantForAgeEntry(targetEntry);
    const exprs = activeVar?.expressions || targetEntry.expressions;
    const defExpr = activeVar?.defaultExpression || targetEntry.defaultExpression;
    return {
      ...working,
      currentAge: newAge,
      age: String(newAge),
      currentAppearanceAge: newAge,
      pendingAppearanceAge: undefined,
      pendingAppearanceStatus: 'none',
      ageProgressionPolicy: working.ageProgressionPolicy || policy,
      appearanceHistory: nextHistory,
      expressions: { ...exprs },
      defaultExpression: defExpr,
      updatedAt: now,
    };
  }

  const preservedAppearanceAge =
    working.currentAppearanceAge ??
    findPreviousAppearanceEntry(working, previousCurrentAge)?.age ??
    previousCurrentAge;

  let nextPendingStatus: AgePendingResolutionStatus = 'needs_initialization';
  if (policy === 'keep_previous') {
    nextPendingStatus = 'keep_previous';
  } else if (policy === 'ask') {
    nextPendingStatus = 'ask_user';
  }

  return {
    ...working,
    currentAge: newAge,
    age: String(newAge),
    currentAppearanceAge: preservedAppearanceAge,
    pendingAppearanceAge: newAge,
    pendingAppearanceStatus: nextPendingStatus,
    ageProgressionPolicy: working.ageProgressionPolicy || policy,
    appearanceHistory: nextHistory,
    updatedAt: now,
  };
}

/**
 * Sets or updates a character's age strictly within `book` without altering other books.
 * Shared characters keep their identity & ageAppearances map shared while storing currentAge strictly on `book.characterAgeStates`.
 */
export async function setBookCharacterAge(
  book: BookRecord,
  char: CharacterAsset,
  newAgeRaw: number,
  repo: IAssetRepository = assetRepository,
  options?: { policyOverride?: AgeProgressionPolicy }
): Promise<{ book: BookRecord; character: CharacterAsset; state: BookCharacterAgeState }> {
  const newAge = Math.max(0, Math.floor(newAgeRaw));
  const allBooks = await repo.getBooks();
  const prevBookState = getBookCharacterAgeState(book, char, allBooks);
  const previousAge = prevBookState.currentAge;

  // Preserve unlinked base sprites on prior age if migrating from unaged legacy
  let updatedChar = char;
  if (
    previousAge !== undefined &&
    previousAge !== newAge &&
    getSortedAppearanceAges(updatedChar).length === 0 &&
    Object.keys(updatedChar.expressions || {}).length > 0
  ) {
    updatedChar = ensureBaseSpritesLinkedToAge(updatedChar, previousAge);
    await repo.saveCharacter(updatedChar);
  }

  const nextState = computeNextBookCharacterAgeState(
    book,
    updatedChar,
    newAge,
    options,
    allBooks
  );

  // If book-private, also keep CharacterAsset fields in sync
  if (updatedChar.isShared === false && updatedChar.bookId === book.id) {
    updatedChar = advanceCharacterAge(updatedChar, newAge, options);
    await repo.saveCharacter(updatedChar);
  }

  const stateKey = getStorageAgeStateKey(book, updatedChar);
  const now = Date.now();
  const updatedBook: BookRecord = {
    ...book,
    characterAgeStates: {
      ...(book.characterAgeStates || {}),
      [stateKey]: nextState,
    },
    updatedAt: now,
  };
  await repo.saveBook(updatedBook);

  return { book: updatedBook, character: updatedChar, state: nextState };
}

/**
 * Selects a specific appearance variant and/or outfit for a character in `book` only.
 */
export async function selectBookCharacterAppearance(
  book: BookRecord,
  char: CharacterAsset,
  selection: {
    appearanceId?: string;
    outfitId?: string;
    outfitState?: BookCharacterOutfitState;
  },
  repo: IAssetRepository = assetRepository
): Promise<{ book: BookRecord; state: BookCharacterAgeState }> {
  const allBooks = await repo.getBooks();
  const cur = getBookCharacterAgeState(book, char, allBooks);
  const now = Date.now();
  const stateKey = getStorageAgeStateKey(book, char);

  const nextActiveOutfitId =
    selection.outfitId !== undefined
      ? selection.outfitId || undefined
      : cur.activeOutfitId;

  const nextOutfitState: BookCharacterOutfitState | undefined =
    selection.outfitState !== undefined
      ? selection.outfitState
      : selection.outfitId !== undefined
      ? {
          activeOutfitId: nextActiveOutfitId,
          source: nextActiveOutfitId ? 'manual_override' : 'default',
          contextReason: nextActiveOutfitId
            ? 'Manually equipped in Character Library'
            : 'Returned to default outfit',
          updatedAt: now,
        }
      : cur.outfitState;

  const nextState: BookCharacterAgeState = {
    characterId: char.id,
    currentAge: cur.currentAge,
    ageStatus: cur.ageStatus,
    activeAppearanceId:
      selection.appearanceId !== undefined ? selection.appearanceId : cur.activeAppearanceId,
    activeOutfitId: nextActiveOutfitId,
    outfitState: nextOutfitState,
    currentAppearanceAge: cur.currentAge ?? cur.currentAppearanceAge,
    pendingAppearanceAge: cur.pendingAppearanceAge,
    pendingAppearanceStatus: cur.pendingAppearanceStatus,
    ageProgressionPolicy: cur.ageProgressionPolicy,
    detectedAgeSuggestion: cur.detectedAgeSuggestion,
    updatedAt: now,
  };

  const updatedBook: BookRecord = {
    ...book,
    characterAgeStates: {
      ...(book.characterAgeStates || {}),
      [stateKey]: nextState,
    },
    updatedAt: now,
  };
  await repo.saveBook(updatedBook);
  return { book: updatedBook, state: nextState };
}

/**
 * Updates a character's age progression policy strictly for `book` (and private char if applicable).
 */
export async function updateBookCharacterAgePolicy(
  book: BookRecord,
  char: CharacterAsset,
  policy: AgeProgressionPolicy,
  repo: IAssetRepository = assetRepository
): Promise<{ book: BookRecord; character: CharacterAsset; state: BookCharacterAgeState }> {
  const allBooks = await repo.getBooks();
  const cur = getBookCharacterAgeState(book, char, allBooks);
  const now = Date.now();
  const stateKey = getStorageAgeStateKey(book, char);

  const nextPendingStatus: AgePendingResolutionStatus =
    cur.pendingAppearanceAge !== undefined
      ? policy === 'keep_previous'
        ? 'keep_previous'
        : policy === 'ask'
        ? 'ask_user'
        : 'needs_initialization'
      : cur.pendingAppearanceStatus;

  const nextState: BookCharacterAgeState = {
    characterId: char.id,
    currentAge: cur.currentAge,
    ageStatus: cur.ageStatus,
    activeAppearanceId: cur.activeAppearanceId,
    activeOutfitId: cur.activeOutfitId,
    currentAppearanceAge: cur.currentAppearanceAge,
    pendingAppearanceAge: cur.pendingAppearanceAge,
    pendingAppearanceStatus: nextPendingStatus,
    ageProgressionPolicy: policy,
    detectedAgeSuggestion: cur.detectedAgeSuggestion,
    updatedAt: now,
  };

  let updatedChar = char;
  if (char.isShared === false && char.bookId === book.id) {
    updatedChar = {
      ...char,
      ageProgressionPolicy: policy,
      pendingAppearanceStatus: nextPendingStatus,
      updatedAt: now,
    };
    await repo.saveCharacter(updatedChar);
  }

  const updatedBook: BookRecord = {
    ...book,
    characterAgeStates: {
      ...(book.characterAgeStates || {}),
      [stateKey]: nextState,
    },
    updatedAt: now,
  };
  await repo.saveBook(updatedBook);
  return { book: updatedBook, character: updatedChar, state: nextState };
}

/**
 * Resolves a pending age appearance prompt (e.g. "Keep Previous Appearance" or "Decide Later").
 */
export function applyCharacterAgePolicyDecision(
  char: CharacterAsset,
  decision: 'keep_previous' | 'decide_later'
): CharacterAsset {
  const prevEntry = findPreviousAppearanceEntry(char, char.currentAge);
  const nextAppearanceAge = char.currentAppearanceAge ?? prevEntry?.age;

  return {
    ...char,
    currentAppearanceAge: nextAppearanceAge,
    pendingAppearanceAge: char.currentAge ?? char.pendingAppearanceAge,
    pendingAppearanceStatus: decision,
    updatedAt: Date.now(),
  };
}

/**
 * Book-isolated version of `applyCharacterAgePolicyDecision`.
 */
export async function applyBookCharacterAgePolicyDecision(
  book: BookRecord,
  char: CharacterAsset,
  decision: 'keep_previous' | 'decide_later',
  repo: IAssetRepository = assetRepository
): Promise<{ book: BookRecord; character: CharacterAsset; state: BookCharacterAgeState }> {
  const allBooks = await repo.getBooks();
  const cur = getBookCharacterAgeState(book, char, allBooks);
  const prevEntry = findPreviousAppearanceEntry(char, cur.currentAge, cur.currentAppearanceAge);
  const nextAppearanceAge = cur.currentAppearanceAge ?? prevEntry?.age;
  const now = Date.now();
  const stateKey = getStorageAgeStateKey(book, char);

  const nextState: BookCharacterAgeState = {
    characterId: char.id,
    currentAge: cur.currentAge,
    ageStatus: cur.ageStatus,
    activeAppearanceId: cur.activeAppearanceId,
    activeOutfitId: cur.activeOutfitId,
    currentAppearanceAge: nextAppearanceAge,
    pendingAppearanceAge: cur.currentAge ?? cur.pendingAppearanceAge,
    pendingAppearanceStatus: decision,
    ageProgressionPolicy: cur.ageProgressionPolicy,
    detectedAgeSuggestion: cur.detectedAgeSuggestion,
    updatedAt: now,
  };

  let updatedChar = char;
  if (char.isShared === false && char.bookId === book.id) {
    updatedChar = applyCharacterAgePolicyDecision(char, decision);
    await repo.saveCharacter(updatedChar);
  }

  const updatedBook: BookRecord = {
    ...book,
    characterAgeStates: {
      ...(book.characterAgeStates || {}),
      [stateKey]: nextState,
    },
    updatedAt: now,
  };
  await repo.saveBook(updatedBook);
  return { book: updatedBook, character: updatedChar, state: nextState };
}

/**
 * Checks whether a character should surface an age appearance notification in Story Play or Character Studio.
 * Respects active book's isolated age state when `book` is supplied.
 */
export function hasPendingAgeAppearanceNotification(
  char: CharacterAsset,
  book?: BookRecord | null,
  allBooks?: BookRecord[]
): boolean {
  const state = book
    ? getBookCharacterAgeState(book, char, allBooks)
    : getBookCharacterAgeState(null, char);

  if (state.ageStatus === 'ambiguous_review') return true;

  const targetAge = state.currentAge;
  if (targetAge === undefined) return false;
  if (hasEntrySprites(char.ageAppearances?.[String(targetAge)])) return false;
  if (state.pendingAppearanceStatus === 'keep_previous') return false;
  if (state.pendingAppearanceStatus === 'decide_later') return false;
  if (
    state.pendingAppearanceStatus === 'needs_initialization' ||
    state.pendingAppearanceStatus === 'ask_user'
  ) {
    return true;
  }
  const policy = state.ageProgressionPolicy || 'require_new';
  if (
    policy !== 'keep_previous' &&
    state.currentAppearanceAge !== undefined &&
    state.currentAppearanceAge !== null &&
    state.currentAppearanceAge !== targetAge
  ) {
    return true;
  }
  // Also notify when book sets an explicit age that has no appearance entry while other ages exist
  if (policy !== 'keep_previous' && getSortedAppearanceAges(char).length > 0) {
    return true;
  }
  return false;
}

/**
 * Infers a natural possessive pronoun for age notifications ("His" / "Her" / "Their").
 */
export function getCharacterPossessivePronoun(char: CharacterAsset): 'His' | 'Her' | 'Their' {
  if (char.pronounHint === 'male') return 'His';
  if (char.pronounHint === 'female') return 'Her';
  if (char.pronounHint === 'neutral') return 'Their';

  const haystack = `${char.name} ${char.description || ''} ${char.appearance || ''}`.toLowerCase();
  const hasHe = /\b(he|him|his|boy|prince|heir|lord)\b/.test(haystack);
  const hasShe = /\b(she|her|hers|girl|witch|lady|princess)\b/.test(haystack);
  if (hasHe && !hasShe) return 'His';
  if (hasShe && !hasHe) return 'Her';

  const firstName = char.name.trim().split(/\s+/)[0]?.toLowerCase() || '';
  if (
    ['draco', 'harry', 'ron', 'ronald', 'neville', 'severus', 'albus', 'lucius', 'sirius', 'remus', 'james', 'cedric', 'tom'].includes(
      firstName
    )
  ) {
    return 'His';
  }
  if (
    ['hermione', 'ginny', 'luna', 'cho', 'minerva', 'bellatrix', 'lily', 'molly', 'fleur', 'fiona'].includes(
      firstName
    )
  ) {
    return 'Her';
  }
  return 'Their';
}

/**
 * Formats the exact non-disruptive age notification message for Story Play.
 * Book-aware when `book` is passed.
 */
export function formatAgeAppearanceNotification(
  char: CharacterAsset,
  book?: BookRecord | null,
  allBooks?: BookRecord[]
): string {
  const state = book
    ? getBookCharacterAgeState(book, char, allBooks)
    : getBookCharacterAgeState(null, char);

  if (state.ageStatus === 'ambiguous_review') {
    return `${char.name} has multiple ages across books. Confirm ${getCharacterPossessivePronoun(char).toLowerCase()} age for "${book?.title || 'this book'}".`;
  }

  const age = state.pendingAppearanceAge ?? state.currentAge ?? '?';
  const pronoun = getCharacterPossessivePronoun(char);
  return `${char.name} has aged to ${age}. ${pronoun} new appearance has not been initialized.`;
}

export interface SaveAgeAppearanceParams {
  age: number;
  label?: string;
  appearanceDescription?: string;
  defaultExpression?: string;
  expressions?: Record<string, CharacterExpression>;
  newSpriteUploads?: {
    slug: string;
    label: string;
    blob: Blob;
  }[];
  reusedExpressions?: Record<string, CharacterExpression>;
  outfits?: Record<string, AgeOutfitAsset>;
  newOutfitUploads?: {
    outfitId: string;
    outfitName: string;
    outfitDescription?: string;
    outfitCategory?: OutfitCategory;
    outfitContextTags?: string[];
    outfitSeasons?: StorySeason[];
    setAsDefault?: boolean;
    expressionSlug: string;
    expressionLabel: string;
    blob: Blob;
  }[];
  reusedOutfitUploads?: {
    outfitId: string;
    outfitName: string;
    outfitDescription?: string;
    outfitCategory?: OutfitCategory;
    outfitContextTags?: string[];
    outfitSeasons?: StorySeason[];
    setAsDefault?: boolean;
    expressionSlug: string;
    expressionLabel: string;
    expr: CharacterExpression;
  }[];
  defaultOutfitId?: string | null;
  setOutfitAsDefault?: boolean;
  activeOutfitId?: string;
  makeOutfitActive?: boolean;
  makeActive?: boolean;
  // Multi-appearance per age & book-isolation options
  variantId?: string;
  variantName?: string;
  setAsDefaultForAge?: boolean;
  bookId?: string;
}

/**
 * Registers or updates sprites/outfits for a specific character age (and optional appearance variant),
 * saving blobs cleanly, archiving overwritten appearances if needed, and updating book-isolated state
 * when `bookId` is supplied without overwriting other books' ages.
 */
export async function saveCharacterAgeAppearance(
  characterId: string,
  params: SaveAgeAppearanceParams,
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const existing = await repo.getCharacter(characterId);
  if (!existing) {
    throw new Error(`Character "${characterId}" was not found.`);
  }

  const now = Date.now();
  const targetAge = Math.max(0, Math.floor(params.age));
  const ageKey = String(targetAge);
  let working: CharacterAsset = { ...existing };

  // Check if any book is explicitly scoped
  const targetBook = params.bookId ? await repo.getBook(params.bookId) : null;
  const allBooks = params.bookId ? await repo.getBooks() : [];
  const otherBooksUsingSharedChar =
    existing.isShared !== false &&
    allBooks.filter((b) => b.id !== params.bookId && doesBookReferenceOrAccessCharacter(b, existing)).length > 0;

  // Link legacy base sprites to prior age if needed so nothing is lost when adding a new age
  const priorAge = targetBook
    ? getBookCharacterAgeState(targetBook, working, allBooks).currentAge
    : typeof working.currentAge === 'number'
    ? working.currentAge
    : parseNumericAge(working.age);

  if (
    priorAge !== undefined &&
    priorAge !== targetAge &&
    getSortedAppearanceAges(working).length === 0 &&
    Object.keys(working.expressions || {}).length > 0
  ) {
    working = ensureBaseSpritesLinkedToAge(working, priorAge);
  }

  const existingEntry = working.ageAppearances?.[ageKey];

  // Ensure legacy entry expressions/outfits are represented in variants map before updating a variant
  const normalizedVariants: Record<string, AgeAppearanceVariant> = {
    ...(existingEntry?.variants || {}),
  };
  if (
    existingEntry &&
    Object.keys(normalizedVariants).length === 0 &&
    hasEntrySprites(existingEntry)
  ) {
    const legacyDefId = existingEntry.defaultVariantId || 'default';
    normalizedVariants[legacyDefId] = {
      id: legacyDefId,
      name: existingEntry.label || `Default (Age ${targetAge})`,
      appearanceDescription: existingEntry.appearanceDescription,
      expressions: { ...(existingEntry.expressions || {}) },
      defaultExpression:
        existingEntry.defaultExpression || Object.keys(existingEntry.expressions || {})[0] || 'neutral',
      outfits: existingEntry.outfits ? { ...existingEntry.outfits } : undefined,
      activeOutfitId: existingEntry.activeOutfitId,
      seasonalOutfitConfig: existingEntry.seasonalOutfitConfig,
      createdAt: existingEntry.createdAt || now,
      updatedAt: existingEntry.updatedAt || now,
    };
  }

  const requestedVariantId = params.variantId
    ? normalizeAgeKeySlug(params.variantId) || 'default'
    : existingEntry?.defaultVariantId || 'default';
  const existingVariant = normalizedVariants[requestedVariantId];

  const baseExprSource =
    existingVariant?.expressions ||
    (requestedVariantId === (existingEntry?.defaultVariantId || 'default')
      ? existingEntry?.expressions
      : undefined) ||
    {};
  const mergedExpressions: Record<string, CharacterExpression> = {
    ...baseExprSource,
    ...(params.expressions || {}),
    ...(params.reusedExpressions || {}),
  };

  if (params.newSpriteUploads?.length) {
    for (const upload of params.newSpriteUploads) {
      const cleanSlug = upload.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'neutral';
      const variantTag = requestedVariantId !== 'default' ? `_${requestedVariantId}` : '';
      const blobId = `char_${characterId}_age${ageKey}${variantTag}_${cleanSlug}_${now}_${Math.random().toString(36).slice(2, 6)}`;
      await repo.saveBlob(blobId, upload.blob);
      mergedExpressions[cleanSlug] = {
        expression: cleanSlug,
        label: upload.label || cleanSlug,
        blobId,
        mimeType: upload.blob.type || 'image/png',
        updatedAt: now,
      };
    }
  }

  const baseOutfitSource =
    existingVariant?.outfits ||
    (requestedVariantId === (existingEntry?.defaultVariantId || 'default')
      ? existingEntry?.outfits
      : undefined) ||
    {};
  const mergedOutfits: Record<string, AgeOutfitAsset> = {
    ...baseOutfitSource,
    ...(params.outfits || {}),
  };

  let requestedDefaultOutfitId: string | null | undefined = params.defaultOutfitId;

  if (params.newOutfitUploads?.length) {
    for (const ou of params.newOutfitUploads) {
      const cleanOutfitId = ou.outfitId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'outfit';
      const cleanExprSlug = ou.expressionSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'neutral';
      const blobId = `char_${characterId}_age${ageKey}_${requestedVariantId}_outfit_${cleanOutfitId}_${cleanExprSlug}_${now}_${Math.random().toString(36).slice(2, 6)}`;
      await repo.saveBlob(blobId, ou.blob);

      const prevOutfit = mergedOutfits[cleanOutfitId];
      const outfitExprs: Record<string, CharacterExpression> = {
        ...(prevOutfit?.expressions || {}),
        [cleanExprSlug]: {
          expression: cleanExprSlug,
          label: ou.expressionLabel || cleanExprSlug,
          blobId,
          mimeType: ou.blob.type || 'image/png',
          updatedAt: now,
        },
      };

      const shouldSetDefault = Boolean(ou.setAsDefault || params.setOutfitAsDefault);
      if (shouldSetDefault) {
        requestedDefaultOutfitId = cleanOutfitId;
      }

      mergedOutfits[cleanOutfitId] = {
        id: cleanOutfitId,
        name: ou.outfitName || prevOutfit?.name || cleanOutfitId,
        description: ou.outfitDescription ?? prevOutfit?.description,
        category: ou.outfitCategory ?? prevOutfit?.category,
        contextTags:
          ou.outfitContextTags !== undefined ? ou.outfitContextTags : prevOutfit?.contextTags,
        seasons:
          ou.outfitSeasons !== undefined ? ou.outfitSeasons : prevOutfit?.seasons,
        isDefault: shouldSetDefault ? true : prevOutfit?.isDefault,
        createdAt: prevOutfit?.createdAt || now,
        expressions: outfitExprs,
        defaultExpression:
          prevOutfit?.defaultExpression || (outfitExprs.neutral ? 'neutral' : cleanExprSlug),
        updatedAt: now,
      };
    }
  }

  if (params.reusedOutfitUploads?.length) {
    for (const ou of params.reusedOutfitUploads) {
      const cleanOutfitId = ou.outfitId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'outfit';
      const cleanExprSlug = ou.expressionSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'neutral';
      const prevOutfit = mergedOutfits[cleanOutfitId];
      const outfitExprs: Record<string, CharacterExpression> = {
        ...(prevOutfit?.expressions || {}),
        [cleanExprSlug]: {
          ...ou.expr,
          expression: cleanExprSlug,
          label: ou.expressionLabel || cleanExprSlug,
          updatedAt: now,
        },
      };

      const shouldSetDefault = Boolean(ou.setAsDefault || params.setOutfitAsDefault);
      if (shouldSetDefault) {
        requestedDefaultOutfitId = cleanOutfitId;
      }

      mergedOutfits[cleanOutfitId] = {
        id: cleanOutfitId,
        name: ou.outfitName || prevOutfit?.name || cleanOutfitId,
        description: ou.outfitDescription ?? prevOutfit?.description,
        category: ou.outfitCategory ?? prevOutfit?.category,
        contextTags:
          ou.outfitContextTags !== undefined ? ou.outfitContextTags : prevOutfit?.contextTags,
        seasons:
          ou.outfitSeasons !== undefined ? ou.outfitSeasons : prevOutfit?.seasons,
        isDefault: shouldSetDefault ? true : prevOutfit?.isDefault,
        createdAt: prevOutfit?.createdAt || now,
        expressions: outfitExprs,
        defaultExpression:
          prevOutfit?.defaultExpression || (outfitExprs.neutral ? 'neutral' : cleanExprSlug),
        updatedAt: now,
      };
    }
  }

  const nextDefaultOutfitId =
    requestedDefaultOutfitId === null
      ? undefined
      : requestedDefaultOutfitId !== undefined
      ? requestedDefaultOutfitId
      : existingVariant?.defaultOutfitId ?? existingEntry?.defaultOutfitId;

  if (requestedDefaultOutfitId !== undefined) {
    for (const [oid, outfitObj] of Object.entries(mergedOutfits)) {
      mergedOutfits[oid] = {
        ...outfitObj,
        isDefault: requestedDefaultOutfitId !== null && oid === nextDefaultOutfitId,
      };
    }
  }

  const exprKeys = Object.keys(mergedExpressions);
  const resolvedDefaultExpr =
    params.defaultExpression && mergedExpressions[params.defaultExpression]
      ? params.defaultExpression
      : existingVariant?.defaultExpression && mergedExpressions[existingVariant.defaultExpression]
      ? existingVariant.defaultExpression
      : existingEntry?.defaultExpression && mergedExpressions[existingEntry.defaultExpression]
      ? existingEntry.defaultExpression
      : mergedExpressions.neutral
      ? 'neutral'
      : exprKeys[0] || 'neutral';

  // Adding outfits must NEVER overwrite the variant/entry default or globally activate the outfit.
  // Only store activeOutfitId on the variant if explicitly provided without being strictly scoped to book-only override.
  const updatedVariant: AgeAppearanceVariant = {
    id: requestedVariantId,
    name:
      params.variantName?.trim() ||
      existingVariant?.name ||
      (requestedVariantId === 'default' ? params.label?.trim() || `Default (Age ${targetAge})` : requestedVariantId),
    appearanceDescription:
      params.appearanceDescription !== undefined
        ? params.appearanceDescription
        : existingVariant?.appearanceDescription ?? existingEntry?.appearanceDescription,
    expressions: mergedExpressions,
    defaultExpression: resolvedDefaultExpr,
    outfits: Object.keys(mergedOutfits).length > 0 ? mergedOutfits : undefined,
    defaultOutfitId: nextDefaultOutfitId,
    activeOutfitId: existingVariant?.activeOutfitId,
    seasonalOutfitConfig: existingVariant?.seasonalOutfitConfig,
    createdAt: existingVariant?.createdAt || now,
    updatedAt: now,
  };
  normalizedVariants[requestedVariantId] = updatedVariant;

  const nextDefaultVariantId =
    params.setAsDefaultForAge || !existingEntry?.defaultVariantId
      ? requestedVariantId
      : existingEntry.defaultVariantId;
  const primaryVariant = normalizedVariants[nextDefaultVariantId] || updatedVariant;

  const nextEntry: AgeAppearanceEntry = {
    age: targetAge,
    label: params.label ?? existingEntry?.label ?? `Age ${targetAge}`,
    appearanceDescription: primaryVariant.appearanceDescription ?? existingEntry?.appearanceDescription,
    expressions: primaryVariant.expressions,
    defaultExpression: primaryVariant.defaultExpression,
    outfits: primaryVariant.outfits,
    defaultOutfitId: primaryVariant.defaultOutfitId ?? existingEntry?.defaultOutfitId,
    activeOutfitId: existingEntry?.activeOutfitId,
    seasonalOutfitConfig:
      primaryVariant.seasonalOutfitConfig ?? existingEntry?.seasonalOutfitConfig,
    defaultVariantId: nextDefaultVariantId,
    variants: normalizedVariants,
    createdAt: existingEntry?.createdAt || now,
    updatedAt: now,
  };

  // Archive old appearance in history if needed
  let nextHistory = working.appearanceHistory ? [...working.appearanceHistory] : [];
  if (
    working.currentAppearanceAge !== undefined &&
    working.currentAppearanceAge !== null &&
    working.currentAppearanceAge !== targetAge
  ) {
    const snap = buildHistorySnapshot(working, 'aged_up');
    nextHistory = appendHistorySafely(nextHistory, snap);
  } else if (existingEntry && hasEntrySprites(existingEntry)) {
    const snap = buildHistorySnapshot(working, 'replaced');
    nextHistory = appendHistorySafely(nextHistory, snap);
  }

  // Determine activation strictly scoped to targetBook if supplied
  const bookAgeState = targetBook ? getBookCharacterAgeState(targetBook, working, allBooks) : null;
  const effectiveBookAge = bookAgeState ? bookAgeState.currentAge : working.currentAge;
  const effectivePendingAge = bookAgeState
    ? bookAgeState.pendingAppearanceAge
    : working.pendingAppearanceAge;

  const shouldActivateForContext =
    params.makeActive === true ||
    effectiveBookAge === undefined ||
    effectiveBookAge === null ||
    effectiveBookAge === targetAge ||
    effectivePendingAge === targetAge;

  // For shared characters across multiple books when a targetBook is explicitly active:
  // ONLY update global currentAge/expressions when character is book-private OR no bookId conflict exists.
  const preserveGlobalAgeFields = Boolean(params.bookId && working.isShared !== false && otherBooksUsingSharedChar);

  const nextCurrentAge = preserveGlobalAgeFields
    ? working.currentAge
    : working.currentAge ?? targetAge;
  const nextAppearanceAge = preserveGlobalAgeFields
    ? working.currentAppearanceAge
    : shouldActivateForContext
    ? targetAge
    : working.currentAppearanceAge ?? targetAge;
  const isResolvedForGlobalAge =
    !preserveGlobalAgeFields &&
    shouldActivateForContext &&
    nextCurrentAge === nextAppearanceAge;

  const activeEntryForTopLevel = preserveGlobalAgeFields
    ? undefined
    : nextAppearanceAge === targetAge
    ? nextEntry
    : working.ageAppearances?.[String(nextAppearanceAge)];

  const updatedChar: CharacterAsset = {
    ...working,
    ...(preserveGlobalAgeFields
      ? {}
      : {
          currentAge: nextCurrentAge,
          age: nextCurrentAge !== undefined ? String(nextCurrentAge) : working.age,
          currentAppearanceAge: nextAppearanceAge,
          pendingAppearanceAge: isResolvedForGlobalAge
            ? undefined
            : nextCurrentAge !== nextAppearanceAge
            ? nextCurrentAge
            : working.pendingAppearanceAge,
          pendingAppearanceStatus: isResolvedForGlobalAge
            ? 'none'
            : shouldActivateForContext && nextCurrentAge !== nextAppearanceAge
            ? 'keep_previous'
            : working.pendingAppearanceStatus,
          expressions: activeEntryForTopLevel?.expressions
            ? { ...activeEntryForTopLevel.expressions }
            : working.expressions,
          defaultExpression:
            activeEntryForTopLevel?.defaultExpression || working.defaultExpression,
          appearance:
            shouldActivateForContext && nextEntry.appearanceDescription
              ? nextEntry.appearanceDescription
              : working.appearance,
        }),
    ageAppearances: {
      ...(working.ageAppearances || {}),
      [ageKey]: nextEntry,
    },
    appearanceHistory: nextHistory,
    initializationStatus: hasEntrySprites(nextEntry)
      ? 'initialized'
      : working.initializationStatus,
    updatedAt: now,
  };

  await repo.saveCharacter(updatedChar);

  // If bookId was provided, also update THIS book's characterAgeStates cleanly
  if (targetBook && shouldActivateForContext) {
    const stateKey = getStorageAgeStateKey(targetBook, updatedChar);
    const nextBookCurrentAge =
      bookAgeState?.currentAge !== undefined && !params.makeActive
        ? bookAgeState.currentAge
        : targetAge;
    const bookResolved = nextBookCurrentAge === targetAge;
    const explicitBookOutfitId =
      params.makeOutfitActive && params.activeOutfitId ? params.activeOutfitId : undefined;
    const preservedBookOutfitId = explicitBookOutfitId ?? bookAgeState?.activeOutfitId;
    const nextBookOutfitState: BookCharacterOutfitState | undefined = explicitBookOutfitId
      ? {
          activeOutfitId: explicitBookOutfitId,
          source: 'manual_override',
          contextReason: 'Equipped when adding outfit',
          updatedAt: now,
        }
      : bookAgeState?.outfitState;

    const nextBookState: BookCharacterAgeState = {
      characterId: updatedChar.id,
      currentAge: nextBookCurrentAge,
      ageStatus: 'known',
      activeAppearanceId: requestedVariantId,
      activeOutfitId: preservedBookOutfitId,
      ...(nextBookOutfitState ? { outfitState: nextBookOutfitState } : {}),
      currentAppearanceAge: targetAge,
      pendingAppearanceAge: bookResolved ? undefined : nextBookCurrentAge,
      pendingAppearanceStatus: bookResolved ? 'none' : 'keep_previous',
      ageProgressionPolicy: bookAgeState?.ageProgressionPolicy || updatedChar.ageProgressionPolicy || 'require_new',
      updatedAt: now,
    };
    await repo.saveBook({
      ...targetBook,
      characterAgeStates: {
        ...(targetBook.characterAgeStates || {}),
        [stateKey]: nextBookState,
      },
      updatedAt: now,
    });
  }

  return updatedChar;
}

/**
 * Creates or ensures a named appearance variant for a specific age without deleting existing variants.
 */
export async function createAgeAppearanceVariant(
  characterId: string,
  age: number,
  variantName: string,
  options?: {
    appearanceDescription?: string;
    setAsDefault?: boolean;
    bookId?: string;
  },
  repo: IAssetRepository = assetRepository
): Promise<{ character: CharacterAsset; variantId: string }> {
  const existing = await repo.getCharacter(characterId);
  if (!existing) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const targetAge = Math.max(0, Math.floor(age));
  const ageKey = String(targetAge);
  const existingEntry = existing.ageAppearances?.[ageKey];
  const baseSlug = normalizeAgeKeySlug(variantName) || 'appearance';
  const existingVariants = existingEntry?.variants || {};
  let variantId = baseSlug;
  let counter = 2;
  while (existingVariants[variantId]) {
    variantId = `${baseSlug}_${counter}`;
    counter++;
  }

  const updated = await saveCharacterAgeAppearance(
    characterId,
    {
      age: targetAge,
      variantId,
      variantName: variantName.trim() || `Appearance ${counter}`,
      appearanceDescription: options?.appearanceDescription,
      setAsDefaultForAge: Boolean(options?.setAsDefault),
      makeActive: true,
      bookId: options?.bookId,
    },
    repo
  );
  return { character: updated, variantId };
}

/**
 * Sets which appearance variant is marked as the default for a given numeric age.
 */
export async function setDefaultAppearanceForAge(
  characterId: string,
  age: number,
  variantId: string,
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const existing = await repo.getCharacter(characterId);
  if (!existing) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const ageKey = String(Math.max(0, Math.floor(age)));
  const entry = existing.ageAppearances?.[ageKey];
  if (!entry) {
    throw new Error(`No appearance entry found for Age ${ageKey}.`);
  }

  const variants = getAppearanceVariantsForAge(entry);
  const targetVariant = entry.variants?.[variantId] || variants.find((v) => v.id === variantId);
  if (!targetVariant) {
    throw new Error(`Appearance variant "${variantId}" was not found for Age ${ageKey}.`);
  }

  const nextVariantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };
  for (const v of variants) {
    if (!nextVariantsMap[v.id]) {
      nextVariantsMap[v.id] = v;
    }
  }

  const now = Date.now();
  const nextEntry: AgeAppearanceEntry = {
    ...entry,
    defaultVariantId: targetVariant.id,
    variants: nextVariantsMap,
    expressions: { ...targetVariant.expressions },
    defaultExpression: targetVariant.defaultExpression,
    outfits: targetVariant.outfits ? { ...targetVariant.outfits } : undefined,
    defaultOutfitId: targetVariant.defaultOutfitId,
    activeOutfitId: targetVariant.activeOutfitId,
    appearanceDescription:
      targetVariant.appearanceDescription ?? entry.appearanceDescription,
    updatedAt: now,
  };

  const isTopLevelActive = existing.currentAppearanceAge === Number(ageKey);
  const updated: CharacterAsset = {
    ...existing,
    ageAppearances: {
      ...(existing.ageAppearances || {}),
      [ageKey]: nextEntry,
    },
    ...(isTopLevelActive
      ? {
          expressions: { ...nextEntry.expressions },
          defaultExpression: nextEntry.defaultExpression,
        }
      : {}),
    updatedAt: now,
  };

  await repo.saveCharacter(updated);
  return updated;
}

/**
 * Deletes an expression from a specific age entry (and optional variant) without disturbing other ages or shared blobs.
 */
export async function deleteCharacterAgeExpression(
  characterId: string,
  age: number,
  expressionSlug: string,
  repo: IAssetRepository = assetRepository,
  variantId?: string
): Promise<CharacterAsset | null> {
  const char = await repo.getCharacter(characterId);
  if (!char || !char.ageAppearances?.[String(age)]) return char;

  const ageKey = String(age);
  const entry = char.ageAppearances[ageKey];
  const targetVarId = variantId || entry.defaultVariantId || 'default';
  const variant = entry.variants?.[targetVarId];

  const sourceExprs = variant ? variant.expressions : entry.expressions;
  const targetExpr = sourceExprs?.[expressionSlug];
  if (!targetExpr) return char;

  const nextExpressions = { ...sourceExprs };
  delete nextExpressions[expressionSlug];
  const remainingKeys = Object.keys(nextExpressions);
  const currentDefault = variant ? variant.defaultExpression : entry.defaultExpression;
  const nextDefault =
    currentDefault === expressionSlug ? remainingKeys[0] || 'neutral' : currentDefault;

  const now = Date.now();
  let nextVariants = entry.variants ? { ...entry.variants } : undefined;
  if (variant && nextVariants) {
    nextVariants[targetVarId] = {
      ...variant,
      expressions: nextExpressions,
      defaultExpression: nextDefault,
      updatedAt: now,
    };
  }

  const isDefaultVariant = !entry.defaultVariantId || entry.defaultVariantId === targetVarId;
  const nextEntry: AgeAppearanceEntry = {
    ...entry,
    ...(isDefaultVariant
      ? {
          expressions: nextExpressions,
          defaultExpression: nextDefault,
        }
      : {}),
    ...(nextVariants ? { variants: nextVariants } : {}),
    updatedAt: now,
  };

  const nextAppearances = {
    ...char.ageAppearances,
    [ageKey]: nextEntry,
  };

  const isCurrentlyActive = char.currentAppearanceAge === age && isDefaultVariant;
  const updatedChar: CharacterAsset = {
    ...char,
    ageAppearances: nextAppearances,
    expressions: isCurrentlyActive ? { ...nextExpressions } : char.expressions,
    defaultExpression: isCurrentlyActive ? nextDefault : char.defaultExpression,
    updatedAt: now,
  };

  if (targetExpr.blobId && !isBlobReferencedByCharacter(updatedChar, targetExpr.blobId)) {
    await repo.deleteBlob(targetExpr.blobId);
  }

  await repo.saveCharacter(updatedChar);
  return updatedChar;
}

export interface AdvanceTimelineParams {
  eventId: string;
  label: string;
  yearsDelta?: number;
  targetStoryYear?: number;
  targetStoryDate?: string;
  unitLabel?: string;
  characterIds?: string[];
  explicitCharacterAges?: Record<string, number>;
}

export interface AdvanceTimelineResult {
  book: BookRecord;
  updatedCharacters: CharacterAsset[];
  skippedDuplicateEvent: boolean;
}

/**
 * Checks whether a birthday (month-day) has been reached/crossed in a year transition
 * when birthYear + currentStoryYear or dates are configured.
 */
export function computeAgeFromBirthAndStoryYear(
  birthYear: number,
  storyYear: number,
  birthDate?: string,
  storyDate?: string
): number {
  let age = storyYear - birthYear;
  if (birthDate && storyDate) {
    const bdMatch = birthDate.match(/(?:(\d{4})-)?(\d{1,2})-(\d{1,2})/);
    const sdMatch = storyDate.match(/(?:(\d{4})-)?(\d{1,2})-(\d{1,2})/);
    if (bdMatch && sdMatch) {
      const bMonth = parseInt(bdMatch[2], 10);
      const bDay = parseInt(bdMatch[3], 10);
      const sMonth = parseInt(sdMatch[2], 10);
      const sDay = parseInt(sdMatch[3], 10);
      if (sMonth < bMonth || (sMonth === bMonth && sDay < bDay)) {
        age -= 1;
      }
    }
  }
  return Math.max(0, age);
}

/**
 * Applies a story timeline event to a SINGLE book and its participating characters idempotently.
 * - Stores updated ages in `book.characterAgeStates` so advancing Book A's timeline NEVER mutates Book B.
 * - Prevents duplicate age jumps across refreshes or repeated event triggers via `appliedEvents[]`.
 */
export async function advanceTimelineForBook(
  bookId: string,
  params: AdvanceTimelineParams,
  repo: IAssetRepository = assetRepository
): Promise<AdvanceTimelineResult> {
  const book = await repo.getBook(bookId);
  if (!book) {
    throw new Error(`Book "${bookId}" not found.`);
  }

  const existingTimeline: StoryTimelineConfig = book.storyTimeline || {
    enabled: true,
    unitLabel: params.unitLabel || 'Year',
    appliedEvents: [],
  };

  if (existingTimeline.appliedEvents.some((ev) => ev.id === params.eventId)) {
    return {
      book,
      updatedCharacters: [],
      skippedDuplicateEvent: true,
    };
  }

  const yearsDelta = params.yearsDelta ?? 1;
  const nextStoryYear =
    params.targetStoryYear !== undefined
      ? params.targetStoryYear
      : existingTimeline.currentStoryYear !== undefined
      ? existingTimeline.currentStoryYear + yearsDelta
      : undefined;

  const allBooks = await repo.getBooks();
  const allChars = await repo.getCharacters();
  const targetChars = allChars.filter((c) => {
    if (params.characterIds && params.characterIds.length > 0) {
      return params.characterIds.includes(c.id);
    }
    const belongsToBook =
      c.bookId === book.id ||
      book.characterIds?.includes(c.id) ||
      c.isShared !== false;
    return belongsToBook;
  });

  const nextBookAgeStates: Record<string, BookCharacterAgeState> = {
    ...(book.characterAgeStates || {}),
  };
  const updatedCharacters: CharacterAsset[] = [];

  for (const char of targetChars) {
    const bookState = getBookCharacterAgeState(book, char, allBooks);
    let targetNewAge: number | undefined = params.explicitCharacterAges?.[char.id];

    if (targetNewAge === undefined && char.birthYear !== undefined && nextStoryYear !== undefined) {
      targetNewAge = computeAgeFromBirthAndStoryYear(
        char.birthYear,
        nextStoryYear,
        char.birthDate,
        params.targetStoryDate ?? existingTimeline.currentStoryDate
      );
    }

    if (targetNewAge === undefined) {
      const curAge = bookState.currentAge;
      if (curAge !== undefined && yearsDelta !== 0) {
        targetNewAge = curAge + yearsDelta;
      }
    }

    if (targetNewAge === undefined) continue;
    if (bookState.currentAge === targetNewAge) continue;

    const nextState = computeNextBookCharacterAgeState(
      { ...book, characterAgeStates: nextBookAgeStates },
      char,
      targetNewAge,
      undefined,
      allBooks
    );
    const stateKey = getStorageAgeStateKey(book, char);
    nextBookAgeStates[stateKey] = nextState;

    const isBookPrivate = char.isShared === false && char.bookId === book.id;
    const otherBooksUsing = allBooks.filter(
      (b) => b.id !== book.id && doesBookReferenceOrAccessCharacter(b, char)
    ).length;

    if (isBookPrivate || otherBooksUsing === 0) {
      const agedChar = advanceCharacterAge(char, targetNewAge);
      await repo.saveCharacter(agedChar);
      updatedCharacters.push(agedChar);
    } else {
      // Return book-scoped projection for caller/UI while keeping shared CharacterAsset clean
      updatedCharacters.push({
        ...char,
        currentAge: nextState.currentAge,
        currentAppearanceAge: nextState.currentAppearanceAge,
        pendingAppearanceAge: nextState.pendingAppearanceAge,
        pendingAppearanceStatus: nextState.pendingAppearanceStatus,
        updatedAt: nextState.updatedAt,
      });
    }
  }

  const now = Date.now();
  const newEvent: StoryTimelineEvent = {
    id: params.eventId,
    label: params.label,
    yearsDelta,
    targetStoryYear: nextStoryYear,
    characterIds: updatedCharacters.map((c) => c.id),
    appliedAt: now,
  };

  const nextTimeline: StoryTimelineConfig = {
    ...existingTimeline,
    enabled: true,
    unitLabel: params.unitLabel || existingTimeline.unitLabel || 'Year',
    currentYearLabel: params.label || existingTimeline.currentYearLabel,
    currentStoryYear: nextStoryYear,
    currentStoryDate: params.targetStoryDate ?? existingTimeline.currentStoryDate,
    appliedEvents: [...existingTimeline.appliedEvents, newEvent],
  };

  const updatedBook: BookRecord = {
    ...book,
    storyTimeline: nextTimeline,
    characterAgeStates: nextBookAgeStates,
    updatedAt: now,
  };

  await repo.saveBook(updatedBook);

  return {
    book: updatedBook,
    updatedCharacters,
    skippedDuplicateEvent: false,
  };
}

/**
 * Optional local non-destructive heuristic that spots explicit age references in story prose or Story Bible
 * when they differ from the character's current age in the active book.
 * NEVER mutates age automatically — only returns a confirmable suggestion.
 */
export function detectPotentialAgeSuggestionForBook(
  char: CharacterAsset,
  bookState: ResolvedBookCharacterAgeState,
  sources: { storyBibleText?: string; recentStoryText?: string }
): BookDetectedAgeSuggestion | null {
  const escapedNames = [char.name, ...(char.aliases || [])]
    .map((n) => n.trim())
    .filter((n) => n.length >= 3)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escapedNames.length === 0) return null;

  const nameGroup = escapedNames.join('|');
  const tryMatchText = (
    text: string | undefined,
    sourceLabel: string
  ): BookDetectedAgeSuggestion | null => {
    if (!text) return null;
    const patterns = [
      new RegExp(`\\b(${nameGroup})\\b[^.\\n]{0,40}?\\b(?:is|now|turned|turns|aged?)\\s+(\\d{1,2})\\b`, 'i'),
      new RegExp(`\\b(\\d{1,2})[- ]year[- ]old\\s+(?:${nameGroup})\\b`, 'i'),
      new RegExp(`\\b(${nameGroup})\\s*\\(\\s*(?:age\\s*)?(\\d{1,2})\\s*\\)`, 'i'),
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = text.match(patterns[i]);
      if (!m) continue;
      const ageStr = i === 1 ? m[1] : m[2];
      const detected = parseInt(ageStr, 10);
      if (!Number.isFinite(detected) || detected < 1 || detected > 120) continue;
      if (bookState.currentAge === detected) return null;
      return {
        suggestedAge: detected,
        reason: m[0].trim().slice(0, 120),
        source: sourceLabel,
        detectedAt: Date.now(),
      };
    }
    return null;
  };

  return (
    tryMatchText(sources.recentStoryText, 'story_text') ||
    tryMatchText(sources.storyBibleText, 'story_bible')
  );
}

/**
 * Serializes a CharacterAsset including top-level expressions, all ageAppearances (variants, expressions, outfits),
 * and appearanceHistory snapshots cleanly into base64 payloads for `.novelcraft` export.
 */
export async function serializeCharacterForExport(
  char: CharacterAsset,
  repo: IAssetRepository,
  blobToBase64Fn: (blob: Blob) => Promise<string>
): Promise<SerializedCharacterExport> {
  const base64Cache = new Map<string, string>();

  const serializeExprMap = async (
    exprMap: Record<string, CharacterExpression> | undefined
  ): Promise<Record<string, SerializedCharacterExpression>> => {
    const out: Record<string, SerializedCharacterExpression> = {};
    if (!exprMap) return out;
    for (const [slug, expr] of Object.entries(exprMap)) {
      if (!expr?.blobId) continue;
      let base64Data = base64Cache.get(expr.blobId);
      if (!base64Data) {
        const blob = await repo.getBlob(expr.blobId);
        if (!blob) continue;
        base64Data = await blobToBase64Fn(blob);
        base64Cache.set(expr.blobId, base64Data);
      }
      const { blobId: _, ...exprMeta } = expr;
      out[slug] = { ...exprMeta, base64Data };
    }
    return out;
  };

  const serializeOuterwearLayer = async (
    layer: CharacterOuterwearLayerAsset | undefined
  ): Promise<SerializedCharacterOuterwearLayerAsset | undefined> => {
    if (!layer?.blobId) return undefined;
    let base64Data = base64Cache.get(layer.blobId);
    if (!base64Data) {
      const blob = await repo.getBlob(layer.blobId);
      if (!blob) return undefined;
      base64Data = await blobToBase64Fn(blob);
      base64Cache.set(layer.blobId, base64Data);
    }
    const { blobId: _, ...layerMeta } = layer;
    return { ...layerMeta, base64Data };
  };

  const serializeSeasonalConfig = async (
    cfg: CharacterSeasonalOutfitConfig | undefined
  ): Promise<SerializedCharacterSeasonalOutfitConfig | undefined> => {
    if (!cfg) return undefined;
    const jacket = await serializeOuterwearLayer(cfg.winterOuterwear?.jacket);
    const scarf = await serializeOuterwearLayer(cfg.winterOuterwear?.scarf);
    const seasonOutfitIds =
      cfg.seasonOutfitIds && Object.keys(cfg.seasonOutfitIds).length > 0
        ? { ...cfg.seasonOutfitIds }
        : undefined;
    const winterOuterwear =
      jacket || scarf
        ? {
            ...(jacket ? { jacket } : {}),
            ...(scarf ? { scarf } : {}),
          }
        : undefined;
    if (!seasonOutfitIds && !winterOuterwear) return undefined;
    return {
      ...(seasonOutfitIds ? { seasonOutfitIds } : {}),
      ...(winterOuterwear ? { winterOuterwear } : {}),
    };
  };

  const serializeOutfits = async (
    outfits: Record<string, AgeOutfitAsset> | undefined
  ): Promise<Record<string, SerializedAgeOutfitAsset> | undefined> => {
    if (!outfits) return undefined;
    const out: Record<string, SerializedAgeOutfitAsset> = {};
    for (const [outfitId, outfit] of Object.entries(outfits)) {
      out[outfitId] = {
        id: outfit.id,
        name: outfit.name,
        description: outfit.description,
        category: outfit.category,
        contextTags: outfit.contextTags,
        ...(outfit.seasons && outfit.seasons.length > 0 ? { seasons: outfit.seasons } : {}),
        isDefault: outfit.isDefault,
        createdAt: outfit.createdAt,
        expressions: await serializeExprMap(outfit.expressions),
        defaultExpression: outfit.defaultExpression,
        updatedAt: outfit.updatedAt,
      };
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const serializeVariants = async (
    variants: Record<string, AgeAppearanceVariant> | undefined
  ): Promise<Record<string, SerializedAgeAppearanceVariant> | undefined> => {
    if (!variants) return undefined;
    const out: Record<string, SerializedAgeAppearanceVariant> = {};
    for (const [varId, variant] of Object.entries(variants)) {
      const serializedSeasonal = await serializeSeasonalConfig(variant.seasonalOutfitConfig);
      out[varId] = {
        id: variant.id,
        name: variant.name,
        appearanceDescription: variant.appearanceDescription,
        expressions: await serializeExprMap(variant.expressions),
        defaultExpression: variant.defaultExpression,
        outfits: await serializeOutfits(variant.outfits),
        defaultOutfitId: variant.defaultOutfitId,
        activeOutfitId: variant.activeOutfitId,
        ...(serializedSeasonal ? { seasonalOutfitConfig: serializedSeasonal } : {}),
        createdAt: variant.createdAt,
        updatedAt: variant.updatedAt,
      };
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const expressions = await serializeExprMap(char.expressions);
  const serializedCharSeasonal = await serializeSeasonalConfig(char.seasonalOutfitConfig);

  let serializedAges: Record<string, SerializedAgeAppearanceEntry> | undefined;
  if (char.ageAppearances && Object.keys(char.ageAppearances).length > 0) {
    serializedAges = {};
    for (const [ageKey, entry] of Object.entries(char.ageAppearances)) {
      const serializedEntrySeasonal = await serializeSeasonalConfig(entry.seasonalOutfitConfig);
      serializedAges[ageKey] = {
        age: entry.age,
        label: entry.label,
        appearanceDescription: entry.appearanceDescription,
        expressions: await serializeExprMap(entry.expressions),
        defaultExpression: entry.defaultExpression,
        outfits: await serializeOutfits(entry.outfits),
        defaultOutfitId: entry.defaultOutfitId,
        activeOutfitId: entry.activeOutfitId,
        ...(serializedEntrySeasonal ? { seasonalOutfitConfig: serializedEntrySeasonal } : {}),
        defaultVariantId: entry.defaultVariantId,
        variants: await serializeVariants(entry.variants),
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      };
    }
  }

  let serializedHistory: SerializedAgeAppearanceHistoryEntry[] | undefined;
  if (char.appearanceHistory && char.appearanceHistory.length > 0) {
    serializedHistory = [];
    for (const hist of char.appearanceHistory) {
      serializedHistory.push({
        id: hist.id,
        age: hist.age,
        label: hist.label,
        appearanceDescription: hist.appearanceDescription,
        expressionsSnapshot: await serializeExprMap(hist.expressionsSnapshot),
        defaultExpression: hist.defaultExpression,
        outfitsSnapshot: await serializeOutfits(hist.outfitsSnapshot),
        archivedAt: hist.archivedAt,
        reason: hist.reason,
      });
    }
  }

  const {
    expressions: _e,
    ageAppearances: _a,
    appearanceHistory: _h,
    seasonalOutfitConfig: _s,
    ...charMeta
  } = char;

  return {
    ...charMeta,
    expressions,
    ...(serializedAges ? { ageAppearances: serializedAges } : {}),
    ...(serializedHistory ? { appearanceHistory: serializedHistory } : {}),
    ...(serializedCharSeasonal ? { seasonalOutfitConfig: serializedCharSeasonal } : {}),
  };
}

/**
 * Restores a SerializedCharacterExport into IndexedDB/IAssetRepository, preserving
 * age-specific expressions, multi-appearance variants, outfits, history, policy, and ages.
 * Reuses blobs when identical base64Data appears in both top-level expressions and ageAppearances/history.
 */
export async function deserializeCharacterFromImport(
  serialized: SerializedCharacterExport,
  targetCharId: string,
  timestamp: number,
  repo: IAssetRepository,
  base64ToBlobFn: (base64: string) => Blob,
  overrideMeta?: Partial<CharacterAsset>
): Promise<CharacterAsset> {
  const importedBlobByContent = new Map<string, string>();
  let seq = 0;

  const deserializeExprMap = async (
    exprMap: Record<string, SerializedCharacterExpression> | undefined,
    prefix: string
  ): Promise<Record<string, CharacterExpression>> => {
    const out: Record<string, CharacterExpression> = {};
    if (!exprMap) return out;
    for (const [slug, exprData] of Object.entries(exprMap)) {
      const { base64Data, ...exprMeta } = exprData;
      if (!base64Data) continue;
      let blobId = importedBlobByContent.get(base64Data);
      if (!blobId) {
        seq += 1;
        blobId = `char_${targetCharId}_${prefix}_${slug}_${timestamp}_${seq}`;
        const blob = base64ToBlobFn(base64Data);
        await repo.saveBlob(blobId, blob);
        importedBlobByContent.set(base64Data, blobId);
      }
      out[slug] = {
        ...exprMeta,
        blobId,
        updatedAt: exprMeta.updatedAt || timestamp,
      };
    }
    return out;
  };

  const deserializeOuterwearLayer = async (
    layer: SerializedCharacterOuterwearLayerAsset | undefined,
    prefix: string
  ): Promise<CharacterOuterwearLayerAsset | undefined> => {
    if (!layer?.base64Data) return undefined;
    const { base64Data, ...layerMeta } = layer;
    let blobId = importedBlobByContent.get(base64Data);
    if (!blobId) {
      seq += 1;
      blobId = `char_${targetCharId}_${prefix}_${timestamp}_${seq}`;
      const blob = base64ToBlobFn(base64Data);
      await repo.saveBlob(blobId, blob);
      importedBlobByContent.set(base64Data, blobId);
    }
    return {
      ...layerMeta,
      blobId,
      updatedAt: layerMeta.updatedAt || timestamp,
    };
  };

  const deserializeSeasonalConfig = async (
    cfg: SerializedCharacterSeasonalOutfitConfig | undefined,
    prefix: string
  ): Promise<CharacterSeasonalOutfitConfig | undefined> => {
    if (!cfg) return undefined;
    const jacket = await deserializeOuterwearLayer(
      cfg.winterOuterwear?.jacket,
      `${prefix}_winter_jacket`
    );
    const scarf = await deserializeOuterwearLayer(
      cfg.winterOuterwear?.scarf,
      `${prefix}_winter_scarf`
    );
    const seasonOutfitIds =
      cfg.seasonOutfitIds && Object.keys(cfg.seasonOutfitIds).length > 0
        ? { ...cfg.seasonOutfitIds }
        : undefined;
    const winterOuterwear =
      jacket || scarf
        ? {
            ...(jacket ? { jacket } : {}),
            ...(scarf ? { scarf } : {}),
          }
        : undefined;
    if (!seasonOutfitIds && !winterOuterwear) return undefined;
    return {
      ...(seasonOutfitIds ? { seasonOutfitIds } : {}),
      ...(winterOuterwear ? { winterOuterwear } : {}),
    };
  };

  const deserializeOutfits = async (
    outfits: Record<string, SerializedAgeOutfitAsset> | undefined,
    prefix: string
  ): Promise<Record<string, AgeOutfitAsset> | undefined> => {
    if (!outfits) return undefined;
    const out: Record<string, AgeOutfitAsset> = {};
    for (const [outfitId, outfit] of Object.entries(outfits)) {
      out[outfitId] = {
        id: outfit.id,
        name: outfit.name,
        description: outfit.description,
        category: outfit.category,
        contextTags: outfit.contextTags,
        ...(outfit.seasons && outfit.seasons.length > 0 ? { seasons: outfit.seasons } : {}),
        isDefault: outfit.isDefault,
        createdAt: outfit.createdAt,
        expressions: await deserializeExprMap(
          outfit.expressions,
          `${prefix}_outfit_${outfitId}`
        ),
        defaultExpression: outfit.defaultExpression,
        updatedAt: outfit.updatedAt || timestamp,
      };
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const deserializeVariants = async (
    variants: Record<string, SerializedAgeAppearanceVariant> | undefined,
    prefix: string
  ): Promise<Record<string, AgeAppearanceVariant> | undefined> => {
    if (!variants) return undefined;
    const out: Record<string, AgeAppearanceVariant> = {};
    for (const [varId, variant] of Object.entries(variants)) {
      const restoredSeasonal = await deserializeSeasonalConfig(
        variant.seasonalOutfitConfig,
        `${prefix}_var_${varId}`
      );
      out[varId] = {
        id: variant.id,
        name: variant.name,
        appearanceDescription: variant.appearanceDescription,
        expressions: await deserializeExprMap(
          variant.expressions,
          `${prefix}_var_${varId}`
        ),
        defaultExpression: variant.defaultExpression,
        outfits: await deserializeOutfits(variant.outfits, `${prefix}_var_${varId}`),
        defaultOutfitId: variant.defaultOutfitId,
        activeOutfitId: variant.activeOutfitId,
        ...(restoredSeasonal ? { seasonalOutfitConfig: restoredSeasonal } : {}),
        createdAt: variant.createdAt || timestamp,
        updatedAt: variant.updatedAt || timestamp,
      };
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const expressions = await deserializeExprMap(serialized.expressions, 'base');
  const restoredCharSeasonal = await deserializeSeasonalConfig(
    serialized.seasonalOutfitConfig,
    'base'
  );

  let restoredAges: Record<string, AgeAppearanceEntry> | undefined;
  if (serialized.ageAppearances && Object.keys(serialized.ageAppearances).length > 0) {
    restoredAges = {};
    for (const [ageKey, entry] of Object.entries(serialized.ageAppearances)) {
      const restoredEntrySeasonal = await deserializeSeasonalConfig(
        entry.seasonalOutfitConfig,
        `age${ageKey}`
      );
      restoredAges[ageKey] = {
        age: entry.age,
        label: entry.label,
        appearanceDescription: entry.appearanceDescription,
        expressions: await deserializeExprMap(entry.expressions, `age${ageKey}`),
        defaultExpression: entry.defaultExpression,
        outfits: await deserializeOutfits(entry.outfits, `age${ageKey}`),
        defaultOutfitId: entry.defaultOutfitId,
        activeOutfitId: entry.activeOutfitId,
        ...(restoredEntrySeasonal ? { seasonalOutfitConfig: restoredEntrySeasonal } : {}),
        defaultVariantId: entry.defaultVariantId,
        variants: await deserializeVariants(entry.variants, `age${ageKey}`),
        createdAt: entry.createdAt || timestamp,
        updatedAt: entry.updatedAt || timestamp,
      };
    }
  }

  let restoredHistory: AgeAppearanceHistoryEntry[] | undefined;
  if (serialized.appearanceHistory && serialized.appearanceHistory.length > 0) {
    restoredHistory = [];
    for (let i = 0; i < serialized.appearanceHistory.length; i++) {
      const hist = serialized.appearanceHistory[i];
      restoredHistory.push({
        id: hist.id,
        age: hist.age,
        label: hist.label,
        appearanceDescription: hist.appearanceDescription,
        expressionsSnapshot: await deserializeExprMap(
          hist.expressionsSnapshot,
          `hist${i}`
        ),
        defaultExpression: hist.defaultExpression,
        outfitsSnapshot: await deserializeOutfits(hist.outfitsSnapshot, `hist${i}`),
        archivedAt: hist.archivedAt,
        reason: hist.reason,
      });
    }
  }

  const {
    expressions: _e,
    ageAppearances: _a,
    appearanceHistory: _h,
    seasonalOutfitConfig: _s,
    ...charMeta
  } = serialized;

  return {
    ...charMeta,
    id: targetCharId,
    expressions,
    defaultExpression:
      charMeta.defaultExpression || Object.keys(expressions)[0] || '',
    ...(restoredAges ? { ageAppearances: restoredAges } : {}),
    ...(restoredHistory ? { appearanceHistory: restoredHistory } : {}),
    ...(restoredCharSeasonal ? { seasonalOutfitConfig: restoredCharSeasonal } : {}),
    ...(overrideMeta || {}),
    updatedAt: timestamp,
  };
}

/**
 * Sets the default expression slug for either the character's base appearance
 * or a specific age/variant without mutating other ages or deleting blobs.
 */
export async function setCharacterDefaultExpression(
  characterId: string,
  expressionSlug: string,
  options?: { age?: number; variantId?: string },
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const char = await repo.getCharacter(characterId);
  if (!char) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const now = Date.now();

  if (options?.age !== undefined) {
    const ageKey = String(options.age);
    const entry = char.ageAppearances?.[ageKey];
    if (!entry) {
      throw new Error(`Age ${ageKey} appearance was not found for "${char.name}".`);
    }
    const variants = getAppearanceVariantsForAge(entry);
    const targetVarId = options.variantId || entry.defaultVariantId || variants[0]?.id || 'default';
    const targetVariant = entry.variants?.[targetVarId] || variants.find((v) => v.id === targetVarId);

    if (targetVariant && !(targetVariant.expressions || {})[expressionSlug]) {
      throw new Error(`Expression "${expressionSlug}" does not exist in Age ${ageKey} (${targetVariant.name}).`);
    }
    if (!targetVariant && !(entry.expressions || {})[expressionSlug]) {
      throw new Error(`Expression "${expressionSlug}" does not exist in Age ${ageKey}.`);
    }

    const nextVariantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };
    for (const v of variants) {
      if (!nextVariantsMap[v.id]) {
        nextVariantsMap[v.id] = v;
      }
    }
    if (nextVariantsMap[targetVarId]) {
      nextVariantsMap[targetVarId] = {
        ...nextVariantsMap[targetVarId],
        defaultExpression: expressionSlug,
        updatedAt: now,
      };
    }

    const isDefaultVariant = !entry.defaultVariantId || entry.defaultVariantId === targetVarId;
    const nextEntry: AgeAppearanceEntry = {
      ...entry,
      ...(isDefaultVariant ? { defaultExpression: expressionSlug } : {}),
      ...(Object.keys(nextVariantsMap).length > 0 ? { variants: nextVariantsMap } : {}),
      updatedAt: now,
    };

    const isTopLevelMirror = char.currentAppearanceAge === options.age && isDefaultVariant;
    const updated: CharacterAsset = {
      ...char,
      ageAppearances: {
        ...(char.ageAppearances || {}),
        [ageKey]: nextEntry,
      },
      ...(isTopLevelMirror ? { defaultExpression: expressionSlug } : {}),
      updatedAt: now,
    };
    await repo.saveCharacter(updated);
    return updated;
  }

  if (!char.expressions?.[expressionSlug]) {
    throw new Error(`Expression "${expressionSlug}" does not exist on "${char.name}".`);
  }

  const updated: CharacterAsset = {
    ...char,
    defaultExpression: expressionSlug,
    updatedAt: now,
  };
  await repo.saveCharacter(updated);
  return updated;
}

/**
 * Updates the human-readable display label of an expression in-place without changing
 * its canonical slug or blobId so existing scene/story references stay valid.
 */
export async function renameCharacterExpressionLabel(
  characterId: string,
  expressionSlug: string,
  newLabel: string,
  options?: { age?: number; variantId?: string },
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const char = await repo.getCharacter(characterId);
  if (!char) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const cleanLabel = newLabel.trim();
  if (!cleanLabel) {
    throw new Error('Expression label cannot be empty.');
  }
  const now = Date.now();

  if (options?.age !== undefined) {
    const ageKey = String(options.age);
    const entry = char.ageAppearances?.[ageKey];
    if (!entry) {
      throw new Error(`Age ${ageKey} appearance was not found for "${char.name}".`);
    }
    const variants = getAppearanceVariantsForAge(entry);
    const targetVarId = options.variantId || entry.defaultVariantId || variants[0]?.id || 'default';
    const nextVariantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };
    for (const v of variants) {
      if (!nextVariantsMap[v.id]) {
        nextVariantsMap[v.id] = v;
      }
    }

    const targetVar = nextVariantsMap[targetVarId];
    const sourceExpr = targetVar?.expressions?.[expressionSlug] || entry.expressions?.[expressionSlug];
    if (!sourceExpr) {
      throw new Error(`Expression "${expressionSlug}" does not exist in Age ${ageKey}.`);
    }

    const updatedExpr: CharacterExpression = {
      ...sourceExpr,
      label: cleanLabel,
      updatedAt: now,
    };

    if (targetVar) {
      nextVariantsMap[targetVarId] = {
        ...targetVar,
        expressions: {
          ...targetVar.expressions,
          [expressionSlug]: updatedExpr,
        },
        updatedAt: now,
      };
    }

    const isDefaultVariant = !entry.defaultVariantId || entry.defaultVariantId === targetVarId;
    const nextEntry: AgeAppearanceEntry = {
      ...entry,
      ...(isDefaultVariant
        ? {
            expressions: {
              ...entry.expressions,
              [expressionSlug]: updatedExpr,
            },
          }
        : {}),
      ...(Object.keys(nextVariantsMap).length > 0 ? { variants: nextVariantsMap } : {}),
      updatedAt: now,
    };

    const isTopLevelMirror =
      char.currentAppearanceAge === options.age &&
      isDefaultVariant &&
      Boolean(char.expressions?.[expressionSlug]);

    const updated: CharacterAsset = {
      ...char,
      ageAppearances: {
        ...(char.ageAppearances || {}),
        [ageKey]: nextEntry,
      },
      ...(isTopLevelMirror
        ? {
            expressions: {
              ...char.expressions,
              [expressionSlug]: updatedExpr,
            },
          }
        : {}),
      updatedAt: now,
    };
    await repo.saveCharacter(updated);
    return updated;
  }

  const existingExpr = char.expressions?.[expressionSlug];
  if (!existingExpr) {
    throw new Error(`Expression "${expressionSlug}" does not exist on "${char.name}".`);
  }
  const updated: CharacterAsset = {
    ...char,
    expressions: {
      ...char.expressions,
      [expressionSlug]: {
        ...existingExpr,
        label: cleanLabel,
        updatedAt: now,
      },
    },
    updatedAt: now,
  };
  await repo.saveCharacter(updated);
  return updated;
}

/**
 * Sets or clears the designated default outfit for a character's age/variant appearance.
 * Pass `outfitId: null` or `undefined` to restore the base appearance expressions as default.
 * Never mutates other ages or wipes existing outfits.
 */
export async function setDefaultOutfitForCharacterAppearance(
  characterId: string,
  options: {
    age?: number;
    variantId?: string;
    outfitId?: string | null;
  },
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const char = await repo.getCharacter(characterId);
  if (!char) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const now = Date.now();
  const targetAge =
    options.age !== undefined
      ? Math.max(0, Math.floor(options.age))
      : char.currentAppearanceAge ?? char.currentAge;
  if (targetAge === undefined) {
    throw new Error(`No age appearance available to configure default outfit for "${char.name}".`);
  }
  const ageKey = String(targetAge);
  const entry = char.ageAppearances?.[ageKey];
  if (!entry) {
    throw new Error(`Age ${ageKey} appearance was not found for "${char.name}".`);
  }

  const variants = getAppearanceVariantsForAge(entry);
  const targetVarId = options.variantId || entry.defaultVariantId || variants[0]?.id || 'default';
  const nextVariantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };
  for (const v of variants) {
    if (!nextVariantsMap[v.id]) {
      nextVariantsMap[v.id] = v;
    }
  }

  const targetVar = nextVariantsMap[targetVarId];
  const outfitsSource = targetVar?.outfits || entry.outfits || {};
  const nextDefaultOutfitId = options.outfitId ? options.outfitId : undefined;

  if (nextDefaultOutfitId && !outfitsSource[nextDefaultOutfitId]) {
    throw new Error(`Outfit "${nextDefaultOutfitId}" was not found for Age ${ageKey}.`);
  }

  const updatedOutfits: Record<string, AgeOutfitAsset> = {};
  for (const [oid, outfit] of Object.entries(outfitsSource)) {
    updatedOutfits[oid] = {
      ...outfit,
      isDefault: Boolean(nextDefaultOutfitId && oid === nextDefaultOutfitId),
      updatedAt: now,
    };
  }

  if (targetVar) {
    nextVariantsMap[targetVarId] = {
      ...targetVar,
      outfits: Object.keys(updatedOutfits).length > 0 ? updatedOutfits : undefined,
      defaultOutfitId: nextDefaultOutfitId,
      updatedAt: now,
    };
  }

  const isDefaultVariant = !entry.defaultVariantId || entry.defaultVariantId === targetVarId;
  const nextEntry: AgeAppearanceEntry = {
    ...entry,
    ...(isDefaultVariant
      ? {
          outfits: Object.keys(updatedOutfits).length > 0 ? updatedOutfits : undefined,
          defaultOutfitId: nextDefaultOutfitId,
        }
      : {}),
    ...(Object.keys(nextVariantsMap).length > 0 ? { variants: nextVariantsMap } : {}),
    updatedAt: now,
  };

  const updated: CharacterAsset = {
    ...char,
    ageAppearances: {
      ...(char.ageAppearances || {}),
      [ageKey]: nextEntry,
    },
    updatedAt: now,
  };

  await repo.saveCharacter(updated);
  return updated;
}

/**
 * Updates metadata (name, description, category, contextTags, optional default status) for an outfit.
 */
export async function updateCharacterOutfitMetadata(
  characterId: string,
  options: {
    age: number;
    variantId?: string;
    outfitId: string;
    name?: string;
    description?: string;
    category?: OutfitCategory;
    contextTags?: string[];
    seasons?: StorySeason[];
    isDefault?: boolean;
  },
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const char = await repo.getCharacter(characterId);
  if (!char) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const now = Date.now();
  const ageKey = String(Math.max(0, Math.floor(options.age)));
  const entry = char.ageAppearances?.[ageKey];
  if (!entry) {
    throw new Error(`Age ${ageKey} appearance was not found for "${char.name}".`);
  }

  const variants = getAppearanceVariantsForAge(entry);
  const targetVarId = options.variantId || entry.defaultVariantId || variants[0]?.id || 'default';
  const nextVariantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };
  for (const v of variants) {
    if (!nextVariantsMap[v.id]) {
      nextVariantsMap[v.id] = v;
    }
  }

  const targetVar = nextVariantsMap[targetVarId];
  const outfitsSource = targetVar?.outfits || entry.outfits || {};
  const targetOutfit = outfitsSource[options.outfitId];
  if (!targetOutfit) {
    throw new Error(`Outfit "${options.outfitId}" was not found for Age ${ageKey}.`);
  }

  const updatedOutfits: Record<string, AgeOutfitAsset> = { ...outfitsSource };
  updatedOutfits[options.outfitId] = {
    ...targetOutfit,
    name: options.name !== undefined ? options.name.trim() || targetOutfit.name : targetOutfit.name,
    description: options.description !== undefined ? options.description : targetOutfit.description,
    category: options.category !== undefined ? options.category : targetOutfit.category,
    contextTags: options.contextTags !== undefined ? options.contextTags : targetOutfit.contextTags,
    seasons:
      options.seasons !== undefined
        ? options.seasons.length > 0
          ? options.seasons
          : undefined
        : targetOutfit.seasons,
    isDefault: options.isDefault !== undefined ? options.isDefault : targetOutfit.isDefault,
    updatedAt: now,
  };

  let nextDefaultOutfitId = targetVar?.defaultOutfitId ?? entry.defaultOutfitId;
  if (options.isDefault === true) {
    nextDefaultOutfitId = options.outfitId;
    for (const [oid, o] of Object.entries(updatedOutfits)) {
      updatedOutfits[oid] = { ...o, isDefault: oid === options.outfitId };
    }
  } else if (options.isDefault === false && nextDefaultOutfitId === options.outfitId) {
    nextDefaultOutfitId = undefined;
  }

  if (targetVar) {
    nextVariantsMap[targetVarId] = {
      ...targetVar,
      outfits: updatedOutfits,
      defaultOutfitId: nextDefaultOutfitId,
      updatedAt: now,
    };
  }

  const isDefaultVariant = !entry.defaultVariantId || entry.defaultVariantId === targetVarId;
  const nextEntry: AgeAppearanceEntry = {
    ...entry,
    ...(isDefaultVariant
      ? {
          outfits: updatedOutfits,
          defaultOutfitId: nextDefaultOutfitId,
        }
      : {}),
    ...(Object.keys(nextVariantsMap).length > 0 ? { variants: nextVariantsMap } : {}),
    updatedAt: now,
  };

  const updated: CharacterAsset = {
    ...char,
    ageAppearances: {
      ...(char.ageAppearances || {}),
      [ageKey]: nextEntry,
    },
    updatedAt: now,
  };

  await repo.saveCharacter(updated);
  return updated;
}

/**
 * Deletes an outfit from a specific age/variant appearance and cleans up any unreferenced blobs.
 */
export async function deleteCharacterOutfit(
  characterId: string,
  options: {
    age: number;
    variantId?: string;
    outfitId: string;
  },
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const char = await repo.getCharacter(characterId);
  if (!char) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const now = Date.now();
  const ageKey = String(Math.max(0, Math.floor(options.age)));
  const entry = char.ageAppearances?.[ageKey];
  if (!entry) return char;

  const variants = getAppearanceVariantsForAge(entry);
  const targetVarId = options.variantId || entry.defaultVariantId || variants[0]?.id || 'default';
  const nextVariantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };
  for (const v of variants) {
    if (!nextVariantsMap[v.id]) {
      nextVariantsMap[v.id] = v;
    }
  }

  const targetVar = nextVariantsMap[targetVarId];
  const outfitsSource = { ...(targetVar?.outfits || entry.outfits || {}) };
  const removedOutfit = outfitsSource[options.outfitId];
  if (!removedOutfit) return char;

  delete outfitsSource[options.outfitId];
  const nextDefaultOutfitId =
    (targetVar?.defaultOutfitId ?? entry.defaultOutfitId) === options.outfitId
      ? undefined
      : targetVar?.defaultOutfitId ?? entry.defaultOutfitId;

  const stripOutfitFromSeasonalConfig = (
    cfg?: CharacterSeasonalOutfitConfig
  ): CharacterSeasonalOutfitConfig | undefined => {
    if (!cfg?.seasonOutfitIds) return cfg;
    const nextMap: Partial<Record<StorySeason, string>> = {};
    for (const [s, oid] of Object.entries(cfg.seasonOutfitIds) as [StorySeason, string][]) {
      if (oid && oid !== options.outfitId) {
        nextMap[s] = oid;
      }
    }
    return {
      ...cfg,
      seasonOutfitIds: Object.keys(nextMap).length > 0 ? nextMap : undefined,
    };
  };

  if (targetVar) {
    nextVariantsMap[targetVarId] = {
      ...targetVar,
      outfits: Object.keys(outfitsSource).length > 0 ? outfitsSource : undefined,
      defaultOutfitId: nextDefaultOutfitId,
      activeOutfitId:
        targetVar.activeOutfitId === options.outfitId ? undefined : targetVar.activeOutfitId,
      seasonalOutfitConfig: stripOutfitFromSeasonalConfig(targetVar.seasonalOutfitConfig),
      updatedAt: now,
    };
  }

  const isDefaultVariant = !entry.defaultVariantId || entry.defaultVariantId === targetVarId;
  const nextEntry: AgeAppearanceEntry = {
    ...entry,
    ...(isDefaultVariant
      ? {
          outfits: Object.keys(outfitsSource).length > 0 ? outfitsSource : undefined,
          defaultOutfitId: nextDefaultOutfitId,
          activeOutfitId:
            entry.activeOutfitId === options.outfitId ? undefined : entry.activeOutfitId,
          seasonalOutfitConfig: stripOutfitFromSeasonalConfig(entry.seasonalOutfitConfig),
        }
      : {}),
    ...(Object.keys(nextVariantsMap).length > 0 ? { variants: nextVariantsMap } : {}),
    updatedAt: now,
  };

  const updatedChar: CharacterAsset = {
    ...char,
    ageAppearances: {
      ...(char.ageAppearances || {}),
      [ageKey]: nextEntry,
    },
    updatedAt: now,
  };

  for (const expr of Object.values(removedOutfit.expressions || {})) {
    if (expr?.blobId && !isBlobReferencedByCharacter(updatedChar, expr.blobId)) {
      await repo.deleteBlob(expr.blobId);
    }
  }

  await repo.saveCharacter(updatedChar);
  return updatedChar;
}

/**
 * Updates per-character (or per-age/variant) seasonal outfit assignments and optional
 * winter outdoor outerwear layers (jacket and/or scarf) cleanly without touching
 * default outfits or existing sprites.
 */
export async function updateCharacterSeasonalOutfitConfig(
  characterId: string,
  options: {
    age?: number;
    variantId?: string;
    /** Map of season -> outfitId (pass null/'' to clear and fall back to default outfit) */
    seasonOutfitUpdates?: Partial<Record<StorySeason, string | null>>;
    /** Upload a new winter jacket/coat overlay blob, or pass null to remove */
    winterJacketBlob?: Blob | null;
    winterJacketLabel?: string;
    /** Upload a new winter scarf overlay blob, or pass null to remove */
    winterScarfBlob?: Blob | null;
    winterScarfLabel?: string;
  },
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset> {
  const char = await repo.getCharacter(characterId);
  if (!char) {
    throw new Error(`Character "${characterId}" was not found.`);
  }
  const now = Date.now();
  const removedBlobIds: string[] = [];

  const applyConfigUpdate = async (
    prevCfg: CharacterSeasonalOutfitConfig | undefined,
    scopePrefix: string
  ): Promise<CharacterSeasonalOutfitConfig | undefined> => {
    const nextSeasonIds: Partial<Record<StorySeason, string>> = {
      ...(prevCfg?.seasonOutfitIds || {}),
    };
    if (options.seasonOutfitUpdates) {
      for (const [s, oid] of Object.entries(options.seasonOutfitUpdates) as [
        StorySeason,
        string | null | undefined,
      ][]) {
        if (oid === null || oid === '') {
          delete nextSeasonIds[s];
        } else if (typeof oid === 'string') {
          nextSeasonIds[s] = oid;
        }
      }
    }

    let nextJacket = prevCfg?.winterOuterwear?.jacket;
    if (options.winterJacketBlob === null) {
      if (nextJacket?.blobId) removedBlobIds.push(nextJacket.blobId);
      nextJacket = undefined;
    } else if (options.winterJacketBlob instanceof Blob) {
      if (nextJacket?.blobId) removedBlobIds.push(nextJacket.blobId);
      const blobId = `char_${characterId}_${scopePrefix}_winter_jacket_${now}_${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      await repo.saveBlob(blobId, options.winterJacketBlob);
      nextJacket = {
        blobId,
        label: options.winterJacketLabel || 'Winter Jacket',
        mimeType: options.winterJacketBlob.type || 'image/png',
        updatedAt: now,
      };
    }

    let nextScarf = prevCfg?.winterOuterwear?.scarf;
    if (options.winterScarfBlob === null) {
      if (nextScarf?.blobId) removedBlobIds.push(nextScarf.blobId);
      nextScarf = undefined;
    } else if (options.winterScarfBlob instanceof Blob) {
      if (nextScarf?.blobId) removedBlobIds.push(nextScarf.blobId);
      const blobId = `char_${characterId}_${scopePrefix}_winter_scarf_${now}_${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      await repo.saveBlob(blobId, options.winterScarfBlob);
      nextScarf = {
        blobId,
        label: options.winterScarfLabel || 'Winter Scarf',
        mimeType: options.winterScarfBlob.type || 'image/png',
        updatedAt: now,
      };
    }

    const winterOuterwear =
      nextJacket || nextScarf
        ? {
            ...(nextJacket ? { jacket: nextJacket } : {}),
            ...(nextScarf ? { scarf: nextScarf } : {}),
          }
        : undefined;

    const cleanSeasonIds =
      Object.keys(nextSeasonIds).length > 0 ? nextSeasonIds : undefined;

    if (!cleanSeasonIds && !winterOuterwear) return undefined;
    return {
      ...(cleanSeasonIds ? { seasonOutfitIds: cleanSeasonIds } : {}),
      ...(winterOuterwear ? { winterOuterwear } : {}),
    };
  };

  let updatedChar: CharacterAsset;

  if (typeof options.age === 'number') {
    const ageKey = String(Math.max(0, Math.floor(options.age)));
    const entry = char.ageAppearances?.[ageKey];
    if (!entry) {
      throw new Error(`Age ${ageKey} appearance was not found for "${char.name}".`);
    }

    const variants = getAppearanceVariantsForAge(entry);
    const targetVarId = options.variantId || entry.defaultVariantId || variants[0]?.id || 'default';
    const nextVariantsMap: Record<string, AgeAppearanceVariant> = { ...(entry.variants || {}) };
    for (const v of variants) {
      if (!nextVariantsMap[v.id]) {
        nextVariantsMap[v.id] = v;
      }
    }

    const targetVar = nextVariantsMap[targetVarId];
    const prevCfg = targetVar?.seasonalOutfitConfig ?? entry.seasonalOutfitConfig;
    const nextCfg = await applyConfigUpdate(prevCfg, `age${ageKey}_${targetVarId}`);

    const clearedSeasons = Object.entries(options.seasonOutfitUpdates || {})
      .filter(([, oid]) => oid === null || oid === '')
      .map(([s]) => s as StorySeason);

    const syncOutfitsForClearedSeasons = (
      outfitsMap: Record<string, AgeOutfitAsset> | undefined
    ): Record<string, AgeOutfitAsset> | undefined => {
      if (!outfitsMap || clearedSeasons.length === 0) return outfitsMap;
      const nextOutfits: Record<string, AgeOutfitAsset> = {};
      for (const [oid, outfit] of Object.entries(outfitsMap)) {
        if (outfit.seasons && outfit.seasons.some((s) => clearedSeasons.includes(s))) {
          const remaining = outfit.seasons.filter((s) => !clearedSeasons.includes(s));
          nextOutfits[oid] = {
            ...outfit,
            seasons: remaining.length > 0 ? remaining : undefined,
            updatedAt: now,
          };
        } else {
          nextOutfits[oid] = outfit;
        }
      }
      return nextOutfits;
    };

    const syncedVarOutfits = syncOutfitsForClearedSeasons(targetVar?.outfits);
    const syncedEntryOutfits = syncOutfitsForClearedSeasons(entry.outfits);

    if (targetVar) {
      nextVariantsMap[targetVarId] = {
        ...targetVar,
        outfits: syncedVarOutfits,
        seasonalOutfitConfig: nextCfg,
        updatedAt: now,
      };
    }

    const isDefaultVariant = !entry.defaultVariantId || entry.defaultVariantId === targetVarId;
    const nextEntry: AgeAppearanceEntry = {
      ...entry,
      ...(isDefaultVariant
        ? {
            outfits: syncedVarOutfits ?? syncedEntryOutfits,
            seasonalOutfitConfig: nextCfg,
          }
        : {}),
      ...(Object.keys(nextVariantsMap).length > 0 ? { variants: nextVariantsMap } : {}),
      updatedAt: now,
    };

    updatedChar = {
      ...char,
      ageAppearances: {
        ...(char.ageAppearances || {}),
        [ageKey]: nextEntry,
      },
      updatedAt: now,
    };
  } else {
    const nextCfg = await applyConfigUpdate(char.seasonalOutfitConfig, 'base');
    updatedChar = {
      ...char,
      seasonalOutfitConfig: nextCfg,
      updatedAt: now,
    };
  }

  for (const oldBlobId of removedBlobIds) {
    if (oldBlobId && !isBlobReferencedByCharacter(updatedChar, oldBlobId)) {
      await repo.deleteBlob(oldBlobId);
    }
  }

  await repo.saveCharacter(updatedChar);
  return updatedChar;
}



