import { StoryChoice, StoryTurn } from '../types/vn';

/**
 * Single canonical text value for the "Continue Scene" player action.
 * Displayed button label, submitted player action, conversation history entry,
 * and backlog record MUST all use this exact value — never an internal prompt instruction.
 */
export const CONTINUE_SCENE_CANONICAL_TEXT = 'Continue Scene';

/**
 * Legacy internal continuation prompt that was previously stored as player action text.
 * Used ONLY for recognizing historical entries in read-only analysis; NEVER newly emitted
 * as player action text or written to history/backlog.
 */
export const LEGACY_CONTINUE_SCENE_PROMPTS: readonly string[] = [
  'Continue the scene naturally, developing the interaction and atmosphere.',
  'Continue the scene naturally.',
  'Continue the scene',
  'Continue the scene directly',
];

export type PlayerActionKind =
  | 'choice'
  | 'continue_scene'
  | 'manual_input'
  | 'location_transition';

/**
 * Single canonical player action object shared across UI controls, click handlers,
 * player input state, provider request assembly, conversation history, and backlog.
 */
export interface CanonicalPlayerAction {
  kind: PlayerActionKind;
  /** Exact canonical text shown to the user, submitted to the AI, and recorded in history/backlog. */
  text: string;
  /** Optional choice ID when kind === 'choice'. */
  choiceId?: string;
}

/**
 * Creates a canonical player action from a displayed choice option.
 * Strictly uses `choice.text` — NEVER substitutes `choice.promptHint` or any hidden paraphrase.
 */
export function createChoicePlayerAction(
  choice: Pick<StoryChoice, 'id' | 'text'>
): CanonicalPlayerAction {
  const exactText = typeof choice.text === 'string' ? choice.text.trim() : '';
  return {
    kind: 'choice',
    text: exactText,
    ...(choice.id ? { choiceId: choice.id } : {}),
  };
}

/**
 * Creates the canonical "Continue Scene" action.
 * The visible label and submitted/recorded player action are always identically "Continue Scene".
 */
export function createContinueSceneAction(): CanonicalPlayerAction {
  return {
    kind: 'continue_scene',
    text: CONTINUE_SCENE_CANONICAL_TEXT,
  };
}

/**
 * Creates a canonical player action from manual player dialogue/action textbox input.
 * Preserves the player's exact trimmed text verbatim.
 */
export function createManualPlayerAction(rawInput: string): CanonicalPlayerAction {
  return {
    kind: 'manual_input',
    text: (rawInput || '').trim(),
  };
}

/**
 * Creates a canonical player action for an explicit Go-to-Location transition.
 */
export function createLocationTransitionAction(actionText: string): CanonicalPlayerAction {
  return {
    kind: 'location_transition',
    text: (actionText || '').trim(),
  };
}

/**
 * Normalizes either a CanonicalPlayerAction or a plain string (from legacy callers/tests)
 * into a CanonicalPlayerAction without altering, paraphrasing, or rewriting the text.
 */
export function normalizeCanonicalPlayerAction(
  input: string | CanonicalPlayerAction | null | undefined,
  kindHint?: PlayerActionKind
): CanonicalPlayerAction {
  if (input && typeof input === 'object') {
    const exactText = typeof input.text === 'string' ? input.text.trim() : '';
    return {
      kind: input.kind,
      text: exactText,
      ...(input.choiceId ? { choiceId: input.choiceId } : {}),
    };
  }

  const trimmed = typeof input === 'string' ? input.trim() : '';
  if (kindHint) {
    return {
      kind: kindHint,
      text: trimmed,
    };
  }

  if (trimmed === CONTINUE_SCENE_CANONICAL_TEXT) {
    return {
      kind: 'continue_scene',
      text: CONTINUE_SCENE_CANONICAL_TEXT,
    };
  }

  return {
    kind: 'manual_input',
    text: trimmed,
  };
}

/**
 * Checks whether a canonical action represents a "Continue Scene" progression trigger.
 */
export function isContinueSceneAction(
  action: CanonicalPlayerAction | string | null | undefined
): boolean {
  if (!action) return false;
  if (typeof action === 'string') {
    return action.trim() === CONTINUE_SCENE_CANONICAL_TEXT;
  }
  return action.kind === 'continue_scene';
}

export interface TurnProseParts {
  narrationText: string;
  dialogueText: string;
  combinedText: string;
  closingExcerpt: string;
  speakers: string[];
}

/**
 * Extracts chronological narration, spoken dialogue, and closing beat excerpt from a StoryTurn.
 */
export function extractTurnProseParts(turn: StoryTurn | null | undefined): TurnProseParts {
  if (!turn) {
    return {
      narrationText: '',
      dialogueText: '',
      combinedText: '',
      closingExcerpt: '',
      speakers: [],
    };
  }

  const narrationChunks: string[] = [];
  const dialogueChunks: string[] = [];
  const combinedChunks: string[] = [];
  const speakers: string[] = [];

  if (Array.isArray(turn.segments) && turn.segments.length > 0) {
    for (const seg of turn.segments) {
      const segNarr = (seg.narration || '').trim();
      const segText = (seg.text || '').trim();
      const segSpeaker = (seg.speaker || '').trim();
      if (segNarr) {
        narrationChunks.push(segNarr);
        combinedChunks.push(segNarr);
      }
      if (segText) {
        dialogueChunks.push(segText);
        combinedChunks.push(segSpeaker ? `${segSpeaker}: "${segText}"` : segText);
        if (segSpeaker && !speakers.includes(segSpeaker)) {
          speakers.push(segSpeaker);
        }
      }
    }
  } else {
    const topNarr = (turn.narration || '').trim();
    const topDial = (turn.dialogue || '').trim();
    const topSpeaker = (turn.speaker || '').trim();
    if (topNarr) {
      narrationChunks.push(topNarr);
      combinedChunks.push(topNarr);
    }
    if (topDial) {
      dialogueChunks.push(topDial);
      combinedChunks.push(topSpeaker ? `${topSpeaker}: "${topDial}"` : topDial);
      if (topSpeaker) speakers.push(topSpeaker);
    }
  }

  const narrationText = narrationChunks.join('\n').trim();
  const dialogueText = dialogueChunks.join('\n').trim();
  const combinedText = combinedChunks.join('\n').trim();

  // Take the closing ~420 characters so the model knows the exact boundary where the previous beat ended
  const closingExcerpt =
    combinedText.length > 420
      ? `...${combinedText.slice(-420).trim()}`
      : combinedText;

  return {
    narrationText,
    dialogueText,
    combinedText,
    closingExcerpt,
    speakers,
  };
}

export interface RecentHistoryBeatLike {
  role?: 'user' | 'assistant';
  speaker?: string;
  dialogue?: string;
  narration?: string;
  turnId?: string;
}

/**
 * Builds the internal continuation directive sent to the AI provider alongside the
 * canonical player action ("Continue Scene").
 *
 * CRITICAL SEPARATION:
 * - This text is an INTERNAL generation instruction only.
 * - It is NEVER stored as player action text, NEVER written to conversation history,
 *   and NEVER displayed in the backlog.
 */
export function buildContinuationDirective(params: {
  action: CanonicalPlayerAction;
  previousTurn?: StoryTurn | null;
  priorHistory?: RecentHistoryBeatLike[];
}): string | undefined {
  if (params.action.kind !== 'continue_scene') {
    return undefined;
  }

  const prevProse = extractTurnProseParts(params.previousTurn);
  let anchorExcerpt = prevProse.closingExcerpt;

  if (!anchorExcerpt && Array.isArray(params.priorHistory) && params.priorHistory.length > 0) {
    // Fall back to the latest assistant beat(s) in priorHistory
    const tailAssistantParts: string[] = [];
    for (let i = params.priorHistory.length - 1; i >= 0; i--) {
      const h = params.priorHistory[i];
      const isUser = h.role === 'user' || h.speaker === 'Player';
      if (isUser) {
        if (tailAssistantParts.length > 0) break;
        continue;
      }
      const lineParts: string[] = [];
      if (h.narration?.trim()) lineParts.push(h.narration.trim());
      if (h.dialogue?.trim()) {
        lineParts.push(
          h.speaker && h.speaker !== 'Narrator'
            ? `${h.speaker}: "${h.dialogue.trim()}"`
            : h.dialogue.trim()
        );
      }
      if (lineParts.length > 0) {
        tailAssistantParts.unshift(lineParts.join('\n'));
      }
      if (tailAssistantParts.length >= 2) break;
    }
    const joined = tailAssistantParts.join('\n').trim();
    anchorExcerpt = joined.length > 420 ? `...${joined.slice(-420).trim()}` : joined;
  }

  const anchorBlock = anchorExcerpt
    ? `\nLATEST COMPLETED BEAT (ALREADY HAPPENED — DO NOT REPEAT, REWRITE, OR PARAPHRASE THIS):\n"""\n${anchorExcerpt}\n"""\n`
    : '';

  return `=== INTERNAL CONTINUATION DIRECTIVE (NOT PLAYER DIALOGUE) ===
The player selected "Continue Scene" to advance to the NEXT chronological story beat from the exact current scene state.
- This is strictly a request to MOVE TIME FORWARD from the moment right after the latest completed beat — NOT a request to restate, elaborate on, summarize, or replay the previous response.${anchorBlock}
- Generate genuinely NEW story progression: new dialogue, character reactions, physical actions, emotional shifts, observations, or natural scene developments that occur AFTER the latest completed beat.
- Do NOT repeat sentences, dialogue lines, gestures, questions, or narrative beats that have already occurred in the immediately preceding turn or earlier conversation.
- Preserve established character personalities, relationships, physical setting, and scene continuity without forcing abrupt or artificial plot twists.
- Keep continuing dialogue direct, natural, and grounded in the immediate moment—do not pad a Continue Scene beat with speeches, cryptic remarks, or dramatic closing lines, and actively apply any Active Player AI Direction.
- Do NOT treat "Continue Scene" as words spoken aloud by the protagonist.
- If the scene flows naturally without requiring an immediate player decision, returning "choices": [] is acceptable; if a meaningful decision point or direct question arises, provide contextual player options.`;
}

// ============================================================================
// Repetition Detection & Anti-Repetition Safeguard
// ============================================================================

function normalizeProseForComparison(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201C\u201D"'`*_~()[\]{}]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeWords(normalized: string): string[] {
  if (!normalized) return [];
  return normalized.split(' ').filter((w) => w.length > 0);
}

function buildNgrams(words: string[], n: number): Set<string> {
  const grams = new Set<string>();
  if (words.length < n) {
    if (words.length > 0) grams.add(words.join(' '));
    return grams;
  }
  for (let i = 0; i <= words.length - n; i++) {
    grams.add(words.slice(i, i + n).join(' '));
  }
  return grams;
}

function computeSetOverlapMetrics(a: Set<string>, b: Set<string>): {
  jaccard: number;
  containment: number;
} {
  if (a.size === 0 || b.size === 0) {
    return { jaccard: 0, containment: 0 };
  }
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  const minSize = Math.min(a.size, b.size);
  return {
    jaccard: union > 0 ? intersection / union : 0,
    containment: minSize > 0 ? intersection / minSize : 0,
  };
}

function splitIntoNormalizedSentences(text: string): string[] {
  return (text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => normalizeProseForComparison(s))
    .filter((s) => tokenizeWords(s).length >= 5);
}

function computeSentenceOverlapRatio(candidateText: string, referenceText: string): number {
  const candSentences = splitIntoNormalizedSentences(candidateText);
  const refSentences = splitIntoNormalizedSentences(referenceText);
  if (candSentences.length === 0 || refSentences.length === 0) {
    return 0;
  }

  const refWordSets = refSentences.map((s) => new Set(tokenizeWords(s)));
  let matchedCount = 0;
  for (const cs of candSentences) {
    const cWords = new Set(tokenizeWords(cs));
    const isMatched = refWordSets.some((rWords) => {
      const { jaccard, containment } = computeSetOverlapMetrics(cWords, rWords);
      return jaccard >= 0.72 || containment >= 0.85;
    });
    if (isMatched) matchedCount += 1;
  }
  return matchedCount / candSentences.length;
}

export interface TurnRepetitionCheckResult {
  isRepeated: boolean;
  similarityScore: number;
  trigramOverlap: number;
  wordJaccard: number;
  sentenceOverlapRatio: number;
  matchedAgainst: 'previous_turn' | 'recent_history' | 'none';
  reason?: string;
  repeatedExcerpt?: string;
  correctionFeedback?: string;
}

interface SingleComparisonResult {
  isRepeated: boolean;
  similarityScore: number;
  trigramOverlap: number;
  wordJaccard: number;
  sentenceOverlapRatio: number;
  reason?: string;
}

function compareProsePair(
  candidate: TurnProseParts,
  reference: TurnProseParts
): SingleComparisonResult {
  const candNorm = normalizeProseForComparison(candidate.combinedText);
  const refNorm = normalizeProseForComparison(reference.combinedText);

  if (!candNorm || !refNorm) {
    return {
      isRepeated: false,
      similarityScore: 0,
      trigramOverlap: 0,
      wordJaccard: 0,
      sentenceOverlapRatio: 0,
    };
  }

  // 1. Exact normalized match on meaningful prose
  if (candNorm === refNorm && candNorm.length >= 20) {
    return {
      isRepeated: true,
      similarityScore: 1,
      trigramOverlap: 1,
      wordJaccard: 1,
      sentenceOverlapRatio: 1,
      reason: 'Generated response is verbatim identical to the previous scene beat.',
    };
  }

  const candWords = tokenizeWords(candNorm);
  const refWords = tokenizeWords(refNorm);
  const wordMetrics = computeSetOverlapMetrics(new Set(candWords), new Set(refWords));
  const trigramMetrics = computeSetOverlapMetrics(
    buildNgrams(candWords, 3),
    buildNgrams(refWords, 3)
  );
  const sentenceOverlapRatio = computeSentenceOverlapRatio(
    candidate.combinedText,
    reference.combinedText
  );

  // Also compare dialogue specifically (catches replaying the same spoken lines with tiny narration tweaks)
  const candDialNorm = normalizeProseForComparison(candidate.dialogueText);
  const refDialNorm = normalizeProseForComparison(reference.dialogueText);
  const candDialWords = tokenizeWords(candDialNorm);
  const refDialWords = tokenizeWords(refDialNorm);
  const dialTrigrams =
    candDialWords.length >= 6 && refDialWords.length >= 6
      ? computeSetOverlapMetrics(buildNgrams(candDialWords, 3), buildNgrams(refDialWords, 3))
      : { jaccard: 0, containment: 0 };
  const dialWords =
    candDialWords.length >= 6 && refDialWords.length >= 6
      ? computeSetOverlapMetrics(new Set(candDialWords), new Set(refDialWords))
      : { jaccard: 0, containment: 0 };

  const candNarrNorm = normalizeProseForComparison(candidate.narrationText);
  const refNarrNorm = normalizeProseForComparison(reference.narrationText);
  const candNarrWords = tokenizeWords(candNarrNorm);
  const refNarrWords = tokenizeWords(refNarrNorm);
  const narrTrigrams =
    candNarrWords.length >= 6 && refNarrWords.length >= 6
      ? computeSetOverlapMetrics(buildNgrams(candNarrWords, 3), buildNgrams(refNarrWords, 3))
      : { jaccard: 0, containment: 0 };

  const combinedScore = Number(
    Math.max(
      trigramMetrics.containment,
      trigramMetrics.jaccard,
      wordMetrics.jaccard * 0.95,
      sentenceOverlapRatio
    ).toFixed(3)
  );

  // Thresholds tuned to reliably catch verbatim & near-verbatim repeats while avoiding
  // false positives on normal multi-turn scenes sharing character names & location vocabulary.
  const isCombinedRepeat =
    (candWords.length >= 10 && trigramMetrics.containment >= 0.58) ||
    (candWords.length >= 14 && wordMetrics.jaccard >= 0.68) ||
    (splitIntoNormalizedSentences(candidate.combinedText).length >= 2 &&
      sentenceOverlapRatio >= 0.65);

  const isDialogueReplay =
    candDialWords.length >= 8 &&
    refDialWords.length >= 8 &&
    (dialTrigrams.containment >= 0.62 || dialWords.jaccard >= 0.72) &&
    (candNarrWords.length < 6 ||
      refNarrWords.length < 6 ||
      narrTrigrams.containment >= 0.35 ||
      wordMetrics.jaccard >= 0.45);

  const isNarrationOnlyReplay =
    candDialWords.length === 0 &&
    refDialWords.length === 0 &&
    candNarrWords.length >= 10 &&
    refNarrWords.length >= 10 &&
    (narrTrigrams.containment >= 0.55 || wordMetrics.jaccard >= 0.65);

  if (isCombinedRepeat || isDialogueReplay || isNarrationOnlyReplay) {
    const reason = isDialogueReplay
      ? `Generated dialogue substantially repeats the previous turn (dialogue overlap ${(
          Math.max(dialTrigrams.containment, dialWords.jaccard) * 100
        ).toFixed(0)}%, overall ${(combinedScore * 100).toFixed(0)}%).`
      : `Generated narrative substantially repeats the previous scene beat (trigram overlap ${(
          trigramMetrics.containment * 100
        ).toFixed(0)}%, sentence overlap ${(sentenceOverlapRatio * 100).toFixed(0)}%).`;

    return {
      isRepeated: true,
      similarityScore: combinedScore,
      trigramOverlap: Number(trigramMetrics.containment.toFixed(3)),
      wordJaccard: Number(wordMetrics.jaccard.toFixed(3)),
      sentenceOverlapRatio: Number(sentenceOverlapRatio.toFixed(3)),
      reason,
    };
  }

  return {
    isRepeated: false,
    similarityScore: combinedScore,
    trigramOverlap: Number(trigramMetrics.containment.toFixed(3)),
    wordJaccard: Number(wordMetrics.jaccard.toFixed(3)),
    sentenceOverlapRatio: Number(sentenceOverlapRatio.toFixed(3)),
  };
}

/**
 * Extracts grouped recent assistant turns from history for multi-beat loop detection
 * (e.g. A -> B -> A oscillation or repeated tail beats).
 */
function extractRecentAssistantTurnProse(
  recentHistory: RecentHistoryBeatLike[] | undefined,
  maxTurns = 2
): TurnProseParts[] {
  if (!Array.isArray(recentHistory) || recentHistory.length === 0) {
    return [];
  }

  const groups: RecentHistoryBeatLike[][] = [];
  let currentGroup: RecentHistoryBeatLike[] = [];

  for (const beat of recentHistory) {
    const isUser = beat.role === 'user' || beat.speaker === 'Player';
    if (isUser) {
      if (currentGroup.length > 0) {
        groups.push(currentGroup);
        currentGroup = [];
      }
      continue;
    }
    currentGroup.push(beat);
  }
  if (currentGroup.length > 0) {
    groups.push(currentGroup);
  }

  return groups
    .slice(-maxTurns)
    .reverse()
    .map((group) => {
      const narrationChunks: string[] = [];
      const dialogueChunks: string[] = [];
      const combinedChunks: string[] = [];
      const speakers: string[] = [];
      for (const b of group) {
        const n = (b.narration || '').trim();
        const d = (b.dialogue || '').trim();
        const spk = (b.speaker || '').trim();
        if (n) {
          narrationChunks.push(n);
          combinedChunks.push(n);
        }
        if (d) {
          dialogueChunks.push(d);
          combinedChunks.push(spk && spk !== 'Narrator' ? `${spk}: "${d}"` : d);
          if (spk && spk !== 'Narrator' && !speakers.includes(spk)) {
            speakers.push(spk);
          }
        }
      }
      const combinedText = combinedChunks.join('\n').trim();
      return {
        narrationText: narrationChunks.join('\n').trim(),
        dialogueText: dialogueChunks.join('\n').trim(),
        combinedText,
        closingExcerpt:
          combinedText.length > 420 ? `...${combinedText.slice(-420).trim()}` : combinedText,
        speakers,
      };
    })
    .filter((p) => p.combinedText.length > 0);
}

/**
 * Detects when a newly generated StoryTurn is substantially identical or near-verbatim
 * repetition of the immediately preceding turn (or the most recent assistant beats in history).
 */
export function detectRepeatedTurnContent(params: {
  candidateTurn: StoryTurn;
  previousTurn?: StoryTurn | null;
  recentHistory?: RecentHistoryBeatLike[];
  action?: CanonicalPlayerAction;
}): TurnRepetitionCheckResult {
  const candidateProse = extractTurnProseParts(params.candidateTurn);
  const previousProse = extractTurnProseParts(params.previousTurn);

  const prevComparison = compareProsePair(candidateProse, previousProse);
  if (prevComparison.isRepeated) {
    const repeatedExcerpt = previousProse.closingExcerpt || candidateProse.closingExcerpt;
    return {
      isRepeated: true,
      similarityScore: prevComparison.similarityScore,
      trigramOverlap: prevComparison.trigramOverlap,
      wordJaccard: prevComparison.wordJaccard,
      sentenceOverlapRatio: prevComparison.sentenceOverlapRatio,
      matchedAgainst: 'previous_turn',
      reason: prevComparison.reason,
      repeatedExcerpt,
      correctionFeedback: buildAntiRepetitionCorrectionFeedback({
        repeatedExcerpt,
        previousProse,
        action: params.action,
        reason: prevComparison.reason,
      }),
    };
  }

  const recentAssistantTurns = extractRecentAssistantTurnProse(params.recentHistory, 2);
  let bestNonRepeat = prevComparison;
  for (const histProse of recentAssistantTurns) {
    const cmp = compareProsePair(candidateProse, histProse);
    if (cmp.isRepeated) {
      const repeatedExcerpt = histProse.closingExcerpt || candidateProse.closingExcerpt;
      return {
        isRepeated: true,
        similarityScore: cmp.similarityScore,
        trigramOverlap: cmp.trigramOverlap,
        wordJaccard: cmp.wordJaccard,
        sentenceOverlapRatio: cmp.sentenceOverlapRatio,
        matchedAgainst: 'recent_history',
        reason: cmp.reason,
        repeatedExcerpt,
        correctionFeedback: buildAntiRepetitionCorrectionFeedback({
          repeatedExcerpt,
          previousProse: histProse,
          action: params.action,
          reason: cmp.reason,
        }),
      };
    }
    if (cmp.similarityScore > bestNonRepeat.similarityScore) {
      bestNonRepeat = cmp;
    }
  }

  return {
    isRepeated: false,
    similarityScore: bestNonRepeat.similarityScore,
    trigramOverlap: bestNonRepeat.trigramOverlap,
    wordJaccard: bestNonRepeat.wordJaccard,
    sentenceOverlapRatio: bestNonRepeat.sentenceOverlapRatio,
    matchedAgainst: 'none',
  };
}

export function buildAntiRepetitionCorrectionFeedback(params: {
  repeatedExcerpt: string;
  previousProse: TurnProseParts;
  action?: CanonicalPlayerAction;
  reason?: string;
  attemptNumber?: number;
}): string {
  const attemptNote =
    params.attemptNumber && params.attemptNumber > 1
      ? ` (Retry #${params.attemptNumber} — previous draft was still too similar.)`
      : '';
  const actionLine = params.action?.text
    ? `Player action: "${params.action.text}"`
    : 'Player action: "Continue Scene"';

  return `=== ANTI-REPETITION CORRECTION (MANDATORY) ===
Your previous draft was rejected because it repeated content that ALREADY happened in the scene.${attemptNote}
${params.reason ? `Reason: ${params.reason}\n` : ''}${actionLine}

ALREADY OCCURRED BEAT (DO NOT REPEAT, RESTATE, OR REPHRASE THIS):
"""
${params.repeatedExcerpt}
"""

REQUIRED FIX:
1. Discard the repeated beat completely. Do NOT reuse any of its dialogue lines, opening descriptions, gestures, or restated questions.
2. Advance time chronologically to what happens IMMEDIATELY AFTER that completed moment.
3. Introduce genuinely new progression: a character's next spoken line, a concrete physical action, an emotional reaction, an environmental change, or a natural development in the conversation.
4. Keep the scene grounded in the same established setting, characters, personalities, and continuity — no abrupt or artificial plot twists, just genuine forward momentum.`;
}
