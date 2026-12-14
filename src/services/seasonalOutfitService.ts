import {
  AgeAppearanceEntry,
  AgeAppearanceVariant,
  AgeOutfitAsset,
  BackgroundAsset,
  BookOutfitSelectionSource,
  BookRecord,
  CharacterAsset,
  CharacterOuterwearLayerAsset,
  CharacterSeasonalOutfitConfig,
  ImportedStoryRecord,
  SceneEnvironmentType,
  StorySeason,
  StoryTimelineSnapshot,
} from '../types/vn';
import { parseFictionalCalendarDate } from './diaryTimelineService';
import { resolveBackgroundOrganization } from './backgroundOrganizationService';
import {
  resolveSceneEnvironment,
  resolveStoryPlayClock,
} from './storyVisualEnvironmentService';
import {
  DEFAULT_OUTFIT_SENTINEL,
  getBookCharacterAgeState,
  resolveActiveVariantForAgeEntry,
} from './characterAgeService';

export const STORY_SEASONS: StorySeason[] = ['spring', 'summer', 'autumn', 'winter'];

export const SEASON_LABELS: Record<StorySeason, string> = {
  spring: 'Spring',
  summer: 'Summer',
  autumn: 'Autumn',
  winter: 'Winter',
};

export interface ResolvedBookSeason {
  season: StorySeason | null;
  currentDate?: string;
  month?: number;
  source: 'time_engine' | 'story_timeline' | 'none';
}

export interface ClassifiedLocationEnvironment {
  environment: 'indoor' | 'outdoor';
  isOutdoor: boolean;
  source:
    | 'explicit_scene_environment'
    | 'explicit_background_environment'
    | 'explicit_background_tags'
    | 'outside_prefix_rule'
    | 'indoor_location_rule'
    | 'outdoor_location_rule'
    | 'category_grounds_rule'
    | 'default_indoor_fallback';
}

export interface EffectiveWinterOuterwear {
  active: boolean;
  jacket: CharacterOuterwearLayerAsset | null;
  scarf: CharacterOuterwearLayerAsset | null;
  jacketBlobId: string | null;
  scarfBlobId: string | null;
}

export interface ResolvedSeasonalOutfitResult {
  season: StorySeason | null;
  locationEnvironment: 'indoor' | 'outdoor';
  /** Effective outfitId to render/use (undefined => base appearance expressions) */
  effectiveOutfitId?: string;
  effectiveOutfitName: string;
  effectiveSource: BookOutfitSelectionSource;
  /** Whether a seasonal outfit was actually available & matched for the current season */
  matchedSeasonalOutfitId?: string;
  /** True when the current season had no configured outfit so default fallback was used */
  usedDefaultFallback: boolean;
  /** Layered winter outdoor outerwear (ONLY active in winter + outdoor) */
  winterOuterwear: EffectiveWinterOuterwear;
  reason: string;
}

const MONTH_NAME_FALLBACK_RE: { regex: RegExp; month: number }[] = [
  { regex: /\b(?:january|jan\.?)\b/i, month: 1 },
  { regex: /\b(?:february|feb\.?)\b/i, month: 2 },
  { regex: /\b(?:march|mar\.?)\b/i, month: 3 },
  { regex: /\b(?:april|apr\.?)\b/i, month: 4 },
  { regex: /\bmay\b/i, month: 5 },
  { regex: /\b(?:june|jun\.?)\b/i, month: 6 },
  { regex: /\b(?:july|jul\.?)\b/i, month: 7 },
  { regex: /\b(?:august|aug\.?)\b/i, month: 8 },
  { regex: /\b(?:september|sept\.?|sep\.?)\b/i, month: 9 },
  { regex: /\b(?:october|oct\.?)\b/i, month: 10 },
  { regex: /\b(?:november|nov\.?)\b/i, month: 11 },
  { regex: /\b(?:december|dec\.?)\b/i, month: 12 },
];

/**
 * Derives meteorological / Hogwarts calendar season strictly from a fictional date string.
 * - Spring: March (3), April (4), May (5)
 * - Summer: June (6), July (7), August (8)
 * - Autumn: September (9), October (10), November (11)
 * - Winter: December (12), January (1), February (2)
 */
export function deriveSeasonFromMonth(month?: number | null): StorySeason | null {
  if (!month || !Number.isFinite(month) || month < 1 || month > 12) return null;
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 8) return 'summer';
  if (month >= 9 && month <= 11) return 'autumn';
  return 'winter';
}

export function deriveSeasonFromDate(
  dateInput?: string | null,
  fallbackYear?: number
): { season: StorySeason | null; month?: number } {
  const raw = (dateInput || '').trim();
  if (!raw) return { season: null };

  const parsed = parseFictionalCalendarDate(raw, fallbackYear);
  if (parsed && parsed.month >= 1 && parsed.month <= 12) {
    return {
      season: deriveSeasonFromMonth(parsed.month),
      month: parsed.month,
    };
  }

  // Fallback for ISO partial YYYY-MM
  const isoPartial = raw.match(/^(\d{4})-(\d{1,2})\b/);
  if (isoPartial) {
    const m = parseInt(isoPartial[2], 10);
    if (m >= 1 && m <= 12) {
      return { season: deriveSeasonFromMonth(m), month: m };
    }
  }

  // Fallback for month-only strings like "December" or "Late October"
  for (const entry of MONTH_NAME_FALLBACK_RE) {
    if (entry.regex.test(raw)) {
      return { season: deriveSeasonFromMonth(entry.month), month: entry.month };
    }
  }

  return { season: null };
}

/**
 * Resolves the authoritative current fictional season from the existing Time Engine
 * (never guessed by AI).
 */
export function resolveBookSeason(params: {
  book?: BookRecord | null;
  story?: ImportedStoryRecord | null;
  timelineSnapshot?: StoryTimelineSnapshot | null;
}): ResolvedBookSeason {
  const clock = resolveStoryPlayClock({
    book: params.book,
    story: params.story,
    timelineSnapshot: params.timelineSnapshot,
  });

  const fallbackYear =
    params.timelineSnapshot?.currentStoryYear ||
    params.book?.storyTimeline?.currentStoryYear;

  const candidateDate =
    clock.currentDate ||
    params.book?.timeEngine?.currentDate ||
    params.timelineSnapshot?.currentStoryDate ||
    params.book?.storyTimeline?.currentStoryDate;

  if (!candidateDate) {
    return { season: null, source: 'none' };
  }

  const { season, month } = deriveSeasonFromDate(candidateDate, fallbackYear);
  const source: ResolvedBookSeason['source'] = params.book?.timeEngine?.currentDate
    ? 'time_engine'
    : 'story_timeline';

  return {
    season,
    currentDate: candidateDate,
    month,
    source: season ? source : 'none',
  };
}

/**
 * Explicit outside-prefix cues (e.g., "Outside the Great Hall", "Outside Hagrid's Hut",
 * "Exterior of the Three Broomsticks") that mark an outdoor location even though an
 * indoor building name appears inside the label.
 */
const EXPLICIT_OUTSIDE_PREFIX_RE =
  /\b(?:outside(?:\s+of)?|exterior(?:\s+of)?|in\s+front\s+of|out\s+front\s+of|steps\s+of|entrance\s+courtyard)\b/i;

/**
 * Indoor location indicators (evaluated BEFORE broad outdoor keywords so e.g.
 * "Hogsmeade - Three Broomsticks" or "Hagrid's Hut Interior" classifies as indoor).
 */
const EXPLICIT_INDOOR_LOCATION_RE =
  /\b(?:great\s+hall|common\s+room|dormitor(?:y|ies)|bedroom|sleeping\s+quarters|classroom|class\s+room|potions|charms|transfiguration|herbology|greenhouse|defence\s+against\s+the\s+dark\s+arts|defense\s+against\s+the\s+dark\s+arts|dada|divination|arithmancy|ancient\s+runes|astronomy\s+classroom|history\s+of\s+magic|muggle\s+studies|library|restricted\s+section|corridor|hallway|passageway|staircase|grand\s+staircase|entrance\s+hall|hospital\s+wing|infirmary|dungeon|dungeons|office|headmaster['’]?s\s+office|study|kitchen|kitchens|room\s+of\s+requirement|chamber\s+of\s+secrets|trophy\s+room|staff\s+room|staffroom|prefects?['’]?\s+bathroom|bathroom|lavatory|three\s+broomsticks|hog['’]?s\s+head|honeydukes|zonko['’]?s|madam\s+puddifoot|gladrags|dervish\s+and\s+banges|scirvenshaft|shrieking\s+shack\s+interior|hut\s+interior|inside\s+hagrid|compartment|train\s+car|train\s+carriage|hogwarts\s+express|tavern|pub|inn|shop|store|parlour|parlor|living\s+room|dining\s+room|drawing\s+room|attic|cellar|basement|vault|gringotts\s+hall|ollivanders|flourish\s+and\s+blotts|leaky\s+cauldron|indoor|indoors|interior|inside\s+the)\b/i;

/**
 * Outdoor location indicators (grounds, lakes, forests, courtyards, streets, stations, pitches).
 */
const EXPLICIT_OUTDOOR_LOCATION_RE =
  /\b(?:grounds|hogwarts\s+grounds|black\s+lake|lake\s+shore|lakeshore|shoreline|shore|forbidden\s+forest|dark\s+forest|forest|woods|woodland|courtyard|clock\s+tower\s+courtyard|transfiguration\s+courtyard|paved\s+courtyard|quadrangle|quad|quidditch\s+pitch|quidditch\s+grounds|quidditch\s+field|quidditch\s+stadium|pitch|stadium|stone\s+bridge|wooden\s+bridge|covered\s+bridge|viaduct|bridge|garden|gardens|meadow|lawn|hillside|hill|whomping\s+willow|castle\s+gates|front\s+gates|iron\s+gates|gates|hogsmeade\s+village|hogsmeade\s+street|hogsmeade\s+road|hogsmeade\s+square|high\s+street|main\s+street|snowy\s+street|village\s+street|village\s+path|village\s+square|hogsmeade\s+station|station\s+platform|train\s+platform|platform\s+9|diagon\s+alley|knockturn\s+alley|alleyway|alley|road|pathway|footpath|snowy\s+path|trail|cliff|pier|dock|boathouse\s+dock|balcony|terrace|battlements|rooftop|open\s+air|outdoor|outdoors|exterior|hogsmeade)\b/i;

/**
 * Classifies whether the ACTUAL current physical location is indoor or outdoor.
 * IMPORTANT: Only inspects active scene/background/location metadata — NEVER dialogue or narration text.
 */
export function classifyLocationIndoorOutdoor(params: {
  background?: BackgroundAsset | null;
  sceneEnvironment?: SceneEnvironmentType;
  locationName?: string;
  locationDescription?: string;
  backgroundId?: string;
}): ClassifiedLocationEnvironment {
  // 1. Respect explicit scene/background/tag metadata first
  if (params.sceneEnvironment === 'outdoor' || params.sceneEnvironment === 'indoor') {
    return {
      environment: params.sceneEnvironment,
      isOutdoor: params.sceneEnvironment === 'outdoor',
      source: 'explicit_scene_environment',
    };
  }

  if (
    params.background?.environment === 'outdoor' ||
    params.background?.environment === 'indoor'
  ) {
    return {
      environment: params.background.environment,
      isOutdoor: params.background.environment === 'outdoor',
      source: 'explicit_background_environment',
    };
  }

  const resolvedFromMeta = resolveSceneEnvironment({
    sceneEnvironment: params.sceneEnvironment,
    background: params.background,
  });
  if (resolvedFromMeta.environment === 'outdoor' || resolvedFromMeta.environment === 'indoor') {
    return {
      environment: resolvedFromMeta.environment,
      isOutdoor: resolvedFromMeta.environment === 'outdoor',
      source: 'explicit_background_tags',
    };
  }

  // 2. Classify from actual current physical location name/id/organization
  const primaryLocationText = [
    params.background?.physicalLocation,
    params.locationName,
    params.background?.name,
    params.backgroundId ? params.backgroundId.replace(/[_-]+/g, ' ') : '',
  ]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join(' · ');

  const secondaryDescriptionText = [
    params.background?.description,
    params.locationDescription,
  ]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join(' · ');

  const combinedText = [primaryLocationText, secondaryDescriptionText]
    .filter(Boolean)
    .join(' · ');

  if (primaryLocationText && EXPLICIT_OUTSIDE_PREFIX_RE.test(primaryLocationText)) {
    return {
      environment: 'outdoor',
      isOutdoor: true,
      source: 'outside_prefix_rule',
    };
  }

  if (primaryLocationText && EXPLICIT_INDOOR_LOCATION_RE.test(primaryLocationText)) {
    return {
      environment: 'indoor',
      isOutdoor: false,
      source: 'indoor_location_rule',
    };
  }

  if (primaryLocationText && EXPLICIT_OUTDOOR_LOCATION_RE.test(primaryLocationText)) {
    return {
      environment: 'outdoor',
      isOutdoor: true,
      source: 'outdoor_location_rule',
    };
  }

  // Check background category organization (e.g. "Hogwarts – Grounds")
  if (params.background) {
    const org = resolveBackgroundOrganization(params.background);
    if (org.category === 'Hogwarts – Grounds') {
      if (combinedText && /\b(?:interior|inside|greenhouse)\b/i.test(combinedText)) {
        return {
          environment: 'indoor',
          isOutdoor: false,
          source: 'indoor_location_rule',
        };
      }
      return {
        environment: 'outdoor',
        isOutdoor: true,
        source: 'category_grounds_rule',
      };
    }
    if (
      org.category === 'Hogwarts – Classrooms' ||
      org.category === 'Hogwarts – Dormitories' ||
      org.category === 'Hogwarts – Common Areas'
    ) {
      return {
        environment: 'indoor',
        isOutdoor: false,
        source: 'indoor_location_rule',
      };
    }
  }

  // Check secondary description if primary location name was generic
  if (secondaryDescriptionText) {
    if (EXPLICIT_OUTSIDE_PREFIX_RE.test(secondaryDescriptionText)) {
      return {
        environment: 'outdoor',
        isOutdoor: true,
        source: 'outside_prefix_rule',
      };
    }
    if (EXPLICIT_INDOOR_LOCATION_RE.test(secondaryDescriptionText)) {
      return {
        environment: 'indoor',
        isOutdoor: false,
        source: 'indoor_location_rule',
      };
    }
    if (EXPLICIT_OUTDOOR_LOCATION_RE.test(secondaryDescriptionText)) {
      return {
        environment: 'outdoor',
        isOutdoor: true,
        source: 'outdoor_location_rule',
      };
    }
  }

  // Safe default: indoor (never falsely apply winter outdoor coats indoors)
  return {
    environment: 'indoor',
    isOutdoor: false,
    source: 'default_indoor_fallback',
  };
}

function getActiveAgeEntryAndVariant(
  char: CharacterAsset,
  activeBook?: BookRecord | null,
  allBooks?: BookRecord[]
): {
  entry?: AgeAppearanceEntry;
  variant?: AgeAppearanceVariant;
  outfits: Record<string, AgeOutfitAsset>;
  defaultOutfitId?: string;
} {
  const bookState = getBookCharacterAgeState(activeBook, char, allBooks);
  const effectiveAge =
    bookState.currentAppearanceAge ??
    bookState.currentAge ??
    char.currentAppearanceAge ??
    char.currentAge;

  const entry =
    typeof effectiveAge === 'number'
      ? char.ageAppearances?.[String(effectiveAge)]
      : undefined;

  if (!entry) {
    return { outfits: {} };
  }

  const variant = resolveActiveVariantForAgeEntry(entry, bookState.activeAppearanceId);
  const outfits: Record<string, AgeOutfitAsset> = variant?.outfits || entry.outfits || {};
  const explicitDefault = variant?.defaultOutfitId || entry.defaultOutfitId;
  const flaggedDefault = (Object.values(outfits) as AgeOutfitAsset[]).find((o) => o.isDefault)?.id;
  const defaultOutfitId =
    explicitDefault && outfits[explicitDefault]
      ? explicitDefault
      : flaggedDefault && outfits[flaggedDefault]
      ? flaggedDefault
      : undefined;

  return { entry, variant: variant ?? undefined, outfits, defaultOutfitId };
}

/**
 * Reads the merged seasonal outfit configuration & winter outerwear assets for a character's
 * active age/variant (variant overrides age entry overrides character-level config).
 */
export function getEffectiveSeasonalOutfitConfig(
  char: CharacterAsset,
  activeBook?: BookRecord | null,
  allBooks?: BookRecord[]
): {
  seasonOutfitIds: Partial<Record<StorySeason, string>>;
  winterOuterwear: {
    jacket?: CharacterOuterwearLayerAsset;
    scarf?: CharacterOuterwearLayerAsset;
  };
  outfits: Record<string, AgeOutfitAsset>;
  defaultOutfitId?: string;
} {
  const { entry, variant, outfits, defaultOutfitId } = getActiveAgeEntryAndVariant(
    char,
    activeBook,
    allBooks
  );

  const configs: (CharacterSeasonalOutfitConfig | undefined)[] = [
    char.seasonalOutfitConfig,
    entry?.seasonalOutfitConfig,
    variant?.seasonalOutfitConfig,
  ];

  const mergedSeasonOutfitIds: Partial<Record<StorySeason, string>> = {};
  let jacket: CharacterOuterwearLayerAsset | undefined;
  let scarf: CharacterOuterwearLayerAsset | undefined;

  for (const cfg of configs) {
    if (!cfg) continue;
    if (cfg.seasonOutfitIds) {
      for (const s of STORY_SEASONS) {
        const oid = cfg.seasonOutfitIds[s];
        if (oid) {
          mergedSeasonOutfitIds[s] = oid;
        }
      }
    }
    if (cfg.winterOuterwear?.jacket?.blobId) {
      jacket = cfg.winterOuterwear.jacket;
    }
    if (cfg.winterOuterwear?.scarf?.blobId) {
      scarf = cfg.winterOuterwear.scarf;
    }
  }

  // Also honor outfit.seasons tags as a fallback when no explicit seasonOutfitIds mapping is set
  for (const s of STORY_SEASONS) {
    const mappedId = mergedSeasonOutfitIds[s];
    if (mappedId && outfits[mappedId] && Object.keys(outfits[mappedId].expressions || {}).length > 0) {
      continue;
    }
    // Clear stale/deleted explicit mapping
    delete mergedSeasonOutfitIds[s];

    // Check if any uploaded outfit on this appearance is tagged with this season
    const taggedOutfit = Object.values(outfits).find(
      (o) =>
        Array.isArray(o.seasons) &&
        o.seasons.includes(s) &&
        Object.keys(o.expressions || {}).length > 0
    );
    if (taggedOutfit) {
      mergedSeasonOutfitIds[s] = taggedOutfit.id;
    }
  }

  return {
    seasonOutfitIds: mergedSeasonOutfitIds,
    winterOuterwear: {
      ...(jacket ? { jacket } : {}),
      ...(scarf ? { scarf } : {}),
    },
    outfits,
    defaultOutfitId,
  };
}

/**
 * Resolves the character's winter outerwear overlay assets.
 * RULE: Winter outerwear is ONLY active when season === 'winter' AND locationEnvironment === 'outdoor'.
 * Jacket and scarf are completely independent and optional — never invented if not uploaded.
 */
export function resolveWinterOuterwearLayers(params: {
  character: CharacterAsset;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  season: StorySeason | null;
  locationEnvironment: 'indoor' | 'outdoor';
}): EffectiveWinterOuterwear {
  if (params.season !== 'winter' || params.locationEnvironment !== 'outdoor') {
    return {
      active: false,
      jacket: null,
      scarf: null,
      jacketBlobId: null,
      scarfBlobId: null,
    };
  }

  const effective = getEffectiveSeasonalOutfitConfig(
    params.character,
    params.activeBook,
    params.allBooks
  );

  const jacket = effective.winterOuterwear.jacket?.blobId
    ? effective.winterOuterwear.jacket
    : null;
  const scarf = effective.winterOuterwear.scarf?.blobId
    ? effective.winterOuterwear.scarf
    : null;

  return {
    active: Boolean(jacket || scarf),
    jacket,
    scarf,
    jacketBlobId: jacket?.blobId || null,
    scarfBlobId: scarf?.blobId || null,
  };
}

/**
 * Resolves the character's effective outfit and optional winter outdoor overlay layers
 * using a strict, deterministic, non-destructive priority order:
 *
 *   1. Manual Override (`manual_override`)
 *   2. Scene-Required Contextual / AI-Validated Activity Outfit (`contextual` | `ai_validated`)
 *   3. Seasonal Outfit (`seasonal`) — derived from Time Engine fictional date
 *   4. Default Outfit (`default`) — guaranteed fallback (never leaves character without an outfit)
 *
 * Orthogonally, winter outerwear (jacket and/or scarf) layers OVER the active outfit
 * ONLY when `season === 'winter' && locationEnvironment === 'outdoor'`.
 */
export function resolveSeasonalOutfitAndOuterwear(params: {
  character: CharacterAsset;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  season: StorySeason | null;
  locationEnvironment: 'indoor' | 'outdoor';
  /** Currently active/selected outfit ID from placement or book state (if any) */
  currentOutfitId?: string;
  /** Provenance of currentOutfitId */
  currentOutfitSource?: BookOutfitSelectionSource;
}): ResolvedSeasonalOutfitResult {
  const effectiveConfig = getEffectiveSeasonalOutfitConfig(
    params.character,
    params.activeBook,
    params.allBooks
  );
  const { outfits, defaultOutfitId, seasonOutfitIds } = effectiveConfig;

  const winterOuterwear = resolveWinterOuterwearLayers({
    character: params.character,
    activeBook: params.activeBook,
    allBooks: params.allBooks,
    season: params.season,
    locationEnvironment: params.locationEnvironment,
  });

  const cleanCurrentOutfitId =
    params.currentOutfitId && params.currentOutfitId !== DEFAULT_OUTFIT_SENTINEL
      ? params.currentOutfitId
      : undefined;
  const currentOutfitAsset = cleanCurrentOutfitId ? outfits[cleanCurrentOutfitId] : undefined;
  const isCurrentOutfitValid = Boolean(
    currentOutfitAsset && Object.keys(currentOutfitAsset.expressions || {}).length > 0
  );

  // Priority 1 & 2: Respect manual override and contextual/AI-validated activity outfits
  if (
    isCurrentOutfitValid &&
    (params.currentOutfitSource === 'manual_override' ||
      params.currentOutfitSource === 'contextual' ||
      params.currentOutfitSource === 'ai_validated')
  ) {
    return {
      season: params.season,
      locationEnvironment: params.locationEnvironment,
      effectiveOutfitId: currentOutfitAsset!.id,
      effectiveOutfitName: currentOutfitAsset!.name,
      effectiveSource: params.currentOutfitSource,
      usedDefaultFallback: false,
      winterOuterwear,
      reason: `Preserved ${params.currentOutfitSource} outfit "${currentOutfitAsset!.name}" over seasonal default.`,
    };
  }

  // Priority 3: Seasonal outfit derived from Time Engine fictional date
  if (params.season) {
    const seasonalOutfitId = seasonOutfitIds[params.season];
    const seasonalAsset = seasonalOutfitId ? outfits[seasonalOutfitId] : undefined;
    if (seasonalAsset && Object.keys(seasonalAsset.expressions || {}).length > 0) {
      return {
        season: params.season,
        locationEnvironment: params.locationEnvironment,
        effectiveOutfitId: seasonalAsset.id,
        effectiveOutfitName: seasonalAsset.name,
        effectiveSource: 'seasonal',
        matchedSeasonalOutfitId: seasonalAsset.id,
        usedDefaultFallback: false,
        winterOuterwear,
        reason: `Selected ${SEASON_LABELS[params.season]} seasonal outfit "${seasonalAsset.name}".`,
      };
    }
  }

  // Priority 4: Guaranteed Default Outfit fallback (never leaves character without an outfit)
  const defaultAsset = defaultOutfitId ? outfits[defaultOutfitId] : undefined;
  if (defaultAsset && Object.keys(defaultAsset.expressions || {}).length > 0) {
    return {
      season: params.season,
      locationEnvironment: params.locationEnvironment,
      effectiveOutfitId: defaultAsset.id,
      effectiveOutfitName: defaultAsset.name,
      effectiveSource: 'default',
      usedDefaultFallback: Boolean(params.season),
      winterOuterwear,
      reason: params.season
        ? `No ${SEASON_LABELS[params.season]} outfit configured — using default outfit "${defaultAsset.name}".`
        : `Using default outfit "${defaultAsset.name}".`,
    };
  }

  return {
    season: params.season,
    locationEnvironment: params.locationEnvironment,
    effectiveOutfitId: undefined,
    effectiveOutfitName: 'Default Appearance',
    effectiveSource: 'default',
    usedDefaultFallback: Boolean(params.season),
    winterOuterwear,
    reason: params.season
      ? `No ${SEASON_LABELS[params.season]} outfit configured — using base default appearance.`
      : 'Using base default appearance.',
  };
}
