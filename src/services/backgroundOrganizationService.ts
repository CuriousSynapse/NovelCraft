import { BackgroundAsset, BookRecord } from '../types/vn';
import {
  normalizeAssetSlug,
  normalizeComparisonKey,
  prettifyAssetName,
} from './assetMatcher';

/**
 * Default suggested scene categories.
 * Users can freely create and assign additional custom categories at any time;
 * these serve as initial non-rigid defaults and smart read-time fallbacks for
 * existing assets that have no explicit `category` metadata yet.
 */
export const DEFAULT_SCENE_CATEGORIES: readonly string[] = [
  'Hogwarts – Classrooms',
  'Hogwarts – Common Areas',
  'Hogwarts – Dormitories',
  'Hogwarts – Grounds',
  'Hogsmeade',
  'Transportation',
  'Other / Custom',
] as const;

export const OTHER_CUSTOM_CATEGORY = 'Other / Custom';

export const VISUAL_VARIANT_PRESETS: readonly string[] = [
  'Dawn',
  'Morning',
  'Day',
  'Afternoon',
  'Sunset',
  'Dusk',
  'Evening',
  'Night',
  'Midnight',
  'Rain',
  'Storm',
  'Snow',
  'Winter',
  'Autumn',
  'Spring',
  'Candlelit',
  'Empty',
  'Crowded',
] as const;

export const CUSTOM_CATEGORIES_STORAGE_KEY = 'novelcraft_custom_scene_categories_v1';

export type BackgroundScopeFilter = 'all' | 'shared' | 'book';
export type BackgroundSortOrder = 'name_asc' | 'name_desc' | 'recent' | 'location';

export interface ResolvedBackgroundOrganization {
  category: string;
  categorySource: 'explicit' | 'inferred';
  physicalLocation: string;
  physicalLocationKey: string;
  locationSource: 'explicit' | 'inferred';
  visualVariant?: string;
  variantSource: 'explicit' | 'inferred' | 'none';
  isBookScoped: boolean;
  scopeLabel: string;
}

export interface OrganizedBackgroundItem {
  asset: BackgroundAsset;
  org: ResolvedBackgroundOrganization;
}

export interface PhysicalLocationGroup {
  locationKey: string;
  physicalLocation: string;
  category: string;
  variants: OrganizedBackgroundItem[];
  hasMultipleVariants: boolean;
}

export interface BackgroundCategoryGroup {
  category: string;
  isDefaultCategory: boolean;
  count: number;
  locationCount: number;
  locations: PhysicalLocationGroup[];
  items: OrganizedBackgroundItem[];
}

const VARIANT_ORDER_MAP: Record<string, number> = {
  dawn: 1,
  sunrise: 2,
  morning: 3,
  day: 4,
  daytime: 4,
  daylight: 4,
  noon: 5,
  midday: 5,
  afternoon: 6,
  'golden hour': 7,
  sunset: 8,
  dusk: 9,
  twilight: 10,
  evening: 11,
  night: 12,
  nighttime: 12,
  midnight: 13,
  'late night': 14,
  candlelit: 15,
  rain: 16,
  rainy: 16,
  storm: 17,
  stormy: 17,
  fog: 18,
  foggy: 18,
  snow: 19,
  snowy: 19,
  winter: 20,
  autumn: 21,
  spring: 22,
  summer: 23,
  empty: 24,
  crowded: 25,
};

const KNOWN_VARIANT_TOKENS = [
  'late night',
  'golden hour',
  'early morning',
  'dawn',
  'sunrise',
  'morning',
  'daytime',
  'daylight',
  'day',
  'noon',
  'midday',
  'afternoon',
  'sunset',
  'dusk',
  'twilight',
  'evening',
  'midnight',
  'nighttime',
  'night',
  'candlelit',
  'moonlit',
  'rainy',
  'rain',
  'stormy',
  'storm',
  'foggy',
  'fog',
  'snowy',
  'snow',
  'winter',
  'autumn',
  'fall',
  'spring',
  'summer',
  'empty',
  'crowded',
  'feast',
  'lit',
  'dark',
  'dim',
  'alt',
  'variant',
];

const VARIANT_TOKEN_PATTERN = KNOWN_VARIANT_TOKENS.map((t) =>
  t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
).join('|');

// Matches trailing delimiter-separated variant such as:
// "Dormitory Bedroom – Midnight", "Dormitory Bedroom - Day", "Black Lake (Morning)", "Great Hall / Night"
const TRAILING_DELIMITED_VARIANT_RE = new RegExp(
  `^(.*?)\\s*(?:[–—\\-/|:]|\\()\\s*(${VARIANT_TOKEN_PATTERN})(?:\\s*\\))?\\s*$`,
  'i'
);

// Matches trailing parenthetical non-empty descriptor e.g. "Great Hall (Christmas)" or "Library (Restricted Section)"
const TRAILING_PAREN_VARIANT_RE = /^(.*?)\s*\(([^()]{2,28})\)\s*$/;

// Matches trailing space-separated time/weather word ONLY when preceded by at least 1 word, e.g. "Dormitory Night"
const TRAILING_WORD_VARIANT_RE = new RegExp(
  `^(.{3,}?)\\s+(${VARIANT_TOKEN_PATTERN})$`,
  'i'
);

function titleCaseVariant(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
    .join(' ');
}

/**
 * Safely infers physical location and visual variant from a background name/id/tags
 * without modifying the underlying BackgroundAsset.
 */
export function inferPhysicalLocationAndVariant(
  name: string,
  id?: string,
  tags?: string[]
): { physicalLocation: string; visualVariant?: string } {
  const cleanName = (name || '').trim() || (id ? prettifyAssetName(id) : 'Untitled Scene');

  // 1. Delimited variant e.g. "Dormitory Bedroom – Midnight" or "Dormitory Bedroom (Day)"
  const delimitedMatch = cleanName.match(TRAILING_DELIMITED_VARIANT_RE);
  if (delimitedMatch && delimitedMatch[1].trim().length >= 2) {
    return {
      physicalLocation: delimitedMatch[1].trim().replace(/[\s–—\-/:]+$/, '').trim(),
      visualVariant: titleCaseVariant(delimitedMatch[2]),
    };
  }

  // 2. Trailing parenthetical variant if it looks like a lighting/time/weather/event state
  const parenMatch = cleanName.match(TRAILING_PAREN_VARIANT_RE);
  if (parenMatch && parenMatch[1].trim().length >= 2) {
    const inside = parenMatch[2].trim();
    if (
      new RegExp(`\\b(${VARIANT_TOKEN_PATTERN}|christmas|halloween|yule|decor|torch|fire|sunny|cloudy|overcast)\\b`, 'i').test(
        inside
      )
    ) {
      return {
        physicalLocation: parenMatch[1].trim(),
        visualVariant: inside,
      };
    }
  }

  // 3. Trailing known time/weather token separated by space e.g. "Bedroom Night", "Black Lake Morning"
  // Avoid stripping if the remaining base would be too generic like "The" or empty.
  const wordMatch = cleanName.match(TRAILING_WORD_VARIANT_RE);
  if (wordMatch) {
    const candidateBase = wordMatch[1].trim();
    if (candidateBase.length >= 3 && !/^(the|a|an|at|in|by|near)$/i.test(candidateBase)) {
      return {
        physicalLocation: candidateBase,
        visualVariant: titleCaseVariant(wordMatch[2]),
      };
    }
  }

  // 4. Fallback: check slug suffix for a variant token (e.g. id = "bedroom_midnight", name = "Slytherin Bedroom")
  if (id) {
    const slugLower = id.toLowerCase();
    const slugVariantMatch = slugLower.match(
      /_(dawn|sunrise|morning|day|daytime|afternoon|sunset|dusk|evening|midnight|night|rain|storm|snow|winter)$/
    );
    if (slugVariantMatch) {
      return {
        physicalLocation: cleanName,
        visualVariant: titleCaseVariant(slugVariantMatch[1]),
      };
    }
  }

  // 5. Fallback: check explicit time-of-day tags
  if (Array.isArray(tags) && tags.length > 0) {
    for (const tag of tags) {
      const normalized = tag.trim().toLowerCase();
      if (VARIANT_ORDER_MAP[normalized] !== undefined && normalized !== 'empty' && normalized !== 'crowded') {
        return {
          physicalLocation: cleanName,
          visualVariant: titleCaseVariant(normalized),
        };
      }
    }
  }

  return { physicalLocation: cleanName };
}

interface CategoryRule {
  category: string;
  patterns: RegExp[];
}

const CATEGORY_INFERENCE_RULES: CategoryRule[] = [
  {
    category: 'Transportation',
    patterns: [
      /\bhogwarts\s*express\b/i,
      /\bking'?s\s*cross\b/i,
      /\bplatform\s*9\s*(?:3\/4|¾|three[\s-]?quarters)\b/i,
      /\btrain\b/i,
      /\bcompartment\b/i,
      /\brailway\b/i,
      /\bstation\b/i,
      /\bcarriage\b/i,
      /\bknight\s*bus\b/i,
      /\bboat(?:s)?\b/i,
      /\bportkey\b/i,
      /\bfloo\b/i,
    ],
  },
  {
    category: 'Hogsmeade',
    patterns: [
      /\bhogsmeade\b/i,
      /\bthree\s*broomsticks\b/i,
      /\bhoneydukes\b/i,
      /\bzonko'?s?\b/i,
      /\bshrieking\s*shack\b/i,
      /\bhog'?s\s*head\b/i,
      /\bmadam\s*puddifoot/i,
      /\bgladrags\b/i,
      /\bsc[ri]+venshaft/i,
      /\bdervish\s*(?:and|&)\s*banges\b/i,
      /\bpub\b/i,
      /\btavern\b/i,
      /\bdiagon\s*alley\b/i,
      /\bknockturn\s*alley\b/i,
      /\bollivander/i,
      /\bflourish\s*(?:and|&)\s*blotts\b/i,
      /\bgrimmauld\b/i,
      /\bmagical\s*village\b/i,
    ],
  },
  {
    category: 'Hogwarts – Classrooms',
    patterns: [
      /\bclassroom\b/i,
      /\bcharms\b/i,
      /\bdefen[cs]e\s*against\s*the\s*dark\s*arts\b/i,
      /\bdada\b/i,
      /\bherbology\b/i,
      /\bgreenhouse\b/i,
      /\bpotions?\b/i,
      /\btransfiguration\b/i,
      /\bdivination\b/i,
      /\bastronomy\s*(?:class|classroom|room)\b/i,
      /\barithmancy\b/i,
      /\bancient\s*runes\b/i,
      /\bhistory\s*of\s*magic\b/i,
      /\bmuggle\s*studies\b/i,
      /\bstudy\s*hall\b/i,
      /\blecture\b/i,
      /\bdungeon\s*class\b/i,
    ],
  },
  {
    category: 'Hogwarts – Dormitories',
    patterns: [
      /\bdorm(?:itory|itories|s)?\b/i,
      /\bbedroom\b/i,
      /\bcommon\s*room\b/i,
      /\bsleeping\s*quarters?\b/i,
      /\bprefect'?s?\s*(?:bath|room|dorm)\b/i,
      /\b(?:slytherin|gryffindor|ravenclaw|hufflepuff)\s*(?:tower|dungeons?|room|quarters?|dorm|bedroom|common)\b/i,
      /\bquarters?\b/i,
      /\bbed\s*chamber\b/i,
    ],
  },
  {
    category: 'Hogwarts – Grounds',
    patterns: [
      /\bblack\s*lake\b/i,
      /\blake\b/i,
      /\bshore\b/i,
      /\bforbidden\s*forest\b/i,
      /\bforest\b/i,
      /\bwoods\b/i,
      /\bcourtyard\b/i,
      /\bquidditch\b/i,
      /\bpitch\b/i,
      /\bhagrid'?s?\s*hut\b/i,
      /\bgrounds?\b/i,
      /\bboathouse\b/i,
      /\bbridge\b/i,
      /\bviaduct\b/i,
      /\bwhomp(?:ing)?\s*willow\b/i,
      /\bmeadow\b/i,
      /\bgarden\b/i,
      /\bexterior\b/i,
      /\boutdoor\b/i,
      /\bcastle\s*gates?\b/i,
    ],
  },
  {
    category: 'Hogwarts – Common Areas',
    patterns: [
      /\bgreat\s*hall\b/i,
      /\bcorridor\b/i,
      /\bhallway\b/i,
      /\bentrance\s*hall\b/i,
      /\bentrance\b/i,
      /\bstaircase\b/i,
      /\bgrand\s*stair/i,
      /\blibrary\b/i,
      /\brestricted\s*section\b/i,
      /\bhospital\s*wing\b/i,
      /\binfirmary\b/i,
      /\bowl(?:ery)?\b/i,
      /\bkitchens?\b/i,
      /\btrophy\s*room\b/i,
      /\broom\s*of\s*requirement\b/i,
      /\bheadmaster'?s?\s*office\b/i,
      /\boffice\b/i,
      /\batrium\b/i,
      /\bclock\s*tower\b/i,
      /\bastronomy\s*tower\b/i,
      /\bdungeon(?:s)?\b/i,
      /\bcastle\b/i,
      /\bhogwarts\b/i,
    ],
  },
];

/**
 * Infers a sensible initial scene category from name, physicalLocation, id, aliases, tags, and description.
 * Never mutates the underlying asset — purely read-time suggestion until user explicitly saves metadata.
 */
export function inferSceneCategory(input: {
  name?: string;
  id?: string;
  physicalLocation?: string;
  aliases?: string[];
  tags?: string[];
  description?: string;
  environment?: string;
}): string {
  const primaryText = [
    input.physicalLocation || '',
    input.name || '',
    (input.id || '').replace(/[_-]+/g, ' '),
    ...(input.aliases || []),
  ]
    .join(' ')
    .trim();

  const secondaryText = [
    ...(input.tags || []),
    input.description || '',
  ]
    .join(' ')
    .trim();

  // First pass: check primary location identifiers (highest precision)
  for (const rule of CATEGORY_INFERENCE_RULES) {
    if (rule.patterns.some((re) => re.test(primaryText))) {
      return rule.category;
    }
  }

  // Second pass: check tags and description
  if (secondaryText) {
    for (const rule of CATEGORY_INFERENCE_RULES) {
      if (rule.patterns.some((re) => re.test(secondaryText))) {
        return rule.category;
      }
    }
  }

  // Subtle outdoor fallback if explicitly marked outdoor and mentions hogwarts/castle
  if (input.environment === 'outdoor' && /\b(hogwarts|castle|school)\b/i.test(`${primaryText} ${secondaryText}`)) {
    return 'Hogwarts – Grounds';
  }

  return OTHER_CUSTOM_CATEGORY;
}

/**
 * Computes the complete effective organizational metadata for any BackgroundAsset,
 * seamlessly preserving explicit user overrides and gracefully inferring defaults
 * for legacy assets without mutating stored data.
 */
export function resolveBackgroundOrganization(bg: BackgroundAsset): ResolvedBackgroundOrganization {
  const inferred = inferPhysicalLocationAndVariant(bg.name, bg.id, bg.tags);

  const explicitLocation = bg.physicalLocation?.trim();
  const physicalLocation = explicitLocation || inferred.physicalLocation || bg.name || prettifyAssetName(bg.id);
  const physicalLocationKey = normalizeAssetSlug(physicalLocation) || normalizeAssetSlug(bg.id) || 'untitled';

  const explicitVariant = bg.visualVariant?.trim();
  const visualVariant = explicitVariant || inferred.visualVariant || undefined;

  const explicitCategory = bg.category?.trim();
  const category =
    explicitCategory ||
    inferSceneCategory({
      name: bg.name,
      id: bg.id,
      physicalLocation,
      aliases: bg.aliases,
      tags: bg.tags,
      description: bg.description,
      environment: bg.environment,
    });

  const isBookScoped = Boolean(bg.bookId && bg.isShared === false);

  return {
    category,
    categorySource: explicitCategory ? 'explicit' : 'inferred',
    physicalLocation,
    physicalLocationKey,
    locationSource: explicitLocation ? 'explicit' : 'inferred',
    visualVariant,
    variantSource: explicitVariant ? 'explicit' : inferred.visualVariant ? 'inferred' : 'none',
    isBookScoped,
    scopeLabel: isBookScoped ? 'Book-Scoped' : 'Shared',
  };
}

/**
 * Loads user-defined custom scene categories from localStorage safely.
 */
export function loadCustomSceneCategories(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_CATEGORIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .filter((item): item is string => typeof item === 'string')
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && !DEFAULT_SCENE_CATEGORIES.includes(s))
      )
    );
  } catch {
    return [];
  }
}

/**
 * Persists a new user-defined custom scene category to localStorage safely.
 */
export function saveCustomSceneCategory(categoryName: string): string[] {
  const clean = categoryName.trim().replace(/\s+/g, ' ');
  const existing = loadCustomSceneCategories();
  if (!clean || DEFAULT_SCENE_CATEGORIES.includes(clean)) {
    return existing;
  }
  const next = Array.from(new Set([...existing, clean]));
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_CATEGORIES_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage quota errors
  }
  return next;
}

/**
 * Returns the complete ordered list of available categories:
 * default suggested categories + any custom categories persisted in localStorage
 * or present on existing BackgroundAssets.
 */
export function getAvailableSceneCategories(
  backgrounds: BackgroundAsset[],
  extraCustomCategories: string[] = []
): string[] {
  const customSet = new Set<string>();
  for (const c of loadCustomSceneCategories()) {
    if (!DEFAULT_SCENE_CATEGORIES.includes(c)) customSet.add(c);
  }
  for (const c of extraCustomCategories) {
    const clean = c.trim();
    if (clean && !DEFAULT_SCENE_CATEGORIES.includes(clean)) customSet.add(clean);
  }
  for (const bg of backgrounds) {
    const explicit = bg.category?.trim();
    if (explicit && !DEFAULT_SCENE_CATEGORIES.includes(explicit)) {
      customSet.add(explicit);
    }
  }

  const orderedCustom = Array.from(customSet).sort((a, b) => a.localeCompare(b));
  // Place custom categories cleanly right before "Other / Custom"
  const defaultsWithoutOther = DEFAULT_SCENE_CATEGORIES.filter((c) => c !== OTHER_CUSTOM_CATEGORY);
  return [...defaultsWithoutOther, ...orderedCustom, OTHER_CUSTOM_CATEGORY];
}

/**
 * Collects unique physical location names across the library for autocomplete suggestions.
 */
export function getKnownPhysicalLocations(backgrounds: BackgroundAsset[]): string[] {
  const map = new Map<string, string>();
  for (const bg of backgrounds) {
    const org = resolveBackgroundOrganization(bg);
    if (!map.has(org.physicalLocationKey)) {
      map.set(org.physicalLocationKey, org.physicalLocation);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

/**
 * Checks whether a BackgroundAsset matches a search query across ALL organizational
 * fields: name, physical location, visual variant, category, tags, aliases, ID, and description.
 */
export function matchesBackgroundSearch(
  item: OrganizedBackgroundItem,
  rawQuery: string
): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;

  const tokens = query.split(/\s+/).filter(Boolean);
  const haystack = [
    item.asset.name,
    item.asset.id,
    item.asset.description || '',
    item.org.physicalLocation,
    item.org.visualVariant || '',
    item.org.category,
    item.org.scopeLabel,
    ...(item.asset.tags || []),
    ...(item.asset.aliases || []),
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((tok) => haystack.includes(tok));
}

/**
 * Checks whether a BackgroundAsset passes the Shared vs Book-Scoped filter.
 */
export function matchesBackgroundScope(
  bg: BackgroundAsset,
  scope: BackgroundScopeFilter,
  activeBook?: BookRecord | null
): boolean {
  const isBookScoped = Boolean(bg.bookId && bg.isShared === false);
  if (scope === 'shared') return !isBookScoped;
  if (scope === 'book') {
    if (!isBookScoped) return false;
    // If an activeBook is selected, show assets belonging to that book (or all book-scoped if none active)
    return activeBook ? bg.bookId === activeBook.id : true;
  }
  return true;
}

function compareVariants(a: OrganizedBackgroundItem, b: OrganizedBackgroundItem): number {
  const aVar = (a.org.visualVariant || '').toLowerCase();
  const bVar = (b.org.visualVariant || '').toLowerCase();
  const aRank = aVar ? VARIANT_ORDER_MAP[aVar] ?? 100 : 0;
  const bRank = bVar ? VARIANT_ORDER_MAP[bVar] ?? 100 : 0;
  if (aRank !== bRank) return aRank - bRank;
  return a.asset.name.localeCompare(b.asset.name);
}

function compareItems(a: OrganizedBackgroundItem, b: OrganizedBackgroundItem, sortBy: BackgroundSortOrder): number {
  if (sortBy === 'recent') {
    const aTime = a.asset.createdAt || a.asset.updatedAt || 0;
    const bTime = b.asset.createdAt || b.asset.updatedAt || 0;
    if (bTime !== aTime) return bTime - aTime;
    return a.asset.name.localeCompare(b.asset.name);
  }
  if (sortBy === 'name_desc') {
    return b.asset.name.localeCompare(a.asset.name);
  }
  if (sortBy === 'location') {
    const locCmp = a.org.physicalLocation.localeCompare(b.org.physicalLocation);
    if (locCmp !== 0) return locCmp;
    return compareVariants(a, b);
  }
  return a.asset.name.localeCompare(b.asset.name);
}

/**
 * Groups, filters, and sorts BackgroundAssets by Category -> Physical Location -> Visual Variants.
 * Preserves every individual BackgroundAsset (never merges distinct assets).
 */
export function organizeBackgroundLibrary(
  backgrounds: BackgroundAsset[],
  options?: {
    searchQuery?: string;
    scopeFilter?: BackgroundScopeFilter;
    activeBook?: BookRecord | null;
    sortBy?: BackgroundSortOrder;
    includeEmptyCategories?: boolean;
    extraCustomCategories?: string[];
  }
): {
  categories: BackgroundCategoryGroup[];
  allFilteredItems: OrganizedBackgroundItem[];
  scopeCounts: { all: number; shared: number; book: number };
  categoryCountsForScope: Record<string, number>;
  totalLocationsCount: number;
} {
  const searchQuery = options?.searchQuery || '';
  const scopeFilter = options?.scopeFilter || 'all';
  const activeBook = options?.activeBook ?? null;
  const sortBy = options?.sortBy || 'name_asc';
  const includeEmptyCategories = options?.includeEmptyCategories ?? false;

  const allOrganized: OrganizedBackgroundItem[] = backgrounds.map((asset) => ({
    asset,
    org: resolveBackgroundOrganization(asset),
  }));

  // Compute scope counts across the full library (before search, for clean filter tabs)
  let sharedCount = 0;
  let bookCount = 0;
  for (const item of allOrganized) {
    if (item.org.isBookScoped) {
      if (!activeBook || item.asset.bookId === activeBook.id) {
        bookCount++;
      }
    } else {
      sharedCount++;
    }
  }
  const scopeCounts = {
    all: allOrganized.length,
    shared: sharedCount,
    book: bookCount,
  };

  // Items matching the current scope filter (used for category sidebar counts)
  const scopeMatched = allOrganized.filter((item) =>
    matchesBackgroundScope(item.asset, scopeFilter, activeBook)
  );

  const categoryCountsForScope: Record<string, number> = {};
  for (const item of scopeMatched) {
    categoryCountsForScope[item.org.category] =
      (categoryCountsForScope[item.org.category] || 0) + 1;
  }

  // Items matching BOTH scope filter and search query (searches across ALL categories)
  const allFilteredItems = scopeMatched
    .filter((item) => matchesBackgroundSearch(item, searchQuery))
    .sort((a, b) => compareItems(a, b, sortBy));

  const availableCategories = getAvailableSceneCategories(
    backgrounds,
    options?.extraCustomCategories
  );

  const byCategory = new Map<string, OrganizedBackgroundItem[]>();
  for (const cat of availableCategories) {
    byCategory.set(cat, []);
  }
  for (const item of allFilteredItems) {
    const list = byCategory.get(item.org.category) || [];
    list.push(item);
    byCategory.set(item.org.category, list);
  }

  const allUniqueLocationKeys = new Set<string>();
  const categories: BackgroundCategoryGroup[] = [];

  for (const [category, items] of byCategory.entries()) {
    if (!includeEmptyCategories && items.length === 0) continue;

    // Group items by physicalLocationKey within this category
    const locationMap = new Map<string, PhysicalLocationGroup>();
    for (const item of items) {
      allUniqueLocationKeys.add(`${category}::${item.org.physicalLocationKey}`);
      const existing = locationMap.get(item.org.physicalLocationKey);
      if (existing) {
        existing.variants.push(item);
        existing.hasMultipleVariants = existing.variants.length > 1;
      } else {
        locationMap.set(item.org.physicalLocationKey, {
          locationKey: item.org.physicalLocationKey,
          physicalLocation: item.org.physicalLocation,
          category,
          variants: [item],
          hasMultipleVariants: false,
        });
      }
    }

    const locations = Array.from(locationMap.values()).map((locGroup) => ({
      ...locGroup,
      variants: [...locGroup.variants].sort(compareVariants),
    }));

    // Sort physical location groups cleanly according to selected sort order
    locations.sort((a, b) => {
      if (sortBy === 'recent') {
        const aLatest = Math.max(...a.variants.map((v) => v.asset.createdAt || v.asset.updatedAt || 0));
        const bLatest = Math.max(...b.variants.map((v) => v.asset.createdAt || v.asset.updatedAt || 0));
        if (bLatest !== aLatest) return bLatest - aLatest;
      }
      if (sortBy === 'name_desc') {
        return b.physicalLocation.localeCompare(a.physicalLocation);
      }
      return a.physicalLocation.localeCompare(b.physicalLocation);
    });

    categories.push({
      category,
      isDefaultCategory: DEFAULT_SCENE_CATEGORIES.includes(category),
      count: items.length,
      locationCount: locations.length,
      locations,
      items,
    });
  }

  return {
    categories,
    allFilteredItems,
    scopeCounts,
    categoryCountsForScope,
    totalLocationsCount: allUniqueLocationKeys.size,
  };
}

/**
 * Produces a concise display label for a visual variant inside a physical location group.
 */
export function getVariantChipLabel(item: OrganizedBackgroundItem, groupSize: number): string {
  if (item.org.visualVariant) return item.org.visualVariant;
  if (groupSize > 1) {
    // If asset name contains more info than physicalLocation, extract remainder cleanly
    const locLower = item.org.physicalLocation.toLowerCase();
    const nameLower = item.asset.name.toLowerCase();
    if (nameLower.startsWith(locLower) && item.asset.name.length > item.org.physicalLocation.length) {
      const rest = item.asset.name
        .slice(item.org.physicalLocation.length)
        .replace(/^[\s–—\-/:()]+/, '')
        .replace(/[)\s]+$/, '')
        .trim();
      if (rest) return rest;
    }
    return 'Default';
  }
  return '';
}

/**
 * Formats a clean label for dropdowns/selectors that preserves both the physical location
 * and visual variant clearly.
 */
export function formatBackgroundDisplayTitle(item: OrganizedBackgroundItem): string {
  if (item.org.visualVariant) {
    // Avoid duplicating variant if physicalLocation already ends with it
    const locLower = item.org.physicalLocation.toLowerCase();
    const varLower = item.org.visualVariant.toLowerCase();
    if (locLower.endsWith(varLower)) {
      return item.org.physicalLocation;
    }
    return `${item.org.physicalLocation} – ${item.org.visualVariant}`;
  }
  return item.asset.name || item.org.physicalLocation;
}

export interface PhysicalLocationVariantMatch {
  matched: boolean;
  physicalLocation: string;
  physicalLocationKey: string;
  category: string;
  matchedBackground: BackgroundAsset | null;
  visualVariant: string;
  availableVariants: OrganizedBackgroundItem[];
  matchReason: string;
}

function extractVariantCueScoresFromContext(params: {
  preferredVariant?: string | null;
  timeOfDay?: string | null;
  narrativeText?: string | null;
}): Map<string, number> {
  const scores = new Map<string, number>();
  const addScore = (token: string, pts: number) => {
    const key = token.toLowerCase();
    scores.set(key, Math.max(scores.get(key) || 0, pts));
  };

  if (params.preferredVariant && params.preferredVariant.trim()) {
    addScore(params.preferredVariant.trim(), 100);
  }

  const text = (params.narrativeText || '').toLowerCase();
  if (text) {
    if (/\b(?:midnight|past\s+midnight|dead\s+of\s+night|witching\s+hour)\b/.test(text)) {
      addScore('midnight', 85);
      addScore('night', 65);
      addScore('late night', 75);
    } else if (
      /\b(?:night|nighttime|moonlight|moonlit|starlight|starry|pitch\s+black|after\s+curfew|torchlight\s+in\s+the\s+dark)\b/.test(
        text
      )
    ) {
      addScore('night', 80);
      addScore('midnight', 60);
      addScore('evening', 40);
    }

    if (/\b(?:dawn|daybreak|sunrise|first\s+light)\b/.test(text)) {
      addScore('dawn', 80);
      addScore('sunrise', 80);
      addScore('morning', 65);
    } else if (/\b(?:morning|breakfast|early\s+sun|morning\s+light)\b/.test(text)) {
      addScore('morning', 75);
      addScore('day', 45);
    }

    if (/\b(?:sunset|sundown|dusk|twilight|amber\s+sky|fading\s+light)\b/.test(text)) {
      addScore('sunset', 80);
      addScore('dusk', 80);
      addScore('twilight', 75);
      addScore('evening', 65);
    } else if (/\b(?:evening|dinner|supper|candlelight|candlelit)\b/.test(text)) {
      addScore('evening', 75);
      addScore('candlelight', 70);
      addScore('dusk', 50);
      addScore('night', 40);
    }

    if (/\b(?:afternoon|midday|noon|bright\s+sunlight|sunny\s+day|daylight)\b/.test(text)) {
      addScore('afternoon', 70);
      addScore('day', 65);
      addScore('daytime', 65);
      addScore('sunny', 60);
    }

    if (/\b(?:rain|raining|rainstorm|downpour|pouring|storm|stormy|thunder|lightning)\b/.test(text)) {
      addScore('rain', 82);
      addScore('rainy', 82);
      addScore('storm', 82);
      addScore('stormy', 82);
    }
    if (/\b(?:snow|snowing|snowy|blizzard|frost|winter)\b/.test(text)) {
      addScore('snow', 82);
      addScore('snowy', 82);
      addScore('winter', 78);
    }
    if (/\b(?:fog|foggy|mist|misty)\b/.test(text)) {
      addScore('fog', 78);
      addScore('foggy', 78);
      addScore('mist', 76);
      addScore('misty', 76);
    }
  }

  const tod = (params.timeOfDay || '').trim().toLowerCase();
  if (tod === 'morning') {
    addScore('morning', 55);
    addScore('dawn', 45);
    addScore('sunrise', 45);
    addScore('day', 35);
    addScore('daytime', 35);
  } else if (tod === 'afternoon' || tod === 'day') {
    addScore('afternoon', 55);
    addScore('day', 52);
    addScore('daytime', 52);
    addScore('default', 40);
  } else if (tod === 'evening') {
    addScore('evening', 55);
    addScore('dusk', 50);
    addScore('sunset', 50);
    addScore('twilight', 45);
    addScore('night', 30);
  } else if (tod === 'night') {
    addScore('night', 55);
    addScore('midnight', 50);
    addScore('nighttime', 55);
    addScore('late night', 48);
    addScore('evening', 25);
  }

  return scores;
}

function scoreVariantForContext(
  item: OrganizedBackgroundItem,
  cueScores: Map<string, number>
): number {
  const variantText = (item.org.visualVariant || '').trim().toLowerCase();
  const nameLower = (item.asset.name || '').toLowerCase();
  const tagsLower = (item.asset.tags || []).map((t) => t.toLowerCase());
  const idLower = (item.asset.id || '').toLowerCase();

  let best = 0;
  for (const [cue, pts] of cueScores.entries()) {
    if (variantText && (variantText === cue || variantText.includes(cue))) {
      best = Math.max(best, pts + 15);
    } else if (tagsLower.includes(cue)) {
      best = Math.max(best, pts + 5);
    } else if (idLower.endsWith(`_${cue.replace(/\s+/g, '_')}`) || nameLower.includes(cue)) {
      best = Math.max(best, pts);
    }
  }

  // Mild preference for a neutral/default/day variant when no contextual cues matched
  if (best === 0) {
    if (!variantText || variantText === 'default' || variantText === 'day' || variantText === 'daytime') {
      best = 10;
    } else if (variantText === 'afternoon' || variantText === 'morning') {
      best = 6;
    }
  }

  return best;
}

/**
 * Resolves a physical location target against registered backgrounds WITHOUT ever fuzzy-matching
 * an unrelated location. When a physical location has multiple visual variants (Day / Midnight /
 * Morning / Rain / etc.), selects the variant that best fits the fictional time of day and
 * narrative lighting cues while preserving the canonical physical location metadata separately.
 */
export function resolvePhysicalLocationAndVariantMatch(params: {
  locationId?: string | null;
  locationName?: string | null;
  backgrounds: BackgroundAsset[];
  timeOfDay?: string | null;
  narrativeText?: string | null;
  preferredVariant?: string | null;
  preferContextualVariant?: boolean;
}): PhysicalLocationVariantMatch {
  const { backgrounds } = params;
  const rawId = (params.locationId || '').trim();
  const rawName = (params.locationName || '').trim();

  if ((!rawId && !rawName) || backgrounds.length === 0) {
    const fallbackName = rawName || rawId;
    return {
      matched: false,
      physicalLocation: fallbackName,
      physicalLocationKey: normalizeComparisonKey(fallbackName) || normalizeAssetSlug(fallbackName),
      category: 'Other / Custom',
      matchedBackground: null,
      visualVariant: '',
      availableVariants: [],
      matchReason: 'No registered backgrounds available to match.',
    };
  }

  const organizedItems: OrganizedBackgroundItem[] = backgrounds.map((asset) => ({
    asset,
    org: resolveBackgroundOrganization(asset),
  }));

  // Group all organized assets by canonical physicalLocationKey
  const byLocationKey = new Map<string, OrganizedBackgroundItem[]>();
  for (const item of organizedItems) {
    const key = item.org.physicalLocationKey;
    if (!key) continue;
    const arr = byLocationKey.get(key) || [];
    arr.push(item);
    byLocationKey.set(key, arr);
  }
  for (const [key, arr] of byLocationKey.entries()) {
    byLocationKey.set(key, [...arr].sort(compareVariants));
  }

  const cueScores = extractVariantCueScoresFromContext({
    preferredVariant: params.preferredVariant,
    timeOfDay: params.timeOfDay,
    narrativeText: params.narrativeText,
  });

  const pickBestVariant = (
    variants: OrganizedBackgroundItem[],
    explicitMatch?: OrganizedBackgroundItem | null
  ): { chosen: OrganizedBackgroundItem; reason: string } => {
    if (variants.length <= 1) {
      const only = explicitMatch || variants[0];
      return {
        chosen: only,
        reason: only.org.visualVariant
          ? `Matched "${only.org.physicalLocation}" (${only.org.visualVariant}).`
          : `Matched "${only.org.physicalLocation}".`,
      };
    }

    // If caller matched an exact background ID AND didn't ask to re-pick by contextual time/lighting,
    // honor the explicit variant unless contextual cues strongly prefer a different variant.
    if (explicitMatch && !params.preferContextualVariant && cueScores.size === 0) {
      return {
        chosen: explicitMatch,
        reason: `Exact background variant "${explicitMatch.asset.name}" selected.`,
      };
    }

    let bestItem = explicitMatch || variants[0];
    let bestScore = -1;
    for (const candidate of variants) {
      const score = scoreVariantForContext(candidate, cueScores);
      if (score > bestScore) {
        bestScore = score;
        bestItem = candidate;
      }
    }

    if (explicitMatch && !params.preferContextualVariant && bestScore <= 10) {
      return {
        chosen: explicitMatch,
        reason: `Exact background variant "${explicitMatch.asset.name}" selected.`,
      };
    }

    const variantLabel = bestItem.org.visualVariant || 'Default';
    return {
      chosen: bestItem,
      reason:
        cueScores.size > 0
          ? `Matched physical location "${bestItem.org.physicalLocation}" and selected "${variantLabel}" variant for current time/scene context.`
          : `Matched physical location "${bestItem.org.physicalLocation}" (${variantLabel} variant).`,
    };
  };

  // 1. Exact background ID match first
  if (rawId) {
    const idLower = rawId.toLowerCase();
    const idSlug = normalizeAssetSlug(rawId);
    const exactIdItem = organizedItems.find(
      (i) => i.asset.id.toLowerCase() === idLower || normalizeAssetSlug(i.asset.id) === idSlug
    );
    if (exactIdItem) {
      const variants = byLocationKey.get(exactIdItem.org.physicalLocationKey) || [exactIdItem];
      const { chosen, reason } = pickBestVariant(variants, exactIdItem);
      return {
        matched: true,
        physicalLocation: chosen.org.physicalLocation,
        physicalLocationKey: chosen.org.physicalLocationKey,
        category: chosen.org.category,
        matchedBackground: chosen.asset,
        visualVariant: chosen.org.visualVariant || '',
        availableVariants: variants,
        matchReason: reason,
      };
    }
  }

  // 2. Parse candidate physical location (stripping any variant suffix like "Black Lake - Night")
  const candidates = [rawName, rawId].filter(Boolean);
  for (const cand of candidates) {
    const parsed = inferPhysicalLocationAndVariant(cand);
    const candKeys = Array.from(
      new Set(
        [
          normalizeComparisonKey(cand),
          normalizeComparisonKey(parsed.physicalLocation),
          normalizeAssetSlug(cand),
          normalizeAssetSlug(parsed.physicalLocation),
        ].filter(Boolean)
      )
    );

    if (parsed.visualVariant && !params.preferredVariant) {
      cueScores.set(parsed.visualVariant.toLowerCase(), 100);
    }

    // 2a. Match against canonical physicalLocationKey / physicalLocation
    for (const [locKey, variants] of byLocationKey.entries()) {
      const first = variants[0];
      const locSlug = normalizeAssetSlug(first.org.physicalLocation);
      if (candKeys.includes(locKey) || candKeys.includes(locSlug)) {
        const { chosen, reason } = pickBestVariant(variants, null);
        return {
          matched: true,
          physicalLocation: chosen.org.physicalLocation,
          physicalLocationKey: chosen.org.physicalLocationKey,
          category: chosen.org.category,
          matchedBackground: chosen.asset,
          visualVariant: chosen.org.visualVariant || '',
          availableVariants: variants,
          matchReason: reason,
        };
      }
    }

    // 2b. Match against exact background name (without parentheticals) or explicit aliases
    const aliasOrNameItem = organizedItems.find((item) => {
      const cleanName = item.asset.name.replace(/\([^)]*\)/g, '').trim();
      const nameKey = normalizeComparisonKey(cleanName);
      const nameSlug = normalizeAssetSlug(cleanName);
      if (candKeys.includes(nameKey) || candKeys.includes(nameSlug)) {
        return true;
      }
      if (item.asset.aliases && item.asset.aliases.length > 0) {
        return item.asset.aliases.some((alias) => {
          const aKey = normalizeComparisonKey(alias);
          const aSlug = normalizeAssetSlug(alias);
          return candKeys.includes(aKey) || candKeys.includes(aSlug);
        });
      }
      return false;
    });

    if (aliasOrNameItem) {
      const variants = byLocationKey.get(aliasOrNameItem.org.physicalLocationKey) || [
        aliasOrNameItem,
      ];
      const { chosen, reason } = pickBestVariant(variants, aliasOrNameItem);
      return {
        matched: true,
        physicalLocation: chosen.org.physicalLocation,
        physicalLocationKey: chosen.org.physicalLocationKey,
        category: chosen.org.category,
        matchedBackground: chosen.asset,
        visualVariant: chosen.org.visualVariant || '',
        availableVariants: variants,
        matchReason: reason,
      };
    }
  }

  // No strict match found — NEVER substitute an unrelated registered background
  const fallbackParsed = inferPhysicalLocationAndVariant(rawName || rawId);
  const fallbackPhys = fallbackParsed.physicalLocation || rawName || rawId;
  return {
    matched: false,
    physicalLocation: fallbackPhys,
    physicalLocationKey: normalizeComparisonKey(fallbackPhys) || normalizeAssetSlug(fallbackPhys),
    category: 'Other / Custom',
    matchedBackground: null,
    visualVariant: fallbackParsed.visualVariant || '',
    availableVariants: [],
    matchReason: `Destination "${fallbackPhys}" has no registered background in the Scene Backgrounds Library.`,
  };
}

/**
 * Returns all registered visual variants belonging to the same physical location as the
 * provided background or physical location name/ID.
 */
export function getVariantsForPhysicalLocation(
  target: {
    background?: BackgroundAsset | null;
    locationId?: string | null;
    locationName?: string | null;
  },
  backgrounds: BackgroundAsset[]
): OrganizedBackgroundItem[] {
  if (!backgrounds || backgrounds.length === 0) return [];
  if (target.background) {
    const targetOrg = resolveBackgroundOrganization(target.background);
    return backgrounds
      .map((asset) => ({ asset, org: resolveBackgroundOrganization(asset) }))
      .filter((item) => item.org.physicalLocationKey === targetOrg.physicalLocationKey)
      .sort(compareVariants);
  }
  const match = resolvePhysicalLocationAndVariantMatch({
    locationId: target.locationId,
    locationName: target.locationName,
    backgrounds,
  });
  return match.availableVariants;
}

/**
 * Returns true if two background IDs or location names refer to the SAME physical location
 * (even when they are different visual variants, e.g. "Dormitory Bedroom - Day" vs
 * "Dormitory Bedroom - Midnight"). Distinct sub-locations (e.g. "Great Hall" vs
 * "Great Hall Corridor") always return false.
 */
export function arePhysicalLocationsEquivalent(
  a?: string | null,
  b?: string | null,
  backgrounds: BackgroundAsset[] = []
): boolean {
  const aTrim = (a || '').trim();
  const bTrim = (b || '').trim();
  if (!aTrim || !bTrim) return false;

  const aKeyRaw = normalizeComparisonKey(aTrim);
  const bKeyRaw = normalizeComparisonKey(bTrim);
  if (aKeyRaw && bKeyRaw && aKeyRaw === bKeyRaw) return true;

  if (backgrounds.length > 0) {
    const aMatch = resolvePhysicalLocationAndVariantMatch({
      locationId: aTrim,
      locationName: aTrim,
      backgrounds,
    });
    const bMatch = resolvePhysicalLocationAndVariantMatch({
      locationId: bTrim,
      locationName: bTrim,
      backgrounds,
    });
    if (aMatch.matched && bMatch.matched && aMatch.physicalLocationKey === bMatch.physicalLocationKey) {
      return true;
    }
  }

  const aParsed = inferPhysicalLocationAndVariant(aTrim);
  const bParsed = inferPhysicalLocationAndVariant(bTrim);
  const aPhysKey = normalizeComparisonKey(aParsed.physicalLocation);
  const bPhysKey = normalizeComparisonKey(bParsed.physicalLocation);
  return Boolean(aPhysKey && bPhysKey && aPhysKey === bPhysKey);
}

/**
 * Serializes registered backgrounds grouped by Category -> Physical Location -> Visual Variants
 * for AI prompt context so the model understands physical locations, descriptions, and variants.
 */
export function formatRegisteredLocationsForPrompt(backgrounds: BackgroundAsset[]): string {
  if (!backgrounds || backgrounds.length === 0) {
    return 'none registered yet';
  }
  const grouped = organizeBackgroundLibrary(backgrounds, {
    scopeFilter: 'all',
    searchQuery: '',
    sortBy: 'name_asc',
    includeEmptyCategories: false,
  });

  const lines: string[] = [];
  for (const catGroup of grouped.categories) {
    for (const locGroup of catGroup.locations) {
      const variantsText = locGroup.variants
        .map((v) => {
          const variantLabel = v.org.visualVariant ? `${v.org.visualVariant} ` : '';
          return `${variantLabel}(id: ${v.asset.id})`;
        })
        .join(', ');
      const desc = locGroup.variants
        .map((v) => (v.asset.description || '').trim())
        .find(Boolean);
      const aliases = Array.from(
        new Set(
          locGroup.variants.flatMap((v) => (v.asset.aliases || []).map((a) => a.trim()).filter(Boolean))
        )
      ).slice(0, 4);
      const aliasPart = aliases.length > 0 ? ` | Aliases: ${aliases.join(', ')}` : '';
      const descPart = desc ? ` | Description: ${desc.slice(0, 140)}` : '';
      lines.push(
        `- [${catGroup.category}] Physical Location: "${locGroup.physicalLocation}" | Variants: [${variantsText}]${aliasPart}${descPart}`
      );
    }
  }
  return lines.join('\n');
}

