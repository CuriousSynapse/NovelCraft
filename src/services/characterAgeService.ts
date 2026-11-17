import {
  AgeAppearanceEntry,
  AgeAppearanceHistoryEntry,
  AgeOutfitAsset,
  AgePendingResolutionStatus,
  AgeProgressionPolicy,
  BookRecord,
  CharacterAsset,
  CharacterExpression,
  SerializedAgeAppearanceEntry,
  SerializedAgeAppearanceHistoryEntry,
  SerializedAgeOutfitAsset,
  SerializedCharacterExport,
  SerializedCharacterExpression,
  StoryTimelineConfig,
  StoryTimelineEvent,
} from '../types/vn';
import type { IAssetRepository } from './storage/assetRepository';
import { assetRepository } from './storage/assetRepository';

export interface ResolvedCharacterSprite {
  status: 'resolved' | 'silhouette';
  imageBlobId: string | null;
  expressionUsed: string | null;
  outfitUsed?: string;
  displayAppearanceAge: number | null;
  targetCurrentAge: number | null;
  availableExpressionsForActiveAge: string[];
  availableOutfitsForActiveAge: AgeOutfitAsset[];
  reason?:
    | 'no_character'
    | 'no_base_sprites'
    | 'no_sprite_for_age'
    | 'pending_initialization'
    | 'ask_user'
    | 'decide_later';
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

/**
 * Returns true when an AgeAppearanceEntry has at least one usable expression or outfit sprite.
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
  return false;
}

/**
 * Checks whether a blobId is still referenced anywhere inside a CharacterAsset
 * (top-level expressions, any ageAppearances entry/outfit, or any appearanceHistory snapshot).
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

  for (const [ageKey, entry] of Object.entries(char.ageAppearances || {})) {
    if (options?.ignoreAge !== undefined && String(options.ignoreAge) === ageKey) {
      continue;
    }
    for (const expr of Object.values(entry.expressions || {})) {
      if (expr?.blobId === blobId) return true;
    }
    for (const outfit of Object.values(entry.outfits || {})) {
      for (const expr of Object.values(outfit.expressions || {})) {
        if (expr?.blobId === blobId) return true;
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
  targetCurrentAge: number | null = null
): ResolvedCharacterSprite | null {
  const outfitsList = Object.values(entry.outfits || {});
  const targetOutfitId = requestedOutfitId || entry.activeOutfitId;
  const activeOutfit = targetOutfitId ? entry.outfits?.[targetOutfitId] : undefined;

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
        targetCurrentAge,
        availableExpressionsForActiveAge: Object.keys(activeOutfit.expressions),
        availableOutfitsForActiveAge: outfitsList,
      };
    }
  }

  const pickedBase = pickExpressionFromMap(
    entry.expressions,
    entry.defaultExpression,
    requestedExpression
  );
  if (pickedBase.expr?.blobId) {
    return {
      status: 'resolved',
      imageBlobId: pickedBase.expr.blobId,
      expressionUsed: pickedBase.slug,
      displayAppearanceAge: entry.age,
      targetCurrentAge,
      availableExpressionsForActiveAge: Object.keys(entry.expressions),
      availableOutfitsForActiveAge: outfitsList,
    };
  }

  // Fallback to first populated outfit within the SAME age entry if base expressions map is empty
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
        targetCurrentAge,
        availableExpressionsForActiveAge: Object.keys(outfit.expressions),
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
  maxAge?: number
): AgeAppearanceEntry | null {
  if (!char.ageAppearances) return null;

  if (
    char.currentAppearanceAge !== undefined &&
    char.currentAppearanceAge !== null &&
    hasEntrySprites(char.ageAppearances[String(char.currentAppearanceAge)])
  ) {
    return char.ageAppearances[String(char.currentAppearanceAge)];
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
 * Deterministic sprite resolver used by StageRenderer, SceneEditor, CharacterLibrary preview, and tests.
 * Rules enforced:
 *  - Unaged character (currentAge unspecified & legacy age empty/non-numeric): renders base expressions cleanly.
 *  - Aged character: checks ageAppearances[currentAge].
 *    - If present with sprites: renders ONLY from that age (expression fallback stays strictly within that age).
 *    - If missing for currentAge:
 *      - 'keep_previous' decision/policy -> renders from currentAppearanceAge / previous age entry (never fails).
 *      - 'require_new' (default) / 'ask' / 'decide_later' -> returns status: 'silhouette'.
 *  - Never substitutes another character's sprite or another age's expression/outfit.
 */
export function resolveCharacterSpriteForStage(
  char: CharacterAsset | null | undefined,
  requestedExpression?: string,
  requestedOutfitId?: string
): ResolvedCharacterSprite {
  if (!char) {
    return {
      status: 'silhouette',
      imageBlobId: null,
      expressionUsed: null,
      displayAppearanceAge: null,
      targetCurrentAge: null,
      availableExpressionsForActiveAge: [],
      availableOutfitsForActiveAge: [],
      reason: 'no_character',
    };
  }

  const targetAge =
    typeof char.currentAge === 'number' ? char.currentAge : parseNumericAge(char.age) ?? null;

  // Case 1: Character without a known numeric age -> seamless backward-compatible rendering
  if (targetAge === null) {
    if (
      char.currentAppearanceAge !== undefined &&
      char.currentAppearanceAge !== null &&
      char.ageAppearances?.[String(char.currentAppearanceAge)]
    ) {
      const fromEntry = resolveFromAgeEntry(
        char.ageAppearances[String(char.currentAppearanceAge)],
        requestedExpression,
        requestedOutfitId,
        null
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
        displayAppearanceAge: char.currentAppearanceAge ?? null,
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
      targetCurrentAge: null,
      availableExpressionsForActiveAge: [],
      availableOutfitsForActiveAge: [],
      reason: 'no_base_sprites',
    };
  }

  // Case 2: Character WITH a known numeric currentAge
  const ageEntry = char.ageAppearances?.[String(targetAge)];
  if (hasEntrySprites(ageEntry)) {
    const resolved = resolveFromAgeEntry(ageEntry!, requestedExpression, requestedOutfitId, targetAge);
    if (resolved) return resolved;
  }

  // Backward compatibility ONLY when a legacy character has base expressions, no ageAppearances map yet,
  // and has not entered a pending/aged-up state (no sprite duplication needed).
  const hasAnyAgeEntries = getSortedAppearanceAges(char).length > 0;
  const isUnmigratedLegacyBase =
    !hasAnyAgeEntries &&
    Object.keys(char.expressions || {}).length > 0 &&
    char.pendingAppearanceAge !== targetAge &&
    char.pendingAppearanceStatus !== 'needs_initialization' &&
    char.pendingAppearanceStatus !== 'ask_user' &&
    char.pendingAppearanceStatus !== 'decide_later' &&
    (char.currentAppearanceAge === undefined ||
      char.currentAppearanceAge === null ||
      char.currentAppearanceAge === targetAge);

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
        targetCurrentAge: targetAge,
        availableExpressionsForActiveAge: Object.keys(char.expressions || {}),
        availableOutfitsForActiveAge: [],
      };
    }
  }

  // No sprite initialized specifically for targetAge -> evaluate policy / resolution decision
  const policy: AgeProgressionPolicy = char.ageProgressionPolicy || 'require_new';
  const pendingStatus = char.pendingAppearanceStatus;
  const shouldKeepPrevious =
    pendingStatus === 'keep_previous' ||
    (policy === 'keep_previous' &&
      pendingStatus !== 'decide_later' &&
      pendingStatus !== 'needs_initialization' &&
      pendingStatus !== 'ask_user');

  if (shouldKeepPrevious) {
    const prevEntry = findPreviousAppearanceEntry(char, targetAge);
    if (prevEntry) {
      const resolvedPrev = resolveFromAgeEntry(
        prevEntry,
        requestedExpression,
        requestedOutfitId,
        targetAge
      );
      if (resolvedPrev) return resolvedPrev;
    }

    // Legacy base fallback if user chose keep_previous on a legacy-seeded character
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
        displayAppearanceAge: char.currentAppearanceAge ?? null,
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
    displayAppearanceAge: char.currentAppearanceAge ?? null,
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
  const nextEntry: AgeAppearanceEntry = {
    age,
    label: `Age ${age}`,
    appearanceDescription: char.appearance,
    expressions: { ...char.expressions },
    defaultExpression: char.defaultExpression || Object.keys(char.expressions)[0] || 'neutral',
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
  reason: AgeAppearanceHistoryEntry['reason']
): AgeAppearanceHistoryEntry | null {
  const sourceAge =
    char.currentAppearanceAge ??
    char.currentAge ??
    parseNumericAge(char.age) ??
    null;

  const entry =
    sourceAge !== null ? char.ageAppearances?.[String(sourceAge)] : undefined;

  const exprs = hasEntrySprites(entry)
    ? { ...entry!.expressions }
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
 * Transitions a character to a new chronological age without deleting old sprites.
 * Stores currentAge separately from currentAppearanceAge when no sprite exists for newAge.
 */
export function advanceCharacterAge(
  char: CharacterAsset,
  newAgeRaw: number,
  options?: { policyOverride?: AgeProgressionPolicy }
): CharacterAsset {
  const newAge = Math.max(0, Math.floor(newAgeRaw));
  const previousCurrentAge =
    typeof char.currentAge === 'number' ? char.currentAge : parseNumericAge(char.age);

  // If transitioning from a legacy age with base sprites not yet indexed under previousCurrentAge,
  // link them cleanly first (zero blob duplication) so previous appearance stays intact!
  let working = char;
  if (
    previousCurrentAge !== undefined &&
    previousCurrentAge !== newAge &&
    getSortedAppearanceAges(working).length === 0 &&
    Object.keys(working.expressions || {}).length > 0
  ) {
    working = ensureBaseSpritesLinkedToAge(working, previousCurrentAge);
  }

  // No-op if age didn't actually change and status is already consistent
  if (previousCurrentAge === newAge && working.currentAge === newAge) {
    return working;
  }

  const now = Date.now();
  const policy: AgeProgressionPolicy =
    options?.policyOverride || working.ageProgressionPolicy || 'require_new';

  // Archive the previous active appearance in history (never removes blobs or old ageAppearances!)
  const snapshot = buildHistorySnapshot(working, 'aged_up');
  const nextHistory = appendHistorySafely(working.appearanceHistory, snapshot);

  const targetEntry = working.ageAppearances?.[String(newAge)];
  const hasNewAgeSprite = hasEntrySprites(targetEntry);

  if (hasNewAgeSprite && targetEntry) {
    return {
      ...working,
      currentAge: newAge,
      age: String(newAge),
      currentAppearanceAge: newAge,
      pendingAppearanceAge: undefined,
      pendingAppearanceStatus: 'none',
      ageProgressionPolicy: working.ageProgressionPolicy || policy,
      appearanceHistory: nextHistory,
      expressions: { ...targetEntry.expressions },
      defaultExpression: targetEntry.defaultExpression,
      updatedAt: now,
    };
  }

  // No sprite yet for newAge: keep currentAppearanceAge separate from currentAge!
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
 * Checks whether a character should surface an age appearance notification in Story Play or Character Studio.
 */
export function hasPendingAgeAppearanceNotification(char: CharacterAsset): boolean {
  const targetAge =
    typeof char.currentAge === 'number' ? char.currentAge : parseNumericAge(char.age);
  if (targetAge === undefined) return false;
  if (hasEntrySprites(char.ageAppearances?.[String(targetAge)])) return false;
  if (char.pendingAppearanceStatus === 'keep_previous') return false;
  if (char.pendingAppearanceStatus === 'decide_later') return false;
  if (
    char.pendingAppearanceStatus === 'needs_initialization' ||
    char.pendingAppearanceStatus === 'ask_user'
  ) {
    return true;
  }
  const policy = char.ageProgressionPolicy || 'require_new';
  if (
    policy !== 'keep_previous' &&
    char.currentAppearanceAge !== undefined &&
    char.currentAppearanceAge !== null &&
    char.currentAppearanceAge !== targetAge
  ) {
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
  if (['draco', 'harry', 'ron', 'ronald', 'neville', 'severus', 'albus', 'lucius', 'sirius', 'remus', 'james', 'cedric', 'tom'].includes(firstName)) {
    return 'His';
  }
  if (['hermione', 'ginny', 'luna', 'cho', 'minerva', 'bellatrix', 'lily', 'molly', 'fleur'].includes(firstName)) {
    return 'Her';
  }
  return 'Their';
}

/**
 * Formats the exact non-disruptive age notification message for Story Play.
 * Example: "Draco Malfoy has aged to 12. His new appearance has not been initialized."
 */
export function formatAgeAppearanceNotification(char: CharacterAsset): string {
  const age = char.pendingAppearanceAge ?? char.currentAge ?? '?';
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
    expressionSlug: string;
    expressionLabel: string;
    blob: Blob;
  }[];
  activeOutfitId?: string;
  makeActive?: boolean;
}

/**
 * Registers or updates sprites/outfits for a specific character age, saving blobs cleanly,
 * archiving overwritten appearances if needed, and updating active appearance pointers.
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

  // If character had legacy base sprites and a prior age with no ageAppearances entry yet,
  // link prior base sprites to that prior age so nothing is lost when adding a new age!
  const priorAge =
    typeof working.currentAge === 'number' ? working.currentAge : parseNumericAge(working.age);
  if (
    priorAge !== undefined &&
    priorAge !== targetAge &&
    getSortedAppearanceAges(working).length === 0 &&
    Object.keys(working.expressions || {}).length > 0
  ) {
    working = ensureBaseSpritesLinkedToAge(working, priorAge);
  }

  const existingEntry = working.ageAppearances?.[ageKey];
  const mergedExpressions: Record<string, CharacterExpression> = {
    ...(existingEntry?.expressions || {}),
    ...(params.expressions || {}),
    ...(params.reusedExpressions || {}),
  };

  if (params.newSpriteUploads?.length) {
    for (const upload of params.newSpriteUploads) {
      const cleanSlug = upload.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'neutral';
      const blobId = `char_${characterId}_age${ageKey}_${cleanSlug}_${now}_${Math.random().toString(36).slice(2, 6)}`;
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

  const mergedOutfits: Record<string, AgeOutfitAsset> = {
    ...(existingEntry?.outfits || {}),
    ...(params.outfits || {}),
  };

  if (params.newOutfitUploads?.length) {
    for (const ou of params.newOutfitUploads) {
      const cleanOutfitId = ou.outfitId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'outfit';
      const cleanExprSlug = ou.expressionSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'neutral';
      const blobId = `char_${characterId}_age${ageKey}_outfit_${cleanOutfitId}_${cleanExprSlug}_${now}_${Math.random().toString(36).slice(2, 6)}`;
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

      mergedOutfits[cleanOutfitId] = {
        id: cleanOutfitId,
        name: ou.outfitName || prevOutfit?.name || cleanOutfitId,
        description: ou.outfitDescription ?? prevOutfit?.description,
        expressions: outfitExprs,
        defaultExpression:
          prevOutfit?.defaultExpression || (outfitExprs.neutral ? 'neutral' : cleanExprSlug),
        updatedAt: now,
      };
    }
  }

  const exprKeys = Object.keys(mergedExpressions);
  const resolvedDefaultExpr =
    params.defaultExpression && mergedExpressions[params.defaultExpression]
      ? params.defaultExpression
      : existingEntry?.defaultExpression && mergedExpressions[existingEntry.defaultExpression]
      ? existingEntry.defaultExpression
      : mergedExpressions.neutral
      ? 'neutral'
      : exprKeys[0] || 'neutral';

  const nextEntry: AgeAppearanceEntry = {
    age: targetAge,
    label: params.label ?? existingEntry?.label ?? `Age ${targetAge}`,
    appearanceDescription:
      params.appearanceDescription !== undefined
        ? params.appearanceDescription
        : existingEntry?.appearanceDescription,
    expressions: mergedExpressions,
    defaultExpression: resolvedDefaultExpr,
    outfits: Object.keys(mergedOutfits).length > 0 ? mergedOutfits : undefined,
    activeOutfitId: params.activeOutfitId ?? existingEntry?.activeOutfitId,
    createdAt: existingEntry?.createdAt || now,
    updatedAt: now,
  };

  // Archive old appearance in history if current appearance is changing to a different age
  let nextHistory = working.appearanceHistory ? [...working.appearanceHistory] : [];
  if (
    working.currentAppearanceAge !== undefined &&
    working.currentAppearanceAge !== null &&
    working.currentAppearanceAge !== targetAge
  ) {
    const snap = buildHistorySnapshot(working, 'aged_up');
    nextHistory = appendHistorySafely(nextHistory, snap);
  } else if (existingEntry && hasEntrySprites(existingEntry)) {
    // Archive replaced entry if sprites actually changed
    const snap = buildHistorySnapshot(working, 'replaced');
    nextHistory = appendHistorySafely(nextHistory, snap);
  }

  const shouldActivate =
    params.makeActive === true ||
    working.currentAge === undefined ||
    working.currentAge === null ||
    working.currentAge === targetAge ||
    working.pendingAppearanceAge === targetAge;

  const nextCurrentAge = working.currentAge ?? targetAge;
  const nextAppearanceAge = shouldActivate
    ? targetAge
    : working.currentAppearanceAge ?? targetAge;
  const isResolvedForCurrentAge =
    shouldActivate && nextCurrentAge === nextAppearanceAge;

  const activeEntryForTopLevel =
    nextAppearanceAge === targetAge
      ? nextEntry
      : working.ageAppearances?.[String(nextAppearanceAge)];

  const updatedChar: CharacterAsset = {
    ...working,
    currentAge: nextCurrentAge,
    age: String(nextCurrentAge),
    currentAppearanceAge: nextAppearanceAge,
    pendingAppearanceAge: isResolvedForCurrentAge
      ? undefined
      : nextCurrentAge !== nextAppearanceAge
      ? nextCurrentAge
      : working.pendingAppearanceAge,
    pendingAppearanceStatus: isResolvedForCurrentAge
      ? 'none'
      : shouldActivate && nextCurrentAge !== nextAppearanceAge
      ? 'keep_previous'
      : working.pendingAppearanceStatus,
    ageAppearances: {
      ...(working.ageAppearances || {}),
      [ageKey]: nextEntry,
    },
    appearanceHistory: nextHistory,
    expressions: activeEntryForTopLevel?.expressions
      ? { ...activeEntryForTopLevel.expressions }
      : working.expressions,
    defaultExpression: activeEntryForTopLevel?.defaultExpression || working.defaultExpression,
    appearance:
      shouldActivate && nextEntry.appearanceDescription
        ? nextEntry.appearanceDescription
        : working.appearance,
    initializationStatus: hasEntrySprites(nextEntry)
      ? 'initialized'
      : working.initializationStatus,
    updatedAt: now,
  };

  await repo.saveCharacter(updatedChar);
  return updatedChar;
}

/**
 * Deletes an expression from a specific age entry without disturbing other ages or shared blobs.
 */
export async function deleteCharacterAgeExpression(
  characterId: string,
  age: number,
  expressionSlug: string,
  repo: IAssetRepository = assetRepository
): Promise<CharacterAsset | null> {
  const char = await repo.getCharacter(characterId);
  if (!char || !char.ageAppearances?.[String(age)]) return char;

  const ageKey = String(age);
  const entry = char.ageAppearances[ageKey];
  const targetExpr = entry.expressions[expressionSlug];
  if (!targetExpr) return char;

  const nextExpressions = { ...entry.expressions };
  delete nextExpressions[expressionSlug];

  const remainingKeys = Object.keys(nextExpressions);
  const nextDefault =
    entry.defaultExpression === expressionSlug
      ? remainingKeys[0] || 'neutral'
      : entry.defaultExpression;

  const nextEntry: AgeAppearanceEntry = {
    ...entry,
    expressions: nextExpressions,
    defaultExpression: nextDefault,
    updatedAt: Date.now(),
  };

  const nextAppearances = {
    ...char.ageAppearances,
    [ageKey]: nextEntry,
  };

  const isCurrentlyActive = char.currentAppearanceAge === age;
  const updatedChar: CharacterAsset = {
    ...char,
    ageAppearances: nextAppearances,
    expressions: isCurrentlyActive ? { ...nextExpressions } : char.expressions,
    defaultExpression: isCurrentlyActive ? nextDefault : char.defaultExpression,
    updatedAt: Date.now(),
  };

  // Only delete blob if no longer referenced in any age, outfit, or archived history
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
 * Applies a story timeline event to a book and its participating characters idempotently.
 * Prevents duplicate age jumps across refreshes or repeated event triggers by checking appliedEvents[].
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

  // Duplicate event guard (idempotency on page reload / double click)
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

  const updatedCharacters: CharacterAsset[] = [];

  for (const char of targetChars) {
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
      const curAge =
        typeof char.currentAge === 'number' ? char.currentAge : parseNumericAge(char.age);
      if (curAge !== undefined && yearsDelta !== 0) {
        targetNewAge = curAge + yearsDelta;
      }
    }

    if (targetNewAge === undefined) continue;

    const currentNumericAge =
      typeof char.currentAge === 'number' ? char.currentAge : parseNumericAge(char.age);
    if (currentNumericAge === targetNewAge && char.currentAge === targetNewAge) {
      continue;
    }

    const agedChar = advanceCharacterAge(char, targetNewAge);
    await repo.saveCharacter(agedChar);
    updatedCharacters.push(agedChar);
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
 * Serializes a CharacterAsset including top-level expressions, all ageAppearances (expressions + outfits),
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
        expressions: await serializeExprMap(outfit.expressions),
        defaultExpression: outfit.defaultExpression,
        updatedAt: outfit.updatedAt,
      };
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const expressions = await serializeExprMap(char.expressions);

  let serializedAges: Record<string, SerializedAgeAppearanceEntry> | undefined;
  if (char.ageAppearances && Object.keys(char.ageAppearances).length > 0) {
    serializedAges = {};
    for (const [ageKey, entry] of Object.entries(char.ageAppearances)) {
      serializedAges[ageKey] = {
        age: entry.age,
        label: entry.label,
        appearanceDescription: entry.appearanceDescription,
        expressions: await serializeExprMap(entry.expressions),
        defaultExpression: entry.defaultExpression,
        outfits: await serializeOutfits(entry.outfits),
        activeOutfitId: entry.activeOutfitId,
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
    ...charMeta
  } = char;

  return {
    ...charMeta,
    expressions,
    ...(serializedAges ? { ageAppearances: serializedAges } : {}),
    ...(serializedHistory ? { appearanceHistory: serializedHistory } : {}),
  };
}

/**
 * Restores a SerializedCharacterExport into IndexedDB/IAssetRepository, preserving
 * age-specific expressions, outfits, history, policy, currentAge, and currentAppearanceAge.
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

  const expressions = await deserializeExprMap(serialized.expressions, 'base');

  let restoredAges: Record<string, AgeAppearanceEntry> | undefined;
  if (serialized.ageAppearances && Object.keys(serialized.ageAppearances).length > 0) {
    restoredAges = {};
    for (const [ageKey, entry] of Object.entries(serialized.ageAppearances)) {
      restoredAges[ageKey] = {
        age: entry.age,
        label: entry.label,
        appearanceDescription: entry.appearanceDescription,
        expressions: await deserializeExprMap(entry.expressions, `age${ageKey}`),
        defaultExpression: entry.defaultExpression,
        outfits: await deserializeOutfits(entry.outfits, `age${ageKey}`),
        activeOutfitId: entry.activeOutfitId,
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
    ...(overrideMeta || {}),
    updatedAt: timestamp,
  };
}
