import { FishAudioModel } from '../config/characterVoices';
import { CharacterAsset } from '../types/vn';
import { normalizeComparisonKey } from './assetMatcher';
import {
  analyzeCharacterBeatEmotion,
  extractCharacterAttributableNarration,
  isExpressionContradictoryToBeat,
  normalizeCanonicalEmotionalState,
} from './expressionSelectionService';

export type TtsEmotionToneKey =
  | 'neutral'
  | 'sarcastic'
  | 'amused'
  | 'playful'
  | 'irritated'
  | 'frustrated'
  | 'angry'
  | 'sad'
  | 'nervous'
  | 'worried'
  | 'affectionate'
  | 'reassuring'
  | 'curious'
  | 'skeptical'
  | 'confident'
  | 'embarrassed'
  | 'whispering'
  | 'shouting'
  | 'calm'
  | 'restrained'
  | 'surprised'
  | 'sincere';

export type TtsManualToneSelection = 'auto' | 'neutral' | 'off' | TtsEmotionToneKey | string;

export interface TtsToneOption {
  value: string;
  label: string;
  instruction: string | null;
}

export const TTS_TONE_PRESET_OPTIONS: TtsToneOption[] = [
  { value: 'auto', label: 'Auto (Context)', instruction: null },
  { value: 'neutral', label: 'Natural (No Tag)', instruction: null },
  { value: 'off', label: 'Disable Auto Tags', instruction: null },
  { value: 'sarcastic', label: 'Sarcastic', instruction: 'sarcastic, dry delivery' },
  { value: 'amused', label: 'Amused', instruction: 'amused, light smile' },
  { value: 'playful', label: 'Playful', instruction: 'playful, teasing' },
  { value: 'irritated', label: 'Irritated', instruction: 'irritated, clipped' },
  { value: 'frustrated', label: 'Frustrated', instruction: 'frustrated, tense' },
  { value: 'angry', label: 'Angry', instruction: 'angry, sharp' },
  { value: 'sad', label: 'Sad', instruction: 'sad, subdued' },
  { value: 'nervous', label: 'Nervous', instruction: 'nervous, hesitant' },
  { value: 'worried', label: 'Worried', instruction: 'worried, uneasy' },
  { value: 'affectionate', label: 'Affectionate', instruction: 'warm, affectionate' },
  { value: 'reassuring', label: 'Reassuring', instruction: 'gentle, reassuring' },
  { value: 'sincere', label: 'Warm / Sincere', instruction: 'warm, sincere' },
  { value: 'curious', label: 'Curious', instruction: 'curious, intrigued' },
  { value: 'skeptical', label: 'Skeptical', instruction: 'skeptical, doubtful' },
  { value: 'confident', label: 'Confident', instruction: 'confident, assured' },
  { value: 'embarrassed', label: 'Embarrassed', instruction: 'embarrassed, flustered' },
  { value: 'whispering', label: 'Whispering', instruction: 'whispering' },
  { value: 'shouting', label: 'Shouting', instruction: 'shouting, intense' },
  { value: 'calm', label: 'Calm / Composed', instruction: 'calm, steady' },
  { value: 'restrained', label: 'Emotionally Restrained', instruction: 'emotionally restrained, quiet' },
  { value: 'surprised', label: 'Surprised', instruction: 'surprised, startled' },
];

const PRESET_TO_INSTRUCTION = new Map<string, string>(
  TTS_TONE_PRESET_OPTIONS.filter((o) => o.instruction).map((o) => [o.value, o.instruction!])
);

export interface RecentDialogueTurnContext {
  speaker?: string;
  dialogue?: string;
  narration?: string;
}

export interface PreviousTtsToneContext {
  speaker?: string;
  toneKey?: string;
  instructionTag?: string | null;
}

export interface TtsToneAnalysisInput {
  dialogueText: string;
  speaker?: string;
  narrationText?: string;
  character?: CharacterAsset | null;
  allCharacters?: CharacterAsset[];
  isProtagonist?: boolean;
  aiEmotion?: string | null;
  aiExpression?: string | null;
  recentHistory?: RecentDialogueTurnContext[];
  previousTtsTone?: PreviousTtsToneContext | null;
  relationshipHints?: string[];
  model?: FishAudioModel | string;
  autoToneEnabled?: boolean;
  manualToneOverride?: TtsManualToneSelection | null;
}

export interface TtsToneResolution {
  toneKey: TtsEmotionToneKey | 'custom' | 'disabled';
  instructionText: string | null;
  instructionTag: string | null;
  source:
    | 'manual_override'
    | 'auto_metadata'
    | 'auto_context'
    | 'preserved_consecutive'
    | 'neutral_natural'
    | 'disabled';
  reason: string;
  modelSyntax: 'square_bracket_natural_language';
}

export interface PreparedFishAudioDialogue {
  originalDialogue: string;
  cleanSpokenText: string;
  ttsText: string;
  resolution: TtsToneResolution;
}

/**
 * Strips non-spoken stage directions (*smiles*, [whispers], (pause)) and markdown formatting
 * before sending dialogue text to Fish Audio TTS.
 */
export function stripStageDirectionsForTts(rawText: string): string {
  if (!rawText) return '';

  let cleaned = rawText
    // Unwrap bold / underline emphasis (**word** / __word__) so emphasis stays spoken
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    // Strip markdown inline code backticks while keeping spoken text inside
    .replace(/`([^`\n]+)`/g, '$1')
    // Strip bracketed and parenthetical stage directions: [whispers], (sighs softly)
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/\([^)]+\)/g, ' ')
    // Strip asterisk-enclosed stage directions/actions: *smiles*, *steps forward*
    .replace(/\*[^*\n]+\*/g, ' ')
    // Strip remaining markdown formatting tokens (*, _, # headings)
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_]/g, '')
    // Normalize whitespace cleanly
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // If the entire dialogue line is wrapped in outer quotation marks, unwrap for natural TTS cadence
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith('“') && cleaned.endsWith('”'))
  ) {
    const inner = cleaned.slice(1, -1).trim();
    if (inner.length > 0 && !inner.includes('"') && !inner.includes('”')) {
      cleaned = inner;
    }
  }

  return cleaned;
}

/**
 * Prepares narrative prose for Fish Audio TTS while keeping italicized emphasis words intact
 * (unlike dialogue stage directions) and stripping markdown formatting / raw TTS tags.
 */
export function stripMarkdownForNarrationTts(rawText: string): string {
  if (!rawText) return '';

  return rawText
    .replace(/^\s*\[[^\]\n]{1,80}\]\s*/g, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts inline stage cues (*whispers*, [sighs], (dryly)) from raw dialogue before stripping
 * them out of the spoken text, so performance cues can inform Fish Audio emotional direction.
 */
export function extractInlineStageCues(rawDialogue: string): string {
  if (!rawDialogue) return '';
  const cues: string[] = [];
  const patterns = [/\[([^\]]+)\]/g, /\(([^)]+)\)/g, /\*([^*\n]+)\*/g];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(rawDialogue)) !== null) {
      const inner = m[1]?.trim();
      if (inner) cues.push(inner);
    }
  }
  return cues.join(' ').trim();
}

/**
 * Formats a natural-language delivery instruction for Fish Audio S2 Pro / S2.1 Pro / Drama 3.
 * All three models use inline square-bracket syntax `[instruction]`, never legacy S1 `(tag)`.
 */
export function formatFishAudioInstructionTag(
  instructionText: string | null | undefined,
  _model?: FishAudioModel | string
): string | null {
  if (!instructionText) return null;
  const sanitized = instructionText
    .trim()
    .replace(/^[\[\(]+|[\]\)]+$/g, '')
    .replace(/[\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!sanitized) return null;
  return `[${sanitized}]`;
}

/**
 * Safeguard ensuring no TTS instruction tag can ever leak into visible StoryPlay dialogue or history.
 */
export function stripInjectedTtsTags(text: string): string {
  if (!text) return '';
  return text.replace(/^\s*\[[^\]\n]{1,80}\]\s*/g, '').trim();
}

interface CharacterPersonalityTendencies {
  sarcasticWit: boolean;
  dryRestrained: boolean;
  composedPrecise: boolean;
  dreamyGentle: boolean;
  warmSupportive: boolean;
  bluntShortTempered: boolean;
}

function getCharacterPersonalityTendencies(
  character?: CharacterAsset | null,
  speaker?: string,
  relationshipHints?: string[]
): CharacterPersonalityTendencies {
  const meta = [
    speaker || '',
    character?.name || '',
    character?.role || '',
    character?.description || '',
    ...(character?.tags || []),
    ...(relationshipHints || []),
  ]
    .join(' ')
    .toLowerCase();

  const isRivalOrCynical =
    /\b(sarcas|sharp[- ]tongued|cynical|snark|mocking|sneer|aloof|aristocrat|rival|enemy|hostile|antagonis|cold|bitter|slytherin\s+heir)\b/i.test(
      meta
    ) || /\b(draco|malfoy|snape|severus)\b/i.test(meta);

  const isDryRestrained =
    /\b(dry\s+humou?r|deadpan|restrained|stoic|guarded|unflappable|observant|wry|sardonic|composed)\b/i.test(
      meta
    ) || /\b(blaise|zabini|snape|mcgonagall)\b/i.test(meta);

  const isComposedPrecise =
    /\b(composed|precise|analytical|studious|logical|articulate|strict|proper|methodical|brightest\s+witch|prefect)\b/i.test(
      meta
    ) || /\b(hermione|granger|mcgonagall)\b/i.test(meta);

  const isDreamyGentle =
    /\b(dreamy|whimsical|gentle|serene|soft[- ]spoken|ethereal|eccentric|unusually\s+matter[- ]of[- ]fact)\b/i.test(
      meta
    ) || /\b(luna|lovegood)\b/i.test(meta);

  const isWarmSupportive =
    /\b(warm|kind|caring|loyal|friendly|encouraging|gentle|supportive|mentor|ally|affectionate|trust)\b/i.test(
      meta
    ) && !isRivalOrCynical;

  const isBluntShortTempered =
    /\b(short[- ]tempered|hot[- ]headed|blunt|impulsive|fiery|grumpy)\b/i.test(meta);

  return {
    sarcasticWit: isRivalOrCynical,
    dryRestrained: isDryRestrained,
    composedPrecise: isComposedPrecise,
    dreamyGentle: isDreamyGentle,
    warmSupportive: isWarmSupportive,
    bluntShortTempered: isBluntShortTempered,
  };
}

// Specific vocal cues
const WHISPER_RE =
  /\b(whispers?|whispered|whispering|murmurs?|murmured|murmuring|under\s+(?:her|his|their|your)\s+breath|hushed(?:\s+voice|\s+tone)?|low\s+voice|quietly\s+breathes?|drops?\s+(?:her|his|their|your)\s+voice|barely\s+audible|sotto\s+voce)\b/i;

const SHOUT_RE =
  /\b(shouts?|shouted|shouting|yells?|yelled|yelling|roars?|roared|bellows?|bellowed|screams?|screamed|barks?\s+out|snarls?\s+loudly|at\s+the\s+top\s+of)\b/i;

const EXPLICIT_SARCASTIC_RE =
  /\b(sarcas(?:m|tic(?:ally)?)|ironic(?:ally)?|mock(?:s|ed|ing(?:ly)?)?|sneer(?:s|ed|ing)?|scoff(?:s|ed|ing)?|dryly|deadpan|roll(?:s|ed|ing)?\s+(?:her|his|their|your)\s+eyes|dripping\s+with\s+(?:irony|sarcasm|mockery)|bitter\s+amusement|slow\s+clap|hollow\s+applause|drawl(?:s|ed|ing)?\s+(?:coldly|mockingly))\b/i;

const SINCERE_PRAISE_CUE_RE =
  /\b(sincere(?:ly)?|genuine(?:ly)?|warmly|warm\s+smile|smiles?\s+warmly|earnest(?:ly)?|heartfelt|proudly|nods?\s+approvingly|appreciat(?:e|es|ed|ive)|touched|softens?|fondly|mean\s+it|really\s+mean\s+that)\b/i;

const PRAISE_PHRASE_RE =
  /\b(good\s+job|great\s+job|nice\s+job|well\s+done|brilliant|genius|impressive|wonderful|fantastic|marvelous|clever|nice\s+work|thank\s+you\s+so\s+much|helpful|real\s+hero)\b/i;

const IRONIC_PRAISE_MARKER_RE =
  /^(?:oh,\s*|well,\s*|ah,\s*|right,\s*|sure,\s*)?(?:you\s+did\s+(?:a\s+)?(?:good|great|wonderful|brilliant|fantastic)\s+job|well\s+done|brilliant(?:\s+work)?|real\s+genius|how\s+impressive|what\s+a\s+(?:genius|masterpiece|surprise)|thank\s+you\s+so\s+much)\b/i;

const NEGATIVE_FAILURE_HISTORY_RE =
  /\b(mistake|mess(?:ed)?\s+up|ruin(?:ed)?|broke|broken|dropped|spilled|failed|disaster|catastrophe|exploded|detention|caught|late|idiot|fool|blunder|trouble|fault|wrong)\b/i;

const SKEPTICAL_RE =
  /\b(skeptic(?:al(?:ly)?)?|doubt(?:s|ed|ing|ful)?|dubious(?:ly)?|unconvinced|raises?\s+(?:an|a)\s+eyebrow|squints?|really\?|oh,\s*please|hard\s+to\s+believe|you\s+expect\s+me\s+to\s+believe|unlikely|suspicious(?:ly)?)\b/i;

const PLAYFUL_RE =
  /\b(playful(?:ly)?|teasing(?:ly)?|teases?|grins?\s+(?:mischievously|wickedly)|mischievous(?:ly)?|wink(?:s|ed|ing)?|banter|joking(?:ly)?|lighthearted)\b/i;

const REASSURING_RE =
  /\b(reassur(?:e|es|ed|ing(?:ly)?)|sooth(?:e|es|ed|ing(?:ly)?)|gentle\s+tone|it's\s+going\s+to\s+be\s+(?:okay|alright|fine)|it'll\s+be\s+(?:okay|alright|fine)|don't\s+worry|i'm\s+right\s+here|you're\s+safe|trust\s+me|take\s+a\s+breath)\b/i;

const RESTRAINED_RE =
  /\b(restrained|guarded|tight[- ]lipped|even\s+voice|flatly|quietly\s+controlled|keeps?\s+(?:her|his|their)\s+voice\s+level|masking\s+(?:her|his|their)\s+(?:pain|emotion|hurt)|choking\s+down|barely\s+keeping\s+composed)\b/i;

const IRRITATED_RE =
  /\b(irritat(?:ed|ing)|annoyed|clipped(?:ly)?|curt(?:ly)?|snaps?\s+irritably|rolls?\s+eyes\s+in\s+annoyance|impatient(?:ly)?|tuts?|clicks?\s+(?:her|his|their)\s+tongue|leave\s+me\s+alone|stop\s+(?:it|that))\b/i;

const WORRIED_SPECIFIC_RE =
  /\b(worried|concerned|troubled|frown(?:s|ed)?\s+with\s+worry|what\s+if\s+something|careful|be\s+careful|dangerous|i'm\s+worried)\b/i;

const CALM_DEESCALATION_RE =
  /\b(calm\s+down|easy\s+now|breathe|steady\s+voice|evenly|soothingly|no\s+need\s+to\s+panic)\b/i;

const NEUTRAL_RESET_RE =
  /\b(anyway|moving\s+on|by\s+the\s+way|on\s+another\s+note|turns?\s+back\s+to\s+the\s+(?:map|book|desk|window))\b/i;

function isSameSpeaker(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const na = normalizeComparisonKey(a);
  const nb = normalizeComparisonKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const fa = na.split(/\s+/)[0];
  const fb = nb.split(/\s+/)[0];
  return Boolean(fa && fb && fa.length >= 3 && fa === fb);
}

function getToneInstructionForKey(
  toneKey: TtsEmotionToneKey,
  tendencies: CharacterPersonalityTendencies,
  modifiers: { whispering: boolean; shouting: boolean },
  rawCombined: string
): string | null {
  if (toneKey === 'neutral') return null;

  // Handle pure vocal delivery modes
  if (toneKey === 'whispering') {
    return 'whispering';
  }
  if (toneKey === 'shouting') {
    return 'shouting, intense';
  }

  let base = PRESET_TO_INSTRUCTION.get(toneKey) || toneKey;

  // Subtle character-aware tailoring without caricatures
  if (toneKey === 'amused' && tendencies.dryRestrained) {
    base = 'dryly amused, restrained';
  } else if (toneKey === 'sad' && /\b(sob|tears?|crying|voice\s+breaks?|choke)\b/i.test(rawCombined)) {
    base = 'sad, choked up, quiet';
  } else if (toneKey === 'angry' && modifiers.shouting) {
    base = 'angry, shouting';
  } else if (toneKey === 'surprised' && modifiers.shouting) {
    base = 'shocked, shouting';
  } else if (toneKey === 'calm' && tendencies.dreamyGentle) {
    base = 'gentle, dreamy';
  }

  if (modifiers.whispering && !base.includes('whisper')) {
    if (toneKey === 'calm' || toneKey === 'restrained') {
      return 'whispering, quiet';
    }
    return `whispering, ${base.split(',')[0].trim()}`;
  }

  if (modifiers.shouting && !base.includes('shout')) {
    return `${base.split(',')[0].trim()}, shouting`;
  }

  return base;
}

/**
 * Analyzes dialogue + surrounding story context + character personality + existing AI emotion metadata
 * to produce a concise, model-compatible Fish Audio tone direction with zero extra AI API calls.
 */
export function analyzeDialogueEmotionalTone(input: TtsToneAnalysisInput): TtsToneResolution {
  const {
    dialogueText,
    speaker,
    narrationText,
    character,
    allCharacters = [],
    isProtagonist = false,
    aiEmotion,
    aiExpression,
    recentHistory = [],
    previousTtsTone,
    relationshipHints = [],
    model,
    autoToneEnabled = true,
    manualToneOverride,
  } = input;

  const cleanSpoken = stripStageDirectionsForTts(dialogueText);
  const inlineCues = extractInlineStageCues(dialogueText);

  // 1. Respect manual tone override or disabled automatic mode first
  const manualNorm = manualToneOverride?.trim();
  if (manualNorm && manualNorm.toLowerCase() !== 'auto') {
    const lower = manualNorm.toLowerCase();
    if (lower === 'neutral' || lower === 'natural') {
      return {
        toneKey: 'neutral',
        instructionText: null,
        instructionTag: null,
        source: 'manual_override',
        reason: 'Manual override set to natural neutral delivery.',
        modelSyntax: 'square_bracket_natural_language',
      };
    }
    if (lower === 'off' || lower === 'disabled') {
      return {
        toneKey: 'disabled',
        instructionText: null,
        instructionTag: null,
        source: 'disabled',
        reason: 'Automatic emotional tone detection disabled for this line.',
        modelSyntax: 'square_bracket_natural_language',
      };
    }

    const presetInstr = PRESET_TO_INSTRUCTION.get(lower);
    const customInstr = presetInstr || manualNorm;
    const tag = formatFishAudioInstructionTag(customInstr, model);
    return {
      toneKey: presetInstr ? (lower as TtsEmotionToneKey) : 'custom',
      instructionText: customInstr,
      instructionTag: tag,
      source: 'manual_override',
      reason: `Manual tone override: "${customInstr}".`,
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  if (autoToneEnabled === false) {
    return {
      toneKey: 'disabled',
      instructionText: null,
      instructionTag: null,
      source: 'disabled',
      reason: 'Automatic emotional tone detection is turned off in TTS settings.',
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  if (!cleanSpoken) {
    return {
      toneKey: 'neutral',
      instructionText: null,
      instructionTag: null,
      source: 'neutral_natural',
      reason: 'No spoken text present.',
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  // 2. Scope narration cleanly to this speaker (never letting another character's actions bleed in)
  const scopedNarration =
    character && allCharacters.length > 0 && narrationText
      ? extractCharacterAttributableNarration(narrationText, character, isProtagonist, allCharacters) ||
        ''
      : narrationText || '';

  // Also preserve explicit delivery modifiers (whispering / shouting) from narration if not clearly attributed to someone else
  const narrationDeliverySnippet =
    !scopedNarration && narrationText && (WHISPER_RE.test(narrationText) || SHOUT_RE.test(narrationText))
      ? narrationText
      : scopedNarration;

  const combinedAction = [inlineCues, narrationDeliverySnippet].filter(Boolean).join(' ').trim();
  const combinedAll = [cleanSpoken, combinedAction].filter(Boolean).join(' ').trim();

  const tendencies = getCharacterPersonalityTendencies(character, speaker, relationshipHints);

  // 3. Check vocal delivery modifiers
  const isWhispering = WHISPER_RE.test(combinedAll);
  const isShouting =
    SHOUT_RE.test(combinedAll) ||
    /\b[A-Z]{4,}\b/.test(cleanSpoken.replace(/\b(?:I|OK|HP|OWL|NEWT)\b/g, ''));

  // 4. Reuse existing NovelCraft emotional beat analyzer (protects calm lines & questions from false confusion/distress)
  const beatAnalysis = analyzeCharacterBeatEmotion({
    dialogueText: cleanSpoken,
    characterActionText: combinedAction,
  });

  // 5. Inspect surrounding recent history for conversational context (e.g., blunder/antagonism/warmth)
  const recentWindow = recentHistory.slice(-4);
  const recentText = recentWindow
    .map((h) => [h.narration, h.dialogue].filter(Boolean).join(' '))
    .join(' ');

  const hasSincereCue = SINCERE_PRAISE_CUE_RE.test(combinedAction) || SINCERE_PRAISE_CUE_RE.test(cleanSpoken);
  const hasExplicitSarcasmCue =
    EXPLICIT_SARCASTIC_RE.test(combinedAction) ||
    EXPLICIT_SARCASTIC_RE.test(cleanSpoken) ||
    /\b(sarcas|ironic|deadpan|dryly|mocking)\b/i.test(aiEmotion || '') ||
    /\b(sarcas|ironic|deadpan|dryly|mocking)\b/i.test(aiExpression || '');

  const isPraiseLine = PRAISE_PHRASE_RE.test(cleanSpoken);
  const looksLikeIronicPraise = IRONIC_PRAISE_MARKER_RE.test(cleanSpoken);
  const startsWithDryOh = /^oh[,!\s]/i.test(cleanSpoken);
  const hasBlunderOrHostileContext =
    NEGATIVE_FAILURE_HISTORY_RE.test(recentText) ||
    /\b(smirk|scoff|glare|coldly|rival|snap|argue)\b/i.test(recentText);

  let chosenTone: TtsEmotionToneKey | null = null;
  let reason = '';
  let source: TtsToneResolution['source'] = 'auto_context';

  // Priority A: Explicit sarcasm vs. sincere praise disambiguation
  if (hasExplicitSarcasmCue && !hasSincereCue) {
    chosenTone = 'sarcastic';
    reason = 'Detected explicit sarcastic/dry delivery cue.';
  } else if (
    isPraiseLine &&
    !hasSincereCue &&
    (looksLikeIronicPraise || startsWithDryOh) &&
    (hasBlunderOrHostileContext ||
      (tendencies.sarcasticWit && !/\b(warm|smile|sincere|happy|fond|proud)\b/i.test(combinedAction)) ||
      /\bsmirk\b/i.test(combinedAction))
  ) {
    chosenTone = 'sarcastic';
    reason = 'Detected ironic praise from conversational context and speaker demeanor.';
  } else if (isPraiseLine && (hasSincereCue || (!looksLikeIronicPraise && !tendencies.sarcasticWit))) {
    if (
      hasSincereCue ||
      tendencies.warmSupportive ||
      /\b(happy|affectionate|warm|relieved|smile|grateful)\b/i.test(aiEmotion || aiExpression || '')
    ) {
      chosenTone = 'sincere';
      reason = 'Detected sincere, appreciative praise.';
    }
  }

  // Priority B: Distinct emotional cues from dialogue + character-attributable action
  if (!chosenTone) {
    if (RESTRAINED_RE.test(combinedAction)) {
      chosenTone = 'restrained';
      reason = 'Detected emotionally restrained delivery cue.';
    } else if (
      beatAnalysis.hasAngerCue ||
      /\b(angry|angrily|furious(?:ly)?|fury|livid|seething|temper|get\s+out|shut\s+up|stay\s+(?:back|away)|you\s+ruined\b[^.!?\n]*!)\b/i.test(
        combinedAll
      )
    ) {
      chosenTone = 'angry';
      reason = 'Detected genuine anger cue.';
    } else if (IRRITATED_RE.test(combinedAll) || beatAnalysis.detectedEmotion === 'frustrated') {
      chosenTone = IRRITATED_RE.test(combinedAll) && !/\b(frustrat|exasperat|for\s+heaven)\b/i.test(combinedAll)
        ? 'irritated'
        : 'frustrated';
      reason = `Detected ${chosenTone} tone from dialogue/action.`;
    } else if (beatAnalysis.hasSadnessCue) {
      chosenTone = 'sad';
      reason = 'Detected sadness cue.';
    } else if (beatAnalysis.detectedEmotion === 'embarrassed') {
      chosenTone = 'embarrassed';
      reason = 'Detected embarrassment cue.';
    } else if (beatAnalysis.detectedEmotion === 'nervous') {
      chosenTone = WORRIED_SPECIFIC_RE.test(combinedAll) && !/\b(stammer|stutter|fidget|nervous)\b/i.test(combinedAll)
        ? 'worried'
        : 'nervous';
      reason = `Detected ${chosenTone} cue.`;
    } else if (WORRIED_SPECIFIC_RE.test(combinedAll)) {
      chosenTone = 'worried';
      reason = 'Detected worry/concern cue.';
    } else if (beatAnalysis.hasSurpriseCue) {
      chosenTone = 'surprised';
      reason = 'Detected surprise cue.';
    } else if (REASSURING_RE.test(combinedAll)) {
      chosenTone = 'reassuring';
      reason = 'Detected reassuring cue.';
    } else if (beatAnalysis.detectedEmotion === 'affectionate') {
      chosenTone = 'affectionate';
      reason = 'Detected affectionate/warm cue.';
    } else if (PLAYFUL_RE.test(combinedAll)) {
      chosenTone = 'playful';
      reason = 'Detected playful/teasing cue.';
    } else if (
      beatAnalysis.detectedEmotion === 'amused' ||
      beatAnalysis.detectedEmotion === 'smirking' ||
      beatAnalysis.detectedEmotion === 'grinning' ||
      beatAnalysis.detectedEmotion === 'laughing'
    ) {
      chosenTone = 'amused';
      reason = 'Detected amused cue.';
    } else if (
      beatAnalysis.detectedEmotion === 'happy' ||
      beatAnalysis.detectedEmotion === 'smiling'
    ) {
      chosenTone = 'amused';
      if (/\b(warm|delighted|excited|joy|glad|cheerful)\b/i.test(combinedAll)) {
        chosenTone = 'sincere';
      }
      reason = 'Detected upbeat warm/amused emotion.';
    } else if (SKEPTICAL_RE.test(combinedAll)) {
      chosenTone = 'skeptical';
      reason = 'Detected skepticism cue.';
    } else if (beatAnalysis.detectedEmotion === 'curious') {
      chosenTone = 'curious';
      reason = 'Detected genuine curiosity cue.';
    } else if (beatAnalysis.detectedEmotion === 'confident') {
      chosenTone = 'confident';
      reason = 'Detected confident/assured delivery cue.';
    } else if (CALM_DEESCALATION_RE.test(combinedAction)) {
      chosenTone = 'calm';
      reason = 'Detected explicit calm/steady de-escalation cue.';
    } else if (beatAnalysis.detectedEmotion === 'confused') {
      // Distinguish genuine confusion from calm questions (only reach here if GENUINE_CONFUSION_RE matched)
      chosenTone = 'skeptical';
      reason = 'Detected genuine uncertainty/confusion cue.';
    }
  }

  // Priority C: Reuse structured emotion/expression metadata ALREADY generated by NovelCraft
  // ONLY if it passes semantic contradiction validation against this beat!
  if (!chosenTone && (aiEmotion || aiExpression)) {
    const rawMeta = (aiEmotion || aiExpression || '').trim();
    const metaNorm = rawMeta.toLowerCase();
    const contra = isExpressionContradictoryToBeat(rawMeta, beatAnalysis);

    if (!contra.contradictory) {
      const canonical = normalizeCanonicalEmotionalState(rawMeta);
      if (metaNorm.includes('sarcas') || metaNorm.includes('iron') || metaNorm.includes('dry')) {
        chosenTone = 'sarcastic';
      } else if (metaNorm.includes('playful') || metaNorm.includes('teas')) {
        chosenTone = 'playful';
      } else if (metaNorm.includes('irritat') || metaNorm.includes('annoy')) {
        chosenTone = 'irritated';
      } else if (metaNorm.includes('worr') || metaNorm.includes('concern')) {
        chosenTone = 'worried';
      } else if (metaNorm.includes('reassur') || metaNorm.includes('sooth')) {
        chosenTone = 'reassuring';
      } else if (metaNorm.includes('skept') || metaNorm.includes('doubt')) {
        chosenTone = 'skeptical';
      } else if (metaNorm.includes('restrain') || metaNorm.includes('guard')) {
        chosenTone = 'restrained';
      } else if (canonical === 'angry') {
        chosenTone = 'angry';
      } else if (canonical === 'frustrated') {
        chosenTone = 'frustrated';
      } else if (canonical === 'sad') {
        chosenTone = 'sad';
      } else if (canonical === 'nervous') {
        chosenTone = 'nervous';
      } else if (canonical === 'embarrassed') {
        chosenTone = 'embarrassed';
      } else if (canonical === 'affectionate') {
        chosenTone = 'affectionate';
      } else if (canonical === 'amused') {
        chosenTone = 'amused';
      } else if (canonical === 'happy') {
        chosenTone = 'sincere';
      } else if (canonical === 'surprised') {
        chosenTone = 'surprised';
      } else if (canonical === 'curious' && !beatAnalysis.isCalmQuestion) {
        chosenTone = 'curious';
      } else if (canonical === 'confident' && !beatAnalysis.isCalmOrExplanatory) {
        chosenTone = 'confident';
      }

      if (chosenTone) {
        source = 'auto_metadata';
        reason = `Reused non-contradictory story metadata ("${rawMeta}").`;
      }
    }
  }

  // Priority D: Pure vocal delivery (whispering / shouting) even if no secondary emotion matched
  if (!chosenTone && isWhispering) {
    chosenTone = 'whispering';
    reason = 'Detected whispered delivery.';
  } else if (!chosenTone && isShouting) {
    chosenTone = 'shouting';
    reason = 'Detected raised/shouting delivery.';
  }

  // Priority E: Subtle dreamy/gentle personality tint ONLY when Luna/dreamy speaker delivers gentle/serene observations
  if (
    !chosenTone &&
    tendencies.dreamyGentle &&
    /\b(wrackspurts|nargles|stars?|moon|quietly|gently|softly|curious|interesting|dreamy)\b/i.test(
      combinedAll
    )
  ) {
    chosenTone = 'calm';
    reason = 'Applied gentle, serene delivery matching speaker character and line.';
  }

  // Priority F: Consecutive beat continuity for the same speaker when emotion hasn't meaningfully shifted
  const hasExplicitCalmReset =
    NEUTRAL_RESET_RE.test(combinedAll) ||
    /\b(calms?\s+down|relaxes?|settles?\s+back|smiles?\s+warmly|matter[- ]of[- ]factly|calmly|evenly)\b/i.test(
      combinedAction
    ) ||
    /\b(calm|neutral)\b/i.test(aiEmotion || '');

  if (
    !chosenTone &&
    previousTtsTone &&
    previousTtsTone.toneKey &&
    previousTtsTone.toneKey !== 'neutral' &&
    previousTtsTone.toneKey !== 'disabled' &&
    isSameSpeaker(speaker, previousTtsTone.speaker) &&
    !hasExplicitCalmReset
  ) {
    const prevKey = previousTtsTone.toneKey as TtsEmotionToneKey;
    const prevInstr =
      getToneInstructionForKey(
        prevKey,
        tendencies,
        { whispering: isWhispering, shouting: isShouting },
        combinedAll
      ) ||
      previousTtsTone.instructionTag?.replace(/^\[|\]$/g, '') ||
      null;

    if (prevInstr) {
      return {
        toneKey: prevKey,
        instructionText: prevInstr,
        instructionTag: formatFishAudioInstructionTag(prevInstr, model),
        source: 'preserved_consecutive',
        reason: `Preserved consistent ${prevKey} delivery across consecutive sentences from ${speaker}.`,
        modelSyntax: 'square_bracket_natural_language',
      };
    }
  }

  // Priority G: Neutral restraint — ordinary neutral dialogue stays untagged!
  if (!chosenTone) {
    return {
      toneKey: 'neutral',
      instructionText: null,
      instructionTag: null,
      source: 'neutral_natural',
      reason: 'Neutral dialogue uses natural voice delivery without unnecessary tags.',
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  const instructionText = getToneInstructionForKey(
    chosenTone,
    tendencies,
    { whispering: isWhispering, shouting: isShouting },
    combinedAll
  );
  const instructionTag = formatFishAudioInstructionTag(instructionText, model);

  return {
    toneKey: chosenTone,
    instructionText,
    instructionTag,
    source,
    reason,
    modelSyntax: 'square_bracket_natural_language',
  };
}

/**
 * Produces both the untouched original dialogue / clean spoken text AND the temporary
 * Fish Audio TTS-directed string (with inline `[tone]` instructions when applicable).
 * Original dialogue is NEVER modified.
 */
export function prepareFishAudioDialogue(
  input: TtsToneAnalysisInput
): PreparedFishAudioDialogue {
  const originalDialogue = input.dialogueText || '';
  const cleanSpokenText = stripStageDirectionsForTts(originalDialogue);
  const resolution = analyzeDialogueEmotionalTone(input);

  if (!cleanSpokenText) {
    return {
      originalDialogue,
      cleanSpokenText: '',
      ttsText: '',
      resolution,
    };
  }

  const ttsText = resolution.instructionTag
    ? `${resolution.instructionTag} ${cleanSpokenText}`
    : cleanSpokenText;

  return {
    originalDialogue,
    cleanSpokenText,
    ttsText,
    resolution,
  };
}

export interface NarrationTtsInput {
  narrationText: string;
  model?: FishAudioModel | string;
  autoToneEnabled?: boolean;
  manualToneOverride?: TtsManualToneSelection | null;
}

export interface PreparedFishAudioNarration {
  originalNarration: string;
  cleanSpokenText: string;
  ttsText: string;
  resolution: TtsToneResolution;
}

/**
 * Resolves narrative delivery independently from any character dialogue or prior speaker tone.
 * Ordinary scene narration remains natural/untagged unless the user selects an explicit override.
 */
export function analyzeNarrationEmotionalTone(
  input: NarrationTtsInput
): TtsToneResolution {
  const manualNorm = input.manualToneOverride?.trim();
  if (manualNorm && manualNorm.toLowerCase() !== 'auto') {
    const lower = manualNorm.toLowerCase();
    if (lower === 'neutral' || lower === 'natural') {
      return {
        toneKey: 'neutral',
        instructionText: null,
        instructionTag: null,
        source: 'manual_override',
        reason: 'Manual narrator override set to natural neutral delivery.',
        modelSyntax: 'square_bracket_natural_language',
      };
    }
    if (lower === 'off' || lower === 'disabled') {
      return {
        toneKey: 'disabled',
        instructionText: null,
        instructionTag: null,
        source: 'disabled',
        reason: 'Narrator tone tag disabled.',
        modelSyntax: 'square_bracket_natural_language',
      };
    }

    const presetInstr = PRESET_TO_INSTRUCTION.get(lower);
    const customInstr = presetInstr || manualNorm;
    return {
      toneKey: presetInstr ? (lower as TtsEmotionToneKey) : 'custom',
      instructionText: customInstr,
      instructionTag: formatFishAudioInstructionTag(customInstr, input.model),
      source: 'manual_override',
      reason: `Manual narrator tone override: "${customInstr}".`,
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  if (input.autoToneEnabled === false) {
    return {
      toneKey: 'disabled',
      instructionText: null,
      instructionTag: null,
      source: 'disabled',
      reason: 'Automatic emotional tone detection is disabled.',
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  return {
    toneKey: 'neutral',
    instructionText: null,
    instructionTag: null,
    source: 'neutral_natural',
    reason: 'Narrative prose uses steady, natural narrator delivery without inheriting character tone.',
    modelSyntax: 'square_bracket_natural_language',
  };
}

export function prepareFishAudioNarration(
  input: NarrationTtsInput
): PreparedFishAudioNarration {
  const originalNarration = input.narrationText || '';
  const cleanSpokenText = stripMarkdownForNarrationTts(originalNarration);
  const resolution = analyzeNarrationEmotionalTone(input);

  if (!cleanSpokenText) {
    return {
      originalNarration,
      cleanSpokenText: '',
      ttsText: '',
      resolution,
    };
  }

  const ttsText = resolution.instructionTag
    ? `${resolution.instructionTag} ${cleanSpokenText}`
    : cleanSpokenText;

  return {
    originalNarration,
    cleanSpokenText,
    ttsText,
    resolution,
  };
}
