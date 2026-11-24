import {
  BookRecord,
  CharacterAsset,
  StoryBeatSegment,
  StoryTurn,
} from '../types/vn';
import { normalizeAssetSlug, normalizeComparisonKey } from './assetMatcher';
import { resolveCharacterSpriteForStage } from './characterAgeService';

export type CanonicalEmotionalState =
  | 'happy'
  | 'amused'
  | 'frustrated'
  | 'sad'
  | 'nervous'
  | 'embarrassed'
  | 'angry'
  | 'curious'
  | 'confident'
  | 'confused'
  | 'surprised'
  | 'affectionate'
  | 'thoughtful'
  | 'serious'
  | 'neutral';

export type ExpressionSelectionReason =
  | 'requested_exact_fit'
  | 'requested_mapped_compatible'
  | 'contradictory_request_corrected'
  | 'missing_asset_compatible_fallback'
  | 'emotion_inferred_from_beat'
  | 'preserved_previous_expression'
  | 'default_neutral_fallback';

export interface ExpressionSelectionDiagnostic {
  characterId: string;
  characterName: string;
  isProtagonist: boolean;
  isSpeaking: boolean;
  dialogueBeat: string;
  aiRequestedEmotion: string | null;
  aiRequestedExpression: string | null;
  selectedExpression: string;
  availableExpressions: string[];
  usedFallback: boolean;
  reason: ExpressionSelectionReason;
  explanation: string;
}

/**
 * Ordered emotional compatibility preferences (strictly semantic, never cross-contaminating
 * calm/serious/analytical states into confused/worried/angry sprites).
 */
export const EMOTION_COMPATIBILITY_MAP: Record<string, string[]> = {
  neutral: [
    'neutral',
    'calm',
    'composed',
    'steady',
    'normal',
    'relaxed',
    'default',
    'thoughtful',
    'focused',
    'confident',
    'serious',
  ],
  calm: [
    'calm',
    'composed',
    'neutral',
    'steady',
    'relaxed',
    'thoughtful',
    'confident',
    'serious',
  ],
  composed: [
    'composed',
    'calm',
    'neutral',
    'confident',
    'thoughtful',
    'serious',
    'steady',
  ],
  confident: [
    'confident',
    'assured',
    'proud',
    'composed',
    'calm',
    'smirk',
    'neutral',
    'happy',
  ],
  thoughtful: [
    'thoughtful',
    'thinking',
    'contemplative',
    'focused',
    'curious',
    'intrigued',
    'composed',
    'serious',
    'neutral',
  ],
  serious: [
    'serious',
    'focused',
    'stern',
    'determined',
    'composed',
    'confident',
    'thoughtful',
    'neutral',
  ],
  curious: [
    'curious',
    'intrigued',
    'interested',
    'thoughtful',
    'thinking',
    'neutral',
    'amused',
    'happy',
  ],
  intrigued: [
    'intrigued',
    'curious',
    'interested',
    'thoughtful',
    'thinking',
    'amused',
    'smirk',
    'neutral',
    'happy',
  ],
  amused: [
    'amused',
    'smirk',
    'playful',
    'teasing',
    'smile',
    'smiling',
    'happy',
    'neutral',
  ],
  happy: [
    'happy',
    'smile',
    'smiling',
    'joy',
    'joyful',
    'cheerful',
    'pleased',
    'delighted',
    'excited',
    'relieved',
    'amused',
    'warm',
    'content',
    'laughing',
    'grinning',
    'affectionate',
    'neutral',
  ],
  affectionate: [
    'affectionate',
    'loving',
    'tender',
    'fond',
    'warm',
    'soft',
    'happy',
    'smile',
    'blushing',
    'blush',
    'neutral',
  ],
  confused: [
    'confused',
    'puzzled',
    'perplexed',
    'baffled',
    'uncertain',
    'curious',
    'thoughtful',
    'neutral',
  ],
  nervous: [
    'nervous',
    'worried',
    'anxious',
    'uneasy',
    'hesitant',
    'tense',
    'cautious',
    'uncertain',
    'neutral',
  ],
  worried: [
    'worried',
    'concerned',
    'nervous',
    'anxious',
    'uneasy',
    'hesitant',
    'uncertain',
    'cautious',
    'neutral',
  ],
  uncertain: [
    'uncertain',
    'hesitant',
    'worried',
    'nervous',
    'anxious',
    'uneasy',
    'confused',
    'doubtful',
    'cautious',
    'tense',
    'neutral',
  ],
  embarrassed: [
    'embarrassed',
    'blushing',
    'blush',
    'flustered',
    'shy',
    'bashful',
    'awkward',
    'sheepish',
    'nervous',
    'uncertain',
    'neutral',
  ],
  surprised: [
    'surprised',
    'shocked',
    'startled',
    'astonished',
    'stunned',
    'amazed',
    'wide_eyed',
    'disbelief',
    'alarmed',
    'neutral',
  ],
  frustrated: [
    'frustrated',
    'annoyed',
    'irritated',
    'exasperated',
    'impatient',
    'angry',
    'serious',
    'neutral',
  ],
  angry: [
    'angry',
    'furious',
    'mad',
    'annoyed',
    'irritated',
    'frustrated',
    'glaring',
    'defiant',
    'indignant',
    'stern',
    'fierce',
    'hostile',
    'scowl',
    'serious',
    'neutral',
  ],
  sad: [
    'sad',
    'melancholy',
    'sorrow',
    'sorrowful',
    'hurt',
    'crying',
    'teary',
    'grief',
    'disappointed',
    'dejected',
    'downcast',
    'lonely',
    'regretful',
    'somber',
    'neutral',
  ],
};

const ALIAS_TO_CANONICAL_EMOTION: Record<string, CanonicalEmotionalState> = {
  // Neutral / Calm / Composed
  neutral: 'neutral',
  calm: 'neutral',
  composed: 'neutral',
  steady: 'neutral',
  normal: 'neutral',
  relaxed: 'neutral',
  default: 'neutral',
  explanatory: 'neutral',
  matter_of_fact: 'neutral',
  analytical: 'thoughtful',
  collected: 'neutral',
  poised: 'confident',
  reassuring: 'confident',
  reasonable: 'confident',

  // Serious / Thoughtful
  serious: 'serious',
  stern: 'serious',
  solemn: 'serious',
  grave: 'serious',
  determined: 'serious',
  focused: 'serious',
  thoughtful: 'thoughtful',
  thinking: 'thoughtful',
  contemplative: 'thoughtful',
  reflective: 'thoughtful',
  pensive: 'thoughtful',
  studious: 'thoughtful',
  observant: 'thoughtful',

  // Confident
  confident: 'confident',
  assured: 'confident',
  proud: 'confident',
  assertive: 'confident',
  bold: 'confident',

  // Curious
  curious: 'curious',
  intrigued: 'curious',
  interested: 'curious',
  inquisitive: 'curious',
  wondering: 'curious',

  // Amused / Happy / Affectionate
  amused: 'amused',
  smirk: 'amused',
  smirking: 'amused',
  playful: 'amused',
  teasing: 'amused',
  wry: 'amused',
  happy: 'happy',
  smile: 'happy',
  smiling: 'happy',
  joy: 'happy',
  joyful: 'happy',
  cheerful: 'happy',
  pleased: 'happy',
  delighted: 'happy',
  excited: 'happy',
  relieved: 'happy',
  warm: 'happy',
  content: 'happy',
  laughing: 'happy',
  grinning: 'happy',
  affectionate: 'affectionate',
  loving: 'affectionate',
  tender: 'affectionate',
  fond: 'affectionate',
  soft: 'affectionate',

  // Confused
  confused: 'confused',
  puzzled: 'confused',
  perplexed: 'confused',
  baffled: 'confused',
  bewildered: 'confused',

  // Nervous / Worried / Uncertain
  nervous: 'nervous',
  worried: 'nervous',
  anxious: 'nervous',
  uneasy: 'nervous',
  hesitant: 'nervous',
  uncertain: 'nervous',
  doubtful: 'nervous',
  cautious: 'nervous',
  tense: 'nervous',
  concerned: 'nervous',
  apprehensive: 'nervous',

  // Embarrassed
  embarrassed: 'embarrassed',
  blushing: 'embarrassed',
  blush: 'embarrassed',
  flustered: 'embarrassed',
  shy: 'embarrassed',
  bashful: 'embarrassed',
  awkward: 'embarrassed',
  sheepish: 'embarrassed',

  // Surprised
  surprised: 'surprised',
  shocked: 'surprised',
  startled: 'surprised',
  astonished: 'surprised',
  stunned: 'surprised',
  amazed: 'surprised',
  wide_eyed: 'surprised',
  disbelief: 'surprised',
  alarmed: 'surprised',
  panicked: 'surprised',

  // Frustrated / Angry
  frustrated: 'frustrated',
  annoyed: 'frustrated',
  irritated: 'frustrated',
  exasperated: 'frustrated',
  impatient: 'frustrated',
  angry: 'angry',
  furious: 'angry',
  mad: 'angry',
  glaring: 'angry',
  defiant: 'angry',
  indignant: 'angry',
  fierce: 'angry',
  hostile: 'angry',
  scowl: 'angry',
  outraged: 'angry',

  // Sad
  sad: 'sad',
  melancholy: 'sad',
  sorrow: 'sad',
  sorrowful: 'sad',
  hurt: 'sad',
  crying: 'sad',
  teary: 'sad',
  grief: 'sad',
  disappointed: 'sad',
  dejected: 'sad',
  downcast: 'sad',
  lonely: 'sad',
  regretful: 'sad',
  somber: 'sad',
};

const REVERSE_TERM_TO_CANONICAL_KEYS: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const [key, terms] of Object.entries(EMOTION_COMPATIBILITY_MAP)) {
    for (const term of terms) {
      const existing = map.get(term) || [];
      if (!existing.includes(key)) {
        existing.push(key);
      }
      map.set(term, existing);
    }
  }
  return map;
})();

export function normalizeCanonicalEmotionalState(raw?: string | null): CanonicalEmotionalState {
  if (!raw || !raw.trim()) return 'neutral';
  const slug = normalizeAssetSlug(raw);
  if (ALIAS_TO_CANONICAL_EMOTION[slug]) {
    return ALIAS_TO_CANONICAL_EMOTION[slug];
  }
  for (const [alias, canonical] of Object.entries(ALIAS_TO_CANONICAL_EMOTION)) {
    if (alias.length >= 4 && (slug.includes(alias) || alias.includes(slug))) {
      return canonical;
    }
  }
  return 'neutral';
}

/**
 * Returns the exact list of usable expression slugs that ACTUALLY exist on a CharacterAsset
 * (respecting active age appearance, variant & outfit without inventing IDs).
 */
export function getAvailableCharacterExpressions(
  char: CharacterAsset | null | undefined,
  outfitId?: string,
  activeBook?: BookRecord | null,
  allBooks?: BookRecord[]
): string[] {
  if (!char) return [];
  const sprite = resolveCharacterSpriteForStage(char, undefined, outfitId, {
    book: activeBook,
    allBooks,
  });
  const activeAgeList = (sprite.availableExpressionsForActiveAge || []).filter(Boolean);
  if (activeAgeList.length > 0) {
    return Array.from(new Set(activeAgeList));
  }
  if (sprite.status === 'silhouette') {
    return [];
  }
  return Object.entries(char.expressions || {})
    .filter(([, expr]) => Boolean(expr?.blobId))
    .map(([slug]) => slug);
}

/**
 * Safely resolves any requested emotion/expression label strictly to an expression slug
 * that genuinely exists in `char`'s active appearance asset library.
 * Never invents nonexistent asset IDs and never crosses age/variant boundaries.
 */
export function resolveValidExpressionForCharacter(
  char: CharacterAsset | null | undefined,
  requestedExpression?: string | null,
  options?: {
    outfitId?: string;
    fallbackExpression?: string | null;
    activeBook?: BookRecord | null;
    allBooks?: BookRecord[];
  }
): string {
  const available = getAvailableCharacterExpressions(
    char,
    options?.outfitId,
    options?.activeBook,
    options?.allBooks
  );
  if (available.length === 0) {
    return char?.defaultExpression || 'neutral';
  }

  const findExact = (candidate?: string | null): string | null => {
    if (!candidate) return null;
    const norm = candidate.trim().toLowerCase();
    if (!norm) return null;
    const exact = available.find((slug) => slug.toLowerCase() === norm);
    if (exact) return exact;
    const slugNorm = normalizeAssetSlug(norm);
    const bySlug = available.find((slug) => normalizeAssetSlug(slug) === slugNorm);
    if (bySlug) return bySlug;
    const byAgeBase = available.find(
      (slug) => normalizeAssetSlug(slug).replace(/_\d+$/, '') === slugNorm
    );
    if (byAgeBase) return byAgeBase;
    if (char?.expressions) {
      for (const slug of available) {
        const label = char.expressions[slug]?.label?.toLowerCase().trim();
        if (label && (label === norm || normalizeAssetSlug(label) === slugNorm)) {
          return slug;
        }
      }
    }
    return null;
  };

  // 1. Direct match on active appearance
  const direct = findExact(requestedExpression);
  if (direct) return direct;

  // 2. Semantic compatibility resolution strictly constrained to actually available slugs
  if (requestedExpression) {
    const reqNorm = normalizeAssetSlug(requestedExpression);
    const explicitPref = EMOTION_COMPATIBILITY_MAP[reqNorm];
    if (explicitPref) {
      for (const term of explicitPref) {
        const matched = findExact(term);
        if (matched) return matched;
      }
    }

    const mappedCanonical = ALIAS_TO_CANONICAL_EMOTION[reqNorm];
    if (mappedCanonical && EMOTION_COMPATIBILITY_MAP[mappedCanonical]) {
      for (const term of EMOTION_COMPATIBILITY_MAP[mappedCanonical]) {
        const matched = findExact(term);
        if (matched) return matched;
      }
    }

    const candidateGroups = REVERSE_TERM_TO_CANONICAL_KEYS.get(reqNorm) || [];
    for (const groupKey of candidateGroups) {
      const groupTerms = EMOTION_COMPATIBILITY_MAP[groupKey] || [groupKey];
      for (const term of groupTerms) {
        const matched = findExact(term);
        if (matched) return matched;
      }
    }

    // Substring match against available expression slugs (e.g. "happy_12" <-> "happy", "confident_20" <-> "confident")
    for (const slug of available) {
      const slugNorm = normalizeAssetSlug(slug);
      const basePrefix = slugNorm.replace(/_\d+$/, '');
      if (
        (slugNorm.length >= 3 && (reqNorm.includes(slugNorm) || slugNorm.includes(reqNorm))) ||
        (basePrefix.length >= 3 && (reqNorm === basePrefix || reqNorm.includes(basePrefix)))
      ) {
        return slug;
      }
    }
  }

  // 3. Safe fallback: previous valid expression -> character default -> neutral -> first neutral-safe / available
  const safeFallback =
    findExact(options?.fallbackExpression) ||
    findExact('neutral') ||
    findExact(char?.defaultExpression) ||
    available[0];

  return safeFallback;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectCharacterNamePatterns(
  char: CharacterAsset,
  isProtagonist: boolean
): RegExp[] {
  const names = new Set<string>();
  if (char.name) {
    names.add(char.name.trim());
    const first = char.name.trim().split(/\s+/)[0];
    if (first && first.length >= 3) names.add(first);
  }
  for (const alias of char.aliases || []) {
    if (alias && alias.trim().length >= 3) {
      names.add(alias.trim());
    }
  }
  const patterns: RegExp[] = [];
  for (const nm of names) {
    patterns.push(new RegExp(`\\b${escapeRegExp(nm)}\\b`, 'i'));
  }
  if (isProtagonist) {
    patterns.push(/\b(you|your|yourself)\b/i);
  }
  return patterns;
}

/**
 * Extracts ONLY sentences in narration that directly reference THIS specific character
 * (so general scene atmosphere, written signs, or another character's emotions never bleed over).
 */
export function extractCharacterAttributableNarration(
  narration: string | undefined | null,
  char: CharacterAsset,
  isProtagonist: boolean,
  allCharacters: CharacterAsset[]
): string {
  if (!narration || !narration.trim()) return '';
  const sentences = narration
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const ownPatterns = collectCharacterNamePatterns(char, isProtagonist);
  const otherPatterns = allCharacters
    .filter((other) => normalizeComparisonKey(other.id) !== normalizeComparisonKey(char.id))
    .flatMap((other) => collectCharacterNamePatterns(other, false));

  const kept: string[] = [];
  let lastSubjectWasSelf = false;

  for (const sentence of sentences) {
    // Strip embedded quoted text spoken by someone else so quoted tone doesn't bleed
    const mentionsSelf = ownPatterns.some((re) => re.test(sentence));
    const mentionsOther = otherPatterns.some((re) => re.test(sentence));

    if (mentionsSelf) {
      kept.push(sentence);
      lastSubjectWasSelf = !mentionsOther;
      continue;
    }

    // Immediate pronoun follow-up sentence when previous sentence belonged strictly to this character
    if (
      lastSubjectWasSelf &&
      !mentionsOther &&
      /^(he|she|they|her|his|their)\b/i.test(sentence)
    ) {
      kept.push(sentence);
      continue;
    }

    lastSubjectWasSelf = false;
  }

  return kept.join(' ').trim();
}

export interface BeatEmotionAnalysis {
  detectedEmotion: CanonicalEmotionalState | null;
  confidence: 'high' | 'medium' | 'none';
  isCalmOrExplanatory: boolean;
  isCalmQuestion: boolean;
  isCalmDisagreement: boolean;
  hasConcealedOrSarcasticCue: boolean;
  hasDistressOrConfusionCue: boolean;
  hasAngerCue: boolean;
  hasSadnessCue: boolean;
  hasSurpriseCue: boolean;
  hasAmusementOrWarmthCue: boolean;
}

const CONCEALED_OR_SARCASM_RE =
  /\b(sarcas(?:m|tic(?:ally)?)|ironic(?:ally)?|dryly|deadpan|mock(?:ing(?:ly)?)?|feigned|feigning|pretend(?:s|ed|ing)?|forced\s+(?:a\s+)?smile|tight(?:,\s*brittle)?\s+smile|hiding\s+(?:her|his|their|your)\s+(?:fear|worry|panic|hurt|anger|annoyance)|mask(?:s|ed|ing)?\s+(?:her|his|their|your)|through\s+(?:gritted|clenched)\s+teeth|eyes?\s+betray(?:ed|ing)?|beneath\s+(?:a|the)\s+calm)\b/i;

const GENUINE_CONFUSION_RE =
  /\b(confus(?:ed|ing)|perplexed|baffled|bewildered|puzzled|furrow(?:s|ed|ing)?\s+(?:her|his|their|your)\s+brow|knit(?:s|ting)?\s+(?:her|his|their|your)\s+brows?|frown(?:s|ed|ing)?\s+in\s+confusion|scratch(?:es|ed|ing)?\s+(?:her|his|their|your)\s+head|don't\s+understand|do\s+not\s+understand|makes?\s+no\s+sense|what\s+on\s+earth|how\s+(?:on\s+earth|could\s+that|is\s+that\s+possible)|i\s+have\s+no\s+idea\s+(?:what|why)|huh\?|wait—what)\b/i;

const GENUINE_NERVOUS_RE =
  /\b(worried|anxious(?:ly)?|nervous(?:ly)?|uneasy|hesitat(?:es|ed|ing)|stammer(?:s|ed|ing)?|stutter(?:s|ed|ing)?|swallow(?:s|ed)?\s+hard|heart\s+(?:pounds?|pounding|races?|racing)|bites?\s+(?:her|his|their|your)\s+lip|fidget(?:s|ed|ing)?|trembl(?:es|ed|ing)|shiver(?:s|ed|ing)?|afraid|terrified|panick(?:ed|ing)|dreads?|falter(?:s|ed|ing)?|voice\s+(?:shakes?|trembles?|wavers?)|wring(?:s|ing)?\s+(?:her|his|their|your)\s+hands)\b/i;

const GENUINE_EMBARRASSED_RE =
  /\b(blush(?:es|ed|ing)?|flushed|flustered|embarrassed|cheeks?\s+(?:burn|heat|turn\s+red|crimson)|shyly|sheepish(?:ly)?|awkwardly|averts?\s+(?:her|his|their|your)\s+gaze\s+in\s+embarrassment)\b/i;

const GENUINE_SURPRISE_RE =
  /\b(gasp(?:s|ed|ing)?|wide[- ]eyed|stunned|shocked|startled|astonished|blink(?:s|ed)?\s+in\s+(?:surprise|disbelief)|jaw\s+drop(?:s|ped)?|caught\s+off\s+guard|frozen\s+in\s+shock|what\?!|no\s+way!|impossible!)\b/i;

const GENUINE_ANGER_RE =
  /\b(furious|glar(?:es|ed|ing)|scowl(?:s|ed|ing)|snarl(?:s|ed|ing)|shout(?:s|ed|ing)?|yell(?:s|ed|ing)?|snap(?:s|ped)?\s+(?:back|angrily|sharply)|clench(?:es|ed|ing)\s+(?:your|her|his|their)\s+(?:jaw|fists?)|anger\s+flares?|outraged|defiant(?:ly)?|how\s+dare\s+you|enough!|seething|livid|rage)\b/i;

const GENUINE_FRUSTRATED_RE =
  /\b(frustrated|exasperated|irritated|annoyed|impatient(?:ly)?|sighs?\s+(?:heavily|in\s+exasperation|irritably)|pinch(?:es|ed)?\s+(?:the\s+bridge\s+of\s+)?(?:her|his|their|your)\s+nose|rubs?\s+(?:her|his|their|your)\s+temples|honestly!|for\s+heaven's\s+sake|not\s+again!)\b/i;

const GENUINE_SAD_RE =
  /\b(tears?|sob(?:s|bed|bing)?|weeping|cry(?:ing)?|heart\s+(?:sinks?|aches?|breaks?)|grief|sorrow|mournful|downcast|eyes?\s+(?:sting|water|blur)|choke(?:s|d)?\s+back|disappointed|hurt\s+by|hollow\s+ache|melancholy|miserable|gloomily)\b/i;

const GENUINE_AFFECTIONATE_RE =
  /\b(warmth\s+spreads?|fond(?:ly|ness)?|tender(?:ly)?|soft\s+smile|heart\s+(?:melts?|flutters?)|affection(?:ate(?:ly)?)?|cherish|holds?\s+close|gently\s+touches?)\b/i;

const GENUINE_AMUSED_RE =
  /\b(amused|smirk(?:s|ed|ing)?|chuckle(?:s|d|ing)?|snort(?:s|ed|ing)?\s+(?:softly|in\s+amusement)|wry(?:ly)?|half[- ]smile|corners?\s+of\s+(?:her|his|their|your)\s+(?:mouth|lips)\s+(?:twitch|curl|lift)|teasing(?:ly)?|playful(?:ly)?|dry\s+humor)\b/i;

const GENUINE_HAPPY_RE =
  /\b(laugh(?:s|ed|ing)?|grin(?:s|ned|ning)?|smile(?:s|d|ing)?\s+(?:brightly|warmly|broadly|back)|beaming|delighted|relieved|relief\s+washes|cheerful|excited|joyful|glad\s+to\s+hear)\b/i;

const GENUINE_CURIOUS_RE =
  /\b(curious(?:ly)?|intrigued|raises?\s+(?:an|one)\s+eyebrow|tilts?\s+(?:her|his|their|your)\s+head|studying\s+(?:him|her|them)|fascinated|fascinating|interesting|tell\s+me\s+more|how\s+does\s+that\s+work)\b/i;

const CALM_EXPLANATORY_RE =
  /\b(perfectly\s+reasonable|reasonable\s+exercise|makes\s+sense|naturally|of\s+course|obviously|simply|in\s+principle|the\s+reason\s+is|great\s+deal\s+(?:harder|easier)|standard\s+(?:practice|theory|rule|exercise)|textbook|precisely|exactly\s+so|calmly|matter[- ]of[- ]factly|patiently|steadily|evenly|quietly\s+explains|explains|points?\s+out|notes?\s+calmly|reminds?|confident(?:ly)?|assured(?:ly)?|composed)\b/i;

const CALM_DISAGREEMENT_RE =
  /\b(not\s+quite|actually,|i\s+don't\s+think|i\s+disagree|that\s+isn't|that's\s+not\s+(?:true|right|accurate|how)|not\s+necessarily|hardly|on\s+the\s+contrary)\b/i;

/**
 * Analyzes ONLY a character's own dialogue + character-attributable narration.
 * Never infers confusion from "?" alone or sadness from a tense scene backdrop.
 */
export function analyzeCharacterBeatEmotion(params: {
  dialogueText?: string;
  characterActionText?: string;
}): BeatEmotionAnalysis {
  const dlg = (params.dialogueText || '').trim();
  const act = (params.characterActionText || '').trim();
  const combined = [dlg, act].filter(Boolean).join(' ').trim();

  if (!combined) {
    return {
      detectedEmotion: null,
      confidence: 'none',
      isCalmOrExplanatory: false,
      isCalmQuestion: false,
      isCalmDisagreement: false,
      hasConcealedOrSarcasticCue: false,
      hasDistressOrConfusionCue: false,
      hasAngerCue: false,
      hasSadnessCue: false,
      hasSurpriseCue: false,
      hasAmusementOrWarmthCue: false,
    };
  }

  const hasConcealedOrSarcasticCue = CONCEALED_OR_SARCASM_RE.test(combined);
  const hasConfusionCue = GENUINE_CONFUSION_RE.test(combined);
  const hasNervousCue = GENUINE_NERVOUS_RE.test(combined);
  const hasEmbarrassedCue = GENUINE_EMBARRASSED_RE.test(combined);
  const hasSurpriseCue = GENUINE_SURPRISE_RE.test(combined);
  const hasAngerCue = GENUINE_ANGER_RE.test(combined);
  const hasFrustratedCue = GENUINE_FRUSTRATED_RE.test(combined);
  const hasSadnessCue = GENUINE_SAD_RE.test(combined);
  const hasAffectionateCue = GENUINE_AFFECTIONATE_RE.test(combined);
  const hasAmusedCue = GENUINE_AMUSED_RE.test(combined);
  const hasHappyCue = GENUINE_HAPPY_RE.test(combined);
  const hasCuriousCue = GENUINE_CURIOUS_RE.test(combined);

  const hasDistressOrConfusionCue =
    hasConfusionCue || hasNervousCue || hasEmbarrassedCue;

  const hasStrongNegativeOrShockCue =
    hasConfusionCue ||
    hasNervousCue ||
    hasEmbarrassedCue ||
    hasSurpriseCue ||
    hasAngerCue ||
    hasFrustratedCue ||
    hasSadnessCue;

  const hasAllCapsShouting = /\b[A-Z]{4,}\b/.test(dlg);
  const hasExclamationDrama = /!{2,}|\?!/.test(dlg);

  const isCalmQuestion =
    Boolean(dlg.endsWith('?')) &&
    !hasStrongNegativeOrShockCue &&
    !hasExclamationDrama &&
    !hasAllCapsShouting;

  const isCalmDisagreement =
    CALM_DISAGREEMENT_RE.test(dlg) &&
    !hasAngerCue &&
    !hasFrustratedCue &&
    !hasAllCapsShouting &&
    !hasExclamationDrama;

  const hasCalmExplanatoryMarkers = CALM_EXPLANATORY_RE.test(combined);

  // Also treat multi-clause calm informative dialogue without emotional turbulence as calm/composed
  const looksLikeCalmExplanatoryProse =
    Boolean(dlg) &&
    !hasStrongNegativeOrShockCue &&
    !hasHappyCue &&
    !hasAmusedCue &&
    !hasAffectionateCue &&
    !hasAllCapsShouting &&
    !hasExclamationDrama &&
    (hasCalmExplanatoryMarkers ||
      isCalmDisagreement ||
      (dlg.length >= 12 && /[.]$/.test(dlg) && !/\.\.\.$/.test(dlg)));

  const isCalmOrExplanatory =
    hasCalmExplanatoryMarkers || looksLikeCalmExplanatoryProse || isCalmQuestion || isCalmDisagreement;

  // Determine strongest genuine character-scoped emotion cue
  let detectedEmotion: CanonicalEmotionalState | null = null;
  let confidence: BeatEmotionAnalysis['confidence'] = 'none';

  if (hasEmbarrassedCue) {
    detectedEmotion = 'embarrassed';
    confidence = 'high';
  } else if (hasSurpriseCue) {
    detectedEmotion = 'surprised';
    confidence = 'high';
  } else if (hasAngerCue) {
    detectedEmotion = 'angry';
    confidence = 'high';
  } else if (hasSadnessCue) {
    detectedEmotion = 'sad';
    confidence = 'high';
  } else if (hasFrustratedCue) {
    detectedEmotion = 'frustrated';
    confidence = 'high';
  } else if (hasConfusionCue) {
    detectedEmotion = 'confused';
    confidence = 'high';
  } else if (hasNervousCue) {
    detectedEmotion = 'nervous';
    confidence = 'high';
  } else if (hasAffectionateCue) {
    detectedEmotion = 'affectionate';
    confidence = 'medium';
  } else if (hasAmusedCue) {
    detectedEmotion = 'amused';
    confidence = 'medium';
  } else if (hasHappyCue) {
    detectedEmotion = 'happy';
    confidence = 'medium';
  } else if (hasCuriousCue) {
    detectedEmotion = 'curious';
    confidence = 'medium';
  } else if (hasCalmExplanatoryMarkers) {
    detectedEmotion = /\b(confident|assured|perfectly\s+reasonable|composed)\b/i.test(combined)
      ? 'confident'
      : 'neutral';
    confidence = 'medium';
  } else if (isCalmQuestion || isCalmDisagreement || looksLikeCalmExplanatoryProse) {
    detectedEmotion = isCalmQuestion && /\b(wonder|curious|interesting|why|how)\b/i.test(dlg)
      ? 'curious'
      : 'neutral';
    confidence = 'medium';
  }

  return {
    detectedEmotion,
    confidence,
    isCalmOrExplanatory,
    isCalmQuestion,
    isCalmDisagreement,
    hasConcealedOrSarcasticCue,
    hasDistressOrConfusionCue,
    hasAngerCue,
    hasSadnessCue,
    hasSurpriseCue,
    hasAmusementOrWarmthCue: hasAffectionateCue || hasAmusedCue || hasHappyCue,
  };
}

/**
 * Checks whether a requested emotion/expression is visibly contradictory to THIS character's
 * current beat without any sarcasm, deception, or concealed-emotion justification.
 */
export function isExpressionContradictoryToBeat(
  requestedSlugOrEmotion: string | null | undefined,
  analysis: BeatEmotionAnalysis
): { contradictory: boolean; reason?: string } {
  if (!requestedSlugOrEmotion || !requestedSlugOrEmotion.trim()) {
    return { contradictory: false };
  }
  if (analysis.hasConcealedOrSarcasticCue) {
    return { contradictory: false };
  }

  const reqCanon = normalizeCanonicalEmotionalState(requestedSlugOrEmotion);

  // Neutral / composed / serious / thoughtful / confident are safe for calm lines
  if (
    reqCanon === 'neutral' ||
    reqCanon === 'thoughtful' ||
    reqCanon === 'serious' ||
    reqCanon === 'confident' ||
    reqCanon === 'curious'
  ) {
    // Only reject happy/smiling when character is explicitly furious or sobbing? Wait - even then, polite masks exist,
    // while neutral/thoughtful/serious/confident aren't contradictory to calm prose.
    if (
      reqCanon === 'confident' &&
      analysis.confidence === 'high' &&
      (analysis.detectedEmotion === 'sad' || analysis.detectedEmotion === 'nervous' || analysis.detectedEmotion === 'embarrassed')
    ) {
      return { contradictory: true, reason: `Character shows ${analysis.detectedEmotion} rather than confident.` };
    }
    return { contradictory: false };
  }

  // Calm / explanatory / calm-question / calm-disagreement lines must NOT render visibly distressed, confused, angry, sad, or shocked expressions
  if (analysis.isCalmOrExplanatory) {
    if (reqCanon === 'confused' && !analysis.hasDistressOrConfusionCue) {
      return {
        contradictory: true,
        reason: 'Calm/explanatory dialogue without confusion cues should not display a confused expression.',
      };
    }
    if (reqCanon === 'nervous' && !analysis.hasDistressOrConfusionCue) {
      return {
        contradictory: true,
        reason: 'Calm/explanatory dialogue without nervousness/worry cues should not display a worried/uncertain expression.',
      };
    }
    if (reqCanon === 'embarrassed' && !analysis.hasDistressOrConfusionCue) {
      return {
        contradictory: true,
        reason: 'Calm/explanatory dialogue without embarrassment cues should not display an embarrassed expression.',
      };
    }
    if ((reqCanon === 'angry' || reqCanon === 'frustrated') && !analysis.hasAngerCue) {
      return {
        contradictory: true,
        reason: 'Calm disagreement or composed speech without anger cues should not display an angry expression.',
      };
    }
    if (reqCanon === 'sad' && !analysis.hasSadnessCue) {
      return {
        contradictory: true,
        reason: 'Composed dialogue without personal sorrow cues should not project scene seriousness as sadness.',
      };
    }
    if (reqCanon === 'surprised' && !analysis.hasSurpriseCue) {
      return {
        contradictory: true,
        reason: 'Calm dialogue without genuine shock/surprise cues should not display a surprised expression.',
      };
    }
  }

  // Opposite emotional polarity check (e.g., clearly angry line tagged happy, clearly laughing line tagged sad/angry)
  if (analysis.confidence === 'high') {
    if (
      (analysis.detectedEmotion === 'angry' || analysis.detectedEmotion === 'sad') &&
      (reqCanon === 'happy' || reqCanon === 'amused' || reqCanon === 'affectionate')
    ) {
      return {
        contradictory: true,
        reason: `Character expresses ${analysis.detectedEmotion}, contradicting ${reqCanon}.`,
      };
    }
    if (
      (analysis.detectedEmotion === 'happy' || analysis.detectedEmotion === 'amused') &&
      (reqCanon === 'angry' || reqCanon === 'sad' || reqCanon === 'nervous')
    ) {
      return {
        contradictory: true,
        reason: `Character expresses ${analysis.detectedEmotion}, contradicting ${reqCanon}.`,
      };
    }
  }

  return { contradictory: false };
}

function isDistressedExpressionSlug(slug?: string | null): boolean {
  if (!slug) return false;
  const canon = normalizeCanonicalEmotionalState(slug);
  return (
    canon === 'confused' ||
    canon === 'nervous' ||
    canon === 'embarrassed' ||
    canon === 'angry' ||
    canon === 'frustrated' ||
    canon === 'sad' ||
    canon === 'surprised'
  );
}

/**
 * Full 5-step Context-Aware & Asset-Constrained Expression Resolver for any character (NPC or Protagonist).
 *
 * 1. Inspect available expressions strictly from the character's active appearance/age/outfit.
 * 2. Evaluate requested emotion/expression against this character's own dialogue & action beat.
 * 3. Reject contradictory labels (e.g. calm explanatory dialogue erroneously tagged worried/confused/uncertain).
 * 4. Fall back cleanly to closest emotionally compatible existing expression on active appearance.
 * 5. Preserve previous expression across consecutive beats when emotion hasn't meaningfully shifted,
 *    or fall back safely to character default / neutral.
 */
export function selectCharacterExpressionForBeat(params: {
  character: CharacterAsset;
  isProtagonist: boolean;
  isSpeaking: boolean;
  requestedExpression?: string | null;
  requestedEmotion?: string | null;
  dialogueText?: string;
  narrationText?: string;
  allCharacters: CharacterAsset[];
  previousExpression?: string | null;
  outfitId?: string;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  preferPersistenceOnNeutralBeat?: boolean;
}): {
  selectedExpression: string;
  diagnostic: ExpressionSelectionDiagnostic;
} {
  const {
    character,
    isProtagonist,
    isSpeaking,
    requestedExpression,
    requestedEmotion,
    dialogueText,
    narrationText,
    allCharacters,
    previousExpression,
    outfitId,
    activeBook,
    allBooks,
    preferPersistenceOnNeutralBeat = false,
  } = params;

  const available = getAvailableCharacterExpressions(
    character,
    outfitId,
    activeBook,
    allBooks
  );

  const charActionText = extractCharacterAttributableNarration(
    narrationText,
    character,
    isProtagonist,
    allCharacters
  );
  const analysis = analyzeCharacterBeatEmotion({
    dialogueText: isSpeaking ? dialogueText : '',
    characterActionText: charActionText,
  });

  const aiReqExpr = requestedExpression?.trim() || null;
  const aiReqEmotion = requestedEmotion?.trim() || null;
  const primaryRequest = aiReqExpr || aiReqEmotion;

  const findExactAvailable = (candidate?: string | null): string | null => {
    if (!candidate || available.length === 0) return null;
    const norm = candidate.trim().toLowerCase();
    const exact = available.find((s) => s.toLowerCase() === norm);
    if (exact) return exact;
    const slugNorm = normalizeAssetSlug(norm);
    const bySlug = available.find((s) => normalizeAssetSlug(s) === slugNorm);
    if (bySlug) return bySlug;
    return (
      available.find((s) => normalizeAssetSlug(s).replace(/_\d+$/, '') === slugNorm) ||
      null
    );
  };

  // Validate previousExpression on the active appearance (never keep stale expression from another age/variant)
  const validPrev = findExactAvailable(previousExpression);
  const safePrevForFallback =
    validPrev &&
    !(analysis.isCalmOrExplanatory && isDistressedExpressionSlug(validPrev) && !analysis.hasConcealedOrSarcasticCue)
      ? validPrev
      : null;

  const neutralSafeDefault =
    findExactAvailable('neutral') ||
    (character.defaultExpression &&
    !isDistressedExpressionSlug(character.defaultExpression)
      ? findExactAvailable(character.defaultExpression)
      : null) ||
    findExactAvailable(character.defaultExpression) ||
    available[0] ||
    character.defaultExpression ||
    'neutral';

  // Step 1 & 2: Check requested emotion/expression for emotional contradiction
  let candidateRequest = primaryRequest;
  let wasRejectedForContradiction = false;
  let contradictionReason = '';

  if (candidateRequest) {
    const contra = isExpressionContradictoryToBeat(candidateRequest, analysis);
    if (contra.contradictory) {
      wasRejectedForContradiction = true;
      contradictionReason = contra.reason || 'Requested expression contradicts character beat.';
      candidateRequest = null;
    } else if (
      aiReqExpr &&
      aiReqEmotion &&
      !analysis.hasConcealedOrSarcasticCue
    ) {
      const reqExprCanon = normalizeCanonicalEmotionalState(aiReqExpr);
      const reqEmotionCanon = normalizeCanonicalEmotionalState(aiReqEmotion);
      const calmEmotionStates = new Set<CanonicalEmotionalState>([
        'neutral',
        'confident',
        'thoughtful',
        'serious',
        'curious',
      ]);
      const distressedExprStates = new Set<CanonicalEmotionalState>([
        'confused',
        'nervous',
        'embarrassed',
        'angry',
        'frustrated',
        'sad',
        'surprised',
      ]);
      if (calmEmotionStates.has(reqEmotionCanon) && distressedExprStates.has(reqExprCanon)) {
        wasRejectedForContradiction = true;
        contradictionReason = `Requested expression "${aiReqExpr}" contradicts character's internal emotion "${aiReqEmotion}".`;
        candidateRequest = null;
      }
    }
  }

  // If AI requested an emotion separately from expression and expression contradicted, try emotion if non-contradictory
  if (!candidateRequest && aiReqEmotion && aiReqExpr) {
    const emotionContra = isExpressionContradictoryToBeat(aiReqEmotion, analysis);
    if (!emotionContra.contradictory) {
      candidateRequest = aiReqEmotion;
    }
  }

  let selectedExpression = neutralSafeDefault;
  let usedFallback = false;
  let reason: ExpressionSelectionReason = 'default_neutral_fallback';
  let explanation = 'Defaulted to neutral/composed asset.';

  if (candidateRequest) {
    // Check if emotion shifted meaningfully from neutral or if request was explicitly neutral while calm
    const reqCanon = normalizeCanonicalEmotionalState(candidateRequest);
    const prevCanon = validPrev ? normalizeCanonicalEmotionalState(validPrev) : null;

    // If AI only emitted a generic 'neutral' on an ongoing emotional beat where character is continuing
    // without a calm/neutral reset, optionally retain previous non-distressed emotion across consecutive segments
    if (
      preferPersistenceOnNeutralBeat &&
      reqCanon === 'neutral' &&
      safePrevForFallback &&
      prevCanon &&
      prevCanon !== 'neutral' &&
      !analysis.isCalmOrExplanatory &&
      analysis.confidence === 'none'
    ) {
      selectedExpression = safePrevForFallback;
      usedFallback = false;
      reason = 'preserved_previous_expression';
      explanation = `Retained previous expression "${safePrevForFallback}" across consecutive beat with no emotional shift.`;
    } else {
      const exactMatch = findExactAvailable(candidateRequest);
      if (exactMatch) {
        selectedExpression = exactMatch;
        usedFallback = false;
        reason = 'requested_exact_fit';
        explanation = `Matched requested expression "${candidateRequest}" on active appearance.`;
      } else {
        // Missing exact asset -> pick closest emotionally compatible existing expression (or safe neutral)
        const mapped = resolveValidExpressionForCharacter(character, candidateRequest, {
          outfitId,
          fallbackExpression: safePrevForFallback || neutralSafeDefault,
          activeBook,
          allBooks,
        });
        selectedExpression = mapped;
        usedFallback = true;
        reason = 'missing_asset_compatible_fallback';
        explanation = `Requested "${candidateRequest}" not present on active appearance; resolved to compatible "${mapped}".`;
      }
    }
  } else if (wasRejectedForContradiction) {
    // Contradictory AI label was rejected -> infer calm/compatible emotion from character's actual beat
    const desiredEmotion =
      analysis.detectedEmotion || (analysis.isCalmOrExplanatory ? 'neutral' : null);

    if (desiredEmotion && desiredEmotion !== 'neutral') {
      selectedExpression = resolveValidExpressionForCharacter(character, desiredEmotion, {
        outfitId,
        fallbackExpression: safePrevForFallback || neutralSafeDefault,
        activeBook,
        allBooks,
      });
      reason = 'contradictory_request_corrected';
      explanation = `${contradictionReason} Corrected to "${selectedExpression}" (matching beat tone "${desiredEmotion}").`;
    } else if (
      safePrevForFallback &&
      !isDistressedExpressionSlug(safePrevForFallback) &&
      normalizeCanonicalEmotionalState(safePrevForFallback) !== 'happy'
    ) {
      selectedExpression = safePrevForFallback;
      reason = 'contradictory_request_corrected';
      explanation = `${contradictionReason} Preserved composed previous expression "${selectedExpression}".`;
    } else {
      selectedExpression = neutralSafeDefault;
      reason = 'contradictory_request_corrected';
      explanation = `${contradictionReason} Fell back to "${selectedExpression}".`;
    }
    usedFallback = true;
  } else if (analysis.detectedEmotion && analysis.detectedEmotion !== 'neutral') {
    selectedExpression = resolveValidExpressionForCharacter(
      character,
      analysis.detectedEmotion,
      {
        outfitId,
        fallbackExpression: safePrevForFallback || neutralSafeDefault,
        activeBook,
        allBooks,
      }
    );
    usedFallback = true;
    reason = 'emotion_inferred_from_beat';
    explanation = `Inferred "${analysis.detectedEmotion}" from character-attributable beat -> "${selectedExpression}".`;
  } else if (safePrevForFallback) {
    selectedExpression = safePrevForFallback;
    usedFallback = true;
    reason = 'preserved_previous_expression';
    explanation = `No emotional shift detected; retained previous expression "${selectedExpression}".`;
  } else {
    selectedExpression = neutralSafeDefault;
    usedFallback = true;
    reason = 'default_neutral_fallback';
    explanation = `No conflicting emotional cue; using neutral/default "${selectedExpression}".`;
  }

  return {
    selectedExpression,
    diagnostic: {
      characterId: character.id,
      characterName: character.name,
      isProtagonist,
      isSpeaking,
      dialogueBeat:
        (isSpeaking ? dialogueText || '' : charActionText || dialogueText || '').trim().slice(0, 140),
      aiRequestedEmotion: aiReqEmotion,
      aiRequestedExpression: aiReqExpr,
      selectedExpression,
      availableExpressions: available,
      usedFallback,
      reason,
      explanation,
    },
  };
}

/**
 * Helper to look back across earlier segments within the same StoryTurn for a character's
 * most recent expression/emotion when consecutive beats omit expression metadata.
 */
export function findPriorSegmentExpressionForCharacter(
  turn: StoryTurn,
  activeSegment: StoryBeatSegment | null | undefined,
  character: CharacterAsset,
  isProtagonist: boolean
): { expression?: string; emotion?: string } | null {
  if (!turn.segments || turn.segments.length <= 1 || !activeSegment) return null;
  const activeIdx = turn.segments.findIndex((s) => s.id === activeSegment.id);
  if (activeIdx <= 0) return null;

  const charKey = normalizeComparisonKey(character.id);
  const charNameKey = normalizeComparisonKey(character.name);

  for (let i = activeIdx - 1; i >= 0; i--) {
    const prevSeg = turn.segments[i];
    if (isProtagonist && (prevSeg.protagonistExpression || prevSeg.protagonistEmotion)) {
      return {
        expression: prevSeg.protagonistExpression,
        emotion: prevSeg.protagonistEmotion,
      };
    }
    const segSpeakerKey = normalizeComparisonKey(prevSeg.speaker || '');
    const segCharIdKey = normalizeComparisonKey(prevSeg.characterId || '');
    const matchesSpeaker =
      (segCharIdKey && segCharIdKey === charKey) ||
      (segSpeakerKey &&
        (segSpeakerKey === charNameKey ||
          segSpeakerKey === charKey ||
          (character.aliases || []).some((a) => normalizeComparisonKey(a) === segSpeakerKey)));
    if (matchesSpeaker && (prevSeg.expression || prevSeg.emotion)) {
      return {
        expression: prevSeg.expression,
        emotion: prevSeg.emotion,
      };
    }
  }
  return null;
}
