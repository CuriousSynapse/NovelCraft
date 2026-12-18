import { FishAudioModel, S3_PRO_FISH_AUDIO_MODEL } from '../config/characterVoices';
import { CharacterAsset, CharacterVoicePerformanceMode } from '../types/vn';
import { normalizeComparisonKey } from './assetMatcher';
import {
  analyzeCharacterBeatEmotion,
  extractCharacterAttributableNarration,
  extractSpeakerOwnDialogueClauses,
  isExpressionContradictoryToBeat,
  normalizeCanonicalEmotionalState,
} from './expressionSelectionService';

export type TtsSpeakerEmotion =
  | 'neutral'
  | 'serious'
  | 'concerned'
  | 'sympathetic'
  | 'afraid'
  | 'happy'
  | 'excited'
  | 'amused'
  | 'playful'
  | 'sad'
  | 'disappointed'
  | 'angry'
  | 'frustrated'
  | 'irritated'
  | 'nervous'
  | 'anxious'
  | 'embarrassed'
  | 'shy'
  | 'affectionate'
  | 'tender'
  | 'relieved'
  | 'surprised'
  | 'curious'
  | 'skeptical'
  | 'sarcastic'
  | 'confident'
  | 'vulnerable'
  | 'exhausted'
  | 'sincere'
  | 'reassuring'
  | 'worried';

export type TtsVocalDelivery =
  | 'natural'
  | 'calm'
  | 'controlled'
  | 'measured'
  | 'conversational'
  | 'soft'
  | 'quiet'
  | 'gentle'
  | 'whispering'
  | 'firm'
  | 'hesitant'
  | 'assertive'
  | 'excited'
  | 'shouting'
  | 'polite'
  | 'cheerful'
  | 'composed'
  | 'dry'
  | 'sharp'
  | 'tense'
  | 'subdued'
  | 'restrained';

export type TtsEmotionToneKey =
  | TtsSpeakerEmotion
  | 'hesitant'
  | 'calm'
  | 'restrained'
  | 'whispering'
  | 'shouting';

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
  { value: 'serious', label: 'Serious / Deliberate', instruction: 'serious, calm, controlled' },
  { value: 'concerned', label: 'Concerned', instruction: 'concerned, calm, measured' },
  { value: 'sympathetic', label: 'Sympathetic', instruction: 'sympathetic, gentle' },
  { value: 'happy', label: 'Happy', instruction: 'happy, warm' },
  { value: 'excited', label: 'Excited', instruction: 'excited, eager, bright' },
  { value: 'amused', label: 'Amused', instruction: 'amused, light smile' },
  { value: 'playful', label: 'Playful', instruction: 'playful, teasing' },
  { value: 'relieved', label: 'Relieved', instruction: 'quietly relieved, exhaling' },
  { value: 'affectionate', label: 'Affectionate', instruction: 'warm, affectionate' },
  { value: 'tender', label: 'Tender', instruction: 'soft, tender, gentle' },
  { value: 'sincere', label: 'Warm / Sincere', instruction: 'warm, sincere' },
  { value: 'reassuring', label: 'Reassuring', instruction: 'gentle, reassuring' },
  { value: 'sad', label: 'Sad', instruction: 'sad, subdued' },
  { value: 'disappointed', label: 'Disappointed', instruction: 'disappointed, downcast' },
  { value: 'vulnerable', label: 'Vulnerable', instruction: 'soft, vulnerable, slightly emotional' },
  { value: 'exhausted', label: 'Exhausted', instruction: 'tired, exhausted, low energy' },
  { value: 'angry', label: 'Angry', instruction: 'angry, sharp' },
  { value: 'restrained', label: 'Restrained / Controlled', instruction: 'emotionally restrained, quiet' },
  { value: 'frustrated', label: 'Frustrated', instruction: 'frustrated, tense' },
  { value: 'irritated', label: 'Irritated', instruction: 'irritated, clipped' },
  { value: 'sarcastic', label: 'Sarcastic', instruction: 'sarcastic, dry delivery' },
  { value: 'afraid', label: 'Afraid', instruction: 'afraid, tense' },
  { value: 'nervous', label: 'Nervous', instruction: 'nervous, hesitant' },
  { value: 'anxious', label: 'Anxious', instruction: 'anxious, uneasy, tense' },
  { value: 'hesitant', label: 'Hesitant', instruction: 'hesitant, tentative, soft' },
  { value: 'worried', label: 'Worried', instruction: 'worried, uneasy' },
  { value: 'embarrassed', label: 'Embarrassed', instruction: 'embarrassed, flustered' },
  { value: 'shy', label: 'Shy', instruction: 'shy, quiet, bashful' },
  { value: 'surprised', label: 'Surprised', instruction: 'surprised, startled' },
  { value: 'curious', label: 'Curious', instruction: 'curious, intrigued' },
  { value: 'skeptical', label: 'Skeptical', instruction: 'skeptical, doubtful' },
  { value: 'confident', label: 'Confident', instruction: 'confident, assured' },
  { value: 'calm', label: 'Calm / Composed', instruction: 'calm, steady' },
  { value: 'whispering', label: 'Whispering', instruction: 'whispering' },
  { value: 'shouting', label: 'Shouting', instruction: 'shouting, intense' },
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
  emotion?: string;
  delivery?: TtsVocalDelivery | null;
  instructionTag?: string | null;
}

export type TtsSpeakerIntention =
  | 'conversational'
  | 'informing'
  | 'questioning'
  | 'reassuring'
  | 'warning'
  | 'confiding'
  | 'apologizing'
  | 'confronting'
  | 'teasing'
  | 'reflecting';

export type TtsDeliveryIntensity = 'low' | 'medium' | 'high';

export interface TtsToneAnalysisInput {
  dialogueText: string;
  speaker?: string;
  narrationText?: string;
  character?: CharacterAsset | null;
  allCharacters?: CharacterAsset[];
  isProtagonist?: boolean;
  aiEmotion?: string | null;
  aiExpression?: string | null;
  /** Independent vocal delivery metadata (e.g. "calm", "controlled", "polite", "cheerful", "composed", "shouting") */
  aiVocalDelivery?: string | null;
  recentHistory?: RecentDialogueTurnContext[];
  previousTtsTone?: PreviousTtsToneContext | null;
  relationshipHints?: string[];
  model?: FishAudioModel | string;
  /** Performance mode ('natural' emits clean dialogue with no automatic emotion/delivery tags; 'minimal_direction' emits only high-confidence understated directions) */
  performanceMode?: CharacterVoicePerformanceMode;
  autoToneEnabled?: boolean;
  inlineVocalCuesEnabled?: boolean;
  manualToneOverride?: TtsManualToneSelection | null;
}

export interface TtsToneResolution {
  /** Legacy/UI primary key (matches emotion when an emotion is active, or delivery when pure delivery mode) */
  toneKey: TtsEmotionToneKey | 'custom' | 'disabled';
  secondaryToneKey?: TtsEmotionToneKey | null;
  /** Dimension A: Speaker's internal emotional state (strictly independent of delivery) */
  emotion?: TtsSpeakerEmotion | 'custom' | 'disabled';
  /** Independent conversational intention (strictly separate from emotion and vocal delivery) */
  intention?: TtsSpeakerIntention;
  /** Dimension B: How the speaker chooses/happens to speak (strictly independent of emotion) */
  delivery?: TtsVocalDelivery | null;
  /** Additional independent delivery modifiers (e.g. ['calm', 'controlled', 'measured']) */
  deliveryModifiers?: TtsVocalDelivery[];
  /** Independent vocal intensity ('low' | 'medium' | 'high') */
  intensity?: TtsDeliveryIntensity;
  /** Active performance mode applied when producing instructionTag */
  performanceMode?: CharacterVoicePerformanceMode;
  /** Dimension C: Extracted vocal events present in the line (e.g. ['pause', 'sigh', 'breath']) */
  vocalEvents?: string[];
  /** Human-readable voice direction label combining Emotion & Delivery when both are active */
  voiceDirectionSummary?: string | null;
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

// ============================================================================
// Inline Vocal Cue Specification & Fish Audio S2 / Drama-3 Capability Registry
// ============================================================================

export type VocalCueKind = 'pause' | 'vocalization' | 'delivery_modifier' | 'unsupported';

export interface InlineVocalCueSpec {
  canonicalId: string;
  kind: Exclude<VocalCueKind, 'unsupported'>;
  aliases: string[];
  /** Native Fish Audio S2 Pro / S2.1 Pro / Drama 3 square-bracket tag when directly supported */
  fishAudioTag?: string;
  /** Deterministic silence duration in ms for pause / hesitation cues */
  pauseDurationMs?: number;
  /** Optional tone/delivery override applied to the speech immediately following this cue */
  deliveryTone?: TtsEmotionToneKey;
  /** Extra natural-language delivery modifier merged into the following segment's tone tag */
  deliveryModifierText?: string;
  /** Whether this cue should start a new speech segment when placed mid-line after spoken text */
  splitsSegmentMidLine?: boolean;
  /** True when Fish Audio S2/Drama-3 supports this tag natively without custom synthesis */
  directlySupportedByFishAudio: boolean;
}

export const DEFAULT_PAUSE_DURATION_MS = 480;
export const DEFAULT_LONG_PAUSE_DURATION_MS = 1100;
export const DEFAULT_SHORT_PAUSE_DURATION_MS = 280;

export const SUPPORTED_VOCAL_CUES: InlineVocalCueSpec[] = [
  // Deterministic silence pauses (rendered via real playback silence between segments, never spoken aloud)
  {
    canonicalId: 'pause',
    kind: 'pause',
    aliases: ['pause', 'brief pause', 'small pause', 'beat', 'slight pause'],
    pauseDurationMs: DEFAULT_PAUSE_DURATION_MS,
    splitsSegmentMidLine: true,
    directlySupportedByFishAudio: false,
  },
  {
    canonicalId: 'long_pause',
    kind: 'pause',
    aliases: ['long pause', 'long-break', 'long break', 'extended pause', 'silence', 'quiet pause'],
    pauseDurationMs: DEFAULT_LONG_PAUSE_DURATION_MS,
    splitsSegmentMidLine: true,
    directlySupportedByFishAudio: false,
  },
  {
    canonicalId: 'short_pause',
    kind: 'pause',
    aliases: ['short pause', 'break', 'tiny pause'],
    pauseDurationMs: DEFAULT_SHORT_PAUSE_DURATION_MS,
    splitsSegmentMidLine: true,
    directlySupportedByFishAudio: false,
  },

  // Native Fish Audio S2 / Drama-3 paralinguistic vocalizations
  {
    canonicalId: 'sigh',
    kind: 'vocalization',
    aliases: ['sigh', 'sighs', 'sighing', 'exhales', 'heavy sigh'],
    fishAudioTag: '[sigh]',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'soft_sigh',
    kind: 'vocalization',
    aliases: ['soft sigh', 'quiet sigh', 'gentle sigh', 'small sigh', 'sighs softly'],
    fishAudioTag: '[soft sigh]',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'laughs',
    kind: 'vocalization',
    aliases: ['laughs', 'laugh', 'laughing', 'laughter'],
    fishAudioTag: '[laughing]',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'chuckles',
    kind: 'vocalization',
    aliases: ['chuckles', 'chuckle', 'chuckling', 'soft laugh', 'quiet laugh', 'light laugh'],
    fishAudioTag: '[chuckling]',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'nervous_laugh',
    kind: 'vocalization',
    aliases: ['nervous laugh', 'awkward laugh', 'nervous chuckle', 'laughs nervously', 'uneasy laugh'],
    fishAudioTag: '[nervous laugh]',
    deliveryTone: 'nervous',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'gasps',
    kind: 'vocalization',
    aliases: ['gasps', 'gasp', 'gasping', 'sharp intake of breath'],
    fishAudioTag: '[gasping]',
    deliveryTone: 'surprised',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'panting',
    kind: 'vocalization',
    aliases: ['panting', 'pants', 'out of breath', 'breathless', 'catching breath'],
    fishAudioTag: '[panting]',
    deliveryModifierText: 'breathless',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'clears_throat',
    kind: 'vocalization',
    aliases: ['clears throat', 'clearing throat', 'cough', 'coughs', 'ahem'],
    fishAudioTag: '[clears throat]',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'sobs',
    kind: 'vocalization',
    aliases: ['sobs', 'sob', 'sobbing', 'crying', 'cries', 'choked sob'],
    fishAudioTag: '[sobbing]',
    deliveryTone: 'sad',
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'breath',
    kind: 'vocalization',
    aliases: ['breath', 'breathes', 'deep breath', 'takes a breath', 'inhales', 'inhale', 'steady breath'],
    fishAudioTag: '[breath]',
    directlySupportedByFishAudio: true,
  },

  // Delivery mode & voice-quality modifiers
  {
    canonicalId: 'whispers',
    kind: 'delivery_modifier',
    aliases: ['whispers', 'whisper', 'whispering', 'quietly', 'hushed', 'softly', 'murmurs', 'under breath'],
    fishAudioTag: '[whispering]',
    deliveryTone: 'whispering',
    deliveryModifierText: 'whispering',
    splitsSegmentMidLine: true,
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'shouting',
    kind: 'delivery_modifier',
    aliases: ['shouting', 'shouts', 'shout', 'yelling', 'yells', 'screaming', 'screams', 'loudly'],
    fishAudioTag: '[shouting]',
    deliveryTone: 'shouting',
    deliveryModifierText: 'shouting',
    splitsSegmentMidLine: true,
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'hesitates',
    kind: 'delivery_modifier',
    aliases: ['hesitates', 'hesitate', 'hesitating', 'hesitant', 'falters', 'stammers'],
    pauseDurationMs: DEFAULT_SHORT_PAUSE_DURATION_MS,
    deliveryTone: 'hesitant',
    deliveryModifierText: 'hesitant, tentative',
    splitsSegmentMidLine: true,
    directlySupportedByFishAudio: true,
  },
  {
    canonicalId: 'voice_trembling',
    kind: 'delivery_modifier',
    aliases: ['voice trembling', 'trembling', 'voice breaking', 'voice shakes', 'shaky voice', 'choked up'],
    deliveryTone: 'vulnerable',
    deliveryModifierText: 'voice trembling, emotional',
    splitsSegmentMidLine: true,
    directlySupportedByFishAudio: true,
  },
];

const VOCAL_CUE_ALIAS_MAP = new Map<string, InlineVocalCueSpec>();
for (const spec of SUPPORTED_VOCAL_CUES) {
  for (const alias of spec.aliases) {
    VOCAL_CUE_ALIAS_MAP.set(alias.toLowerCase(), spec);
  }
}

export function normalizeVocalCueAlias(rawCue: string): string {
  return rawCue
    .trim()
    .toLowerCase()
    .replace(/^[\[\(\*]+|[\]\)\*]+$/g, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveSupportedVocalCue(rawCue: string): InlineVocalCueSpec | null {
  const norm = normalizeVocalCueAlias(rawCue);
  if (!norm) return null;
  const direct = VOCAL_CUE_ALIAS_MAP.get(norm);
  if (direct) return direct;

  // Handle minor phrasing variants like "lets out a soft sigh" or "quietly whispers"
  if (/^long[\s-]+(?:pause|break|silence)$/.test(norm)) {
    return VOCAL_CUE_ALIAS_MAP.get('long pause') || null;
  }
  if (/^(?:short|brief|small)[\s-]+(?:pause|break)$/.test(norm)) {
    return VOCAL_CUE_ALIAS_MAP.get('short pause') || null;
  }
  if (/^(?:soft|quiet|gentle|small)\s+sigh(?:s|ing)?$/.test(norm)) {
    return VOCAL_CUE_ALIAS_MAP.get('soft sigh') || null;
  }
  if (/^nervous(?:ly)?\s+(?:laugh|laughs|laughing|chuckle|chuckles)$/.test(norm)) {
    return VOCAL_CUE_ALIAS_MAP.get('nervous laugh') || null;
  }
  if (/^(?:voice\s+)?(?:trembl|shak|break|quaver)/.test(norm)) {
    return VOCAL_CUE_ALIAS_MAP.get('voice trembling') || null;
  }
  if (/^clear(?:s|ing)?\s+(?:his|her|their)?\s*throat$/.test(norm)) {
    return VOCAL_CUE_ALIAS_MAP.get('clears throat') || null;
  }
  return null;
}

export type ParsedVocalCueToken =
  | { type: 'text'; raw: string }
  | { type: 'cue'; raw: string; inner: string; spec: InlineVocalCueSpec | null };

/**
 * Tokenizes dialogue text into spoken text spans and bracketed `[cue]` tokens
 * without modifying the original string.
 */
export function parseInlineVocalCues(rawDialogue: string): ParsedVocalCueToken[] {
  if (!rawDialogue) return [];
  const tokens: ParsedVocalCueToken[] = [];
  const re = /\[([^\]\n]{1,80})\]/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(rawDialogue)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ type: 'text', raw: rawDialogue.slice(lastIdx, match.index) });
    }
    const inner = match[1].trim();
    tokens.push({
      type: 'cue',
      raw: match[0],
      inner,
      spec: resolveSupportedVocalCue(inner),
    });
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < rawDialogue.length) {
    tokens.push({ type: 'text', raw: rawDialogue.slice(lastIdx) });
  }

  return tokens;
}

export interface TtsSpeechStep {
  kind: 'speech';
  index: number;
  cleanSpokenText: string;
  ttsText: string;
  resolution: TtsToneResolution;
  appliedCues: string[];
  strippedUnsupportedCues: string[];
}

export interface TtsPauseStep {
  kind: 'pause';
  index: number;
  durationMs: number;
  cueLabel: string;
}

export type TtsDeliveryStep = TtsSpeechStep | TtsPauseStep;

export interface TtsDeliveryPlan {
  originalDialogue: string;
  cleanSpokenText: string;
  steps: TtsDeliveryStep[];
  /** Human-readable combined Fish Audio representation across steps (used for diagnostics & legacy ttsText) */
  combinedTtsText: string;
  primaryResolution: TtsToneResolution;
  hasPauses: boolean;
  hasVocalizations: boolean;
  hasDeliveryChanges: boolean;
  inlineCuesEnabled: boolean;
  unsupportedCuesStripped: string[];
  /** Populated ONLY for Drama 3 characters routed through Sequential Performance Synthesis */
  performancePlan?: import('./drama3PerformancePlanner').Drama3PerformancePlan;
}

export interface PreparedFishAudioDialogue {
  originalDialogue: string;
  cleanSpokenText: string;
  ttsText: string;
  resolution: TtsToneResolution;
  deliveryPlan: TtsDeliveryPlan;
}

/**
 * Strips non-spoken stage directions (*smiles*, [whispers], (pause)) and markdown formatting
 * before sending pure spoken text to TTS or checking whether speakable dialogue exists.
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

  // Clean stray boundary quotation marks left around split inline cues:
  // e.g. `"I thought you were going to leave." "I'm glad you didn't."` -> unwrapped cleanly
  cleaned = cleanDialogueFragmentQuotes(cleaned);

  return cleaned;
}

function cleanDialogueFragmentQuotes(text: string): string {
  let cleaned = text.trim();
  if (!cleaned) return '';

  // Handle two or more quoted clauses separated only by spaces (from `"First." [pause] "Second."`)
  if (/^["“][^"”]+["”](?:\s+["“][^"”]+["”])+$/.test(cleaned)) {
    cleaned = cleaned.replace(/["“]([^"”]+)["”]/g, '$1').replace(/\s+/g, ' ').trim();
  }

  // Unwrap matching outer quotation marks on a single clause
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith('“') && cleaned.endsWith('”'))
  ) {
    const inner = cleaned.slice(1, -1).trim();
    if (inner.length > 0 && !inner.includes('"') && !inner.includes('”')) {
      cleaned = inner;
    }
  }

  // Unwrap unbalanced boundary quotes caused by splitting around a mid-sentence cue like:
  // `"Wait—` + `[nervous laugh]` + `Are you actually serious?"`
  const doubleQuoteCount = (cleaned.match(/["“”]/g) || []).length;
  if (doubleQuoteCount === 1) {
    if (cleaned.startsWith('"') || cleaned.startsWith('“')) {
      cleaned = cleaned.slice(1).trim();
    } else if (cleaned.endsWith('"') || cleaned.endsWith('”')) {
      cleaned = cleaned.slice(0, -1).trim();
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

// ============================================================================
// Character Personality Profile & Delivery Nuance
// ============================================================================

interface CharacterPersonalityTendencies {
  sarcasticWit: boolean;
  dryRestrained: boolean;
  emotionallyReserved: boolean;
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
  const explicitProfileMeta = [
    character?.role || '',
    character?.description || '',
    (character as any)?.personality || '',
    ...(character?.tags || []),
    ...(relationshipHints || []),
  ]
    .join(' ')
    .toLowerCase();

  const meta = [speaker || '', character?.name || '', explicitProfileMeta]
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

  const isEmotionallyReserved =
    /\b(emotionally\s+reserved|reserved|guarded|stoic|aloof|private|hides\s+(?:his|her|their)\s+feelings|reluctant\s+to\s+show|closed[- ]off|restrained|proud)\b/i.test(
      explicitProfileMeta
    ) || /\b(snape|severus|mcgonagall)\b/i.test(meta);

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
    emotionallyReserved: isEmotionallyReserved || isDryRestrained,
    composedPrecise: isComposedPrecise,
    dreamyGentle: isDreamyGentle,
    warmSupportive: isWarmSupportive,
    bluntShortTempered: isBluntShortTempered,
  };
}

// ============================================================================
// Context-Aware Emotional Pattern Detectors
// ============================================================================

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
  /\b(skeptic(?:al(?:ly)?)?|doubt(?:s|ed|ing|ful)?|dubious(?:ly)?|unconvinced|raises?\s+(?:an|a)\s+eyebrow|squints?|really\?|oh,\s*please|hard\s+to\s+believe|you\s+expect\s+me\s+to\s+believe|unlikely|suspicious(?:ly)?|disbelie(?:f|ving))\b/i;

const PLAYFUL_RE =
  /\b(playful(?:ly)?|teasing(?:ly)?|teases?|grins?\s+(?:mischievously|wickedly)|mischievous(?:ly)?|wink(?:s|ed|ing)?|banter|joking(?:ly)?|lighthearted)\b/i;

const REASSURING_RE =
  /\b(reassur(?:e|es|ed|ing(?:ly)?)|sooth(?:e|es|ed|ing(?:ly)?)|gentle\s+tone|it's\s+going\s+to\s+be\s+(?:okay|alright|fine)|it'll\s+be\s+(?:okay|alright|fine)|don't\s+worry|i'm\s+right\s+here|you're\s+safe|trust\s+me|take\s+a\s+breath|you're\s+going\s+to\s+be\s+(?:okay|alright|fine))\b/i;

const RESTRAINED_RE =
  /\b(restrained|guarded|tight[- ]lipped|even\s+voice|flatly|quietly\s+controlled|keeps?\s+(?:her|his|their)\s+voice\s+level|masking\s+(?:her|his|their)\s+(?:pain|emotion|hurt|anger|fury)|choking\s+down|barely\s+keeping\s+composed|trying\s+to\s+(?:stay|remain)\s+calm|forc(?:es|ing)\s+(?:her|his|their)\s+voice\s+(?:level|steady|calm)|clench(?:es|ed|ing)\s+(?:her|his|their)\s+jaw|measured\s+voice|controlled\s+tone|deliberately\s+low\s+and\s+controlled)\b/i;

const SPEAKER_ACTION_ANGER_RE =
  /\b(angry|angrily|furious(?:ly)?|fury|seething|rage|livid|enraged|outraged|glar(?:es|ed|ing)|scowl(?:s|ed|ing)|snarl(?:s|ed|ing)|jaw\s+(?:clenched|tight)|knuckles\s+white|cold\s+fury|quiet\s+anger|barely\s+contained\s+(?:anger|fury|rage)|slams?\s+(?:his|her|their|your)\s+(?:palm|hand|fist)|snaps?\s+(?:angrily|back|sharply)|steps?\s+forward\s+angrily)\b/i;

const SPOKEN_SPEAKER_ANGER_RE =
  /\b(?:how\s+dare\s+you\b|enough!|get\s+out!|shut\s+up(?:!|\b)|stay\s+(?:back|away)(?:\s+from\s+me)?!|don't\s+touch\s+me!|you\s+ruined\b[^.!?\n]*!|i(?:'m|\s+am)\s+(?:so\s+|really\s+|truly\s+)?(?:angry|furious|livid|enraged|mad\s+at\s+you|sick\s+of\s+this)\b|don't\s+test\s+me\b|do\s+not\s+push\s+me\b|you\s+lied\s+to\s+my\s+face\b|crossed\s+a\s+line\b)/i;

const NEGATED_SPEAKER_ANGER_RE =
  /\b(?:i(?:'m|\s+am)|we(?:'re|\s+are)|nobody(?:'s|\s+is)|no\s+one(?:'s|\s+is))\s+not\s+(?:angry|mad|furious|upset|yelling|shouting)\b/i;

const IRRITATED_RE =
  /\b(irritat(?:ed|ing)|annoyed|clipped(?:ly)?|curt(?:ly)?|snaps?\s+irritably|rolls?\s+eyes\s+in\s+annoyance|impatient(?:ly)?|tuts?|clicks?\s+(?:her|his|their)\s+tongue|leave\s+me\s+alone|stop\s+(?:it|that)|drop\s+it|forget\s+it)\b/i;

const FRUSTRATED_SPEAKER_RE =
  /\b(frustrat(?:ed|ion|ingly)|exasperat(?:ed|ion)|for\s+heaven's\s+sake|honestly!|not\s+again!|explained\s+this\s+(?:twice|three\s+times|already|a\s+dozen\s+times)|nobody\s+listened|how\s+many\s+times\s+do\s+i\s+have\s+to)\b/i;

const WORRIED_SPECIFIC_RE =
  /\b(worried|troubled|frown(?:s|ed)?\s+with\s+worry|what\s+if\s+something|careful|be\s+careful|dangerous|i'm\s+worried|are\s+you\s+(?:okay|alright|hurt)|you\s+look\s+(?:pale|exhausted|hurt|terrible))\b/i;

const CONCERNED_SPECIFIC_RE =
  /\b(concerned|concern\s+in\s+(?:his|her|their)\s+(?:voice|eyes|tone)|with\s+(?:quiet\s+)?concern|i'm\s+concerned|i\s+don't\s+want\s+you\s+(?:getting|to\s+get)\s+hurt|you\s+need\s+to\s+be\s+careful\s+about)\b/i;

const SERIOUS_CONFIDENTIAL_RE =
  /\b(i'll\s+tell\s+you\s+one\s+thing|since\s+we(?:'re|\s+are)\s+being\s+(?:plain|honest|frank)|to\s+be\s+(?:plain|frank|honest\s+with\s+you)|let\s+me\s+be\s+(?:plain|clear|honest)|listen\s+to\s+me\s+carefully|if\s+you\s+go\s+to\s+(?:him|her|them)\s+and\s+tell\s+(?:him|her|them)|between\s+(?:us|you\s+and\s+me)|i'm\s+telling\s+you\s+this\s+because|you\s+need\s+to\s+understand\s+what|for\s+not\s+having\s+shut\s+it\s+down|in\s+dead\s+earnest|gravely|solemnly|seriously|confidentially|deliberate(?:ly)?)\b/i;

const SYMPATHETIC_RE =
  /\b(sympathetic(?:ally)?|sympathy|compassion(?:ate(?:ly)?)?|i'm\s+sorry\s+you\s+had\s+to|that\s+must\s+have\s+been\s+(?:hard|awful|terrible)|i\s+know\s+how\s+hard\s+that\s+is)\b/i;

const AFRAID_SPEAKER_RE =
  /\b(terrified|frightened|petrified|i'm\s+(?:so\s+|really\s+)?(?:afraid|scared|terrified)|hiding\s+(?:his|her|their)\s+(?:fear|terror|dread)|mask(?:s|ing)?\s+(?:his|her|their)\s+(?:fear|terror|dread)|fear\s+(?:tightens|grips|clenches)|trembling\s+with\s+fear|dread\s+settles)\b/i;

const RELIEVED_RE =
  /\b(relie(?:f|ved)|exhales?\s+(?:slowly|quietly|softly|in\s+relief)|shoulders?\s+(?:drop|relax|slump\s+in\s+relief)|lets?\s+out\s+a\s+(?:long\s+)?breath|thank\s+(?:goodness|god|merlin|heavens)|i'm\s+(?:so\s+)?glad\s+you\s+didn't|i'm\s+glad\s+(?:you're|you\s+are|that's|it's|we)|thought\s+i\s+(?:lost|was\s+going\s+to)|actually\s+mine\s+and\s+not\s+just\s+luck|felt\s+like\s+it's\s+actually\s+mine|finally\s+(?:worked|over|safe|done|made\s+it)|we\s+made\s+it|you're\s+okay|you're\s+alright)\b/i;

const VULNERABLE_RE =
  /\b(vulnerab(?:le|ility)|voice\s+(?:breaks?|trembl|shakes?|drops?\s+quietly)|swallows?\s+hard|looks?\s+down\s+(?:at\s+(?:his|her|their)\s+hands|quietly)|i\s+thought\s+you\s+were\s+going\s+to\s+leave|i\s+don't\s+know\s+how\s+to\s+(?:explain|say|do)\s+this|it\s+actually\s+hurt|please\s+don't\s+(?:leave|go)|for\s+the\s+first\s+time\s+it(?:'s|\s+has)\s+felt|never\s+told\s+anyone|hard\s+for\s+me\s+to\s+say|don't\s+want\s+to\s+lose\s+you)\b/i;

const SINCERE_APOLOGY_RE =
  /\b(i'm\s+(?:really|so|truly|genuinely)?\s*sorry|i\s+am\s+(?:really|so|truly)?\s*sorry|i\s+apologize|i\s+shouldn't\s+have\s+(?:said|done|snapped|lied|walked)|forgive\s+me|that\s+was\s+my\s+fault|i\s+owe\s+you\s+an\s+apology|i\s+messed\s+up)\b/i;

const EXHAUSTED_RE =
  /\b(exhaust(?:ed|ing|ion)|rubs?\s+(?:his|her|their)\s+(?:eyes|temples|face)|barely\s+awake|so\s+tired|too\s+tired|drained|worn\s+out|haven't\s+slept|can't\s+keep\s+doing\s+this|heavy\s+sigh|slumps?\s+(?:back|down)\s+wearily|wearily|weary)\b/i;

const EXCITED_RE =
  /\b(excit(?:ed|edly|ement)|eyes?\s+light(?:s|ing)?\s+up|beams?\s+brightly|bounces?|can't\s+wait|we\s+(?:actually\s+)?(?:did\s+it|won)|i\s+did\s+it!|no\s+way,\s*we\s+won|this\s+is\s+amazing|i\s+got\s+it!|thrilled|ecstatic|eagerly)\b/i;

const DISAPPOINTED_RE =
  /\b(disappoint(?:ed|ment|ing)|face\s+falls?|shoulders?\s+sag|deflates?|let\s+down|i\s+thought\s+you\s+(?:would|were\s+going\s+to|cared)|guess\s+i\s+shouldn't\s+have\s+expected|oh\.\.\.\s*okay|never\s+mind\s+then|hoped\s+you'd)\b/i;

const ANXIOUS_RE =
  /\b(anxious(?:ly)?|anxiety|pacing|hands?\s+shaking|heart\s+(?:racing|pounding)|panick(?:ing|ed)|what\s+if\s+they\s+find|we're\s+running\s+out\s+of\s+time|can't\s+breathe|stressed|on\s+edge)\b/i;

const SHY_RE =
  /\b(shy(?:ly)?|bashful(?:ly)?|timid(?:ly)?|tucks?\s+(?:a\s+strand\s+of\s+)?hair|averts?\s+(?:his|her|their)\s+gaze\s+softly|mumbles?\s+shyly|blushes?\s+faintly|looks?\s+away\s+shyly)\b/i;

const TENDER_RE =
  /\b(tender(?:ly)?|gently\s+touches?|brushes?\s+(?:hair|thumb|cheek|hand)|softens?\s+(?:his|her|their)\s+(?:gaze|expression|voice)|fond\s+smile|gently\s+holds?|quiet\s+warmth|holds?\s+(?:your|her|his)\s+hand\s+gently)\b/i;

const HESITANT_RE =
  /\b(hesitat(?:es|ed|ing|ant|antly)|tentative(?:ly)?|falters?|pauses?\s+uncertainly|stammers?|uh\b|um\b|i\s+mean\.\.\.|well\.\.\.\s*i|not\s+sure\s+how\s+to\s+ask)\b/i;

const CALM_DEESCALATION_RE =
  /\b(calm\s+down|easy\s+now|breathe|steady\s+voice|evenly|soothingly|no\s+need\s+to\s+panic)\b/i;

const NEUTRAL_RESET_RE =
  /\b(anyway|moving\s+on|by\s+the\s+way|on\s+another\s+note|turns?\s+back\s+to\s+the\s+(?:map|book|desk|window))\b/i;

// Context-ambiguous phrase detectors (explicitly disambiguated using history + narration + personality)
const AMBIGUOUS_ARE_YOU_SERIOUS_RE = /^\s*(?:wait[—–-]?[\s,]*)?are\s+you\s+(?:actually\s+|being\s+)?serious\??!?\s*$/i;
const AMBIGUOUS_IM_FINE_RE = /^\s*(?:i'm|i\s+am|it's|it\s+is)\s+(?:fine|okay|alright)(?:,?\s*(?:really|honestly|don't\s+worry))?[.!]?\s*$/i;
const AMBIGUOUS_I_MISSED_YOU_RE = /^\s*i(?:'ve)?\s+missed\s+you(?:,?\s+[a-z]+)?[.!?]?\s*$/i;

// ============================================================================
// Independent Vocal Delivery Parser & Detector (Dimension B)
// ============================================================================

const DELIVERY_PARSERS: Array<[RegExp, TtsVocalDelivery]> = [
  [/\b(whisper(?:s|ed|ing)?|hushed|murmur(?:s|ed|ing)?|sotto\s+voce|under\s+(?:his|her|their)\s+breath)\b/i, 'whispering'],
  [/\b(shout(?:s|ed|ing)?|yell(?:s|ed|ing)?|roar(?:s|ed|ing)?|bellow(?:s|ed|ing)?|scream(?:s|ed|ing)?|at\s+the\s+top\s+of)\b/i, 'shouting'],
  [/\b(cheerful(?:ly)?|upbeat|brightly|bright\s+(?:voice|tone)|perky|sunny\s+(?:voice|tone)|forced\s+cheer)\b/i, 'cheerful'],
  [/\b(polite(?:ly)?|courteous(?:ly)?|civil(?:ly)?|diplomatic(?:ally)?|polished\s+(?:voice|tone))\b/i, 'polite'],
  [/\b(composed|unflappable|hiding\s+(?:his|her|their)\s+(?:fear|terror|panic)|mask(?:s|ed|ing)?\s+(?:his|her|their)\s+(?:fear|terror|panic|sadness|grief))\b/i, 'composed'],
  [/\b(controlled|deliberate(?:ly)?|level\s+voice|even\s+voice|evenly|keeping\s+(?:his|her|their)\s+voice\s+(?:level|controlled|steady|even)|trying\s+to\s+(?:stay|remain)\s+calm)\b/i, 'controlled'],
  [/\b(measured|methodical(?:ly)?|unhurried)\b/i, 'measured'],
  [/\b(restrained|guarded|tight[- ]lipped|understated)\b/i, 'restrained'],
  [/\b(quiet(?:ly)?|low\s+(?:voice|tone)|keeping\s+(?:his|her|their)\s+voice\s+low|terrifyingly\s+quiet|deadly\s+quiet|soft[- ]spoken)\b/i, 'quiet'],
  [/\b(soft(?:ly)?|soft\s+(?:voice|tone))\b/i, 'soft'],
  [/\b(gentle|gently|gentle\s+(?:voice|tone))\b/i, 'gentle'],
  [/\b(conversational(?:ly)?|casual(?:ly)?|easygoing)\b/i, 'conversational'],
  [/\b(calm(?:ly)?|calm\s+(?:voice|tone)|steadily|steady\s+(?:voice|tone)|matter[- ]of[- ]factly|plainly|confidential(?:ly)?)\b/i, 'calm'],
  [/\b(firm(?:ly)?|firm\s+(?:voice|tone)|resolute(?:ly)?|decisive(?:ly)?)\b/i, 'firm'],
  [/\b(assertive(?:ly)?|authoritative(?:ly)?|commanding(?:ly)?)\b/i, 'assertive'],
  [/\b(hesitant(?:ly)?|tentative(?:ly)?|falters?|stammers?)\b/i, 'hesitant'],
  [/\b(dry(?:ly)?|deadpan|flatly)\b/i, 'dry'],
  [/\b(sharp(?:ly)?|snaps?\s+(?:sharply|angrily|back)|slams?\s+(?:his|her|their)\s+(?:palm|hand|fist))\b/i, 'sharp'],
  [/\b(tense(?:ly)?|tight(?:ly)?)\b/i, 'tense'],
  [/\b(subdued|muted)\b/i, 'subdued'],
  [/\b(excited(?:ly)?|eager(?:ly)?|enthusiastic(?:ally)?)\b/i, 'excited'],
  [/\b(natural(?:ly)?)\b/i, 'natural'],
];

export function parseVocalDeliveryMetadata(rawDelivery?: string | null): TtsVocalDelivery[] {
  if (!rawDelivery || typeof rawDelivery !== 'string') return [];
  const norm = rawDelivery.trim();
  if (!norm) return [];
  const found: TtsVocalDelivery[] = [];
  for (const [re, delivery] of DELIVERY_PARSERS) {
    if (re.test(norm) && !found.includes(delivery)) {
      found.push(delivery);
    }
  }
  return found;
}

function detectIndependentVocalDelivery(params: {
  aiVocalDelivery?: string | null;
  combinedAction: string;
  cleanSpoken: string;
  inlineCues: string;
  aiEmotion?: string | null;
}): {
  primary: TtsVocalDelivery | null;
  modifiers: TtsVocalDelivery[];
  isExplicit: boolean;
  isWhispering: boolean;
  isShouting: boolean;
} {
  const { aiVocalDelivery, combinedAction, cleanSpoken, inlineCues, aiEmotion } = params;
  const explicitFromAi = parseVocalDeliveryMetadata(aiVocalDelivery);
  const fromAction = parseVocalDeliveryMetadata(combinedAction);
  const fromInline = parseVocalDeliveryMetadata(inlineCues);

  // Check ONLY speaker-owned delivery clues (never reported speech about others like "people were shouting")
  const hasAllCapsShout = /\b[A-Z]{4,}\b/.test(
    cleanSpoken.replace(/\b(?:I|OK|HP|OWL|NEWT|USA|UK|TV|ID|AI|TTS)\b/g, '')
  );

  const modifiers: TtsVocalDelivery[] = [];
  const pushUnique = (d: TtsVocalDelivery) => {
    if (!modifiers.includes(d)) modifiers.push(d);
  };

  for (const d of explicitFromAi) pushUnique(d);
  for (const d of fromInline) pushUnique(d);
  for (const d of fromAction) pushUnique(d);

  // Also inspect explicit delivery hints nested inside legacy combined aiEmotion strings
  // (e.g. "restrained anger", "angry but trying to remain calm", "quietly relieved")
  if (aiEmotion && explicitFromAi.length === 0) {
    const aiLower = aiEmotion.toLowerCase();
    if (/\b(whisper|hushed)\b/.test(aiLower)) pushUnique('whispering');
    if (/\b(shout|yell|scream)\b/.test(aiLower)) pushUnique('shouting');
    if (/\b(restrain|trying\s+to\s+(?:stay|remain)\s+calm|controlled)\b/.test(aiLower)) {
      pushUnique('controlled');
      pushUnique('restrained');
    }
    if (/\b(quietly|quiet)\b/.test(aiLower)) pushUnique('quiet');
    if (/\b(calm|composed)\b/.test(aiLower)) pushUnique('calm');
    if (/\b(polite)\b/.test(aiLower)) pushUnique('polite');
    if (/\b(cheerful|upbeat)\b/.test(aiLower)) pushUnique('cheerful');
    if (/\b(conversational)\b/.test(aiLower)) pushUnique('conversational');
  }

  if (hasAllCapsShout) {
    pushUnique('shouting');
  }

  const isWhispering =
    modifiers.includes('whispering') || WHISPER_RE.test(combinedAction) || WHISPER_RE.test(inlineCues);
  const isShouting =
    modifiers.includes('shouting') ||
    SHOUT_RE.test(combinedAction) ||
    SHOUT_RE.test(inlineCues) ||
    hasAllCapsShout;

  if (isWhispering && !modifiers.includes('whispering')) modifiers.unshift('whispering');
  if (isShouting && !modifiers.includes('shouting')) modifiers.unshift('shouting');

  const isExplicit =
    explicitFromAi.length > 0 ||
    fromInline.length > 0 ||
    fromAction.length > 0 ||
    isWhispering ||
    isShouting;

  return {
    primary: modifiers[0] || null,
    modifiers,
    isExplicit,
    isWhispering,
    isShouting,
  };
}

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

/**
 * Parses rich or mixed AI-generated emotion labels (e.g. "serious", "concerned", "relieved",
 * "relieved, slightly embarrassed", "angry but trying to remain calm", "quietly vulnerable")
 * into primary & optional secondary tones.
 */
export function parseRichEmotionMetadata(
  rawMeta?: string | null
): { primary: TtsEmotionToneKey | null; secondary: TtsEmotionToneKey | null } {
  if (!rawMeta || typeof rawMeta !== 'string') {
    return { primary: null, secondary: null };
  }
  const norm = rawMeta.trim().toLowerCase();
  if (!norm || norm === 'neutral' || norm === 'normal' || norm === 'default') {
    return { primary: null, secondary: null };
  }

  const orderedDetectors: Array<[RegExp, TtsEmotionToneKey]> = [
    [/\b(sarcas\w*|ironic\w*|deadpan|mocking\w*|dry\s+humou?r)\b/, 'sarcastic'],
    [/\b(whisper\w*|hushed|murmur\w*)\b/, 'whispering'],
    [/\b(shout\w*|yell\w*|scream\w*|roar\w*)\b/, 'shouting'],
    [/\b(relie(?:f|ved|ving))\b/, 'relieved'],
    [/\b(vulnerab\w*|fragile|voice\s+trembl\w*|choked\s+up|emotional\w*)\b/, 'vulnerable'],
    [/\b(exhaust\w*|weary|wearily|drained|tired\w*)\b/, 'exhausted'],
    [/\b(disappoint\w*|let\s+down|deflated)\b/, 'disappointed'],
    [/\b(restrain\w*|guard\w*|controlled|trying\s+to\s+(?:stay|remain)\s+calm|suppress\w*)\b/, 'restrained'],
    [/\b(angry|angrily|anger|furious\w*|fury|livid|rage|raging|mad)\b/, 'angry'],
    [/\b(frustrat\w*|exasperat\w*)\b/, 'frustrated'],
    [/\b(irritat\w*|annoy\w*|impatient\w*|curt\w*|clipped)\b/, 'irritated'],
    [/\b(afraid|scared|terrif\w*|frighten\w*|fearful\w*|dread\w*)\b/, 'afraid'],
    [/\b(anxious\w*|anxiety|panick\w*|on\s+edge)\b/, 'anxious'],
    [/\b(nervous\w*|jittery|fidget\w*)\b/, 'nervous'],
    [/\b(hesitan\w*|tentative\w*|uncertain\w*|unsure)\b/, 'hesitant'],
    [/\b(shy|shyly|bashful\w*|timid\w*)\b/, 'shy'],
    [/\b(embarrass\w*|fluster\w*|blush\w*)\b/, 'embarrassed'],
    [/\b(sympath\w*|compassion\w*)\b/, 'sympathetic'],
    [/\b(tender\w*|fond\w*|loving\w*)\b/, 'tender'],
    [/\b(affection\w*|adoring\w*|devoted\w*)\b/, 'affectionate'],
    [/\b(reassur\w*|sooth\w*|comfort\w*)\b/, 'reassuring'],
    [/\b(sincere\w*|earnest\w*|heartfelt|apologet\w*|remorse\w*|grateful\w*)\b/, 'sincere'],
    [/\b(excit\w*|thrill\w*|ecstatic\w*|eager\w*|elated\w*)\b/, 'excited'],
    [/\b(playful\w*|teas\w*|mischiev\w*)\b/, 'playful'],
    [/\b(amused\w*|smirk\w*|grin\w*|laugh\w*|chuckl\w*|wry|wryly)\b/, 'amused'],
    [/\b(happy|happily|glad|cheerful\w*|delighted\w*|pleased|warm|warmly|smiling)\b/, 'happy'],
    [/\b(sad|sadly|sadness|grief|sorrow\w*|hurt|heartbroken|melanchol\w*|tearful\w*|teary)\b/, 'sad'],
    [/\b(concern\w*)\b/, 'concerned'],
    [/\b(worr\w*|troubled)\b/, 'worried'],
    [/\b(serious\w*|solemn\w*|grave|gravely|deliberate\w*|confidential\w*)\b/, 'serious'],
    [/\b(surpris\w*|shock\w*|startl\w*|stunned|astonish\w*)\b/, 'surprised'],
    [/\b(skeptic\w*|doubt\w*|dubious\w*|disbelie\w*|suspicious\w*)\b/, 'skeptical'],
    [/\b(curious\w*|intrigued\w*|inquisitive\w*)\b/, 'curious'],
    [/\b(confiden\w*|assured\w*|proud\w*)\b/, 'confident'],
    [/\b(calm\w*|composed\w*|serene\w*|gentle|gently|steady|steadily)\b/, 'calm'],
  ];

  const found: TtsEmotionToneKey[] = [];
  for (const [re, key] of orderedDetectors) {
    if (re.test(norm) && !found.includes(key)) {
      found.push(key);
    }
  }

  if (found.length === 0) {
    const canonical = normalizeCanonicalEmotionalState(rawMeta);
    if (canonical === 'angry') found.push('angry');
    else if (canonical === 'frustrated') found.push('frustrated');
    else if (canonical === 'sad') found.push('sad');
    else if (canonical === 'nervous') found.push('nervous');
    else if (canonical === 'embarrassed') found.push('embarrassed');
    else if (canonical === 'affectionate') found.push('affectionate');
    else if (canonical === 'amused') found.push('amused');
    else if (canonical === 'happy') found.push('happy');
    else if (canonical === 'surprised') found.push('surprised');
    else if (canonical === 'curious') found.push('curious');
    else if (canonical === 'confident') found.push('confident');
    else if (canonical === 'serious') found.push('serious');
  }

  // If "angry" and "restrained" both appear (e.g. "angry but trying to remain calm"),
  // make restrained anger primary so it never shouts!
  if (found.includes('angry') && found.includes('restrained')) {
    return { primary: 'restrained', secondary: 'angry' };
  }

  return {
    primary: found[0] || null,
    secondary: found[1] || null,
  };
}

const DELIVERY_ONLY_TONE_KEYS = new Set<TtsEmotionToneKey>([
  'calm',
  'restrained',
  'whispering',
  'shouting',
  'hesitant',
]);

function mapToneKeyToSpeakerEmotion(
  toneKey: TtsEmotionToneKey,
  secondaryToneKey?: TtsEmotionToneKey | null
): TtsSpeakerEmotion {
  if (!DELIVERY_ONLY_TONE_KEYS.has(toneKey)) {
    return toneKey as TtsSpeakerEmotion;
  }
  if (secondaryToneKey && !DELIVERY_ONLY_TONE_KEYS.has(secondaryToneKey)) {
    return secondaryToneKey as TtsSpeakerEmotion;
  }
  if (toneKey === 'hesitant') return 'nervous';
  return 'neutral';
}

function formatVoiceDirectionSummary(
  emotion: TtsSpeakerEmotion | 'custom' | 'disabled',
  delivery: TtsVocalDelivery | null,
  toneKey: TtsEmotionToneKey | 'custom' | 'disabled'
): string | null {
  if (toneKey === 'disabled') return null;
  if (toneKey === 'custom') return 'custom';
  if (emotion === 'neutral') {
    if (delivery && delivery !== 'natural') {
      return delivery;
    }
    return null;
  }
  if (delivery && delivery !== 'natural' && delivery !== (emotion as string)) {
    return `${emotion} (${delivery})`;
  }
  return emotion;
}

function getToneInstructionForKey(
  toneKey: TtsEmotionToneKey,
  tendencies: CharacterPersonalityTendencies,
  modifiers: {
    whispering: boolean;
    shouting: boolean;
    extraModifierText?: string | null;
    explicitDelivery?: TtsVocalDelivery | null;
    deliveryModifiers?: TtsVocalDelivery[];
    hasHeatedAngerCue?: boolean;
  },
  rawCombined: string,
  secondaryToneKey?: TtsEmotionToneKey | null
): string | null {
  const delivery = modifiers.explicitDelivery || null;
  const deliveryMods = modifiers.deliveryModifiers || [];

  if (toneKey === 'neutral' && !modifiers.extraModifierText && (!delivery || delivery === 'natural')) {
    return null;
  }

  if (toneKey === 'whispering') {
    if (secondaryToneKey && secondaryToneKey !== 'neutral' && secondaryToneKey !== 'whispering') {
      return `whispering, ${secondaryToneKey}`;
    }
    return 'whispering';
  }
  if (toneKey === 'shouting') {
    if (secondaryToneKey && secondaryToneKey !== 'neutral' && secondaryToneKey !== 'shouting') {
      return `${secondaryToneKey}, shouting`;
    }
    return 'shouting, intense';
  }

  // Strictly independent Emotion + Delivery compositions (Emotion NEVER forces delivery!)
  const emotion = mapToneKeyToSpeakerEmotion(toneKey, secondaryToneKey);

  if (
    (toneKey === 'restrained' && secondaryToneKey === 'angry') ||
    (toneKey === 'angry' && secondaryToneKey === 'restrained')
  ) {
    let base = 'restrained anger, low, tense';
    if (delivery === 'calm') {
      base = 'angry, calm, restrained';
    } else if (delivery === 'quiet') {
      base = 'angry, quiet, restrained';
    } else if (delivery === 'polite') {
      base = 'angry, polite, restrained';
    }
    if (modifiers.whispering) return 'whispering, restrained anger';
    return base;
  }

  if (emotion === 'angry' && delivery && ['calm', 'quiet', 'controlled', 'measured', 'polite', 'soft', 'composed', 'restrained'].includes(delivery)) {
    const extra = delivery === 'calm' || delivery === 'quiet' || delivery === 'polite' ? 'restrained' : 'low';
    const composed = `angry, ${delivery}, ${extra}`;
    return modifiers.whispering ? `whispering, ${composed}` : composed;
  }

  if (emotion === 'sad' && delivery === 'cheerful') {
    return 'sad, cheerful, upbeat';
  }

  if (emotion === 'afraid' && (delivery === 'composed' || delivery === 'calm' || delivery === 'controlled')) {
    return `afraid, ${delivery}, steady`;
  }

  if (emotion === 'happy' && (delivery === 'quiet' || delivery === 'soft' || delivery === 'gentle')) {
    return `happy, ${delivery}, gentle`;
  }

  if (emotion === 'serious') {
    if (delivery === 'conversational') {
      return 'serious, conversational, measured';
    }
    if (delivery === 'calm' || delivery === 'controlled' || delivery === 'measured') {
      const parts: string[] = ['serious'];
      for (const m of deliveryMods) {
        if (['calm', 'controlled', 'measured', 'quiet', 'firm', 'conversational'].includes(m) && !parts.includes(m)) {
          parts.push(m);
        }
        if (parts.length >= 3) break;
      }
      if (parts.length === 1) parts.push(delivery);
      if (parts.length === 2 && delivery === 'calm') parts.push('controlled');
      const composed = parts.join(', ');
      if (modifiers.whispering) return `whispering, ${composed}`;
      return composed;
    }
    if (delivery === 'firm' || delivery === 'assertive') {
      return `serious, ${delivery}`;
    }
    if (delivery === 'soft' || delivery === 'quiet' || delivery === 'gentle') {
      return `serious, ${delivery}`;
    }
    const baseSerious = 'serious, calm, controlled';
    return modifiers.whispering ? 'whispering, serious' : baseSerious;
  }

  if (emotion === 'concerned') {
    if (delivery === 'conversational') return 'concerned, conversational';
    if (delivery === 'calm' || delivery === 'controlled' || delivery === 'measured') {
      const second = delivery === 'measured' ? 'calm, measured' : `${delivery}, measured`;
      return modifiers.whispering ? `whispering, concerned` : `concerned, ${second}`;
    }
    if (delivery === 'soft' || delivery === 'gentle' || delivery === 'quiet') {
      return `concerned, ${delivery}`;
    }
    return modifiers.whispering ? 'whispering, concerned' : 'concerned, calm, measured';
  }

  if (emotion === 'frustrated' && delivery && ['polite', 'calm', 'controlled', 'measured', 'quiet', 'restrained', 'conversational'].includes(delivery)) {
    const tail = delivery === 'polite' || delivery === 'calm' ? ', restrained' : '';
    return `frustrated, ${delivery}${tail}`;
  }

  if (emotion === 'excited' && modifiers.shouting) {
    return 'excited, shouting';
  }

  let base = PRESET_TO_INSTRUCTION.get(toneKey) || toneKey;

  // Special mixed-emotion phrasing (subtle & human, never melodramatic)
  if (toneKey === 'relieved' && secondaryToneKey === 'embarrassed') {
    base = 'quietly relieved, slightly embarrassed';
  } else if (toneKey === 'relieved' && secondaryToneKey === 'vulnerable') {
    base = 'quietly relieved, slightly emotional, sincere';
  } else if (toneKey === 'relieved' && secondaryToneKey === 'sincere') {
    base = tendencies.emotionallyReserved
      ? 'quietly relieved, sincere, restrained'
      : 'quietly relieved, warm, sincere';
  } else if (toneKey === 'affectionate' && secondaryToneKey === 'hesitant') {
    base = 'quietly affectionate, hesitant';
  } else if (toneKey === 'tender' && secondaryToneKey === 'worried') {
    base = 'soft, tender, worried';
  } else if (toneKey === 'angry' && modifiers.shouting) {
    base = 'angry, shouting';
  } else if (toneKey === 'angry' && modifiers.hasHeatedAngerCue === false && !delivery) {
    base = 'angry, controlled';
  } else if (toneKey === 'surprised' && modifiers.shouting) {
    base = 'shocked, shouting';
  } else {
    // Character-identity-consistent delivery tailoring
    if (toneKey === 'amused' && tendencies.dryRestrained) {
      base = 'dryly amused, restrained';
    } else if (toneKey === 'affectionate' && tendencies.emotionallyReserved) {
      base = 'quietly affectionate, understated';
    } else if (toneKey === 'tender' && tendencies.emotionallyReserved) {
      base = 'quietly gentle, understated';
    } else if (toneKey === 'relieved' && tendencies.emotionallyReserved) {
      base = 'quietly relieved, restrained';
    } else if (toneKey === 'relieved' && tendencies.warmSupportive) {
      base = 'warmly relieved, sincere';
    } else if (toneKey === 'vulnerable' && tendencies.emotionallyReserved) {
      base = 'quietly vulnerable, guarded';
    } else if (toneKey === 'happy' && tendencies.emotionallyReserved) {
      base = 'genuinely pleased, understated';
    } else if (toneKey === 'excited' && tendencies.emotionallyReserved) {
      base = 'quietly excited, pleased';
    } else if (toneKey === 'sad' && /\b(sob|tears?|crying|voice\s+breaks?|choke)\b/i.test(rawCombined)) {
      base = 'sad, choked up, quiet';
    } else if (toneKey === 'calm' && tendencies.dreamyGentle) {
      base = 'gentle, dreamy';
    } else if (toneKey === 'affectionate' && tendencies.dreamyGentle) {
      base = 'soft, dreamy warmth';
    } else if (
      delivery &&
      delivery !== 'natural' &&
      delivery !== 'whispering' &&
      delivery !== 'shouting' &&
      !base.toLowerCase().includes(delivery)
    ) {
      // Combine detected emotion cleanly with explicit independent delivery
      base = `${emotion !== 'neutral' ? emotion : base.split(',')[0].trim()}, ${delivery}`;
    } else if (secondaryToneKey && secondaryToneKey !== toneKey && secondaryToneKey !== 'neutral') {
      const secLead = (PRESET_TO_INSTRUCTION.get(secondaryToneKey) || secondaryToneKey)
        .split(',')[0]
        .trim();
      if (secLead && !base.toLowerCase().includes(secLead.toLowerCase())) {
        base = `${base.split(',')[0].trim()}, ${secLead}`;
      }
    }
  }

  if (modifiers.extraModifierText) {
    const extraClean = modifiers.extraModifierText.trim();
    if (extraClean && !base.toLowerCase().includes(extraClean.toLowerCase())) {
      base =
        toneKey === 'neutral'
          ? extraClean
          : `${base.split(',')[0].trim()}, ${extraClean}`;
    }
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

const MENTIONED_THIRD_PARTY_EMOTION_RE =
  /\b(?:he|she|they|him|her|them|someone|everybody|everyone|people|draco|harry|hermione|ron|pansy|blaise|lucius|snape|father|mother)\s+(?:is|was|looks?|looked|seems?|seemed|sounds?|sounded|gets?|got|will\s+be|would\s+be|'ll\s+be|'s|'re)\s+(?:so\s+|very\s+|really\s+|too\s+|quite\s+|a\s+bit\s+)?(serious|angry|furious|mad|sad|upset|afraid|scared|nervous|anxious|worried|confident|happy|excited|frustrated|irritated|disappointed)\b|\bdon'?t\s+(?:be|get|sound|look)\s+(?:so\s+)?(serious|angry|mad|sad|upset|afraid|scared|nervous|worried)\b/i;

function inferIndependentIntentionAndIntensity(
  cleanSpoken: string,
  emotion: TtsSpeakerEmotion,
  delivery: TtsVocalDelivery | null
): { intention: TtsSpeakerIntention; intensity: TtsDeliveryIntensity } {
  let intention: TtsSpeakerIntention = 'conversational';
  if (/\b(?:i'?m\s+sorry|forgive\s+me|my\s+fault|i\s+apologize)\b/i.test(cleanSpoken)) {
    intention = 'apologizing';
  } else if (/\b(?:be\s+careful|watch\s+out|don'?t\s+let|if\s+he\s+finds\s+out|warning)\b/i.test(cleanSpoken)) {
    intention = 'warning';
  } else if (/\b(?:it'?s\s+okay|you'?re\s+safe|don'?t\s+worry|i'?ve\s+got\s+you|everything\s+will\s+be)\b/i.test(cleanSpoken)) {
    intention = 'reassuring';
  } else if (delivery === 'whispering' || /\b(?:between\s+us|don'?t\s+tell|secret|listen\s+closely)\b/i.test(cleanSpoken)) {
    intention = 'confiding';
  } else if (emotion === 'playful' || emotion === 'sarcastic') {
    intention = 'teasing';
  } else if (/\?\s*$/.test(cleanSpoken.trim())) {
    intention = 'questioning';
  } else if (emotion === 'angry' || delivery === 'shouting' || delivery === 'sharp') {
    intention = 'confronting';
  } else if (emotion === 'sad' || emotion === 'vulnerable' || emotion === 'exhausted') {
    intention = 'reflecting';
  } else if (cleanSpoken.length > 45) {
    intention = 'informing';
  }

  let intensity: TtsDeliveryIntensity = 'low';
  if (delivery === 'shouting' || (emotion === 'angry' && /!/.test(cleanSpoken))) {
    intensity = 'high';
  } else if (
    emotion !== 'neutral' &&
    delivery !== 'quiet' &&
    delivery !== 'soft' &&
    delivery !== 'calm' &&
    delivery !== 'conversational' &&
    delivery !== 'natural' &&
    delivery !== null
  ) {
    intensity = 'medium';
  }

  return { intention, intensity };
}

/**
 * Context-aware emotional tone & independent vocal delivery resolver for a dialogue line or clause.
 * Strictly separates four independent dimensions:
 *   A. Emotion (what the speaker feels)
 *   B. Intention (what the speaker is trying to do conversationally)
 *   C. Vocal delivery (how the speaker speaks) & Intensity
 *   D. Vocal events ([pause], [sigh], [laugh], [gasp], [breath], etc.)
 *
 * In Natural Performance Mode (`performanceMode: 'natural'`), analysis metadata is preserved
 * for diagnostics, while `instructionTag` is kept `null` so clean spoken dialogue is sent to S3 Pro
 * without forced or theatrical tags.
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
    aiVocalDelivery,
    recentHistory = [],
    previousTtsTone,
    relationshipHints = [],
    model,
    performanceMode,
    autoToneEnabled = true,
    manualToneOverride,
  } = input;

  const isNaturalPerformanceMode = performanceMode === 'natural';
  const isS3ProMinimalDirection =
    model === S3_PRO_FISH_AUDIO_MODEL && performanceMode === 'minimal_direction';

  const cleanSpoken = stripStageDirectionsForTts(dialogueText);
  const inlineCues = extractInlineStageCues(dialogueText);
  const parsedCueTokens = parseInlineVocalCues(dialogueText || '');
  const extractedVocalEvents = parsedCueTokens
    .filter((t): t is Extract<ParsedVocalCueToken, { type: 'cue' }> => t.type === 'cue' && Boolean(t.spec))
    .map((t) => t.spec!.canonicalId);

  // 1. Respect manual tone override or disabled automatic mode first
  const manualNorm = manualToneOverride?.trim();
  if (manualNorm && manualNorm.toLowerCase() !== 'auto') {
    const lower = manualNorm.toLowerCase();
    if (lower === 'neutral' || lower === 'natural') {
      return {
        toneKey: 'neutral',
        emotion: 'neutral',
        delivery: 'natural',
        deliveryModifiers: [],
        vocalEvents: extractedVocalEvents,
        voiceDirectionSummary: null,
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
        emotion: 'disabled',
        delivery: null,
        deliveryModifiers: [],
        vocalEvents: extractedVocalEvents,
        voiceDirectionSummary: null,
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
    const resolvedKey = presetInstr ? (lower as TtsEmotionToneKey) : 'custom';
    const resolvedEmotion: TtsSpeakerEmotion | 'custom' =
      resolvedKey === 'custom' ? 'custom' : mapToneKeyToSpeakerEmotion(resolvedKey);
    const resolvedDelivery: TtsVocalDelivery | null =
      resolvedKey !== 'custom' && DELIVERY_ONLY_TONE_KEYS.has(resolvedKey)
        ? (resolvedKey as TtsVocalDelivery)
        : null;
    return {
      toneKey: resolvedKey,
      emotion: resolvedEmotion,
      delivery: resolvedDelivery,
      deliveryModifiers: resolvedDelivery ? [resolvedDelivery] : [],
      vocalEvents: extractedVocalEvents,
      voiceDirectionSummary: formatVoiceDirectionSummary(resolvedEmotion, resolvedDelivery, resolvedKey),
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
      emotion: 'disabled',
      delivery: null,
      deliveryModifiers: [],
      vocalEvents: extractedVocalEvents,
      voiceDirectionSummary: null,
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
      emotion: 'neutral',
      delivery: 'natural',
      deliveryModifiers: [],
      vocalEvents: extractedVocalEvents,
      voiceDirectionSummary: null,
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

  const narrationDeliverySnippet =
    !scopedNarration && narrationText && (WHISPER_RE.test(narrationText) || SHOUT_RE.test(narrationText))
      ? narrationText
      : scopedNarration;

  const combinedAction = [inlineCues, narrationDeliverySnippet].filter(Boolean).join(' ').trim();
  const combinedAll = [cleanSpoken, combinedAction].filter(Boolean).join(' ').trim();

  // Extract ONLY speaker-owned clauses from dialogue so discussing someone else's anger
  // ("he'll be angry", "she was furious", "there was a violent fight") never corrupts speaker emotion!
  const { speakerOwnText, hasThirdPartyOrDiscussedEmotion } =
    extractSpeakerOwnDialogueClauses(cleanSpoken);
  const speakerAttributedAll = [speakerOwnText, combinedAction].filter(Boolean).join(' ').trim();

  const tendencies = getCharacterPersonalityTendencies(character, speaker, relationshipHints);

  // 3. Dimension B: Detect Vocal Delivery INDEPENDENTLY of Emotion
  const deliveryAnalysis = detectIndependentVocalDelivery({
    aiVocalDelivery,
    combinedAction,
    cleanSpoken,
    inlineCues,
    aiEmotion,
  });
  const isWhispering = deliveryAnalysis.isWhispering;
  const isShouting = deliveryAnalysis.isShouting;
  let chosenDelivery: TtsVocalDelivery | null = deliveryAnalysis.primary;
  let deliveryModifiers: TtsVocalDelivery[] = [...deliveryAnalysis.modifiers];

  // 4. Reuse NovelCraft emotional beat analyzer (speaker-attributed; protects calm lines & questions)
  const beatAnalysis = analyzeCharacterBeatEmotion({
    dialogueText: cleanSpoken,
    characterActionText: combinedAction,
  });

  // 5. Inspect surrounding recent history & scene situation for conversational meaning
  const recentWindow = recentHistory.slice(-4);
  const recentText = recentWindow
    .map((h) => [h.narration, h.dialogue].filter(Boolean).join(' '))
    .join(' ');
  const fullContextText = [recentText, narrationText || '', combinedAction].filter(Boolean).join(' ');

  const hasSincereCue =
    SINCERE_PRAISE_CUE_RE.test(combinedAction) || SINCERE_PRAISE_CUE_RE.test(speakerOwnText);
  const hasExplicitSarcasmCue =
    EXPLICIT_SARCASTIC_RE.test(combinedAction) ||
    EXPLICIT_SARCASTIC_RE.test(speakerOwnText) ||
    /\b(sarcas|ironic|deadpan|dryly|mocking)\b/i.test(aiEmotion || '') ||
    /\b(sarcas|ironic|deadpan|dryly|mocking)\b/i.test(aiExpression || '');

  const isPraiseLine = PRAISE_PHRASE_RE.test(cleanSpoken);
  const looksLikeIronicPraise = IRONIC_PRAISE_MARKER_RE.test(cleanSpoken);
  const startsWithDryOh = /^oh[,!\s]/i.test(cleanSpoken);
  const hasBlunderOrHostileContext =
    NEGATIVE_FAILURE_HISTORY_RE.test(recentText) ||
    /\b(smirk|scoff|glare|coldly|rival|snap|argue)\b/i.test(recentText);

  const hasSpeakerActionAnger = SPEAKER_ACTION_ANGER_RE.test(combinedAction);
  const hasSpeakerOwnSpokenAnger =
    !NEGATED_SPEAKER_ANGER_RE.test(cleanSpoken) && SPOKEN_SPEAKER_ANGER_RE.test(speakerOwnText);
  const hasGenuineSpeakerAngerCue =
    beatAnalysis.hasAngerCue || hasSpeakerActionAnger || hasSpeakerOwnSpokenAnger;
  const hasHeatedAngerCue =
    hasSpeakerOwnSpokenAnger ||
    /\b(angrily|furious(?:ly)?|snarl|slams?\s+(?:his|her|their)\s+(?:palm|hand|fist)|snaps?\s+(?:angrily|sharply|back)|steps?\s+forward\s+angrily|glares?\s+furiously)\b/i.test(
      combinedAction
    ) ||
    (/!/.test(cleanSpoken) && hasGenuineSpeakerAngerCue);

  let chosenTone: TtsEmotionToneKey | null = null;
  let secondaryTone: TtsEmotionToneKey | null = null;
  let reason = '';
  let source: TtsToneResolution['source'] = 'auto_context';

  // Priority A: Explicit sarcasm vs. sincere praise disambiguation
  if (hasExplicitSarcasmCue && !hasSincereCue) {
    chosenTone = 'sarcastic';
    if (!chosenDelivery) {
      chosenDelivery = 'dry';
      deliveryModifiers = ['dry'];
    }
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
    if (!chosenDelivery) {
      chosenDelivery = 'dry';
      deliveryModifiers = ['dry'];
    }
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

  // Priority A2: Context-dependent ambiguous phrases ("Are you serious?", "I'm fine.", "I missed you.")
  if (!chosenTone && AMBIGUOUS_ARE_YOU_SERIOUS_RE.test(cleanSpoken)) {
    if (/\b(nervous\s+laugh|awkward\s+laugh|stammer\w*|fidget\w*)\b/i.test(combinedAction)) {
      chosenTone = 'nervous';
      secondaryTone = 'surprised';
      reason = 'Disambiguated "Are you serious?" as nervous surprise from inline cue.';
    } else if (/\b(laugh\w*|chuckl\w*|grin\w*|smirk\w*|teas\w*|jok\w*|playful\w*|amused)\b/i.test(fullContextText)) {
      chosenTone = 'amused';
      reason = 'Disambiguated "Are you serious?" as amused from playful conversational context.';
    } else if (
      /\b(annoy\w*|irritat\w*|sigh\w*|glar(?:es?|ed|ing)|scowl\w*|jaw\s+tighten\w*|mess(?:ed)?\s+up|broke\w*|shatter\w*|dropp(?:ed|ing)|spill(?:ed|ing)|ruin\w*|stupid|ridiculous|argu\w*|snapp?\w*)\b/i.test(
        fullContextText
      )
    ) {
      chosenTone = 'irritated';
      reason = 'Disambiguated "Are you serious?" as annoyed/irritated from preceding conflict.';
    } else if (/\b(skeptic\w*|doubt\w*|eyebrow\w*|bluff\w*|lying|impossible|hard\s+to\s+believe)\b/i.test(fullContextText)) {
      chosenTone = 'skeptical';
      reason = 'Disambiguated "Are you serious?" as disbelieving/skeptical from context.';
    } else {
      chosenTone = 'surprised';
      reason = 'Disambiguated "Are you serious?" as surprised reaction.';
    }
  } else if (!chosenTone && AMBIGUOUS_IM_FINE_RE.test(cleanSpoken)) {
    if (
      /\b(exhaust\w*|tired\w*|dark\s+circles|pale|wound\w*|bleed\w*|slump\w*|rubs?\s+(?:his|her|their)\s+(?:eyes|temples|forehead)|barely\s+awake|skipped\s+dinner|heavy\s+sigh)\b/i.test(
        fullContextText
      )
    ) {
      chosenTone = 'exhausted';
      secondaryTone = 'restrained';
      reason = 'Disambiguated "I\'m fine." as tired/restrained from physical or emotional fatigue context.';
    } else if (
      /\b(snapp?\w*|clipped|curt\w*|glar(?:es?|ed|ing)|push\w*|leave\s+me\s+alone|stop\s+asking|argu\w*|annoy\w*|defensive\w*|turns?\s+away\s+sharply)\b/i.test(
        fullContextText
      )
    ) {
      chosenTone = 'irritated';
      reason = 'Disambiguated "I\'m fine." as irritated/defensive from tense context.';
    } else if (
      /\b(worr\w*|concern\w*|are\s+you\s+(?:okay|alright|hurt)|smiles?\s+(?:warmly|softly|gently)|steady\s+smile|reassur\w*|squeez\w*)\b/i.test(
        fullContextText
      )
    ) {
      chosenTone = 'reassuring';
      reason = 'Disambiguated "I\'m fine." as gently reassuring in response to concern.';
    } else {
      chosenTone = 'restrained';
      reason = 'Disambiguated "I\'m fine." as quietly guarded/restrained.';
    }
  } else if (!chosenTone && AMBIGUOUS_I_MISSED_YOU_RE.test(cleanSpoken)) {
    if (/\b(teas\w*|grin\w*|smirk\w*|playful\w*|wink\w*|laugh\w*|jok\w*)\b/i.test(combinedAction)) {
      chosenTone = 'playful';
      reason = 'Disambiguated "I missed you." as playful/teasing from action context.';
    } else if (/\b(hesitat\w*|looks?\s+(?:away|down)|quietly|softly|swallow\w*|nervous\w*|shy\w*|voice\s+drops?)\b/i.test(combinedAction)) {
      chosenTone = 'affectionate';
      secondaryTone = 'hesitant';
      reason = 'Disambiguated "I missed you." as quietly affectionate and hesitant.';
    } else if (/\b(tears|sob\w*|choked|hug\w*|embrac\w*|hold(?:s|ing)\s+(?:tight|close)|finally)\b/i.test(fullContextText)) {
      chosenTone = 'tender';
      secondaryTone = 'vulnerable';
      reason = 'Disambiguated "I missed you." as tender and emotional from reunion context.';
    } else {
      chosenTone = 'affectionate';
      reason = 'Disambiguated "I missed you." as warm and affectionate.';
    }
  }

  // Priority A3: Respect explicit independent Emotion + Vocal Delivery pair provided by AI metadata
  // (e.g. angry + calm, sad + cheerful, afraid + composed, happy + quiet, serious + conversational, frustrated + polite)
  if (!chosenTone && aiEmotion && aiVocalDelivery && deliveryAnalysis.primary) {
    const parsedAi = parseRichEmotionMetadata(aiEmotion);
    const aiIsFalseThirdPartyAnger =
      parsedAi.primary === 'angry' &&
      hasThirdPartyOrDiscussedEmotion &&
      !hasGenuineSpeakerAngerCue &&
      !/\b(quiet|calm|restrained|controlled)\b/i.test(aiVocalDelivery);

    if (parsedAi.primary && !aiIsFalseThirdPartyAnger) {
      chosenTone = parsedAi.primary;
      secondaryTone = parsedAi.secondary;
      source = 'auto_metadata';
      reason = `Applied independent emotion ("${aiEmotion}") with vocal delivery ("${aiVocalDelivery}").`;
    }
  }

  // Priority B: Rich contextual emotional cues (strictly speaker-attributed!)
  if (!chosenTone) {
    const hasRestrainedMarker =
      RESTRAINED_RE.test(combinedAction) ||
      RESTRAINED_RE.test(aiEmotion || '') ||
      deliveryModifiers.includes('restrained') ||
      deliveryModifiers.includes('controlled');

    // Speaker anger context MUST come from speaker-attributed action/metadata/own angry speech,
    // NEVER from a third-party description like "he'll be angry"!
    const hasSpeakerRestrainedAngerContext =
      hasGenuineSpeakerAngerCue ||
      (!hasThirdPartyOrDiscussedEmotion &&
        /\b(angry|anger|furious|fury|livid|rage|cold\s+fury|quiet\s+anger)\b/i.test(aiEmotion || ''));

    const hasExcitedCue = EXCITED_RE.test(speakerAttributedAll);

    if (hasRestrainedMarker && hasSpeakerRestrainedAngerContext && !isShouting) {
      chosenTone = 'restrained';
      secondaryTone = 'angry';
      if (!chosenDelivery) {
        chosenDelivery = 'controlled';
        deliveryModifiers = ['controlled', 'restrained'];
      }
      reason = 'Detected angry character speaking with calm/controlled restraint.';
    } else if (hasExcitedCue) {
      chosenTone = 'excited';
      reason = 'Detected excited/enthusiastic emotion (independent of volume/shouting).';
    } else if (RELIEVED_RE.test(speakerAttributedAll)) {
      chosenTone = 'relieved';
      if (/\b(embarrass|fluster|blush|looks?\s+away)\b/i.test(speakerAttributedAll)) {
        secondaryTone = 'embarrassed';
      } else if (
        VULNERABLE_RE.test(speakerAttributedAll) ||
        /\b(actually\s+mine|first\s+time|emotional|quietly)\b/i.test(speakerAttributedAll)
      ) {
        secondaryTone = 'vulnerable';
      } else {
        secondaryTone = 'sincere';
      }
      reason = 'Detected genuine relief and personal emotional weight from dialogue/context.';
    } else if (SINCERE_APOLOGY_RE.test(cleanSpoken) && !hasExplicitSarcasmCue) {
      chosenTone = /\b(voice\s+(?:breaks?|trembl)|tears|looks?\s+down|swallows)\b/i.test(combinedAction)
        ? 'vulnerable'
        : 'sincere';
      if (/\b(guilt|regret|sorry|hurt|messed\s+up)\b/i.test(fullContextText) && chosenTone === 'sincere') {
        secondaryTone = 'vulnerable';
      }
      reason = 'Detected sincere, remorseful apology.';
    } else if (hasGenuineSpeakerAngerCue) {
      chosenTone = 'angry';
      reason = 'Detected speaker-attributed anger cue.';
    } else if (FRUSTRATED_SPEAKER_RE.test(speakerAttributedAll) || beatAnalysis.detectedEmotion === 'frustrated') {
      chosenTone = 'frustrated';
      reason = 'Detected speaker frustration cue.';
    } else if (IRRITATED_RE.test(speakerAttributedAll)) {
      chosenTone = 'irritated';
      reason = 'Detected irritated tone from dialogue/action.';
    } else if (
      EXHAUSTED_RE.test(speakerAttributedAll) &&
      !(
        /\byou\s+(?:look|seem|sound)\s+(?:so\s+|really\s+)?(?:exhausted|tired|drained|worn\s+out|pale)\b/i.test(
          cleanSpoken
        ) && !EXHAUSTED_RE.test(combinedAction)
      )
    ) {
      chosenTone = 'exhausted';
      reason = 'Detected physical or emotional exhaustion cue.';
    } else if (AFRAID_SPEAKER_RE.test(speakerAttributedAll)) {
      chosenTone = 'afraid';
      reason = 'Detected speaker fear/dread cue.';
    } else if (VULNERABLE_RE.test(speakerAttributedAll)) {
      chosenTone = 'vulnerable';
      if (/\b(hesitat|pause|swallow)\b/i.test(combinedAction)) {
        secondaryTone = 'hesitant';
      }
      reason = 'Detected vulnerable, personal emotional meaning.';
    } else if (DISAPPOINTED_RE.test(speakerAttributedAll)) {
      chosenTone = 'disappointed';
      reason = 'Detected disappointment cue.';
    } else if (beatAnalysis.hasSadnessCue) {
      chosenTone = 'sad';
      reason = 'Detected sadness cue.';
    } else if (SHY_RE.test(speakerAttributedAll)) {
      chosenTone = 'shy';
      reason = 'Detected shy/bashful cue.';
    } else if (beatAnalysis.detectedEmotion === 'embarrassed') {
      chosenTone = 'embarrassed';
      reason = 'Detected embarrassment cue.';
    } else if (ANXIOUS_RE.test(speakerAttributedAll)) {
      chosenTone = 'anxious';
      reason = 'Detected anxious/uneasy cue.';
    } else if (beatAnalysis.detectedEmotion === 'nervous') {
      chosenTone =
        WORRIED_SPECIFIC_RE.test(speakerAttributedAll) && !/\b(stammer|stutter|fidget|nervous)\b/i.test(speakerAttributedAll)
          ? 'worried'
          : 'nervous';
      reason = `Detected ${chosenTone} cue.`;
    } else if (CONCERNED_SPECIFIC_RE.test(speakerAttributedAll)) {
      chosenTone = 'concerned';
      if (!chosenDelivery) {
        chosenDelivery = 'calm';
        deliveryModifiers = ['calm', 'measured'];
      }
      reason = 'Detected speaker concern cue.';
    } else if (WORRIED_SPECIFIC_RE.test(speakerAttributedAll)) {
      chosenTone = 'worried';
      if (TENDER_RE.test(combinedAction) || /\b(exhausted|pale|hurt)\b/i.test(cleanSpoken)) {
        secondaryTone = 'tender';
      }
      reason = 'Detected worry/concern cue.';
    } else if (SYMPATHETIC_RE.test(speakerAttributedAll)) {
      chosenTone = 'sympathetic';
      reason = 'Detected sympathetic emotion cue.';
    } else if (beatAnalysis.hasSurpriseCue) {
      chosenTone = 'surprised';
      reason = 'Detected surprise cue.';
    } else if (REASSURING_RE.test(speakerAttributedAll)) {
      chosenTone = 'reassuring';
      reason = 'Detected reassuring cue.';
    } else if (TENDER_RE.test(combinedAction)) {
      chosenTone = 'tender';
      reason = 'Detected tender/gentle physical or vocal cue.';
    } else if (beatAnalysis.detectedEmotion === 'affectionate') {
      chosenTone = 'affectionate';
      reason = 'Detected affectionate/warm cue.';
    } else if (PLAYFUL_RE.test(speakerAttributedAll)) {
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
      chosenTone = /\b(warm|delighted|joy|glad|cheerful)\b/i.test(speakerAttributedAll)
        ? 'sincere'
        : 'amused';
      reason = 'Detected upbeat warm/amused emotion.';
    } else if (SERIOUS_CONFIDENTIAL_RE.test(combinedAll)) {
      chosenTone = /\b(concerned)\b/i.test(aiEmotion || '') ? 'concerned' : 'serious';
      if (!chosenDelivery) {
        chosenDelivery = 'calm';
        deliveryModifiers = ['calm', 'controlled', 'measured'];
      }
      reason =
        'Detected serious, candid, controlled explanation of a sensitive situation (not anger).';
    } else if (hasRestrainedMarker) {
      chosenTone = 'restrained';
      reason = 'Detected emotionally restrained delivery cue.';
    } else if (HESITANT_RE.test(speakerAttributedAll)) {
      chosenTone = 'hesitant';
      reason = 'Detected hesitant/tentative delivery cue.';
    } else if (SKEPTICAL_RE.test(speakerAttributedAll)) {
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
      chosenTone = 'skeptical';
      reason = 'Detected genuine uncertainty/confusion cue.';
    }
  }

  // Priority C: Reuse rich structured emotion/expression metadata from NovelCraft AI
  // Validated against contradictions AND third-party emotion misattribution!
  if (!chosenTone && (aiEmotion || aiExpression)) {
    const rawMeta = (aiEmotion || aiExpression || '').trim();
    const contra = isExpressionContradictoryToBeat(rawMeta, beatAnalysis);
    const parsedMeta = parseRichEmotionMetadata(rawMeta);
    const isThirdPartyAngerFalsePositive =
      parsedMeta.primary === 'angry' &&
      hasThirdPartyOrDiscussedEmotion &&
      !hasGenuineSpeakerAngerCue;

    if (!contra.contradictory && !isThirdPartyAngerFalsePositive && parsedMeta.primary) {
      if (parsedMeta.primary === 'curious' && beatAnalysis.isCalmQuestion) {
        // Protect plain logistical questions from false curiosity tagging
      } else if (parsedMeta.primary === 'confident' && beatAnalysis.isCalmOrExplanatory) {
        // Protect plain calm explanations
      } else {
        chosenTone = parsedMeta.primary;
        secondaryTone = parsedMeta.secondary;
        source = 'auto_metadata';
        reason = `Reused non-contradictory story metadata ("${rawMeta}").`;
      }
    }
  }

  // Priority D: Pure vocal delivery (whispering / shouting / explicit non-natural delivery)
  if (!chosenTone && isWhispering) {
    chosenTone = 'whispering';
    chosenDelivery = 'whispering';
    reason = 'Detected whispered delivery.';
  } else if (!chosenTone && isShouting) {
    chosenTone = 'shouting';
    chosenDelivery = 'shouting';
    reason = 'Detected raised/shouting delivery.';
  }

  // Priority E: Subtle dreamy/gentle personality tint ONLY when dreamy speaker delivers serene observations
  if (
    !chosenTone &&
    tendencies.dreamyGentle &&
    /\b(wrackspurts|nargles|stars?|moon|quietly|gently|softly|curious|interesting|dreamy)\b/i.test(
      combinedAll
    )
  ) {
    chosenTone = 'calm';
    chosenDelivery = 'gentle';
    reason = 'Applied gentle, serene delivery matching speaker character and line.';
  }

  // Priority F: Consecutive beat continuity for the same speaker ONLY when emotion hasn't shifted
  // (never carry a stale angry/shouting tone onto a calm/explanatory or third-party-discussion line!)
  const hasExplicitCalmReset =
    NEUTRAL_RESET_RE.test(combinedAll) ||
    /\b(calms?\s+down|relaxes?|settles?\s+back|smiles?\s+warmly|matter[- ]of[- ]factly|calmly|evenly|plainly|being\s+plain)\b/i.test(
      combinedAll
    ) ||
    /\b(calm|neutral|serious|concerned)\b/i.test(aiEmotion || '') ||
    (hasThirdPartyOrDiscussedEmotion &&
      previousTtsTone?.toneKey === 'angry' &&
      !hasGenuineSpeakerAngerCue);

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
    const prevDelivery = previousTtsTone.delivery || chosenDelivery;
    const prevInstr =
      getToneInstructionForKey(
        prevKey,
        tendencies,
        {
          whispering: isWhispering,
          shouting: isShouting,
          explicitDelivery: prevDelivery,
          deliveryModifiers,
          hasHeatedAngerCue: prevKey === 'angry',
        },
        combinedAll
      ) ||
      previousTtsTone.instructionTag?.replace(/^\[|\]$/g, '') ||
      null;

    if (prevInstr) {
      const prevEmotion =
        (previousTtsTone.emotion as TtsSpeakerEmotion | undefined) ||
        mapToneKeyToSpeakerEmotion(prevKey);
      return {
        toneKey: prevKey,
        emotion: prevEmotion,
        delivery: prevDelivery,
        deliveryModifiers,
        vocalEvents: extractedVocalEvents,
        voiceDirectionSummary: formatVoiceDirectionSummary(prevEmotion, prevDelivery, prevKey),
        instructionText: prevInstr,
        instructionTag: formatFishAudioInstructionTag(prevInstr, model),
        source: 'preserved_consecutive',
        reason: `Preserved consistent ${prevKey} delivery across consecutive sentences from ${speaker}.`,
        modelSyntax: 'square_bracket_natural_language',
      };
    }
  }

  // Priority G: Neutral restraint — ordinary matter-of-fact dialogue stays untagged!
  if (!chosenTone) {
    const { intention, intensity } = inferIndependentIntentionAndIntensity(
      cleanSpoken,
      'neutral',
      chosenDelivery || 'natural'
    );
    return {
      toneKey: 'neutral',
      emotion: 'neutral',
      intention,
      delivery: chosenDelivery || 'natural',
      deliveryModifiers,
      intensity,
      ...(performanceMode ? { performanceMode } : {}),
      vocalEvents: extractedVocalEvents,
      voiceDirectionSummary: null,
      instructionText: null,
      instructionTag: null,
      source: 'neutral_natural',
      reason: isNaturalPerformanceMode
        ? 'Natural Performance Mode: clean conversational dialogue without automatic emotion tags.'
        : 'Neutral dialogue uses natural voice delivery without unnecessary tags.',
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  const resolvedEmotion = mapToneKeyToSpeakerEmotion(chosenTone, secondaryTone);
  if (!chosenDelivery && DELIVERY_ONLY_TONE_KEYS.has(chosenTone)) {
    chosenDelivery = chosenTone as TtsVocalDelivery;
  }

  const { intention: resolvedIntention, intensity: resolvedIntensity } =
    inferIndependentIntentionAndIntensity(
      cleanSpoken,
      resolvedEmotion,
      chosenDelivery || 'natural'
    );

  // Guard against inferring speaker emotion solely from an emotion mentioned about someone else
  // (e.g. "He looked so serious", "She was sad", "Don't be angry") when no speaker action/delivery cue confirms it!
  const mentionedOnlyMatch = MENTIONED_THIRD_PARTY_EMOTION_RE.exec(cleanSpoken);
  if (
    mentionedOnlyMatch &&
    !combinedAction &&
    !aiVocalDelivery &&
    !hasGenuineSpeakerAngerCue &&
    !isWhispering &&
    !isShouting
  ) {
    const mentionedWord = (mentionedOnlyMatch[1] || mentionedOnlyMatch[2] || '').toLowerCase();
    const mentionedMatchesChosen =
      mentionedWord === resolvedEmotion ||
      (mentionedWord === 'mad' && resolvedEmotion === 'angry') ||
      (mentionedWord === 'furious' && resolvedEmotion === 'angry') ||
      (mentionedWord === 'scared' && resolvedEmotion === 'afraid') ||
      (mentionedWord === 'upset' && (resolvedEmotion === 'sad' || resolvedEmotion === 'angry'));
    if (mentionedMatchesChosen) {
      return {
        toneKey: 'neutral',
        emotion: 'neutral',
        intention: resolvedIntention,
        delivery: 'natural',
        deliveryModifiers: [],
        intensity: 'low',
        ...(performanceMode ? { performanceMode } : {}),
        vocalEvents: extractedVocalEvents,
        voiceDirectionSummary: null,
        instructionText: null,
        instructionTag: null,
        source: 'neutral_natural',
        reason: `Ignored mentioned/third-party emotion ("${mentionedWord}") in dialogue; using natural delivery.`,
        modelSyntax: 'square_bracket_natural_language',
      };
    }
  }

  // Natural Performance Mode (default for S3 Pro, selectable for any character):
  // Preserve independent emotion/intention/delivery/intensity diagnostics,
  // but emit ZERO automatic emotion or delivery tags so spoken dialogue stays clean & natural!
  if (isNaturalPerformanceMode) {
    return {
      toneKey: chosenTone,
      ...(secondaryTone ? { secondaryToneKey: secondaryTone } : {}),
      emotion: resolvedEmotion,
      intention: resolvedIntention,
      delivery: chosenDelivery || 'natural',
      deliveryModifiers,
      intensity: resolvedIntensity,
      performanceMode: 'natural',
      vocalEvents: extractedVocalEvents,
      voiceDirectionSummary: null,
      instructionText: null,
      instructionTag: null,
      source: 'neutral_natural',
      reason:
        'Natural Performance Mode: sending clean dialogue without automatic emotion or delivery tags.',
      modelSyntax: 'square_bracket_natural_language',
    };
  }

  // S3 Pro Minimal Direction Mode: keep directions strictly understated and high-confidence.
  // Never translate bare/low-confidence "serious", "confident", "curious", or "concerned"
  // into forceful bracket tags unless explicit delivery metadata/cues request a distinct vocal style!
  if (isS3ProMinimalDirection) {
    const hasExplicitDeliverySignal = Boolean(
      aiVocalDelivery?.trim() ||
        inlineCues?.trim() ||
        isWhispering ||
        isShouting ||
        hasExplicitSarcasmCue ||
        deliveryAnalysis.primary
    );
    const isOverusedForcefulLabel =
      chosenTone === 'serious' ||
      chosenTone === 'confident' ||
      chosenTone === 'curious' ||
      chosenTone === 'concerned' ||
      chosenTone === 'calm';
    if (isOverusedForcefulLabel && !hasExplicitDeliverySignal) {
      return {
        toneKey: chosenTone,
        ...(secondaryTone ? { secondaryToneKey: secondaryTone } : {}),
        emotion: resolvedEmotion,
        intention: resolvedIntention,
        delivery: chosenDelivery || 'natural',
        deliveryModifiers,
        intensity: 'low',
        performanceMode: 'minimal_direction',
        vocalEvents: extractedVocalEvents,
        voiceDirectionSummary: null,
        instructionText: null,
        instructionTag: null,
        source: 'neutral_natural',
        reason: `Minimal Direction Mode: suppressed unnecessary [${chosenTone}] tag for natural conversational delivery.`,
        modelSyntax: 'square_bracket_natural_language',
      };
    }
  }

  let instructionText = getToneInstructionForKey(
    chosenTone,
    tendencies,
    {
      whispering: isWhispering,
      shouting: isShouting,
      explicitDelivery: chosenDelivery,
      deliveryModifiers,
      hasHeatedAngerCue,
    },
    combinedAll,
    secondaryTone
  );

  // In S3 Pro Minimal Direction mode, avoid sending the forceful literal word "serious" in TTS tags
  // when delivery is calm/conversational/quiet — express the delivery itself instead.
  if (isS3ProMinimalDirection && instructionText && /^serious\b/i.test(instructionText)) {
    const deliveryOnly = instructionText
      .replace(/^serious\s*,?\s*/i, '')
      .trim();
    instructionText = deliveryOnly || 'calm, measured';
  }

  const instructionTag = formatFishAudioInstructionTag(instructionText, model);

  return {
    toneKey: chosenTone,
    ...(secondaryTone ? { secondaryToneKey: secondaryTone } : {}),
    emotion: resolvedEmotion,
    intention: resolvedIntention,
    delivery: chosenDelivery || 'natural',
    deliveryModifiers,
    intensity: resolvedIntensity,
    ...(performanceMode ? { performanceMode } : {}),
    vocalEvents: extractedVocalEvents,
    voiceDirectionSummary: formatVoiceDirectionSummary(
      resolvedEmotion,
      chosenDelivery,
      chosenTone
    ),
    instructionText,
    instructionTag,
    source,
    reason,
    modelSyntax: 'square_bracket_natural_language',
  };
}

// ============================================================================
// Segment-Based Delivery Planning (Pauses, Inline Vocal Cues, Mid-Line Shifts)
// ============================================================================

interface RawSegmentDraft {
  textParts: string[];
  inlineVocalizationTags: string[];
  appliedCueIds: string[];
  strippedUnsupportedCues: string[];
  forcedDeliveryTone?: TtsEmotionToneKey;
  extraModifierText?: string;
}

function createEmptyDraft(): RawSegmentDraft {
  return {
    textParts: [],
    inlineVocalizationTags: [],
    appliedCueIds: [],
    strippedUnsupportedCues: [],
  };
}

function cleanSpokenChunkPreservingInlineTags(rawChunk: string): string {
  if (!rawChunk) return '';
  let cleaned = rawChunk
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\([^)]+\)/g, ' ')
    .replace(/\*[^*\n]+\*/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .trim();

  cleaned = cleanDialogueFragmentQuotes(cleaned);
  return cleaned;
}

/**
 * Checks whether a single non-paused block of 2+ sentences has an unmistakable mid-line
 * emotional polarity shift (e.g. playful/reassuring opening shifting to vulnerable/angry/worried),
 * so multi-sentence paragraphs aren't flattened into one static tone when delivery clearly shifts.
 * Single-tone multi-sentence lines remain 1 unified segment for natural voice continuity.
 */
function splitByMidLineEmotionalShift(
  cleanText: string,
  baseInput: TtsToneAnalysisInput
): Array<{ text: string; resolution: TtsToneResolution }> | null {
  // Never split in Natural Performance Mode or when manual override / auto-tone is off
  const manualNorm = baseInput.manualToneOverride?.trim().toLowerCase();
  if (
    baseInput.performanceMode === 'natural' ||
    baseInput.autoToneEnabled === false ||
    (manualNorm && manualNorm !== 'auto')
  ) {
    return null;
  }

  // Only consider when there are 2+ clear sentences and no inline vocal tags embedded
  if (/\[[^\]]+\]/.test(cleanText)) return null;
  const sentences = cleanText
    .split(/(?<=[.!?…])\s+(?=[A-Z"“'‘])/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length < 2 || sentences.length > 4) return null;

  const perSentence = sentences.map((sentence) =>
    analyzeDialogueEmotionalTone({
      ...baseInput,
      dialogueText: sentence,
      narrationText: '', // test sentence's own emotional shift cleanly
      aiEmotion: null,
      aiExpression: null,
      previousTtsTone: null,
    })
  );

  // Only split if at least two adjacent sentences have DISTINCT, strong non-neutral tones
  // from different emotional families (avoiding splitting compatible angry/frustrated continuations!)
  const toneFamily = (key: string): string => {
    if (['angry', 'frustrated', 'irritated', 'shouting'].includes(key)) return 'anger';
    if (['sad', 'disappointed', 'vulnerable', 'exhausted'].includes(key)) return 'soft_low';
    if (['happy', 'excited', 'amused', 'playful'].includes(key)) return 'upbeat';
    if (['affectionate', 'tender', 'sincere', 'reassuring', 'relieved'].includes(key)) return 'warm';
    if (['nervous', 'anxious', 'hesitant', 'worried', 'shy', 'embarrassed'].includes(key)) return 'uneasy';
    return key;
  };

  let hasDistinctShift = false;
  for (let i = 1; i < perSentence.length; i++) {
    const prev = perSentence[i - 1].toneKey;
    const curr = perSentence[i].toneKey;
    if (
      prev !== 'neutral' &&
      curr !== 'neutral' &&
      prev !== 'disabled' &&
      curr !== 'disabled' &&
      toneFamily(prev) !== toneFamily(curr)
    ) {
      hasDistinctShift = true;
      break;
    }
  }

  if (!hasDistinctShift) return null;

  // Merge adjacent sentences in the same family so we emit the minimum number of segments
  const grouped: Array<{ text: string; resolution: TtsToneResolution }> = [];
  for (let i = 0; i < sentences.length; i++) {
    const res = perSentence[i];
    const prevGroup = grouped[grouped.length - 1];
    if (
      prevGroup &&
      (res.toneKey === 'neutral' ||
        toneFamily(prevGroup.resolution.toneKey) === toneFamily(res.toneKey))
    ) {
      prevGroup.text = `${prevGroup.text} ${sentences[i]}`.trim();
    } else {
      grouped.push({ text: sentences[i], resolution: res });
    }
  }

  return grouped.length >= 2 ? grouped : null;
}

/**
 * Parses a dialogue line into an ordered multi-step TTS delivery plan supporting:
 * - Real deterministic pauses (`[pause]`, `[long pause]`, `[hesitates]`)
 * - Directly supported Fish Audio S2 / Drama-3 inline vocalizations (`[sigh]`, `[laughs]`, `[panting]`, etc.)
 * - Mid-line delivery changes (`[whispers]`, `[shouting]`, `[voice trembling]`, emotional shifts)
 * - Graceful stripping of unsupported bracketed notes (never spoken aloud!)
 * - 100% preservation of original dialogue text for UI, history, and backlog.
 */
export function buildTtsDeliveryPlan(input: TtsToneAnalysisInput): TtsDeliveryPlan {
  const originalDialogue = input.dialogueText || '';
  const cleanSpokenText = stripStageDirectionsForTts(originalDialogue);
  const inlineCuesEnabled = input.inlineVocalCuesEnabled !== false;
  const tokens = parseInlineVocalCues(originalDialogue);

  const unsupportedCuesStripped: string[] = [];
  const rawEvents: Array<
    | { kind: 'speech_draft'; draft: RawSegmentDraft }
    | { kind: 'pause'; durationMs: number; cueLabel: string }
  > = [];

  let currentDraft = createEmptyDraft();
  let hasVocalizations = false;
  let hasPauses = false;

  const flushDraft = () => {
    const joined = currentDraft.textParts.join(' ').replace(/\s+/g, ' ').trim();
    if (joined || currentDraft.inlineVocalizationTags.length > 0) {
      rawEvents.push({ kind: 'speech_draft', draft: currentDraft });
    }
    currentDraft = createEmptyDraft();
  };

  for (const tok of tokens) {
    if (tok.type === 'text') {
      const cleanedChunk = cleanSpokenChunkPreservingInlineTags(tok.raw);
      if (cleanedChunk) {
        currentDraft.textParts.push(cleanedChunk);
      }
      continue;
    }

    // Token is a bracketed `[cue]`
    const spec = tok.spec;
    if (!spec) {
      // Unsupported cue (e.g. [looks at the window]): NEVER send to Fish Audio, NEVER speak aloud!
      unsupportedCuesStripped.push(tok.inner);
      currentDraft.strippedUnsupportedCues.push(tok.inner);
      continue;
    }

    if (!inlineCuesEnabled) {
      // User disabled inline vocal cues: strip gracefully without speaking aloud or pausing
      continue;
    }

    if (spec.kind === 'pause') {
      const hasSpokenBefore = currentDraft.textParts.some((p) => p.trim().length > 0);
      if (hasSpokenBefore) {
        flushDraft();
      }
      hasPauses = true;
      rawEvents.push({
        kind: 'pause',
        durationMs: spec.pauseDurationMs || DEFAULT_PAUSE_DURATION_MS,
        cueLabel: tok.inner,
      });
      continue;
    }

    if (spec.kind === 'vocalization') {
      hasVocalizations = true;
      currentDraft.appliedCueIds.push(spec.canonicalId);
      if (spec.fishAudioTag) {
        currentDraft.textParts.push(spec.fishAudioTag);
        currentDraft.inlineVocalizationTags.push(spec.fishAudioTag);
      }
      if (spec.deliveryTone && !currentDraft.forcedDeliveryTone) {
        currentDraft.forcedDeliveryTone = spec.deliveryTone;
      }
      if (spec.deliveryModifierText && !currentDraft.extraModifierText) {
        currentDraft.extraModifierText = spec.deliveryModifierText;
      }
      continue;
    }

    if (spec.kind === 'delivery_modifier') {
      const hasSpokenBefore = currentDraft.textParts.some((p) => p.trim().length > 0);
      if (hasSpokenBefore && spec.splitsSegmentMidLine) {
        flushDraft();
      }
      if (spec.pauseDurationMs && hasSpokenBefore) {
        hasPauses = true;
        rawEvents.push({
          kind: 'pause',
          durationMs: spec.pauseDurationMs,
          cueLabel: tok.inner,
        });
      }
      currentDraft.appliedCueIds.push(spec.canonicalId);
      if (spec.deliveryTone) {
        currentDraft.forcedDeliveryTone = spec.deliveryTone;
      }
      if (spec.deliveryModifierText) {
        currentDraft.extraModifierText = spec.deliveryModifierText;
      }
    }
  }
  flushDraft();

  // Remove leading/trailing dangling pauses when no speech surrounds them
  while (rawEvents.length > 0 && rawEvents[0].kind === 'pause') {
    rawEvents.shift();
  }
  while (rawEvents.length > 0 && rawEvents[rawEvents.length - 1].kind === 'pause') {
    rawEvents.pop();
  }
  hasPauses = rawEvents.some((e) => e.kind === 'pause');

  const overallResolution = analyzeDialogueEmotionalTone(input);
  const tendencies = getCharacterPersonalityTendencies(
    input.character,
    input.speaker,
    input.relationshipHints
  );

  // Build executable speech & pause steps
  const steps: TtsDeliveryStep[] = [];
  let rollingPrevTone: PreviousTtsToneContext | null = input.previousTtsTone || null;
  const speechDraftCount = rawEvents.filter((e) => e.kind === 'speech_draft').length;
  let seenSpeechDrafts = 0;

  for (const ev of rawEvents) {
    if (ev.kind === 'pause') {
      steps.push({
        kind: 'pause',
        index: steps.length,
        durationMs: ev.durationMs,
        cueLabel: ev.cueLabel,
      });
      continue;
    }

    seenSpeechDrafts++;
    const draft = ev.draft;
    const rawWithInlineTags = draft.textParts.join(' ').replace(/\s+/g, ' ').trim();
    const draftCleanSpoken = stripStageDirectionsForTts(rawWithInlineTags);
    const hasOnlyVocalization = !draftCleanSpoken && draft.inlineVocalizationTags.length > 0;

    if (!draftCleanSpoken && !hasOnlyVocalization) {
      continue;
    }

    // Check for natural mid-line emotional shifts on a single unsplit multi-sentence block
    if (speechDraftCount === 1 && !hasOnlyVocalization) {
      const shiftedGroups = splitByMidLineEmotionalShift(rawWithInlineTags, input);
      if (shiftedGroups && shiftedGroups.length >= 2) {
        for (const group of shiftedGroups) {
          const tag = group.resolution.instructionTag;
          const ttsText = tag ? `${tag} ${group.text}` : group.text;
          steps.push({
            kind: 'speech',
            index: steps.length,
            cleanSpokenText: group.text,
            ttsText,
            resolution: group.resolution,
            appliedCues: [],
            strippedUnsupportedCues: draft.strippedUnsupportedCues,
          });
        }
        continue;
      }
    }

    // Compute per-segment emotional resolution:
    // Keep pause-separated clauses of ONE continuous speech turn coherent with `overallResolution`
    // unless a clause carries an explicit inline delivery shift (e.g. [whispers], [shouting],
    // [hesitates], [voice trembling]) or has an explicit manual override.
    let segResolution: TtsToneResolution;
    const isSingleUnmodifiedSegment =
      speechDraftCount === 1 &&
      !draft.forcedDeliveryTone &&
      !draft.extraModifierText;

    if (isSingleUnmodifiedSegment) {
      segResolution = overallResolution;
    } else {
      const manualNorm = input.manualToneOverride?.trim().toLowerCase();
      const hasExplicitManualOverride = Boolean(manualNorm && manualNorm !== 'auto');

      if (hasExplicitManualOverride) {
        segResolution = overallResolution;
      } else if (
        input.performanceMode !== 'natural' &&
        (draft.forcedDeliveryTone ||
          (draft.extraModifierText && input.autoToneEnabled !== false))
      ) {
        const segmentAnalysis = analyzeDialogueEmotionalTone({
          ...input,
          dialogueText: draftCleanSpoken || rawWithInlineTags,
          narrationText: seenSpeechDrafts === 1 ? input.narrationText : '',
          aiEmotion: seenSpeechDrafts === 1 ? input.aiEmotion : null,
          aiExpression: seenSpeechDrafts === 1 ? input.aiExpression : null,
          aiVocalDelivery: seenSpeechDrafts === 1 ? input.aiVocalDelivery : null,
          previousTtsTone: rollingPrevTone,
        });
        const isWhisp = draft.forcedDeliveryTone === 'whispering';
        const isShout = draft.forcedDeliveryTone === 'shouting';
        const effectiveToneKey: TtsEmotionToneKey =
          draft.forcedDeliveryTone ||
          (segmentAnalysis.toneKey !== 'disabled' && segmentAnalysis.toneKey !== 'custom'
            ? segmentAnalysis.toneKey
            : 'neutral');
        const effectiveDelivery: TtsVocalDelivery | null = isWhisp
          ? 'whispering'
          : isShout
          ? 'shouting'
          : draft.forcedDeliveryTone === 'hesitant'
          ? 'hesitant'
          : segmentAnalysis.delivery || null;
        const mergedInstr = getToneInstructionForKey(
          effectiveToneKey,
          tendencies,
          {
            whispering: isWhisp,
            shouting: isShout,
            extraModifierText: draft.extraModifierText,
            explicitDelivery: effectiveDelivery,
            deliveryModifiers: effectiveDelivery ? [effectiveDelivery] : [],
          },
          draftCleanSpoken,
          segmentAnalysis.toneKey !== effectiveToneKey &&
            segmentAnalysis.toneKey !== 'neutral' &&
            segmentAnalysis.toneKey !== 'disabled' &&
            segmentAnalysis.toneKey !== 'custom'
            ? segmentAnalysis.toneKey
            : segmentAnalysis.secondaryToneKey
        );
        const mergedTag = formatFishAudioInstructionTag(mergedInstr, input.model);
        const mergedEmotion = mapToneKeyToSpeakerEmotion(
          effectiveToneKey,
          segmentAnalysis.toneKey !== effectiveToneKey &&
            segmentAnalysis.toneKey !== 'neutral' &&
            segmentAnalysis.toneKey !== 'disabled' &&
            segmentAnalysis.toneKey !== 'custom'
            ? segmentAnalysis.toneKey
            : segmentAnalysis.secondaryToneKey
        );
        segResolution = {
          ...segmentAnalysis,
          toneKey: effectiveToneKey,
          emotion: mergedEmotion,
          delivery: effectiveDelivery,
          deliveryModifiers: effectiveDelivery ? [effectiveDelivery] : [],
          voiceDirectionSummary: formatVoiceDirectionSummary(
            mergedEmotion,
            effectiveDelivery,
            effectiveToneKey
          ),
          instructionText: mergedInstr,
          instructionTag: mergedTag,
          source: 'auto_context',
          reason: `Applied inline delivery cue (${draft.appliedCueIds.join(', ')}).`,
        };
      } else {
        // Pure pause-separated clause inside a single cohesive spoken line:
        // preserve the line's coherent emotion & delivery (so "[pause] ... he'll be angry ... [pause] At himself."
        // stays consistently calm/serious across every pause without fragment-level drift!).
        segResolution = overallResolution;
      }
    }

    if (
      segResolution.toneKey !== 'neutral' &&
      segResolution.toneKey !== 'disabled' &&
      input.speaker
    ) {
      rollingPrevTone = {
        speaker: input.speaker,
        toneKey: segResolution.toneKey,
        emotion: segResolution.emotion,
        delivery: segResolution.delivery,
        instructionTag: segResolution.instructionTag,
      };
    }

    // Avoid duplicating a leading vocalization tag inside the tone tag
    const ttsText =
      segResolution.instructionTag && !hasOnlyVocalization
        ? `${segResolution.instructionTag} ${rawWithInlineTags}`
        : rawWithInlineTags;

    steps.push({
      kind: 'speech',
      index: steps.length,
      cleanSpokenText: draftCleanSpoken,
      ttsText,
      resolution: segResolution,
      appliedCues: [...draft.appliedCueIds],
      strippedUnsupportedCues: [...draft.strippedUnsupportedCues],
    });
  }

  const speechSteps = steps.filter((s): s is TtsSpeechStep => s.kind === 'speech');
  const primaryResolution = speechSteps[0]?.resolution || overallResolution;
  const distinctToneTags = new Set(
    speechSteps.map((s) => s.resolution.instructionTag || 'neutral')
  );
  const hasDeliveryChanges = speechSteps.length > 1 && distinctToneTags.size > 1;

  const combinedTtsText =
    steps.length === 0
      ? ''
      : steps
          .map((step) =>
            step.kind === 'pause' ? `[pause:${step.durationMs}ms]` : step.ttsText
          )
          .join(' ');

  return {
    originalDialogue,
    cleanSpokenText,
    steps,
    combinedTtsText,
    primaryResolution,
    hasPauses,
    hasVocalizations,
    hasDeliveryChanges,
    inlineCuesEnabled,
    unsupportedCuesStripped,
  };
}

/**
 * Produces the untouched original dialogue, clean spoken text, temporary Fish Audio TTS-directed
 * string, AND the multi-step segment delivery plan (pauses, vocalizations, delivery changes).
 * Original dialogue is NEVER modified.
 */
export function prepareFishAudioDialogue(
  input: TtsToneAnalysisInput
): PreparedFishAudioDialogue {
  const deliveryPlan = buildTtsDeliveryPlan(input);
  const speechSteps = deliveryPlan.steps.filter((s): s is TtsSpeechStep => s.kind === 'speech');

  if (!deliveryPlan.cleanSpokenText && speechSteps.length === 0) {
    return {
      originalDialogue: deliveryPlan.originalDialogue,
      cleanSpokenText: '',
      ttsText: '',
      resolution: deliveryPlan.primaryResolution,
      deliveryPlan,
    };
  }

  const singleSegmentTtsText =
    deliveryPlan.steps.length === 1 && deliveryPlan.steps[0].kind === 'speech'
      ? deliveryPlan.steps[0].ttsText
      : deliveryPlan.combinedTtsText;

  return {
    originalDialogue: deliveryPlan.originalDialogue,
    cleanSpokenText: deliveryPlan.cleanSpokenText,
    ttsText: singleSegmentTtsText,
    resolution: deliveryPlan.primaryResolution,
    deliveryPlan,
  };
}

// ============================================================================
// Narrative TTS Preparation (Independent of Character Voices & Emotions)
// ============================================================================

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
