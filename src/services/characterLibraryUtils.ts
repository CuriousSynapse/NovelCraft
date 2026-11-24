import {
  BookRecord,
  CharacterAsset,
  CharacterExpression,
  ImportedStoryRecord,
  SceneConfig,
} from '../types/vn';
import {
  getAgeAppearanceEntries,
  getAppearanceVariantsForAge,
  getBookCharacterAgeState,
  getSortedAppearanceAges,
  parseNumericAge,
  resolveActiveVariantForAgeEntry,
  resolveCharacterSpriteForStage,
} from './characterAgeService';
import { normalizeAssetSlug, normalizeComparisonKey } from './assetMatcher';

export type CharacterCategoryFilter =
  | 'all'
  | 'player'
  | 'student'
  | 'teacher_staff'
  | 'family'
  | 'other';

export type CharacterSortMode = 'alphabetical' | 'recently_used' | 'recently_added';

export const CHARACTER_CATEGORY_OPTIONS: Array<{
  id: CharacterCategoryFilter;
  label: string;
}> = [
  { id: 'all', label: 'All Characters' },
  { id: 'player', label: 'Player Character' },
  { id: 'student', label: 'Students' },
  { id: 'teacher_staff', label: 'Teachers and Staff' },
  { id: 'family', label: 'Family' },
  { id: 'other', label: 'Other Characters' },
];

export interface CharacterLibraryContext {
  activeBook?: BookRecord | null;
  books?: BookRecord[];
  scenes?: SceneConfig[];
  stories?: ImportedStoryRecord[];
}

export interface CharacterDisambiguationInfo {
  isDuplicateName: boolean;
  normalizedName: string;
  scopeLabel: string;
  disambiguator: string;
}

export interface CharacterRosterSummary {
  character: CharacterAsset;
  category: Exclude<CharacterCategoryFilter, 'all'>;
  disambiguation: CharacterDisambiguationInfo;
  activeExpressionCount: number;
  totalStoredExpressionCount: number;
  ageCount: number;
  variantCount: number;
  hasMultipleAppearances: boolean;
  activeAgeLabel: string | null;
  activeAgeStatus: string;
  previewBlobId: string | null;
  lastUsedAt: number;
  createdAt: number;
}

export interface CharacterAssetReferenceAudit {
  hasReferences: boolean;
  hasCrossAgeBlobReuse: boolean;
  otherAgesUsingBlob: string[];
  referencingScenes: string[];
  referencingBooks: string[];
  referencingStories: string[];
  warningTitle: string;
  warningDetails: string[];
}

function getNormalizedNameKey(name?: string | null): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function collectPlayerNames(books: BookRecord[], activeBook?: BookRecord | null): Set<string> {
  const names = new Set<string>();
  const addProfileName = (raw?: string | null) => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return;
    names.add(getNormalizedNameKey(trimmed));
    const slug = normalizeAssetSlug(trimmed);
    if (slug) names.add(slug);
  };
  if (activeBook?.playerCharacterProfile?.name) {
    addProfileName(activeBook.playerCharacterProfile.name);
  }
  for (const book of books) {
    if (book.playerCharacterProfile?.name) {
      addProfileName(book.playerCharacterProfile.name);
    }
  }
  return names;
}

/**
 * Infers a UI filter category strictly from existing stored character and book metadata
 * without mutating or inventing missing character facts.
 */
export function inferCharacterCategory(
  char: CharacterAsset,
  context?: CharacterLibraryContext
): Exclude<CharacterCategoryFilter, 'all'> {
  const books = context?.books || [];
  const playerNames = collectPlayerNames(books, context?.activeBook);

  const nameNorm = getNormalizedNameKey(char.name);
  const idSlug = normalizeAssetSlug(char.id);
  const aliasNorms = (char.aliases || []).map((a) => getNormalizedNameKey(a));
  const tagsLower = (char.tags || []).map((t) => t.trim().toLowerCase());
  const roleLower = (char.role || '').trim().toLowerCase();
  const descLower = (char.description || '').trim().toLowerCase();
  const combinedMeta = [char.name, char.role || '', ...tagsLower, descLower].join(' ').toLowerCase();

  // 1. Player Character match (against registered player profile or explicit player role/tags)
  if (
    playerNames.has(nameNorm) ||
    playerNames.has(idSlug) ||
    aliasNorms.some((a) => playerNames.has(a)) ||
    tagsLower.some((t) => ['player', 'player_character', 'protagonist', 'mc', 'pc'].includes(t)) ||
    /\b(player character|protagonist)\b/i.test(roleLower)
  ) {
    return 'player';
  }

  // 2. Family match (explicit role, tags, or relational character name like "Fiona's Mother")
  if (
    tagsLower.some((t) =>
      ['family', 'parent', 'mother', 'father', 'sibling', 'sister', 'brother', 'guardian', 'relative'].includes(
        t
      )
    ) ||
    /\b(mother|father|mom|dad|parent|parents|sister|brother|sibling|aunt|uncle|cousin|grandmother|grandfather|grandma|grandpa|guardian|family|wife|husband|son|daughter)\b/i.test(
      `${char.name} ${roleLower}`
    )
  ) {
    return 'family';
  }

  // 3. Teachers and Staff match
  if (
    tagsLower.some((t) =>
      [
        'teacher',
        'teachers',
        'staff',
        'faculty',
        'professor',
        'headmaster',
        'headmistress',
        'mentor',
        'matron',
        'librarian',
        'caretaker',
        'keeper',
      ].includes(t)
    ) ||
    /\b(professor|teacher|instructor|headmaster|headmistress|faculty|staff|matron|healer|librarian|caretaker|groundskeeper|keeper|dean|head of house|minister|coach)\b/i.test(
      `${char.name} ${roleLower} ${descLower}`
    )
  ) {
    return 'teacher_staff';
  }

  // 4. Students match
  if (
    tagsLower.some((t) =>
      [
        'student',
        'students',
        'prefect',
        'gryffindor',
        'slytherin',
        'ravenclaw',
        'hufflepuff',
        'pupil',
        'classmate',
        'seeker',
        'keeper',
        'chaser',
        'beater',
        'quidditch',
      ].includes(t)
    ) ||
    /\b(student|prefect|head boy|head girl|classmate|pupil|first[- ]year|second[- ]year|third[- ]year|fourth[- ]year|fifth[- ]year|sixth[- ]year|seventh[- ]year|1st[- ]year|2nd[- ]year|3rd[- ]year|4th[- ]year|5th[- ]year|6th[- ]year|7th[- ]year|year\s+[1-7]|gryffindor|slytherin|ravenclaw|hufflepuff)\b/i.test(
      combinedMeta
    )
  ) {
    return 'student';
  }

  // Fallback check if description mentions family relation explicitly when role wasn't filled
  if (
    /\b(mother|father|parent|sister|brother|aunt|uncle|grandmother|grandfather|family)\b/i.test(
      descLower
    )
  ) {
    return 'family';
  }

  return 'other';
}

/**
 * Client-side character search matching name, ID, aliases, role, tags, or description.
 * Does not mutate any character record.
 */
export function matchesCharacterSearch(char: CharacterAsset, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const haystackParts = [
    char.name,
    char.id,
    char.role || '',
    char.description || '',
    char.appearance || '',
    ...(char.aliases || []),
    ...(char.tags || []),
  ];

  if (haystackParts.some((part) => part.toLowerCase().includes(q))) {
    return true;
  }

  const normalizedQuery = normalizeComparisonKey(q);
  if (!normalizedQuery) return false;

  return (
    normalizeComparisonKey(char.name).includes(normalizedQuery) ||
    (char.aliases || []).some((a) => normalizeComparisonKey(a).includes(normalizedQuery))
  );
}

/**
 * Counts how many registered records share the same normalized display name.
 */
export function getDuplicateCharacterNameCounts(chars: CharacterAsset[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of chars) {
    const key = getNormalizedNameKey(c.name);
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

/**
 * Produces non-destructive disambiguation metadata so identically named characters
 * (e.g., two separate "Fiona's Mother" records) remain distinct, editable, and never auto-merged.
 */
export function getCharacterDisambiguationInfo(
  char: CharacterAsset,
  allChars: CharacterAsset[],
  books: BookRecord[] = []
): CharacterDisambiguationInfo {
  const normalizedName = getNormalizedNameKey(char.name);
  const duplicateCount = allChars.filter(
    (other) => getNormalizedNameKey(other.name) === normalizedName
  ).length;
  const isDuplicateName = duplicateCount > 1;

  const owningBook =
    char.bookId && char.isShared === false
      ? books.find((b) => b.id === char.bookId)
      : undefined;

  const scopeLabel =
    char.bookId && char.isShared === false
      ? owningBook
        ? `Book: ${owningBook.title}`
        : `Book: ${char.bookId}`
      : 'Shared';

  const parts: string[] = [];
  if (isDuplicateName) {
    parts.push(`ID: ${char.id}`);
  }
  if (char.role) {
    parts.push(char.role);
  } else if (char.description) {
    parts.push(
      char.description.length > 42
        ? `${char.description.slice(0, 39).trimEnd()}...`
        : char.description
    );
  } else if (isDuplicateName) {
    parts.push(scopeLabel);
  }

  return {
    isDuplicateName,
    normalizedName,
    scopeLabel,
    disambiguator: parts.join(' · '),
  };
}

/**
 * Derives a real last-used timestamp for sorting without mutating any records.
 */
export function computeCharacterLastUsedTimestamp(
  char: CharacterAsset,
  context?: CharacterLibraryContext
): number {
  let latest = char.updatedAt || char.createdAt || 0;
  const charIdLower = char.id.toLowerCase();
  const charSlug = normalizeAssetSlug(char.id);
  const nameLower = getNormalizedNameKey(char.name);

  for (const book of context?.books || []) {
    const state = book.characterAgeStates?.[char.id];
    if (state?.updatedAt && state.updatedAt > latest) {
      latest = state.updatedAt;
    }
    if (
      (book.characterIds?.includes(char.id) || state) &&
      (book.lastPlayedAt || book.updatedAt || 0) > latest
    ) {
      latest = Math.max(latest, book.lastPlayedAt || book.updatedAt || 0);
    }
  }

  for (const scene of context?.scenes || []) {
    const usedInScene = (scene.characters || []).some(
      (p) =>
        p.characterId === char.id ||
        normalizeAssetSlug(p.characterId) === charSlug
    );
    if (usedInScene && (scene.updatedAt || scene.createdAt || 0) > latest) {
      latest = Math.max(latest, scene.updatedAt || scene.createdAt || 0);
    }
  }

  for (const story of context?.stories || []) {
    const usedInCont = (story.continuationPoint?.characters || []).some(
      (p) =>
        p.characterId === char.id ||
        normalizeAssetSlug(p.characterId) === charSlug
    );
    if (usedInCont && (story.updatedAt || 0) > latest) {
      latest = Math.max(latest, story.updatedAt || 0);
    }
    const msgs = story.parsedMessages || [];
    for (let i = msgs.length - 1; i >= Math.max(0, msgs.length - 25); i--) {
      const m = msgs[i];
      const speakerNorm = getNormalizedNameKey(m.speaker);
      if (
        speakerNorm &&
        (speakerNorm === nameLower || speakerNorm === charIdLower) &&
        typeof m.timestamp === 'number' &&
        m.timestamp > latest
      ) {
        latest = m.timestamp;
        break;
      }
    }
  }

  return latest;
}

/**
 * Pure non-mutating sorter for Character Library roster.
 */
export function sortCharacters(
  chars: CharacterAsset[],
  sortMode: CharacterSortMode,
  context?: CharacterLibraryContext
): CharacterAsset[] {
  const copy = [...chars];
  if (sortMode === 'alphabetical') {
    copy.sort((a, b) => {
      const cmp = (a.name || '').localeCompare(b.name || '', undefined, {
        sensitivity: 'base',
      });
      if (cmp !== 0) return cmp;
      return a.id.localeCompare(b.id);
    });
    return copy;
  }

  if (sortMode === 'recently_added') {
    copy.sort((a, b) => {
      const aTime = a.createdAt ?? a.updatedAt ?? 0;
      const bTime = b.createdAt ?? b.updatedAt ?? 0;
      if (bTime !== aTime) return bTime - aTime;
      return (a.name || '').localeCompare(b.name || '');
    });
    return copy;
  }

  // recently_used
  const tsMap = new Map<string, number>();
  for (const c of copy) {
    tsMap.set(c.id, computeCharacterLastUsedTimestamp(c, context));
  }
  copy.sort((a, b) => {
    const diff = (tsMap.get(b.id) || 0) - (tsMap.get(a.id) || 0);
    if (diff !== 0) return diff;
    return (a.name || '').localeCompare(b.name || '');
  });
  return copy;
}

/**
 * Computes non-destructive summary metrics for a character card in the Character Library.
 */
export function getCharacterRosterSummary(
  char: CharacterAsset,
  allChars: CharacterAsset[],
  context?: CharacterLibraryContext
): CharacterRosterSummary {
  const books = context?.books || [];
  const activeBook = context?.activeBook || null;

  const bookState = getBookCharacterAgeState(activeBook, char, books);
  const ageEntries = getAgeAppearanceEntries(char);
  const ageCount = ageEntries.length;

  let variantCount = 0;
  const uniqueExprSlots = new Set<string>();
  const ageBlobIds = new Set<string>();

  for (const entry of ageEntries) {
    const variants = getAppearanceVariantsForAge(entry);
    variantCount += variants.length;
    if (variants.length > 0) {
      for (const v of variants) {
        for (const [slug, expr] of Object.entries(v.expressions || {})) {
          if (expr?.blobId) {
            uniqueExprSlots.add(`age_${entry.age}_var_${v.id}_${slug}`);
            ageBlobIds.add(expr.blobId);
          }
        }
      }
    } else {
      for (const [slug, expr] of Object.entries(entry.expressions || {})) {
        if (expr?.blobId) {
          uniqueExprSlots.add(`age_${entry.age}_${slug}`);
          ageBlobIds.add(expr.blobId);
        }
      }
    }
  }

  const baseKeys = Object.keys(char.expressions || {}).filter(
    (k) => Boolean(char.expressions[k]?.blobId)
  );

  // Avoid double-counting top-level base expressions when they merely mirror ageAppearances blobs
  if (ageCount === 0) {
    for (const k of baseKeys) {
      uniqueExprSlots.add(`base_${k}`);
    }
  } else {
    for (const k of baseKeys) {
      const expr = char.expressions[k];
      if (expr?.blobId && !ageBlobIds.has(expr.blobId)) {
        uniqueExprSlots.add(`base_${k}`);
      }
    }
  }

  const stagePreview = resolveCharacterSpriteForStage(char, undefined, bookState.activeOutfitId, {
    book: activeBook,
    allBooks: books,
  });

  const activeExpressionCount =
    stagePreview.status === 'resolved'
      ? stagePreview.availableExpressionsForActiveAge.length
      : baseKeys.length > 0 && ageCount === 0
      ? baseKeys.length
      : 0;

  const numericAge =
    bookState.currentAge !== undefined
      ? bookState.currentAge
      : parseNumericAge(char.age);

  const activeAgeLabel =
    bookState.ageStatus === 'ambiguous_review'
      ? 'Age review needed'
      : numericAge !== undefined
      ? `Age ${numericAge}`
      : ageCount > 0
      ? `${ageCount} age look${ageCount === 1 ? '' : 's'}`
      : null;

  const activeAgeStatus =
    stagePreview.status === 'resolved'
      ? 'ready'
      : stagePreview.reason === 'ambiguous_review'
      ? 'review_needed'
      : 'missing_sprite';

  return {
    character: char,
    category: inferCharacterCategory(char, context),
    disambiguation: getCharacterDisambiguationInfo(char, allChars, books),
    activeExpressionCount,
    totalStoredExpressionCount: uniqueExprSlots.size,
    ageCount,
    variantCount,
    hasMultipleAppearances: ageCount > 1 || variantCount > 1,
    activeAgeLabel,
    activeAgeStatus,
    previewBlobId: stagePreview.imageBlobId,
    lastUsedAt: computeCharacterLastUsedTimestamp(char, context),
    createdAt: char.createdAt ?? char.updatedAt ?? 0,
  };
}

/**
 * Inspects whether replacing or deleting an expression or character touches shared blobs,
 * saved scenes, active books, or story continuation points, returning clear details for UI warnings.
 */
export function auditCharacterAssetReferences(
  char: CharacterAsset,
  target:
    | { scope: 'character' }
    | {
        scope: 'base_expression' | 'age_expression';
        slug: string;
        blobId?: string;
        age?: number;
        variantId?: string;
      },
  context?: CharacterLibraryContext
): CharacterAssetReferenceAudit {
  const otherAgesUsingBlob: string[] = [];
  const referencingScenes: string[] = [];
  const referencingBooks: string[] = [];
  const referencingStories: string[] = [];

  const charSlug = normalizeAssetSlug(char.id);
  const targetBlobId = target.scope === 'character' ? undefined : target.blobId;

  if (targetBlobId) {
    // Check base expressions
    if (target.scope !== 'base_expression') {
      for (const [slug, expr] of Object.entries(char.expressions || {})) {
        if (expr?.blobId === targetBlobId) {
          otherAgesUsingBlob.push(`Base (${slug})`);
        }
      }
    }

    // Check age appearances & variants
    for (const [ageKey, entry] of Object.entries(char.ageAppearances || {})) {
      const variants = getAppearanceVariantsForAge(entry);
      if (variants.length > 0) {
        for (const variant of variants) {
          const isSameSlot =
            target.scope === 'age_expression' &&
            String(target.age) === ageKey &&
            (target.variantId || entry.defaultVariantId || 'default') === variant.id;
          for (const [slug, expr] of Object.entries(variant.expressions || {})) {
            if (isSameSlot && slug === target.slug) continue;
            if (expr?.blobId === targetBlobId) {
              otherAgesUsingBlob.push(`Age ${ageKey} · ${variant.name} (${slug})`);
            }
          }
        }
      } else {
        for (const [slug, expr] of Object.entries(entry.expressions || {})) {
          const isSameSlot =
            target.scope === 'age_expression' &&
            String(target.age) === ageKey &&
            slug === target.slug;
          if (!isSameSlot && expr?.blobId === targetBlobId) {
            otherAgesUsingBlob.push(`Age ${ageKey} (${slug})`);
          }
        }
      }
    }

    for (const hist of char.appearanceHistory || []) {
      for (const [slug, expr] of Object.entries(hist.expressionsSnapshot || {})) {
        if (expr?.blobId === targetBlobId) {
          otherAgesUsingBlob.push(
            `Archived ${hist.label || (hist.age !== null ? `Age ${hist.age}` : 'Base')} (${slug})`
          );
        }
      }
    }
  }

  for (const scene of context?.scenes || []) {
    const matchPlacement = (scene.characters || []).find(
      (p) =>
        p.characterId === char.id ||
        normalizeAssetSlug(p.characterId) === charSlug
    );
    if (!matchPlacement) continue;
    if (
      target.scope === 'character' ||
      matchPlacement.expression === target.slug ||
      !matchPlacement.expression
    ) {
      referencingScenes.push(scene.name || scene.id);
    }
  }

  for (const book of context?.books || []) {
    const usesChar =
      book.characterIds?.includes(char.id) ||
      Boolean(book.characterAgeStates?.[char.id]);
    if (!usesChar) continue;
    if (target.scope === 'character') {
      referencingBooks.push(book.title);
    } else if (target.scope === 'age_expression' && target.age !== undefined) {
      const ageState = getBookCharacterAgeState(book, char, context?.books);
      if (
        ageState.currentAge === target.age ||
        ageState.currentAppearanceAge === target.age
      ) {
        referencingBooks.push(`${book.title} (Age ${target.age})`);
      }
    } else if (target.scope === 'base_expression') {
      referencingBooks.push(book.title);
    }
  }

  for (const story of context?.stories || []) {
    const usesInCont = (story.continuationPoint?.characters || []).some(
      (p) =>
        p.characterId === char.id ||
        normalizeAssetSlug(p.characterId) === charSlug
    );
    if (usesInCont) {
      referencingStories.push(story.title || story.id);
    }
  }

  const warningDetails: string[] = [];
  if (otherAgesUsingBlob.length > 0) {
    warningDetails.push(
      `This image file is also used by: ${otherAgesUsingBlob.slice(0, 4).join(', ')}${
        otherAgesUsingBlob.length > 4 ? ` (+${otherAgesUsingBlob.length - 4} more)` : ''
      }.`
    );
  }
  if (referencingBooks.length > 0) {
    warningDetails.push(
      `Active/linked in book${referencingBooks.length > 1 ? 's' : ''}: ${referencingBooks.join(', ')}.`
    );
  }
  if (referencingScenes.length > 0) {
    warningDetails.push(
      `Placed in saved scene${referencingScenes.length > 1 ? 's' : ''}: ${referencingScenes.join(', ')}.`
    );
  }
  if (referencingStories.length > 0) {
    warningDetails.push(
      `Referenced in story continuation state: ${referencingStories.join(', ')}.`
    );
  }

  const hasCrossAgeBlobReuse = otherAgesUsingBlob.length > 0;
  const hasReferences = warningDetails.length > 0;

  return {
    hasReferences,
    hasCrossAgeBlobReuse,
    otherAgesUsingBlob,
    referencingScenes,
    referencingBooks,
    referencingStories,
    warningTitle:
      target.scope === 'character'
        ? `Delete character "${char.name}"?`
        : `Modify expression "${target.slug}"?`,
    warningDetails,
  };
}

/**
 * Returns the primary expression map for a selected age/variant or base character.
 * Strictly isolated so base expressions never leak into an age view and vice versa.
 */
export function getScopedExpressionsForSelection(
  char: CharacterAsset,
  selectedViewAge: number | 'base',
  selectedVariantId?: string
): {
  expressions: Record<string, CharacterExpression>;
  defaultExpression: string;
  scopeLabel: string;
  activeVariantName?: string;
} {
  if (typeof selectedViewAge === 'number') {
    const ageEntry = char.ageAppearances?.[String(selectedViewAge)];
    if (!ageEntry) {
      return {
        expressions: {},
        defaultExpression: 'neutral',
        scopeLabel: `Age ${selectedViewAge}`,
      };
    }
    const variants = getAppearanceVariantsForAge(ageEntry);
    const activeVar =
      variants.find((v) => v.id === selectedVariantId) ||
      resolveActiveVariantForAgeEntry(ageEntry) ||
      variants[0];

    return {
      expressions: activeVar ? activeVar.expressions || {} : ageEntry.expressions || {},
      defaultExpression:
        (activeVar ? activeVar.defaultExpression : ageEntry.defaultExpression) || 'neutral',
      scopeLabel: activeVar
        ? `Age ${selectedViewAge} · ${activeVar.name}`
        : `Age ${selectedViewAge}`,
      activeVariantName: activeVar?.name,
    };
  }

  return {
    expressions: char.expressions || {},
    defaultExpression: char.defaultExpression || 'neutral',
    scopeLabel: 'Base Appearance',
  };
}
