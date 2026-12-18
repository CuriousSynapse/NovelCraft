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
  | 'grinning'
  | 'smiling'
  | 'laughing'
  | 'smirking'
  | 'amused'
  | 'raised_eyebrow'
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
  resolvedAssetId?: string | null;
  availableExpressions: string[];
  usedFallback: boolean;
  reason: ExpressionSelectionReason;
  explanation: string;
}

/**
 * Ordered emotional compatibility preferences (strictly semantic:
 * - Never maps grin/smile/amused/smirk to raised_eyebrow or laughing
 * - Never maps raised_eyebrow/curious/thoughtful to happy/grinning/laughing
 * - Never maps calm/serious/analytical states into confused/worried/angry sprites)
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
    'neutral',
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
  raised_eyebrow: [
    'raised_eyebrow',
    'eyebrow_raised',
    'arched_eyebrow',
    'cocked_eyebrow',
    'eyebrow',
    'skeptical',
    'sceptical',
    'quizzical',
    'dubious',
    'incredulous',
    'unimpressed',
    'suspicious',
    'curious',
    'intrigued',
    'thoughtful',
    'neutral',
  ],
  curious: [
    'curious',
    'intrigued',
    'interested',
    'inquisitive',
    'thoughtful',
    'thinking',
    'raised_eyebrow',
    'neutral',
  ],
  intrigued: [
    'intrigued',
    'curious',
    'interested',
    'thoughtful',
    'thinking',
    'raised_eyebrow',
    'neutral',
  ],
  smirking: [
    'smirking',
    'smirk',
    'sly_smile',
    'half_smile',
    'amused',
    'wry',
    'grinning',
    'grin',
    'smile',
    'smiling',
    'happy',
    'neutral',
  ],
  amused: [
    'amused',
    'subtle_amusement',
    'smirk',
    'smirking',
    'playful',
    'teasing',
    'wry',
    'smile',
    'smiling',
    'happy',
    'neutral',
  ],
  grinning: [
    'grinning',
    'grin',
    'broad_grin',
    'sly_grin',
    'subtle_grin',
    'beaming',
    'smile',
    'smiling',
    'happy',
    'amused',
    'neutral',
  ],
  smiling: [
    'smiling',
    'smile',
    'soft_smile',
    'warm_smile',
    'gentle_smile',
    'faint_smile',
    'slight_smile',
    'pleased',
    'content',
    'happy',
    'warm',
    'amused',
    'neutral',
  ],
  laughing: [
    'laughing',
    'laugh',
    'chuckling',
    'chuckle',
    'giggling',
    'giggle',
    'happy',
    'grinning',
    'grin',
    'smile',
    'smiling',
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
    'warm',
    'content',
    'amused',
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
    'soft_smile',
    'warm_smile',
    'happy',
    'smile',
    'smiling',
    'blushing',
    'blush',
    'neutral',
  ],
  confused: [
    'confused',
    'puzzled',
    'perplexed',
    'baffled',
    'bewildered',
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

  // Raised Eyebrow / Skeptical / Curious
  raised_eyebrow: 'raised_eyebrow',
  eyebrow_raised: 'raised_eyebrow',
  arched_eyebrow: 'raised_eyebrow',
  cocked_eyebrow: 'raised_eyebrow',
  eyebrow_raise: 'raised_eyebrow',
  eyebrow: 'raised_eyebrow',
  skeptical: 'raised_eyebrow',
  sceptical: 'raised_eyebrow',
  quizzical: 'raised_eyebrow',
  dubious: 'raised_eyebrow',
  incredulous: 'raised_eyebrow',
  unimpressed: 'raised_eyebrow',
  suspicious: 'raised_eyebrow',
  curious: 'curious',
  intrigued: 'curious',
  interested: 'curious',
  inquisitive: 'curious',
  wondering: 'curious',

  // Distinct Grinning / Smiling / Laughing / Smirking / Amused / Happy / Affectionate
  grin: 'grinning',
  grinning: 'grinning',
  broad_grin: 'grinning',
  sly_grin: 'grinning',
  subtle_grin: 'grinning',
  beaming: 'grinning',

  smile: 'smiling',
  smiling: 'smiling',
  soft_smile: 'smiling',
  warm_smile: 'smiling',
  gentle_smile: 'smiling',
  faint_smile: 'smiling',
  slight_smile: 'smiling',

  laugh: 'laughing',
  laughing: 'laughing',
  chuckle: 'laughing',
  chuckling: 'laughing',
  giggle: 'laughing',
  giggling: 'laughing',
  snicker: 'laughing',
  cackle: 'laughing',

  smirk: 'smirking',
  smirking: 'smirking',
  half_smile: 'smirking',
  sly_smile: 'smirking',

  amused: 'amused',
  subtle_amusement: 'amused',
  playful: 'amused',
  teasing: 'amused',
  wry: 'amused',

  happy: 'happy',
  joy: 'happy',
  joyful: 'happy',
  cheerful: 'happy',
  pleased: 'happy',
  delighted: 'happy',
  excited: 'happy',
  relieved: 'happy',
  warm: 'happy',
  content: 'happy',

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
  const baseNoAge = slug.replace(/_\d+$/, '');
  if (ALIAS_TO_CANONICAL_EMOTION[baseNoAge]) {
    return ALIAS_TO_CANONICAL_EMOTION[baseNoAge];
  }
  const tokens = baseNoAge.split('_').filter(Boolean);
  for (const token of tokens) {
    if (ALIAS_TO_CANONICAL_EMOTION[token]) {
      return ALIAS_TO_CANONICAL_EMOTION[token];
    }
  }
  for (const [alias, canonical] of Object.entries(ALIAS_TO_CANONICAL_EMOTION)) {
    if (alias.length >= 4 && (baseNoAge.includes(alias) || alias.includes(baseNoAge))) {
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
 * Never invents nonexistent asset IDs, never borrows another character's asset,
 * and falls back to `neutral` / character default before unrelated expressions.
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
    const reqNorm = normalizeAssetSlug(requestedExpression).replace(/_\d+$/, '');
    const explicitPref = EMOTION_COMPATIBILITY_MAP[reqNorm];
    if (explicitPref) {
      for (const term of explicitPref) {
        const matched = findExact(term);
        if (matched) return matched;
      }
    }

    const mappedCanonical = ALIAS_TO_CANONICAL_EMOTION[reqNorm] || normalizeCanonicalEmotionalState(reqNorm);
    if (
      mappedCanonical &&
      (mappedCanonical !== 'neutral' || ALIAS_TO_CANONICAL_EMOTION[reqNorm] === 'neutral') &&
      EMOTION_COMPATIBILITY_MAP[mappedCanonical]
    ) {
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

    // Age-suffix / same-canonical token matching only (never loose unrelated substring matching)
    for (const slug of available) {
      const slugNorm = normalizeAssetSlug(slug);
      const basePrefix = slugNorm.replace(/_\d+$/, '');
      if (basePrefix === reqNorm) {
        return slug;
      }
      if (
        mappedCanonical !== 'neutral' &&
        normalizeCanonicalEmotionalState(basePrefix) === mappedCanonical
      ) {
        return slug;
      }
    }
  }

  // 3. Safe fallback: explicit fallback -> neutral -> character defaultExpression -> first available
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

function findEarliestPatternIndex(text: string, patterns: RegExp[]): number {
  let earliest = Infinity;
  for (const re of patterns) {
    const m = re.exec(text);
    if (m && m.index < earliest) {
      earliest = m.index;
    }
  }
  return earliest;
}

function stripEmbeddedQuotesFromNarration(text: string): string {
  return text.replace(/["“”][^"“”]{0,400}["“”]/g, ' ');
}

function splitIntoNarrativeClauses(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const clauses: string[] = [];
  for (const sentence of sentences) {
    const firstSplit = sentence.split(
      /\s*(?:;|—|--|\b(?:while|whereas)\b|,\s*(?:as|while|when|before|after|though|although|and|but)\s+)\s*/i
    );
    for (const part of firstSplit) {
      const subParts = part
        .split(/\s*,\s+(?=(?:[Yy]ou|[Hh]e|[Ss]he|[Tt]hey|I|[A-Z][a-z]{2,})\b)/)
        .map((c) => c.trim())
        .filter(Boolean);
      clauses.push(...subParts);
    }
  }
  return clauses;
}

const PERCEPTION_VERB_RE =
  /^\s*(?:you|he|she|they|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:watch(?:es|ed|ing)?|see(?:s|n)?|saw|hear(?:s|d)?|listen(?:s|ed|ing)?\s+to|notic(?:es|ed|ing)|observ(?:es|ed|ing)|glanc(?:es|ed|ing)\s+at|look(?:s|ed|ing)?\s+at|star(?:es|ed|ing)\s+at)\b/i;

/**
 * Extracts ONLY narrative clauses whose grammatical subject / facial action belongs
 * to THIS specific character — preventing cross-character bleed such as:
 *   - "Draco laughs loudly as you enter" attributing laughter to the protagonist
 *   - "Draco grins while Hermione raises an eyebrow" mixing their expressions
 *   - "You watch Draco laugh" attributing Draco's laughter to the player
 */
export function extractCharacterAttributableNarration(
  narration: string | undefined | null,
  char: CharacterAsset,
  isProtagonist: boolean,
  allCharacters: CharacterAsset[]
): string {
  if (!narration || !narration.trim()) return '';
  const unquoted = stripEmbeddedQuotesFromNarration(narration);
  const clauses = splitIntoNarrativeClauses(unquoted);

  const ownPatterns = collectCharacterNamePatterns(char, isProtagonist);
  const otherPatterns = allCharacters
    .filter((other) => normalizeComparisonKey(other.id) !== normalizeComparisonKey(char.id))
    .flatMap((other) => collectCharacterNamePatterns(other, false));
  // If evaluating an NPC, also guard against second-person "you" being attributed to that NPC
  const otherWithYouPatterns = isProtagonist
    ? otherPatterns
    : [...otherPatterns, /\b(you|your|yourself)\b/i];

  const kept: string[] = [];
  let lastSubjectWasSelf = false;

  for (const clause of clauses) {
    const selfPos = findEarliestPatternIndex(clause, ownPatterns);
    const otherPos = findEarliestPatternIndex(clause, otherWithYouPatterns);
    const mentionsSelf = Number.isFinite(selfPos);
    const mentionsOther = Number.isFinite(otherPos);

    if (mentionsSelf && !mentionsOther) {
      kept.push(clause);
      lastSubjectWasSelf = true;
      continue;
    }

    if (mentionsSelf && mentionsOther) {
      // Perception clauses ("You watch Draco laugh", "Fiona sees Hermione frown"):
      // the emotion/facial action after the perception verb belongs strictly to the observed character.
      if (selfPos < otherPos && PERCEPTION_VERB_RE.test(clause.slice(selfPos))) {
        lastSubjectWasSelf = false;
        continue;
      }
      if (otherPos < selfPos && PERCEPTION_VERB_RE.test(clause.slice(otherPos))) {
        kept.push(clause.slice(selfPos));
        lastSubjectWasSelf = true;
        continue;
      }
      // Keep only when `self` is the leading grammatical subject before `other`
      if (selfPos < otherPos) {
        kept.push(clause);
        lastSubjectWasSelf = false;
      } else {
        lastSubjectWasSelf = false;
      }
      continue;
    }

    // Immediate pronoun follow-up clause when previous clause belonged strictly to this character
    if (
      lastSubjectWasSelf &&
      !mentionsOther &&
      /^(he|she|they|her|his|their)\b/i.test(clause)
    ) {
      kept.push(clause);
      continue;
    }

    lastSubjectWasSelf = false;
  }

  return kept.join(' ').trim();
}

/**
 * Extracts only self-attributed clauses from player action text so phrases like
 * "Watch Draco laugh" or "Listen to Hermione chuckle" never falsely infer player laughter.
 */
export function extractProtagonistAttributablePlayerAction(
  playerAction: string | undefined | null,
  protagonist: CharacterAsset | null | undefined,
  allCharacters: CharacterAsset[]
): string {
  if (!playerAction || !playerAction.trim()) return '';
  const clauses = splitIntoNarrativeClauses(playerAction.trim());
  const otherPatterns = allCharacters
    .filter(
      (other) =>
        !protagonist || normalizeComparisonKey(other.id) !== normalizeComparisonKey(protagonist.id)
    )
    .flatMap((other) => collectCharacterNamePatterns(other, false));

  const kept: string[] = [];
  for (const clause of clauses) {
    const otherPos = findEarliestPatternIndex(clause, otherPatterns);
    if (!Number.isFinite(otherPos)) {
      kept.push(clause);
      continue;
    }
    // Check if the player action mentions another character merely as observer target ("watch Draco laugh")
    // or as prepositional target of player's own emotion ("laugh at Draco", "grin toward Draco")
    const beforeOther = clause.slice(0, otherPos).trim();
    const isObservingOther =
      /\b(?:watch(?:es|ed|ing)?|see(?:s|n)?|saw|hear(?:s|d)?|notic(?:es|ed|ing)|observ(?:es|ed|ing)|let(?:s|ting)?)\s*$/i.test(
        beforeOther
      ) || otherPos === 0;
    if (!isObservingOther && beforeOther.length > 0) {
      kept.push(beforeOther);
    }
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
  hasLaughCue: boolean;
  hasGrinCue: boolean;
  hasSmileCue: boolean;
  hasSmirkCue: boolean;
  hasRaisedEyebrowCue: boolean;
  hasAmusementOrWarmthCue: boolean;
  hasExplicitFacialActionCue: boolean;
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
  /\b(furious(?:ly)?|glar(?:es|ed|ing)|scowl(?:s|ed|ing)|snarl(?:s|ed|ing)|snap(?:s|ped)?\s+(?:back|angrily|sharply)|clench(?:es|ed|ing)\s+(?:your|her|his|their)\s+(?:jaw|fists?)|anger\s+flares?|outraged|defiant(?:ly)?|how\s+dare\s+you|enough!|seething|livid|rage|angrily|slams?\s+(?:his|her|their|your)\s+(?:palm|hand|fist))\b/i;

const SPOKEN_SPEAKER_ANGER_RE =
  /\b(?:how\s+dare\s+you\b|enough!|get\s+out!|shut\s+up(?:!|\b)|stay\s+(?:away|back)\s+from\s+me!|don't\s+touch\s+me!|you\s+ruined\b[^.!?\n]*!|i(?:'m|\s+am)\s+(?:so\s+|really\s+|truly\s+)?(?:angry|furious|livid|enraged|mad\s+at\s+you|sick\s+of\s+this)\b)/i;

const NEGATED_SPEAKER_ANGER_RE =
  /\b(?:i(?:'m|\s+am)|we(?:'re|\s+are)|nobody(?:'s|\s+is)|no\s+one(?:'s|\s+is))\s+not\s+(?:angry|mad|furious|upset|yelling|shouting)\b/i;

const THIRD_PARTY_OR_DISCUSSED_EMOTION_CLAUSE_RE =
  /(?:\b(?:he|she|they|him|her|them|someone|everyone|anyone|people|nobody|no\s+one|[A-Z][a-z]{2,})(?:'ll|'s|'d|'re|\s+(?:will|would|might|could|may|is|was|were|are|gets?|got|becomes?|became|seems?|seemed|looks?|looked|sounds?|sounded|feels?|felt|stays?|stayed|grows?|grew))\s+(?:be\s+|get\s+|so\s+|very\s+|really\s+|pretty\s+|quite\s+|just\s+|still\s+|always\s+|probably\s+|likely\s+)?(?:angry|furious|mad|livid|seething|enraged|outraged|upset|frustrated|annoyed|irritated|sad|afraid|scared|terrified|worried|anxious|nervous|panicked|heartbroken|jealous|bitter|resentful|hostile|violent)\b|\b(?:his|her|their|someone's|[A-Z][a-z]{2,}'s)\s+(?:anger|fury|rage|temper|wrath|hatred|blame|fear|grief|sadness|frustration|resentment|hostility|outburst)\b|\b(?:he|she|they|[A-Z][a-z]{2,})\s+(?:hates?|hated|blames?|blamed|yelled|shouted|snapped|fought|attacked|screamed|cried|panicked|raged|fumed|stormed|glared|scowled)\b|\b(?:there\s+(?:was|were|is|will\s+be|might\s+be)\s+(?:a\s+|an\s+|some\s+|so\s+much\s+)?(?:violent\s+)?(?:fight|conflict|argument|attack|brawl|battle|violence|screaming|shouting|anger|hatred|blame|ambush))\b|\bpeople\s+were\s+(?:screaming|shouting|fighting|blaming|yelling|panicking)\b|\b(?:talk(?:ing|ed)?|speak(?:ing)?|hear(?:d|ing)?|read(?:ing)?|tell(?:ing)?|told|mention(?:ed|ing)?)\s+(?:about|of)\s+(?:the\s+|that\s+|a\s+|his\s+|her\s+|their\s+)?(?:fight|conflict|anger|fury|hatred|blame|argument|attack|violence)\b|\bnot\s+at\s+(?:her|him|them|you|me)\b|\bat\s+(?:himself|herself|themselves)\b)/i;

/**
 * Extracts only the clauses of spoken dialogue that express the SPEAKER'S OWN
 * emotional state, excluding clauses where the speaker is describing another person's
 * feelings, hypothetical reactions ("he'll be angry"), or discussing a tense/violent topic.
 */
export function extractSpeakerOwnDialogueClauses(dialogueText: string): {
  speakerOwnText: string;
  hasThirdPartyOrDiscussedEmotion: boolean;
} {
  if (!dialogueText || !dialogueText.trim()) {
    return { speakerOwnText: '', hasThirdPartyOrDiscussedEmotion: false };
  }
  const sentences = dialogueText
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept: string[] = [];
  let hasThirdPartyOrDiscussedEmotion = false;

  for (const sentence of sentences) {
    const subClauses = sentence
      .split(/\s*(?:;|—|--|,\s+(?=(?:he|she|they|him|her|his|their|people|someone|everyone|and\s+(?:he|she|they)|but\s+(?:not\s+at|he|she|they))\b))\s*/i)
      .map((c) => c.trim())
      .filter(Boolean);

    for (const clause of subClauses) {
      if (
        THIRD_PARTY_OR_DISCUSSED_EMOTION_CLAUSE_RE.test(clause) ||
        NEGATED_SPEAKER_ANGER_RE.test(clause)
      ) {
        hasThirdPartyOrDiscussedEmotion = true;
        continue;
      }
      kept.push(clause);
    }
  }

  return {
    speakerOwnText: kept.join(' ').trim(),
    hasThirdPartyOrDiscussedEmotion,
  };
}

const GENUINE_FRUSTRATED_RE =
  /\b(frustrated|exasperated|irritated|annoyed|impatient(?:ly)?|sighs?\s+(?:heavily|in\s+exasperation|irritably)|pinch(?:es|ed)?\s+(?:the\s+bridge\s+of\s+)?(?:her|his|their|your)\s+nose|rubs?\s+(?:her|his|their|your)\s+temples|honestly!|for\s+heaven's\s+sake|not\s+again!)\b/i;

const GENUINE_SAD_RE =
  /\b(tears?|sob(?:s|bed|bing)?|weeping|cry(?:ing)?|heart\s+(?:sinks?|aches?|breaks?)|grief|sorrow|mournful|downcast|eyes?\s+(?:sting|water|blur)|choke(?:s|d)?\s+back|disappointed|hurt\s+by|hollow\s+ache|melancholy|miserable|gloomily)\b/i;

const GENUINE_AFFECTIONATE_RE =
  /\b(warmth\s+spreads?|fond(?:ly|ness)?|tender(?:ly)?|heart\s+(?:melts?|flutters?)|affection(?:ate(?:ly)?)?|cherish|holds?\s+close|gently\s+touches?)\b/i;

const GENUINE_LAUGH_RE =
  /\b(laugh(?:s|ed|ing)?|laughter|burst\s+out\s+laughing|crack(?:s|ed|ing)?\s+up|roar(?:s|ed|ing)?\s+with\s+laughter|guffaw(?:s|ed|ing)?|cackle(?:s|d|ing)?|giggle(?:s|d|ing)?|haha+|hehe+)\b/i;

const GENUINE_GRIN_RE =
  /\b(grin(?:s|ned|ning)?|broad\s+grin|sly\s+grin|wolfish\s+grin|mischievous\s+grin|subtle\s+grin|faint\s+grin|tooth(?:y|ily)\s+grin|beaming)\b/i;

const GENUINE_SMIRK_RE =
  /\b(smirk(?:s|ed|ing)?|half[- ]smile|sly\s+smile|crooked\s+smile|lopsided\s+smile)\b/i;

const GENUINE_SMILE_RE =
  /\b(you\s+(?:also\s+|warmly\s+|softly\s+|brightly\s+|faintly\s+)?smile|smil(?:es|ed|ing)|soft\s+smile|warm\s+smile|gentle\s+smile|faint\s+smile|slight\s+smile|subtle\s+smile)\b/i;

const GENUINE_AMUSED_RE =
  /\b(amused|amusement|chuckle(?:s|d|ing)?|snort(?:s|ed|ing)?\s+(?:softly|in\s+amusement)|wry(?:ly)?|corners?\s+of\s+(?:her|his|their|your)\s+(?:mouth|lips)\s+(?:twitch|curl|lift)|teasing(?:ly)?|playful(?:ly)?|dry\s+humor)\b/i;

const GENUINE_HAPPY_RE =
  /\b(delighted|relieved|relief\s+washes|cheerful|excited|joyful|glad\s+to\s+hear)\b/i;

const GENUINE_RAISED_EYEBROW_RE =
  /\b(rais(?:es|ed|ing)\s+(?:an|one|her|his|their|your)\s+eyebrow|arch(?:es|ed|ing)\s+(?:an|one|her|his|their|your)\s+eyebrow|cock(?:s|ed|ing)\s+(?:an|one|her|his|their|your)\s+eyebrow|lift(?:s|ed|ing)\s+(?:an|one|her|his|their|your)\s+eyebrow|eyebrow\s+(?:rises|rose|lifts|lifted|quirks|quirked|twitches|arches|arched)|quirk(?:s|ed|ing)?\s+(?:an|one|her|his|their|your)\s+eyebrow|skeptical(?:ly)?|sceptical(?:ly)?|quizzical(?:ly)?|incredulous(?:ly)?|dubious(?:ly)?)\b/i;

const GENUINE_CURIOUS_RE =
  /\b(curious(?:ly)?|intrigued|tilts?\s+(?:her|his|their|your)\s+head|studying\s+(?:him|her|them)|fascinated|fascinating|interesting|tell\s+me\s+more|how\s+does\s+that\s+work)\b/i;

const CALM_EXPLANATORY_RE =
  /\b(perfectly\s+reasonable|reasonable\s+exercise|makes\s+sense|naturally|of\s+course|obviously|simply|in\s+principle|the\s+reason\s+is|great\s+deal\s+(?:harder|easier)|standard\s+(?:practice|theory|rule|exercise)|textbook|precisely|exactly\s+so|calmly|matter[- ]of[- ]factly|patiently|steadily|evenly|quietly\s+explains|explains|points?\s+out|notes?\s+calmly|reminds?|confident(?:ly)?|assured(?:ly)?|composed|being\s+plain|plainly|deliberately|measured\s+(?:tone|voice))\b/i;

const CALM_DISAGREEMENT_RE =
  /\b(not\s+quite|actually,|i\s+don't\s+think|i\s+disagree|that\s+isn't|that's\s+not\s+(?:true|right|accurate|how)|not\s+necessarily|hardly|on\s+the\s+contrary)\b/i;

/**
 * Analyzes ONLY a character's own dialogue + character-attributable narration.
 * Never infers confusion from "?" alone, never conflates grin/smile/laugh/raised_eyebrow,
 * never misattributes a third party's described emotion ("he'll be angry") to the speaker,
 * and never infers sadness from a tense scene backdrop.
 */
export function analyzeCharacterBeatEmotion(params: {
  dialogueText?: string;
  characterActionText?: string;
}): BeatEmotionAnalysis {
  const dlg = (params.dialogueText || '').trim();
  const act = (params.characterActionText || '').trim();
  const { speakerOwnText } = extractSpeakerOwnDialogueClauses(dlg);
  const speakerAttributedCombined = [speakerOwnText, act].filter(Boolean).join(' ').trim();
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
      hasLaughCue: false,
      hasGrinCue: false,
      hasSmileCue: false,
      hasSmirkCue: false,
      hasRaisedEyebrowCue: false,
      hasAmusementOrWarmthCue: false,
      hasExplicitFacialActionCue: false,
    };
  }

  const hasConcealedOrSarcasticCue = CONCEALED_OR_SARCASM_RE.test(combined);
  const hasConfusionCue = GENUINE_CONFUSION_RE.test(speakerAttributedCombined);
  const hasNervousCue = GENUINE_NERVOUS_RE.test(speakerAttributedCombined);
  const hasEmbarrassedCue = GENUINE_EMBARRASSED_RE.test(speakerAttributedCombined);
  const hasSurpriseCue = GENUINE_SURPRISE_RE.test(speakerAttributedCombined);
  const hasAngerCue =
    GENUINE_ANGER_RE.test(act) ||
    (!NEGATED_SPEAKER_ANGER_RE.test(dlg) &&
      (SPOKEN_SPEAKER_ANGER_RE.test(speakerOwnText) ||
        (speakerOwnText.length > 0 &&
          /\b(glar(?:es|ed|ing)|scowl(?:s|ed|ing)|snarl(?:s|ed|ing)|how\s+dare\s+you|enough!)\b/i.test(
            speakerOwnText
          ))));
  const hasFrustratedCue = GENUINE_FRUSTRATED_RE.test(speakerAttributedCombined);
  const hasSadnessCue = GENUINE_SAD_RE.test(speakerAttributedCombined);
  const hasAffectionateCue = GENUINE_AFFECTIONATE_RE.test(speakerAttributedCombined);
  const hasLaughCue = GENUINE_LAUGH_RE.test(speakerAttributedCombined);
  const hasGrinCue = GENUINE_GRIN_RE.test(speakerAttributedCombined);
  const hasSmirkCue = GENUINE_SMIRK_RE.test(speakerAttributedCombined);
  const hasSmileCue =
    !hasConcealedOrSarcasticCue && GENUINE_SMILE_RE.test(speakerAttributedCombined);
  const hasAmusedCue = GENUINE_AMUSED_RE.test(speakerAttributedCombined);
  const hasHappyCue = GENUINE_HAPPY_RE.test(speakerAttributedCombined);
  const hasRaisedEyebrowCue = GENUINE_RAISED_EYEBROW_RE.test(speakerAttributedCombined);
  const hasCuriousCue = GENUINE_CURIOUS_RE.test(speakerAttributedCombined);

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

  const hasExplicitPositiveOrEyebrowCue =
    hasLaughCue ||
    hasGrinCue ||
    hasSmirkCue ||
    hasSmileCue ||
    hasAmusedCue ||
    hasHappyCue ||
    hasAffectionateCue ||
    hasRaisedEyebrowCue;

  const hasExplicitFacialActionCue =
    hasEmbarrassedCue ||
    hasSurpriseCue ||
    hasAngerCue ||
    hasSadnessCue ||
    hasConfusionCue ||
    hasLaughCue ||
    hasGrinCue ||
    hasSmirkCue ||
    hasSmileCue ||
    hasRaisedEyebrowCue;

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
    !hasExplicitPositiveOrEyebrowCue &&
    !hasAllCapsShouting &&
    !hasExclamationDrama &&
    (hasCalmExplanatoryMarkers ||
      isCalmDisagreement ||
      (dlg.length >= 12 && /[.]$/.test(dlg) && !/\.\.\.$/.test(dlg)));

  const isCalmOrExplanatory =
    hasCalmExplanatoryMarkers || looksLikeCalmExplanatoryProse || isCalmQuestion || isCalmDisagreement;

  // Determine strongest genuine character-scoped emotion cue.
  // Physical facial actions explicitly attributed to this character in narration (`act`)
  // take precedence over incidental emotion words spoken inside dialogue (e.g. "when you're startled!").
  const detectFromSource = (
    src: string,
    isDialogueSource: boolean
  ): { emotion: CanonicalEmotionalState; confidence: 'high' | 'medium' } | null => {
    if (!src) return null;
    if (GENUINE_EMBARRASSED_RE.test(src)) return { emotion: 'embarrassed', confidence: 'high' };
    if (GENUINE_SURPRISE_RE.test(src)) return { emotion: 'surprised', confidence: 'high' };
    if (
      isDialogueSource
        ? !NEGATED_SPEAKER_ANGER_RE.test(dlg) && SPOKEN_SPEAKER_ANGER_RE.test(src)
        : GENUINE_ANGER_RE.test(src)
    ) {
      return { emotion: 'angry', confidence: 'high' };
    }
    if (GENUINE_SAD_RE.test(src)) return { emotion: 'sad', confidence: 'high' };
    if (GENUINE_FRUSTRATED_RE.test(src)) return { emotion: 'frustrated', confidence: 'high' };
    if (GENUINE_CONFUSION_RE.test(src)) return { emotion: 'confused', confidence: 'high' };
    if (GENUINE_NERVOUS_RE.test(src)) return { emotion: 'nervous', confidence: 'high' };
    if (GENUINE_LAUGH_RE.test(src)) return { emotion: 'laughing', confidence: 'high' };
    if (GENUINE_GRIN_RE.test(src)) return { emotion: 'grinning', confidence: 'high' };
    if (GENUINE_SMIRK_RE.test(src)) return { emotion: 'smirking', confidence: 'high' };
    if (GENUINE_RAISED_EYEBROW_RE.test(src)) return { emotion: 'raised_eyebrow', confidence: 'high' };
    if (GENUINE_AFFECTIONATE_RE.test(src)) return { emotion: 'affectionate', confidence: 'medium' };
    if (!hasConcealedOrSarcasticCue && GENUINE_SMILE_RE.test(src)) {
      return { emotion: 'smiling', confidence: 'medium' };
    }
    if (GENUINE_AMUSED_RE.test(src)) return { emotion: 'amused', confidence: 'medium' };
    if (GENUINE_HAPPY_RE.test(src)) return { emotion: 'happy', confidence: 'medium' };
    if (GENUINE_CURIOUS_RE.test(src)) return { emotion: 'curious', confidence: 'medium' };
    return null;
  };

  let detectedEmotion: CanonicalEmotionalState | null = null;
  let confidence: BeatEmotionAnalysis['confidence'] = 'none';

  const actMatch = detectFromSource(act, false);
  const dlgMatch = !actMatch ? detectFromSource(speakerOwnText, true) : null;
  const chosenCue = actMatch || dlgMatch;

  if (chosenCue) {
    detectedEmotion = chosenCue.emotion;
    confidence = chosenCue.confidence;
  } else if (hasCalmExplanatoryMarkers) {
    detectedEmotion = /\b(confident|assured|perfectly\s+reasonable|composed)\b/i.test(combined)
      ? 'confident'
      : 'neutral';
    confidence = 'medium';
  } else if (isCalmQuestion || isCalmDisagreement || looksLikeCalmExplanatoryProse) {
    detectedEmotion =
      isCalmQuestion && /\b(wonder|curious|interesting|why|how)\b/i.test(dlg)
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
    hasLaughCue,
    hasGrinCue,
    hasSmileCue,
    hasSmirkCue,
    hasRaisedEyebrowCue,
    hasAmusementOrWarmthCue:
      hasAffectionateCue || hasAmusedCue || hasHappyCue || hasLaughCue || hasGrinCue || hasSmileCue || hasSmirkCue,
    hasExplicitFacialActionCue,
  };
}

const POSITIVE_MILD_STATES = new Set<CanonicalEmotionalState>([
  'grinning',
  'smiling',
  'smirking',
  'amused',
  'happy',
  'affectionate',
]);

const POSITIVE_ALL_STATES = new Set<CanonicalEmotionalState>([
  ...POSITIVE_MILD_STATES,
  'laughing',
]);

const CURIOUS_EYEBROW_STATES = new Set<CanonicalEmotionalState>([
  'raised_eyebrow',
  'curious',
  'thoughtful',
]);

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

  // Explicit physical facial action in character's own prose must not be overwritten by
  // mismatched or stale labels (e.g., Draco grins -> raised_eyebrow / laughing / neutral).
  if (analysis.hasExplicitFacialActionCue && analysis.detectedEmotion) {
    const det = analysis.detectedEmotion;

    if (det === 'grinning') {
      if (reqCanon === 'raised_eyebrow' || reqCanon === 'curious') {
        return {
          contradictory: true,
          reason: 'Character is grinning in prose; must not display raised_eyebrow/curious.',
        };
      }
      if (reqCanon === 'laughing' && !analysis.hasLaughCue) {
        return {
          contradictory: true,
          reason: 'Character is grinning (not laughing); must not exaggerate to laughing.',
        };
      }
      if (reqCanon === 'neutral') {
        return {
          contradictory: true,
          reason: 'Character explicitly grins in prose; overriding generic neutral.',
        };
      }
    }

    if (det === 'smiling' || det === 'amused' || det === 'smirking') {
      if (reqCanon === 'raised_eyebrow' || reqCanon === 'curious') {
        return {
          contradictory: true,
          reason: `Character shows ${det} in prose; must not display raised_eyebrow/curious.`,
        };
      }
      if (reqCanon === 'laughing' && !analysis.hasLaughCue) {
        return {
          contradictory: true,
          reason: `Character shows ${det} (not laughing); must not exaggerate to laughing.`,
        };
      }
      if (reqCanon === 'neutral') {
        return {
          contradictory: true,
          reason: `Character explicitly shows ${det} in prose; overriding generic neutral.`,
        };
      }
    }

    if (det === 'laughing') {
      if (reqCanon === 'raised_eyebrow' || reqCanon === 'curious' || reqCanon === 'neutral') {
        return {
          contradictory: true,
          reason: `Character is laughing in prose; "${requestedSlugOrEmotion}" does not match.`,
        };
      }
    }

    if (det === 'raised_eyebrow') {
      if (POSITIVE_ALL_STATES.has(reqCanon) || reqCanon === 'neutral') {
        return {
          contradictory: true,
          reason: `Character raises an eyebrow in prose; "${requestedSlugOrEmotion}" does not match.`,
        };
      }
    }

    if (det === 'surprised' && !CURIOUS_EYEBROW_STATES.has(reqCanon) && reqCanon !== 'surprised') {
      if (POSITIVE_ALL_STATES.has(reqCanon) || reqCanon === 'neutral') {
        return {
          contradictory: true,
          reason: `Character shows surprise in prose; "${requestedSlugOrEmotion}" does not match.`,
        };
      }
    }
  }

  // Neutral / composed / serious / thoughtful / confident are safe for calm lines
  if (
    reqCanon === 'neutral' ||
    reqCanon === 'thoughtful' ||
    reqCanon === 'serious' ||
    reqCanon === 'confident' ||
    reqCanon === 'curious' ||
    reqCanon === 'raised_eyebrow'
  ) {
    if (
      reqCanon === 'confident' &&
      analysis.confidence === 'high' &&
      (analysis.detectedEmotion === 'sad' ||
        analysis.detectedEmotion === 'nervous' ||
        analysis.detectedEmotion === 'embarrassed')
    ) {
      return {
        contradictory: true,
        reason: `Character shows ${analysis.detectedEmotion} rather than confident.`,
      };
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
      POSITIVE_ALL_STATES.has(reqCanon)
    ) {
      return {
        contradictory: true,
        reason: `Character expresses ${analysis.detectedEmotion}, contradicting ${reqCanon}.`,
      };
    }
    if (
      POSITIVE_ALL_STATES.has(analysis.detectedEmotion as CanonicalEmotionalState) &&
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
 * 2. Evaluate requested emotion/expression against this character's own dialogue & attributable action beat.
 * 3. Reject contradictory/mismatched labels (e.g. calm explanatory dialogue tagged worried/confused,
 *    or "Draco grinned" tagged raised_eyebrow, or protagonist defaulting to laughing when another NPC laughs).
 * 4. Fall back cleanly to closest emotionally compatible existing expression on active appearance,
 *    or strictly to neutral/default when unavailable.
 * 5. Preserve previous expression ONLY across consecutive intra-turn beats when emotion hasn't shifted.
 */
export function selectCharacterExpressionForBeat(params: {
  character: CharacterAsset;
  isProtagonist: boolean;
  isSpeaking: boolean;
  requestedExpression?: string | null;
  requestedEmotion?: string | null;
  dialogueText?: string;
  narrationText?: string;
  playerAction?: string;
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
    playerAction,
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
  const protagonistActionText = isProtagonist
    ? extractProtagonistAttributablePlayerAction(playerAction, character, allCharacters)
    : '';
  const combinedCharAction = [charActionText, protagonistActionText].filter(Boolean).join(' ');

  const analysis = analyzeCharacterBeatEmotion({
    dialogueText: isSpeaking ? dialogueText : '',
    characterActionText: combinedCharAction,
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
    preferPersistenceOnNeutralBeat &&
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

  // Step 1 & 2: Check requested emotion/expression for emotional contradiction or protagonist unjustified joy/laughter
  let candidateRequest = primaryRequest;
  let wasRejectedForContradiction = false;
  let contradictionReason = '';

  if (candidateRequest) {
    const reqCanon = normalizeCanonicalEmotionalState(candidateRequest);

    // Protagonist neutrality rule: never allow laughing/smiling/happy/grinning/amused
    // on the player unless protagonist's own prose, speech, or explicit player action supports it.
    if (
      isProtagonist &&
      POSITIVE_ALL_STATES.has(reqCanon) &&
      !analysis.hasAmusementOrWarmthCue &&
      !analysis.hasConcealedOrSarcasticCue
    ) {
      wasRejectedForContradiction = true;
      contradictionReason = `Protagonist has no laughing/smiling/happy cue in own action or dialogue; rejecting "${candidateRequest}" to keep protagonist neutral.`;
      candidateRequest = null;
    }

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
  }

  // If AI requested an emotion separately from expression and expression contradicted, try emotion if non-contradictory
  // (unless prose has an explicit physical facial action that should take precedence over a generic emotion label).
  if (!candidateRequest && aiReqEmotion && aiReqExpr) {
    const emotionCanon = normalizeCanonicalEmotionalState(aiReqEmotion);
    const blockedProtPositive =
      isProtagonist &&
      POSITIVE_ALL_STATES.has(emotionCanon) &&
      !analysis.hasAmusementOrWarmthCue &&
      !analysis.hasConcealedOrSarcasticCue;
    const explicitActionTakesPrecedence =
      !analysis.hasConcealedOrSarcasticCue &&
      analysis.hasExplicitFacialActionCue &&
      Boolean(analysis.detectedEmotion && analysis.detectedEmotion !== 'neutral') &&
      emotionCanon !== analysis.detectedEmotion;
    if (!blockedProtPositive && !explicitActionTakesPrecedence) {
      const emotionContra = isExpressionContradictoryToBeat(aiReqEmotion, analysis);
      if (!emotionContra.contradictory) {
        candidateRequest = aiReqEmotion;
      }
    }
  }

  let selectedExpression = neutralSafeDefault;
  let usedFallback = false;
  let reason: ExpressionSelectionReason = 'default_neutral_fallback';
  let explanation = 'Defaulted to neutral/composed asset.';

  if (candidateRequest) {
    const reqCanon = normalizeCanonicalEmotionalState(candidateRequest);
    const prevCanon = validPrev ? normalizeCanonicalEmotionalState(validPrev) : null;

    // Preserve previous expression ONLY on consecutive intra-turn beats where caller opted in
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
        // Missing exact asset -> pick closest emotionally compatible existing expression, or strictly neutral/default
        const mapped = resolveValidExpressionForCharacter(character, candidateRequest, {
          outfitId,
          fallbackExpression: neutralSafeDefault,
          activeBook,
          allBooks,
        });
        selectedExpression = mapped;
        usedFallback = true;
        reason = 'missing_asset_compatible_fallback';
        explanation = `Requested "${candidateRequest}" not present on active appearance; resolved to "${mapped}".`;
      }
    }
  } else if (wasRejectedForContradiction) {
    // Contradictory AI label was rejected -> infer calm/compatible emotion from character's actual beat
    const desiredEmotion =
      analysis.detectedEmotion || (analysis.isCalmOrExplanatory ? 'neutral' : null);

    if (desiredEmotion && desiredEmotion !== 'neutral') {
      selectedExpression = resolveValidExpressionForCharacter(character, desiredEmotion, {
        outfitId,
        fallbackExpression: neutralSafeDefault,
        activeBook,
        allBooks,
      });
      reason = 'contradictory_request_corrected';
      explanation = `${contradictionReason} Corrected to "${selectedExpression}" (matching beat tone "${desiredEmotion}").`;
    } else if (
      preferPersistenceOnNeutralBeat &&
      safePrevForFallback &&
      !isDistressedExpressionSlug(safePrevForFallback) &&
      normalizeCanonicalEmotionalState(safePrevForFallback) !== 'happy' &&
      !POSITIVE_ALL_STATES.has(normalizeCanonicalEmotionalState(safePrevForFallback))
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
        fallbackExpression: neutralSafeDefault,
        activeBook,
        allBooks,
      }
    );
    usedFallback = true;
    reason = 'emotion_inferred_from_beat';
    explanation = `Inferred "${analysis.detectedEmotion}" from character-attributable beat -> "${selectedExpression}".`;
  } else if (preferPersistenceOnNeutralBeat && safePrevForFallback) {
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

  const resolvedSprite = resolveCharacterSpriteForStage(character, selectedExpression, outfitId, {
    book: activeBook,
    allBooks,
  });

  return {
    selectedExpression,
    diagnostic: {
      characterId: character.id,
      characterName: character.name,
      isProtagonist,
      isSpeaking,
      dialogueBeat:
        (isSpeaking ? dialogueText || '' : combinedCharAction || dialogueText || '').trim().slice(0, 140),
      aiRequestedEmotion: aiReqEmotion,
      aiRequestedExpression: aiReqExpr,
      selectedExpression,
      resolvedAssetId: resolvedSprite.imageBlobId || null,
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
