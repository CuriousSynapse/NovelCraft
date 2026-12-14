import {
  AgeOutfitAsset,
  BackgroundAsset,
  BookCharacterAgeState,
  BookCharacterOutfitState,
  BookRecord,
  CharacterAsset,
  OutfitCategory,
  SceneEnvironmentType,
  StoryTimelineSnapshot,
  TurnOutfitDecisionRecord,
  TurnOutfitProposal,
} from '../types/vn';
import {
  getBookCharacterAgeState,
  getSortedAppearanceAges,
  hasEntrySprites,
  resolveActiveVariantForAgeEntry,
} from './characterAgeService';
import {
  classifyLocationIndoorOutdoor,
  resolveBookSeason,
  resolveSeasonalOutfitAndOuterwear,
  SEASON_LABELS,
} from './seasonalOutfitService';

export const OUTFIT_CATEGORY_LABELS: Record<OutfitCategory, string> = {
  school_uniform: 'School Uniform',
  quidditch_uniform: 'Quidditch Uniform',
  casual: 'Casual',
  formal: 'Formal',
  sleepwear: 'Sleepwear',
  sports_training: 'Sports / Training',
  custom: 'Custom',
};

export const OUTFIT_CATEGORIES: OutfitCategory[] = [
  'school_uniform',
  'quidditch_uniform',
  'casual',
  'formal',
  'sleepwear',
  'sports_training',
  'custom',
];

const DEFAULT_TAGS_BY_CATEGORY: Record<OutfitCategory, string[]> = {
  school_uniform: ['classroom', 'school', 'great hall', 'library', 'lessons'],
  quidditch_uniform: ['quidditch practice', 'quidditch match', 'quidditch pitch'],
  casual: ['weekend', 'free time', 'hogsmeade', 'casual'],
  formal: ['special event', 'ball', 'yule ball', 'banquet', 'formal'],
  sleepwear: ['bedroom', 'dormitory', 'sleep', 'bedtime'],
  sports_training: ['training', 'sports', 'dueling practice', 'workout'],
  custom: [],
};

export interface NormalizedOutfitEntry {
  id: string;
  name: string;
  description?: string;
  category: OutfitCategory;
  contextTags: string[];
  isDefault: boolean;
  expressionCount: number;
  raw: AgeOutfitAsset;
}

export interface CharacterOutfitCatalog {
  characterId: string;
  characterName: string;
  age?: number | null;
  variantId?: string | null;
  explicitDefaultOutfitId?: string;
  hasBaseDefault: boolean;
  defaultDisplayName: string;
  outfits: NormalizedOutfitEntry[];
  bookState: ReturnType<typeof getBookCharacterAgeState>;
}

export interface SceneOutfitContextSignals {
  settingText: string;
  locationLabel?: string;
  isQuidditchActive: boolean;
  quidditchEnded: boolean;
  isSportsTrainingActive: boolean;
  sportsEnded: boolean;
  isSleepwearActive: boolean;
  sleepEnded: boolean;
  isFormalActive: boolean;
  formalEnded: boolean;
  isSchoolSetting: boolean;
  isClassroomSetting: boolean;
  isCasualSetting: boolean;
  activeActivityKey?: string;
  detectedKeywords: string[];
}

function normalizeSlug(raw?: string | null): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function inferOutfitCategoryAndTags(outfit: {
  id?: string;
  name?: string;
  description?: string;
  category?: OutfitCategory;
  contextTags?: string[];
}): { category: OutfitCategory; contextTags: string[] } {
  const combined = `${outfit.id || ''} ${outfit.name || ''} ${outfit.description || ''}`.toLowerCase();
  let category: OutfitCategory | undefined = outfit.category;

  if (!category) {
    if (/\b(quidditch|seeker|keeper|beater|chaser|broom|pitch)\b/i.test(combined)) {
      category = 'quidditch_uniform';
    } else if (/\b(sleep|pajama|pyjama|nightgown|nightwear|bedtime|nightshirt|dressing\s+gown)\b/i.test(combined)) {
      category = 'sleepwear';
    } else if (/\b(formal|yule\s+ball|dress\s+robes|tuxedo|gown|gala|banquet|ballroom|wedding)\b/i.test(combined)) {
      category = 'formal';
    } else if (/\b(sport|training|workout|athletic|gym|practice\s+gear|swim|track|duel(?:ing)?)\b/i.test(combined)) {
      category = 'sports_training';
    } else if (/\b(school\s+uniform|hogwarts|uniform|school\s+robes|house\s+robes|class(?:room)?)\b/i.test(combined)) {
      category = 'school_uniform';
    } else if (/\b(casual|weekend|hogsmeade|street|everyday|holiday|sweater|muggle|lounge)\b/i.test(combined)) {
      category = 'casual';
    } else {
      category = 'custom';
    }
  }

  const explicitTags = (outfit.contextTags || [])
    .map((t) => t.trim())
    .filter(Boolean);
  const contextTags =
    explicitTags.length > 0 ? explicitTags : [...(DEFAULT_TAGS_BY_CATEGORY[category] || [])];

  return { category, contextTags };
}

export function isActivitySpecificOutfitCategory(
  category: OutfitCategory,
  contextTags: string[] = []
): boolean {
  if (
    category === 'quidditch_uniform' ||
    category === 'sports_training' ||
    category === 'sleepwear' ||
    category === 'formal'
  ) {
    return true;
  }
  if (category === 'custom' && contextTags.length > 0) {
    const joined = contextTags.join(' ').toLowerCase();
    if (
      /\b(quidditch|practice|match|tournament|ball|gala|banquet|sleep|bedtime|training|sports|event|ritual|ceremony)\b/i.test(
        joined
      )
    ) {
      return true;
    }
  }
  return false;
}

export function getCharacterOutfitCatalog(
  char: CharacterAsset | null | undefined,
  activeBook?: BookRecord | null,
  allBooks?: BookRecord[]
): CharacterOutfitCatalog {
  const bookState = getBookCharacterAgeState(activeBook, char, allBooks);
  if (!char) {
    return {
      characterId: '',
      characterName: '',
      age: null,
      variantId: null,
      hasBaseDefault: false,
      defaultDisplayName: 'Default Appearance',
      outfits: [],
      bookState,
    };
  }

  const targetAge =
    typeof bookState.currentAge === 'number'
      ? bookState.currentAge
      : bookState.currentAppearanceAge ??
        (typeof char.currentAppearanceAge === 'number'
          ? char.currentAppearanceAge
          : getSortedAppearanceAges(char).length === 1
          ? getSortedAppearanceAges(char)[0]
          : undefined);

  const entry =
    targetAge !== undefined && hasEntrySprites(char.ageAppearances?.[String(targetAge)])
      ? char.ageAppearances![String(targetAge)]
      : undefined;

  const activeVariant = entry
    ? resolveActiveVariantForAgeEntry(entry, bookState.activeAppearanceId)
    : null;

  const outfitsMap = activeVariant?.outfits || entry?.outfits || {};
  const explicitDefaultOutfitId =
    activeVariant?.defaultOutfitId ||
    entry?.defaultOutfitId ||
    Object.values(outfitsMap).find((o) => o.isDefault)?.id;

  const hasBaseDefault = Boolean(
    (activeVariant?.expressions &&
      Object.values(activeVariant.expressions).some((e) => Boolean(e?.blobId))) ||
      (entry?.expressions &&
        Object.values(entry.expressions).some((e) => Boolean(e?.blobId))) ||
      Object.values(char.expressions || {}).some((e) => Boolean(e?.blobId))
  );

  const outfits: NormalizedOutfitEntry[] = Object.values(outfitsMap).map((outfit) => {
    const inferred = inferOutfitCategoryAndTags(outfit);
    const isDefault = Boolean(
      (explicitDefaultOutfitId && outfit.id === explicitDefaultOutfitId) ||
        (!explicitDefaultOutfitId && outfit.isDefault)
    );
    return {
      id: outfit.id,
      name: outfit.name || outfit.id,
      description: outfit.description,
      category: inferred.category,
      contextTags: inferred.contextTags,
      isDefault,
      expressionCount: Object.keys(outfit.expressions || {}).length,
      raw: outfit,
    };
  });

  const explicitDefObj = explicitDefaultOutfitId
    ? outfits.find((o) => o.id === explicitDefaultOutfitId)
    : undefined;

  return {
    characterId: char.id,
    characterName: char.name,
    age: entry?.age ?? targetAge ?? null,
    variantId: activeVariant?.id ?? null,
    explicitDefaultOutfitId: explicitDefObj ? explicitDefObj.id : undefined,
    hasBaseDefault,
    defaultDisplayName: explicitDefObj ? explicitDefObj.name : 'Default Appearance',
    outfits,
    bookState,
  };
}

export function detectSceneOutfitContext(params: {
  backgroundId?: string;
  locationName?: string;
  locationDescription?: string;
  narration?: string;
  dialogue?: string;
  playerAction?: string;
  timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
  weekday?: string;
  scheduleSummary?: string;
  activeLessonSubject?: string;
  activeActivityName?: string;
}): SceneOutfitContextSignals {
  const settingOnly = [
    params.backgroundId,
    params.locationName,
    params.locationDescription,
    params.activeLessonSubject,
    params.activeActivityName,
    params.scheduleSummary,
  ]
    .filter(Boolean)
    .join(' ');

  const actionOnly = [params.playerAction, params.narration].filter(Boolean).join(' ');
  const combinedNonDialogue = `${settingOnly} ${actionOnly}`;
  const fullText = `${combinedNonDialogue} ${params.dialogue || ''}`;

  const schoolSettingPattern =
    /\b(charms|potions|transfiguration|herbology|defen[cs]e\s+against|astronomy|history\s+of\s+magic|divination|care\s+of\s+magical|classroom|class\s+room|lecture|great\s+hall|library|dungeon|potions\s+dungeon|common\s+room|corridor|hallway|entrance\s+hall|staircase|hospital\s+wing|headmaster|office|breakfast|lunch|dinner|feast|study\s+hall|professor['’]?s?\s+(?:desk|office))\b/i;

  const classroomPattern =
    /\b(charms|potions|transfiguration|herbology|defen[cs]e\s+against|astronomy|history\s+of\s+magic|divination|classroom|lesson|class\s+begins|professor\s+\w+\s+teaches|wandwork)\b/i;

  const isSchoolSetting = schoolSettingPattern.test(settingOnly) || schoolSettingPattern.test(actionOnly);
  const isClassroomSetting = classroomPattern.test(settingOnly) || classroomPattern.test(actionOnly);

  // Activity ended / changed-back cues (checked in narration + playerAction + setting)
  const quidditchEnded =
    /\b(after\s+quidditch|quidditch\s+(?:practice|match|game|tryouts|session)\s+(?:has\s+|is\s+)?(?:over|ended|finished|concluded|wraps?\s+up|done)|leaving\s+the\s+(?:quidditch\s+)?pitch|walk(?:s|ing|ed)?\s+back\s+(?:up\s+)?from\s+the\s+pitch|changed?\s+(?:out\s+of|back\s+from)\s+(?:his|her|their)?\s*quidditch|back\s+(?:inside|in)\s+the\s+castle|returning\s+from\s+quidditch|showered\s+and\s+dressed|after\s+practice\s+(?:ends?|ended|is\s+over))\b/i.test(
      combinedNonDialogue
    ) ||
    /\b(changing\s+back\s+into\s+(?:school\s+|normal\s+|regular\s+)?(?:uniform|robes|clothes)|took\s+off\s+(?:his|her|their)?\s*quidditch)\b/i.test(
      fullText
    );

  const sportsEnded =
    /\b(after\s+(?:training|practice|workout|dueling)|(?:training|practice|workout|duel)\s+(?:is\s+)?(?:over|ended|finished)|changed?\s+out\s+of\s+(?:his|her|their)?\s*(?:training|sports|gym|practice))\b/i.test(
      combinedNonDialogue
    );

  const sleepEnded =
    /\b(woke\s+up\s+and\s+dressed|got\s+dressed\s+for\s+(?:class|breakfast|the\s+day)|headed\s+(?:down\s+)?to\s+(?:breakfast|the\s+great\s+hall|class))\b/i.test(
      combinedNonDialogue
    ) || isClassroomSetting;

  const formalEnded =
    /\b(after\s+the\s+(?:ball|banquet|gala|ceremony)|(?:ball|banquet|gala)\s+(?:is\s+)?(?:over|ended)|back\s+in\s+(?:normal|school)\s+robes)\b/i.test(
      combinedNonDialogue
    );

  // Active Quidditch signals: must be grounded in setting OR active pitch/flying action, not classroom talk!
  const settingMentionsQuidditch =
    /\b(quidditch|quidditch_pitch|quidditch\s+pitch|quidditch\s+field|quidditch\s+stadium|broomstick\s+pitch|flying\s+lesson)\b/i.test(
      settingOnly
    );

  const actionDepictsQuidditch =
    /\b(on\s+the\s+quidditch\s+pitch|steps?\s+onto\s+the\s+pitch|quidditch\s+(?:practice|match|game|tryouts)\s+(?:is\s+underway|begins?|starts?|in\s+progress)|mounts?\s+(?:his|her|their)?\s*broom(?:stick)?|kicks?\s+off\s+the\s+ground|chasing\s+the\s+(?:snitch|quaffle)|dodg(?:es?|ing)\s+(?:a\s+)?bludger|wearing\s+(?:his|her|their)?\s*(?:slytherin\s+|gryffindor\s+)?quidditch\s+(?:uniform|robes|gear)|changed?\s+into\s+(?:his|her|their)?\s*quidditch)\b/i.test(
      actionOnly
    );

  const isQuidditchActive =
    !quidditchEnded &&
    ((settingMentionsQuidditch && !isClassroomSetting) ||
      (actionDepictsQuidditch && !isClassroomSetting && !/\b(great\s+hall|library|hospital\s+wing)\b/i.test(settingOnly)));

  const settingMentionsSports =
    /\b(training\s+ground|dueling\s+club|gym|track|field|athletic)\b/i.test(settingOnly);
  const actionDepictsSports =
    /\b(sparring|dueling\s+practice|athletic\s+training|working\s+out|changed?\s+into\s+(?:training|sports|workout))\b/i.test(
      actionOnly
    );
  const isSportsTrainingActive =
    !sportsEnded &&
    !isQuidditchActive &&
    !isClassroomSetting &&
    (settingMentionsSports || actionDepictsSports);

  const isSleepwearActive =
    !sleepEnded &&
    !isClassroomSetting &&
    !isQuidditchActive &&
    (/\b(dormitory|bedroom|bedchamber|sleeping\s+quarters|bunk|in\s+bed|getting\s+ready\s+for\s+bed|put(?:ting)?\s+on\s+(?:his|her|their)?\s*(?:pajamas|pyjamas|sleepwear|nightgown))\b/i.test(
      combinedNonDialogue
    ) ||
      (params.timeOfDay === 'night' &&
        /\b(dorm|bedroom|curtains|pillow|sleep|asleep|pajama|pyjama)\b/i.test(combinedNonDialogue)));

  const isFormalActive =
    !formalEnded &&
    !isQuidditchActive &&
    !isClassroomSetting &&
    /\b(yule\s+ball|gala|banquet|formal\s+(?:ball|dance|dinner|event|ceremony)|grand\s+ball|wearing\s+dress\s+robes|dressed\s+in\s+(?:formal|dress\s+robes))\b/i.test(
      combinedNonDialogue
    );

  const isCasualSetting =
    !isClassroomSetting &&
    !isQuidditchActive &&
    !isFormalActive &&
    !isSleepwearActive &&
    (/\b(hogsmeade|weekend|saturday|sunday|free\s+time|common\s+room|lounging|village|three\s+broomsticks|honeydukes)\b/i.test(
      `${settingOnly} ${params.weekday || ''} ${actionOnly}`
    ) ||
      params.weekday === 'Saturday' ||
      params.weekday === 'Sunday');

  const detectedKeywords: string[] = [];
  if (isQuidditchActive) detectedKeywords.push('quidditch_active');
  if (quidditchEnded) detectedKeywords.push('quidditch_ended');
  if (isSportsTrainingActive) detectedKeywords.push('sports_training');
  if (isSleepwearActive) detectedKeywords.push('sleepwear');
  if (isFormalActive) detectedKeywords.push('formal');
  if (isClassroomSetting) detectedKeywords.push('classroom');
  else if (isSchoolSetting) detectedKeywords.push('school');
  if (isCasualSetting) detectedKeywords.push('casual');

  const activeActivityKey = isQuidditchActive
    ? 'quidditch'
    : isSportsTrainingActive
    ? 'sports_training'
    : isFormalActive
    ? 'formal_event'
    : isSleepwearActive
    ? 'sleep'
    : isClassroomSetting
    ? 'classroom'
    : isSchoolSetting
    ? 'school'
    : isCasualSetting
    ? 'casual'
    : undefined;

  return {
    settingText: settingOnly,
    locationLabel: params.locationName || params.backgroundId,
    isQuidditchActive,
    quidditchEnded,
    isSportsTrainingActive,
    sportsEnded,
    isSleepwearActive,
    sleepEnded,
    isFormalActive,
    formalEnded,
    isSchoolSetting,
    isClassroomSetting,
    isCasualSetting,
    activeActivityKey,
    detectedKeywords,
  };
}

function findMatchingOutfitByReference(
  catalog: CharacterOutfitCatalog,
  ref?: string | null
): NormalizedOutfitEntry | undefined {
  if (!ref) return undefined;
  const trimmed = ref.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  const slug = normalizeSlug(trimmed);
  return (
    catalog.outfits.find((o) => o.id === trimmed) ||
    catalog.outfits.find((o) => o.id.toLowerCase() === lower || o.name.toLowerCase() === lower) ||
    catalog.outfits.find((o) => normalizeSlug(o.id) === slug || normalizeSlug(o.name) === slug)
  );
}

export function isDefaultOutfitReference(ref?: string | null): boolean {
  if (!ref) return false;
  const norm = ref.trim().toLowerCase();
  return (
    norm === 'default' ||
    norm === '__default__' ||
    norm === '__default_base__' ||
    norm === '__default_outfit__' ||
    norm === 'base' ||
    norm === 'normal' ||
    norm === 'reset'
  );
}

function doesOutfitMatchSignals(
  outfit: NormalizedOutfitEntry,
  signals: SceneOutfitContextSignals
): { matches: boolean; reason?: string } {
  const tagsLower = outfit.contextTags.map((t) => t.toLowerCase());
  const fullSceneHaystack = `${signals.settingText} ${signals.detectedKeywords.join(' ')}`.toLowerCase();

  // Check explicit category compatibility first
  if (outfit.category === 'quidditch_uniform') {
    if (signals.isQuidditchActive) {
      return { matches: true, reason: 'Quidditch activity in progress' };
    }
    return { matches: false };
  }
  if (outfit.category === 'sports_training') {
    if (signals.isSportsTrainingActive) {
      return { matches: true, reason: 'Sports/training activity in progress' };
    }
    return { matches: false };
  }
  if (outfit.category === 'sleepwear') {
    if (signals.isSleepwearActive) {
      return { matches: true, reason: 'Dormitory/bedtime scene' };
    }
    return { matches: false };
  }
  if (outfit.category === 'formal') {
    if (signals.isFormalActive) {
      return { matches: true, reason: 'Formal event in progress' };
    }
    return { matches: false };
  }
  if (outfit.category === 'school_uniform') {
    if (signals.isClassroomSetting || signals.isSchoolSetting) {
      return { matches: true, reason: 'School/classroom setting' };
    }
    return { matches: false };
  }
  if (outfit.category === 'casual') {
    if (signals.isCasualSetting) {
      return { matches: true, reason: 'Casual/weekend setting' };
    }
    return { matches: false };
  }

  // Custom outfit: check explicit context tags against scene setting
  for (const tag of tagsLower) {
    if (tag.length >= 3 && fullSceneHaystack.includes(tag)) {
      return { matches: true, reason: `Matches context tag "${tag}"` };
    }
  }
  return { matches: false };
}

export function validateAiOutfitProposal(params: {
  proposal: TurnOutfitProposal;
  catalog: CharacterOutfitCatalog;
  sceneSignals: SceneOutfitContextSignals;
  fullTurnNarrative: string;
}): {
  accepted: boolean;
  resolvedOutfitId?: string;
  category?: OutfitCategory;
  reason: string;
  rejectionReason?: string;
} {
  const { proposal, catalog, sceneSignals, fullTurnNarrative } = params;
  const requestedRaw = (proposal.outfitId || '').trim();

  if (isDefaultOutfitReference(requestedRaw)) {
    return {
      accepted: true,
      resolvedOutfitId: catalog.explicitDefaultOutfitId,
      category: catalog.explicitDefaultOutfitId
        ? catalog.outfits.find((o) => o.id === catalog.explicitDefaultOutfitId)?.category
        : 'school_uniform',
      reason: proposal.reason?.trim() || 'AI returned character to default outfit',
    };
  }

  const matched = findMatchingOutfitByReference(catalog, requestedRaw);
  if (!matched) {
    return {
      accepted: false,
      rejectionReason: `Proposed outfit "${requestedRaw}" does not exist for ${catalog.characterName}`,
      reason: 'Unknown outfit ID rejected',
    };
  }

  if (matched.isDefault || matched.id === catalog.explicitDefaultOutfitId) {
    return {
      accepted: true,
      resolvedOutfitId: matched.id,
      category: matched.category,
      reason: proposal.reason?.trim() || `Default outfit "${matched.name}"`,
    };
  }

  // Validate activity-specific outfit proposals rigorously against scene context
  const signalMatch = doesOutfitMatchSignals(matched, sceneSignals);
  const explicitChangeCue =
    /\b(chang(?:e|ed|es|ing)\s+(?:into|out\s+of)|put(?:s|ting)?\s+on|slip(?:s|ped|ping)?\s+into|dressed\s+in|wear(?:s|ing)?)\b/i.test(
      `${proposal.reason || ''} ${fullTurnNarrative}`
    );

  if (matched.category === 'quidditch_uniform') {
    if (sceneSignals.isQuidditchActive) {
      return {
        accepted: true,
        resolvedOutfitId: matched.id,
        category: matched.category,
        reason: proposal.reason?.trim() || 'Active Quidditch scene',
      };
    }
    if (sceneSignals.quidditchEnded || sceneSignals.isClassroomSetting || sceneSignals.isSchoolSetting) {
      return {
        accepted: false,
        rejectionReason: `Cannot wear Quidditch uniform (${matched.name}) during unrelated school/post-Quidditch scene`,
        reason: 'Unjustified Quidditch outfit rejected',
      };
    }
    // Outside known school settings, allow only if narrative explicitly shows changing into Quidditch gear
    const explicitQuidditchGearNarration =
      /\b(chang(?:e|ed|es|ing)\s+into|put(?:s|ting)?\s+on|dressed\s+in)\b[^.]{0,60}\bquidditch\b/i.test(
        fullTurnNarrative
      );
    if (explicitQuidditchGearNarration) {
      return {
        accepted: true,
        resolvedOutfitId: matched.id,
        category: matched.category,
        reason: proposal.reason?.trim() || 'Narrative established changing into Quidditch gear',
      };
    }
    return {
      accepted: false,
      rejectionReason: `No active Quidditch context supports equipping "${matched.name}"`,
      reason: 'Unjustified Quidditch outfit rejected',
    };
  }

  if (isActivitySpecificOutfitCategory(matched.category, matched.contextTags)) {
    if (signalMatch.matches) {
      return {
        accepted: true,
        resolvedOutfitId: matched.id,
        category: matched.category,
        reason: proposal.reason?.trim() || signalMatch.reason || `Contextual outfit "${matched.name}"`,
      };
    }
    if (
      explicitChangeCue &&
      !sceneSignals.isClassroomSetting &&
      (matched.category !== 'sleepwear' || !sceneSignals.isSchoolSetting)
    ) {
      return {
        accepted: true,
        resolvedOutfitId: matched.id,
        category: matched.category,
        reason: proposal.reason?.trim() || `Narrative established outfit change to "${matched.name}"`,
      };
    }
    return {
      accepted: false,
      rejectionReason: `Scene context does not support "${matched.name}" (${OUTFIT_CATEGORY_LABELS[matched.category]})`,
      reason: 'Unjustified contextual outfit rejected',
    };
  }

  // School uniform or casual outfit
  if (matched.category === 'casual' && sceneSignals.isClassroomSetting) {
    return {
      accepted: false,
      rejectionReason: `Cannot switch to casual outfit "${matched.name}" inside a classroom lesson`,
      reason: 'Casual outfit in classroom rejected',
    };
  }

  if (signalMatch.matches || explicitChangeCue || Boolean(proposal.reason?.trim())) {
    return {
      accepted: true,
      resolvedOutfitId: matched.id,
      category: matched.category,
      reason: proposal.reason?.trim() || signalMatch.reason || `Selected "${matched.name}"`,
    };
  }

  return {
    accepted: false,
    rejectionReason: `No narrative reason provided for switching to "${matched.name}"`,
    reason: 'Missing justification',
  };
}

export function evaluateCharacterOutfitForScene(params: {
  character: CharacterAsset;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  sceneSignals: SceneOutfitContextSignals;
  fullTurnNarrative?: string;
  aiProposal?: TurnOutfitProposal | null;
  turnOutfitHint?: string;
  background?: BackgroundAsset | null;
  sceneEnvironment?: SceneEnvironmentType;
  locationName?: string;
  locationDescription?: string;
  backgroundId?: string;
  timelineSnapshot?: StoryTimelineSnapshot | null;
}): TurnOutfitDecisionRecord {
  const {
    character,
    activeBook,
    allBooks,
    sceneSignals,
    fullTurnNarrative = '',
    aiProposal,
    turnOutfitHint,
    background,
    sceneEnvironment,
    locationName,
    locationDescription,
    backgroundId,
    timelineSnapshot,
  } = params;

  const catalog = getCharacterOutfitCatalog(character, activeBook, allBooks);
  const defaultId = catalog.explicitDefaultOutfitId;
  const prevActiveOutfitId = catalog.bookState.activeOutfitId;
  const prevOutfitState = catalog.bookState.outfitState;
  const isLegacyUnattributed = Boolean(prevActiveOutfitId && !prevOutfitState);
  const prevMatchedOutfit = findMatchingOutfitByReference(catalog, prevActiveOutfitId);

  // Application-owned seasonal and physical location indoor/outdoor resolution
  const bookSeasonInfo = resolveBookSeason({
    book: activeBook,
    timelineSnapshot,
  });
  const classifiedLocation = classifyLocationIndoorOutdoor({
    background,
    sceneEnvironment,
    locationName,
    locationDescription,
    backgroundId,
  });
  const seasonalBaseline = resolveSeasonalOutfitAndOuterwear({
    character,
    activeBook,
    allBooks,
    season: bookSeasonInfo.season,
    locationEnvironment: classifiedLocation.environment,
  });

  const buildDecision = (
    resolvedOutfitId: string | undefined,
    source: TurnOutfitDecisionRecord['source'],
    reason: string,
    extra?: Partial<TurnOutfitDecisionRecord>
  ): TurnOutfitDecisionRecord => {
    const resolvedObj = resolvedOutfitId
      ? catalog.outfits.find((o) => o.id === resolvedOutfitId)
      : undefined;
    return {
      characterId: character.id,
      characterName: character.name,
      previousOutfitId: prevActiveOutfitId,
      resolvedOutfitId,
      resolvedOutfitName: resolvedObj ? resolvedObj.name : catalog.defaultDisplayName,
      category: resolvedObj?.category ?? 'school_uniform',
      source,
      reason,
      activityKey: sceneSignals.activeActivityKey,
      season: bookSeasonInfo.season,
      locationEnvironment: classifiedLocation.environment,
      winterOuterwear: {
        active: seasonalBaseline.winterOuterwear.active,
        jacket: Boolean(seasonalBaseline.winterOuterwear.jacketBlobId),
        scarf: Boolean(seasonalBaseline.winterOuterwear.scarfBlobId),
      },
      ...extra,
    };
  };

  // 1. Evaluate AI outfit proposal (from outfitUpdates or character slot outfitId) if supplied
  const effectiveProposal: TurnOutfitProposal | null =
    aiProposal ||
    (turnOutfitHint && turnOutfitHint !== prevActiveOutfitId
      ? { characterId: character.id, outfitId: turnOutfitHint, reason: 'Turn character outfit update' }
      : null);

  let aiRejectionMeta: Partial<TurnOutfitDecisionRecord> | undefined;
  if (effectiveProposal) {
    const validation = validateAiOutfitProposal({
      proposal: effectiveProposal,
      catalog,
      sceneSignals,
      fullTurnNarrative,
    });
    if (validation.accepted) {
      return buildDecision(validation.resolvedOutfitId, 'ai_validated', validation.reason, {
        category: validation.category,
        aiProposedOutfitId: effectiveProposal.outfitId,
        aiProposalAccepted: true,
      });
    }
    aiRejectionMeta = {
      aiProposedOutfitId: effectiveProposal.outfitId,
      aiProposalAccepted: false,
      aiProposalRejectionReason: validation.rejectionReason,
    };
  }

  // 2. Strong contextual auto-selection when scene requires an activity-specific outfit
  //    (e.g., Quidditch pitch/practice -> Quidditch uniform; formal ball -> formal robes)
  const matchingContextOutfits = catalog.outfits
    .map((outfit) => ({ outfit, match: doesOutfitMatchSignals(outfit, sceneSignals) }))
    .filter((entry) => entry.match.matches);

  const activityMatch = matchingContextOutfits.find((entry) =>
    isActivitySpecificOutfitCategory(entry.outfit.category, entry.outfit.contextTags)
  );
  if (activityMatch) {
    return buildDecision(
      activityMatch.outfit.id,
      'contextual',
      activityMatch.match.reason || `Matched scene context (${activityMatch.outfit.name})`,
      {
        category: activityMatch.outfit.category,
        ...aiRejectionMeta,
      }
    );
  }

  // 3. Evaluate whether a previously active non-default outfit should persist or revert to default
  if (prevMatchedOutfit && prevMatchedOutfit.id !== defaultId) {
    const isActivityPrev = isActivitySpecificOutfitCategory(
      prevMatchedOutfit.category,
      prevMatchedOutfit.contextTags
    );

    if (isActivityPrev) {
      const stillMatches = doesOutfitMatchSignals(prevMatchedOutfit, sceneSignals);
      const explicitEnded =
        (prevMatchedOutfit.category === 'quidditch_uniform' && sceneSignals.quidditchEnded) ||
        (prevMatchedOutfit.category === 'sports_training' && sceneSignals.sportsEnded) ||
        (prevMatchedOutfit.category === 'sleepwear' && sceneSignals.sleepEnded) ||
        (prevMatchedOutfit.category === 'formal' && sceneSignals.formalEnded);

      if (explicitEnded || !stillMatches.matches) {
        if (seasonalBaseline.matchedSeasonalOutfitId) {
          return buildDecision(
            seasonalBaseline.matchedSeasonalOutfitId,
            'seasonal',
            isLegacyUnattributed
              ? `Cleared legacy stuck "${prevMatchedOutfit.name}" for unrelated scene; using ${seasonalBaseline.effectiveOutfitName}`
              : `Activity ended or scene shifted out of "${prevMatchedOutfit.name}"; returned to ${seasonalBaseline.effectiveOutfitName}`,
            aiRejectionMeta
          );
        }
        return buildDecision(
          defaultId,
          'contextual',
          isLegacyUnattributed
            ? `Cleared legacy stuck "${prevMatchedOutfit.name}" for unrelated scene; using ${catalog.defaultDisplayName}`
            : `Activity ended or scene shifted out of "${prevMatchedOutfit.name}"; returned to ${catalog.defaultDisplayName}`,
          aiRejectionMeta
        );
      }

      // Still in the matching activity (e.g. turn 2 of Quidditch practice) -> keep it
      return buildDecision(
        prevMatchedOutfit.id,
        prevOutfitState?.source || 'contextual',
        `Continuing "${prevMatchedOutfit.name}" (${stillMatches.reason || 'same activity'})`,
        {
          category: prevMatchedOutfit.category,
          ...aiRejectionMeta,
        }
      );
    }

    // Non-activity outfit (e.g., casual or custom without activity tags)
    if (prevMatchedOutfit.category === 'casual' && sceneSignals.isClassroomSetting) {
      const schoolMatch = matchingContextOutfits.find(
        (m) => m.outfit.category === 'school_uniform'
      );
      const targetReturnId = schoolMatch?.outfit.id ?? defaultId;
      return buildDecision(
        targetReturnId,
        'contextual',
        `Classroom setting; switched from casual "${prevMatchedOutfit.name}" to default appearance`,
        aiRejectionMeta
      );
    }

    // Preserve explicit manual override unless superseded by classroom/activity rule above
    if (prevOutfitState?.source === 'manual_override') {
      return buildDecision(
        prevMatchedOutfit.id,
        'manual_override',
        `Preserving manual outfit "${prevMatchedOutfit.name}"`,
        {
          category: prevMatchedOutfit.category,
          ...aiRejectionMeta,
        }
      );
    }
  }

  // 4. Seasonal outfit selection (derived deterministically from Time Engine fictional date).
  //    Takes precedence over plain default fallback, while respecting manual overrides and
  //    scene-required contextual activity outfits evaluated above.
  if (seasonalBaseline.matchedSeasonalOutfitId) {
    const matchedSeasonalObj = catalog.outfits.find(
      (o) => o.id === seasonalBaseline.matchedSeasonalOutfitId
    );
    return buildDecision(
      seasonalBaseline.matchedSeasonalOutfitId,
      'seasonal',
      seasonalBaseline.reason,
      {
        category: matchedSeasonalObj?.category,
        ...aiRejectionMeta,
      }
    );
  }

  // 5. Optional school_uniform / casual context match when default isn't overriding
  if (!defaultId && catalog.hasBaseDefault && sceneSignals.isSchoolSetting) {
    // Base default expressions are normally the character's Hogwarts/school uniform; keep default unless an explicit school_uniform outfit exists without base
    return buildDecision(
      undefined,
      'default',
      `Using ${catalog.defaultDisplayName}`,
      aiRejectionMeta
    );
  }

  if (matchingContextOutfits.length > 0 && !sceneSignals.isSchoolSetting) {
    const firstNonDefault = matchingContextOutfits.find((m) => !m.outfit.isDefault);
    if (firstNonDefault && firstNonDefault.outfit.category === 'casual' && !catalog.hasBaseDefault) {
      return buildDecision(
        firstNonDefault.outfit.id,
        'contextual',
        firstNonDefault.match.reason || `Matched casual context`,
        {
          category: firstNonDefault.outfit.category,
          ...aiRejectionMeta,
        }
      );
    }
  }

  // 6. Guaranteed fallback: Default outfit (never leaves character without an outfit)
  return buildDecision(
    defaultId,
    'default',
    bookSeasonInfo.season
      ? `No ${SEASON_LABELS[bookSeasonInfo.season]} outfit configured — using default appearance (${catalog.defaultDisplayName})`
      : `Using default appearance (${catalog.defaultDisplayName})`,
    aiRejectionMeta
  );
}

/**
 * Computes whether a legacy book character age state (written before contextual `outfitState` tracking)
 * points to an activity-specific outfit that does not match the current scene and should therefore be ignored on load.
 */
export function shouldIgnoreLegacyStaleOutfit(
  char: CharacterAsset | null | undefined,
  book: BookRecord | null | undefined,
  sceneSignals?: SceneOutfitContextSignals | null,
  allBooks?: BookRecord[]
): boolean {
  if (!char || !book) return false;
  const catalog = getCharacterOutfitCatalog(char, book, allBooks);
  const activeId = catalog.bookState.activeOutfitId;
  if (!activeId || catalog.bookState.outfitState) return false;
  if (activeId === catalog.explicitDefaultOutfitId) return false;
  const matched = findMatchingOutfitByReference(catalog, activeId);
  if (!matched) return false;
  if (!isActivitySpecificOutfitCategory(matched.category, matched.contextTags)) return false;
  if (!sceneSignals) return true;
  return !doesOutfitMatchSignals(matched, sceneSignals).matches;
}

/**
 * Formats each character's available outfits cleanly for DeepSeek & Gemini prompts.
 */
export function formatCharacterOutfitsForPrompt(
  char: CharacterAsset,
  activeBook?: BookRecord | null,
  allBooks?: BookRecord[]
): string {
  const catalog = getCharacterOutfitCatalog(char, activeBook, allBooks);
  if (catalog.outfits.length === 0) {
    return 'default (standard appearance)';
  }

  const parts: string[] = [];
  if (!catalog.explicitDefaultOutfitId && catalog.hasBaseDefault) {
    parts.push('default [DEFAULT, standard appearance]');
  }
  for (const o of catalog.outfits) {
    const flags: string[] = [OUTFIT_CATEGORY_LABELS[o.category]];
    if (o.isDefault) flags.push('DEFAULT');
    if (o.raw.seasons && o.raw.seasons.length > 0) {
      flags.push(`seasons: ${o.raw.seasons.map((s) => SEASON_LABELS[s]).join(', ')}`);
    }
    if (o.contextTags.length > 0) {
      flags.push(`contexts: ${o.contextTags.join(', ')}`);
    }
    const isCurrentlyWorn =
      catalog.bookState.activeOutfitId === o.id &&
      !shouldIgnoreLegacyStaleOutfit(char, activeBook, undefined, allBooks);
    if (isCurrentlyWorn) flags.push('CURRENTLY_WORN');
    parts.push(`${o.id} ("${o.name}" | ${flags.join('; ')})`);
  }
  return parts.join('; ');
}

/**
 * Builds the updated BookCharacterAgeState record for a single character after a turn's outfit decision.
 */
export function buildUpdatedBookAgeStateFromOutfitDecision(
  book: BookRecord,
  char: CharacterAsset,
  decision: TurnOutfitDecisionRecord,
  turnId?: string,
  allBooks?: BookRecord[]
): BookCharacterAgeState {
  const now = Date.now();
  const prev = getBookCharacterAgeState(book, char, allBooks);
  const outfitState: BookCharacterOutfitState = {
    activeOutfitId: decision.resolvedOutfitId,
    category: decision.category,
    contextReason: decision.reason,
    activityKey: decision.activityKey,
    source: decision.source,
    sourceTurnId: turnId,
    updatedAt: now,
  };

  return {
    characterId: char.id,
    ...(prev.currentAge !== undefined ? { currentAge: prev.currentAge } : {}),
    ageStatus: prev.ageStatus,
    ...(prev.activeAppearanceId ? { activeAppearanceId: prev.activeAppearanceId } : {}),
    activeOutfitId: decision.resolvedOutfitId,
    outfitState,
    ...(prev.currentAppearanceAge !== undefined
      ? { currentAppearanceAge: prev.currentAppearanceAge }
      : {}),
    ...(prev.pendingAppearanceAge !== undefined
      ? { pendingAppearanceAge: prev.pendingAppearanceAge }
      : {}),
    pendingAppearanceStatus: prev.pendingAppearanceStatus,
    ageProgressionPolicy: prev.ageProgressionPolicy,
    ...(prev.detectedAgeSuggestion ? { detectedAgeSuggestion: prev.detectedAgeSuggestion } : {}),
    updatedAt: now,
  };
}
