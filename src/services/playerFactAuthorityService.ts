/**
 * Player-Character Fact Authority, Agency Protection & Memory Provenance Service
 *
 * General, universe-agnostic rules preventing the AI from:
 *  1. Inventing unestablished family members, family history, childhood events, origins,
 *     past traumas, or personal-history events for the player character.
 *  2. Blending or transferring an NPC's family conflicts/memories onto the player character.
 *  3. Manufacturing unprompted spoken dialogue, confessions, or unilateral major decisions
 *     for the player character (breaching player agency).
 *  4. Auto-promoting unverified AI-generated claims (especially ungrounded protagonist
 *     personal history) into confirmed, authoritative Story Memory.
 */

import type {
  BookRecord,
  CharacterAsset,
  MemoryConfidenceStatus,
  MemoryEpistemicStatus,
  MemoryProvenance,
  PlayerCharacterProfile,
  StoryMemoryState,
  StoryTurn,
} from '../types/vn';
import type { ConversationHistoryBeatLike } from './conversationContinuityService';

export interface ProtagonistIdentityTokens {
  protagonistName: string;
  normalizedFull: string;
  firstName: string;
  aliases: string[];
}

export interface PlayerHistoryAuthorityViolation {
  code: 'unprompted_protagonist_dialogue_agency' | 'fabricated_protagonist_personal_history';
  message: string;
  excerpt?: string;
  correctionFeedback: string;
}

export interface IncomingMemoryProvenanceDecision {
  provenance: MemoryProvenance;
  epistemicStatus: MemoryEpistemicStatus;
  confidence: MemoryConfidenceStatus;
  needsReview: boolean;
  allowDoNotRequestion: boolean;
  reason: string;
}

const GENERIC_KINSHIP_TERMS = [
  'father',
  'mother',
  'dad',
  'mum',
  'mom',
  'parent',
  'parents',
  'brother',
  'sister',
  'sibling',
  'siblings',
  'uncle',
  'aunt',
  'grandfather',
  'grandmother',
  'grandparent',
  'grandparents',
  'cousin',
  'family',
  'hometown',
  'childhood',
  'upbringing',
];

const KINSHIP_REGEX = new RegExp(`\\b(${GENERIC_KINSHIP_TERMS.join('|')})\\b`, 'i');

const PAST_EVENT_PREDICATE_REGEX =
  /\b(brought|sent\s+for|summoned|standing\s+beside|stood\s+beside|stood\s+there|was\s+there|met\s+him|met\s+her|took\s+me|dragged|forced|killed|murdered|died|passed\s+away|abandoned|betrayed|disowned|left\s+me|left\s+us|grew\s+up|years\s+ago|when\s+i\s+was|since\s+childhood|back\s+in|from\s+[A-Z][a-z]+|on\s+a\s+\w+\s+in\s+[A-Z][a-z]+|at\s+the\s+[A-Z][a-z]+|that\s+was\s+the\s+whole\s+trick|happened\s+to\s+my|never\s+told\s+anyone)\b/i;

const SPECULATIVE_MEMORY_REGEX =
  /\b(might|may\s+have|maybe|possibly|perhaps|suspects?|believes?|thinks?\s+that|rumou?r(?:ed)?|allegedly|claims?\s+that|claimed\s+to|speculat(?:es?|ing|ed)|uncertain|unconfirmed|wonder(?:s|ing)?\s+if|supposedly|could\s+have)\b/i;

const STOP_WORDS = new Set([
  'about',
  'after',
  'again',
  'against',
  'almost',
  'already',
  'also',
  'always',
  'another',
  'around',
  'because',
  'before',
  'being',
  'beside',
  'between',
  'both',
  'brought',
  'could',
  'didnt',
  'doesnt',
  'doing',
  'down',
  'during',
  'each',
  'either',
  'else',
  'enough',
  'even',
  'ever',
  'every',
  'everything',
  'from',
  'going',
  'have',
  'having',
  'here',
  'herself',
  'himself',
  'into',
  'just',
  'keep',
  'know',
  'like',
  'little',
  'look',
  'looking',
  'made',
  'make',
  'many',
  'more',
  'most',
  'much',
  'must',
  'myself',
  'never',
  'nothing',
  'only',
  'other',
  'over',
  'really',
  'right',
  'said',
  'same',
  'saying',
  'sent',
  'should',
  'since',
  'some',
  'something',
  'standing',
  'still',
  'stood',
  'such',
  'talking',
  'tell',
  'than',
  'that',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'thing',
  'things',
  'think',
  'this',
  'those',
  'though',
  'thought',
  'through',
  'time',
  'told',
  'trick',
  'under',
  'until',
  'very',
  'want',
  'wasnt',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'whole',
  'will',
  'with',
  'without',
  'would',
  'your',
  'yourself',
]);

function normalizeText(value?: string): string {
  return (value || '').replace(/\s+/g, ' ').trim();
}

function tokenizeSignificant(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter((t) => t.length >= 4 && !STOP_WORDS.has(t));
}

function isContinueOrSilentAction(playerAction?: string): boolean {
  const clean = normalizeText(playerAction).toLowerCase();
  if (!clean) return true;
  if (
    clean === 'continue' ||
    clean === 'continue scene' ||
    clean === 'continue the scene' ||
    clean === 'advance' ||
    clean === 'next'
  ) {
    return true;
  }
  return false;
}

export function resolveProtagonistIdentityTokens(
  playerCharacterProfile?: PlayerCharacterProfile | null,
  activeBook?: BookRecord | null,
  protagonistNameOverride?: string
): ProtagonistIdentityTokens {
  const rawName =
    normalizeText(protagonistNameOverride) ||
    normalizeText(playerCharacterProfile?.name) ||
    normalizeText(activeBook?.playerCharacterProfile?.name) ||
    '';
  const normalizedFull = rawName.toLowerCase();
  const firstName = normalizedFull.split(/\s+/)[0] || '';
  const codexProtagonist = (activeBook?.canonSettings?.codex?.characters || []).find(
    (ch) =>
      ch.narrativeRole === 'protagonist' ||
      (normalizedFull && ch.name.trim().toLowerCase() === normalizedFull)
  );
  const aliases = Array.from(
    new Set(
      [
        normalizedFull,
        firstName,
        ...(codexProtagonist?.aliases || []).map((a) => normalizeText(a).toLowerCase()),
        'you',
        'player',
        'protagonist',
      ].filter((a) => a.length >= 2)
    )
  );
  return {
    protagonistName: rawName || 'Player',
    normalizedFull,
    firstName,
    aliases,
  };
}

export function isSpeakerProtagonist(
  speaker: string | undefined,
  identity: ProtagonistIdentityTokens
): boolean {
  const sp = normalizeText(speaker).toLowerCase();
  if (!sp || sp === 'narrator') return false;
  if (sp === 'you' || sp === 'player' || sp === 'protagonist') return true;
  if (identity.normalizedFull && sp === identity.normalizedFull) return true;
  if (
    identity.firstName &&
    identity.firstName.length >= 3 &&
    (sp === identity.firstName || sp.startsWith(`${identity.firstName} `))
  ) {
    return true;
  }
  return identity.aliases.some((alias) => alias.length >= 3 && sp === alias);
}

/**
 * Shared authoritative prompt section injected identically into BOTH DeepSeek and Gemini prompts.
 */
export function buildPlayerCharacterAuthorityPromptSection(params: {
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeBook?: BookRecord | null;
  protagonistName?: string;
}): string {
  const identity = resolveProtagonistIdentityTokens(
    params.playerCharacterProfile,
    params.activeBook,
    params.protagonistName
  );
  const name = identity.protagonistName;
  const profileSummary = normalizeText(
    params.playerCharacterProfile?.rawProfileText ||
      params.activeBook?.playerCharacterProfile?.rawProfileText
  );
  const hasExplicitProfile = profileSummary.length > 0;

  return [
    `=== PLAYER-CHARACTER FACT AUTHORITY & AGENCY RULES (STRICT — MANDATORY) ===`,
    `1. STRICT AUTHORITY FOR ${name.toUpperCase()}'S PERSONAL HISTORY:`,
    `   - Authoritative sources for ${name}'s background, family, origins, childhood, and past events are STRICTLY limited to: (a) the Player Character Profile${
      hasExplicitProfile ? ' above' : ''
    }, (b) explicit Book Canon / Story Bible entries, (c) verified Story Memory events actually played in this story, and (d) facts the player explicitly stated in PLAYER ACTION.`,
    `   - NEVER invent family members, parents/relatives, family conflicts, childhood events, origins, travels, past meetings, traumas, or prior personal history for ${name} that are not explicitly established in those authoritative sources.`,
    `   - NEVER blend, borrow, or transfer an NPC's family conflicts, relatives, or past memories onto ${name}. Keep every NPC's family history strictly attributed to that NPC.`,
    `   - If a detail about ${name}'s family or personal past is not explicitly established, leave it unknown (or let an NPC ask a question) instead of fabricating an event.`,
    `2. STRICT PLAYER-CHARACTER AGENCY (NO UNPROMPTED PROTAGONIST DIALOGUE OR DECISIONS):`,
    `   - NEVER manufacture unprompted spoken dialogue, speeches, confessions, personal-history revelations, or unilateral major decisions for ${name}.`,
    `   - Only attribute spoken dialogue to ${name} when directly reflecting words the player actually wrote or selected in PLAYER ACTION (do NOT expand the player's action into invented backstory or new claims).`,
    `   - On "Continue Scene" or non-spoken player actions, write ONLY NPC dialogue and grounded narration — leave ${name}'s spoken lines and decisions for the player.`,
    `3. MEMORY PROVENANCE & CLAIM DISCIPLINE:`,
    `   - Distinguish verified story events from unverified character claims, beliefs, or speculation.`,
    `   - Do NOT record speculative claims, rumors, or unestablished character backstory as confirmed settled facts in "memoryUpdates".`,
  ].join('\n');
}

/**
 * Collects all verified/authoritative text establishing what is actually known about the protagonist.
 * Deliberately EXCLUDES unverified AI claims (`ai_claim_unverified`, `speculative`, `needsReview`)
 * so a hallucinated claim can NEVER self-validate future beats!
 */
export function buildVerifiedProtagonistGroundingText(params: {
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeBook?: BookRecord | null;
  storyBibleText?: string;
  bookCanonRules?: string[];
  storyMemory?: StoryMemoryState | null;
  playerAction?: string;
  recentHistory?: ConversationHistoryBeatLike[];
}): string {
  const parts: string[] = [];

  const profile = params.playerCharacterProfile || params.activeBook?.playerCharacterProfile;
  if (profile) {
    if (profile.name) parts.push(profile.name);
    if (profile.rawProfileText) parts.push(profile.rawProfileText);
    if (profile.attributes) {
      parts.push(
        Object.entries(profile.attributes)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' ')
      );
    }
  }

  if (params.storyBibleText) parts.push(params.storyBibleText);
  if (params.bookCanonRules?.length) parts.push(params.bookCanonRules.join('\n'));

  // Structured Book Canon Codex facts & character entries
  const codex = params.activeBook?.canonSettings?.codex;
  if (codex) {
    for (const ch of codex.characters || []) {
      if (ch.narrativeRole === 'protagonist' || ch.name === profile?.name) {
        parts.push(
          [
            ch.name,
            ch.backgroundHistory,
            ch.corePersonality,
            ...(ch.aliases || []),
            ...(ch.affiliations || []),
            ...(ch.boundariesAndConstraints || []),
          ]
            .filter(Boolean)
            .join(' ')
        );
      }
    }
    for (const fact of codex.generalFacts || []) {
      if (fact.statement) parts.push(fact.statement);
    }
    for (const ev of codex.timelineEvents || []) {
      if (ev.title || ev.summary) parts.push(`${ev.title || ''} ${ev.summary || ''}`);
    }
  }

  if (params.playerAction && !isContinueOrSilentAction(params.playerAction)) {
    parts.push(params.playerAction);
  }

  // Verified Story Memory ONLY (exclude ai_claim_unverified, speculative, needsReview)
  const mem = params.storyMemory;
  if (mem) {
    const isVerified = (item: {
      provenance?: MemoryProvenance;
      confidence?: MemoryConfidenceStatus;
      needsReview?: boolean;
      manualOverride?: boolean;
    }): boolean => {
      if (item.manualOverride && !item.needsReview) return true;
      if (item.needsReview) return false;
      if (item.provenance === 'ai_claim_unverified' || item.provenance === 'speculative') {
        return false;
      }
      if (item.confidence === 'needs_review') return false;
      return true;
    };

    for (const f of mem.facts || []) {
      if (isVerified(f)) parts.push(`${f.summary} ${f.details || ''}`);
    }
    for (const e of mem.events || []) {
      if (isVerified(e)) parts.push(`${e.summary} ${(e.consequences || []).join(' ')}`);
    }
    for (const r of mem.relationships || []) {
      if (isVerified(r)) parts.push(`${r.summary} ${r.impact || ''}`);
    }
    for (const a of mem.agreements || []) {
      if (isVerified(a)) parts.push(a.summary);
    }
  }

  // Player-authored recent history messages count as player-established statements
  for (const h of params.recentHistory || []) {
    if (h.role === 'user' || (h.speaker || '').toLowerCase() === 'player') {
      if (h.dialogue) parts.push(h.dialogue);
    }
  }

  return parts.filter(Boolean).join('\n');
}

function collectTurnSpokenLines(turn: StoryTurn): Array<{ speaker: string; text: string }> {
  const lines: Array<{ speaker: string; text: string }> = [];
  if (turn.segments && turn.segments.length > 0) {
    for (const seg of turn.segments) {
      if (seg.speaker && seg.text && seg.text.trim()) {
        lines.push({ speaker: seg.speaker.trim(), text: seg.text.trim() });
      }
    }
  } else if (turn.speaker && turn.dialogue && turn.dialogue.trim()) {
    lines.push({ speaker: turn.speaker.trim(), text: turn.dialogue.trim() });
  }
  return lines;
}

function collectTurnNarrationBlocks(turn: StoryTurn): string[] {
  const out: string[] = [];
  if (turn.narration && turn.narration.trim()) out.push(turn.narration.trim());
  if (turn.segments && turn.segments.length > 0) {
    for (const seg of turn.segments) {
      if (seg.narration && seg.narration.trim()) out.push(seg.narration.trim());
    }
  }
  return out;
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Checks whether a protagonist personal-history claim (linking a protagonist kinship/family term
 * with concrete event/location/NPC tokens) is actually grounded in the verified corpus.
 */
function isProtagonistPersonalHistoryClaimGrounded(params: {
  claimText: string;
  kinshipTerm: string;
  verifiedCorpusLower: string;
  protagonistIdentity: ProtagonistIdentityTokens;
  knownNpcNames: string[];
}): { grounded: boolean; ungroundedDetails: string[] } {
  const { claimText, kinshipTerm, verifiedCorpusLower, protagonistIdentity, knownNpcNames } =
    params;

  const kinLower = kinshipTerm.toLowerCase();
  const corpusSentences = splitSentences(verifiedCorpusLower);

  // Extract concrete details from the claim:
  // 1) Any named NPC mentioned in the claim
  const mentionedNpcs: string[] = [];
  const claimLower = claimText.toLowerCase();
  for (const npc of knownNpcNames) {
    const npcLower = npc.toLowerCase().trim();
    if (!npcLower || npcLower === protagonistIdentity.normalizedFull) continue;
    const npcFirst = npcLower.split(/\s+/)[0];
    if (
      (npcLower.length >= 3 && claimLower.includes(npcLower)) ||
      (npcFirst.length >= 4 && new RegExp(`\\b${npcFirst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(claimLower))
    ) {
      mentionedNpcs.push(npcFirst);
    }
  }

  // 2) Capitalized proper nouns (places, people, organizations) inside the claim (excluding sentence starts/pronouns)
  const properNouns = Array.from(
    new Set(
      (claimText.match(/\b[A-Z][a-z]{3,}\b/g) || [])
        .map((w) => w.toLowerCase())
        .filter(
          (w) =>
            !STOP_WORDS.has(w) &&
            w !== protagonistIdentity.firstName &&
            !protagonistIdentity.aliases.includes(w)
        )
    )
  );

  // 3) Significant descriptive/event tokens (excluding kinship word itself)
  const significantTokens = Array.from(
    new Set(
      tokenizeSignificant(claimText).filter(
        (t) =>
          t !== kinLower &&
          t !== protagonistIdentity.firstName &&
          !protagonistIdentity.aliases.includes(t)
      )
    )
  );

  // Check if the verified corpus even mentions the protagonist's kinship term at all
  const corpusMentionsKinship = new RegExp(`\\b${kinLower}\\b`, 'i').test(verifiedCorpusLower);
  if (!corpusMentionsKinship) {
    const details = Array.from(new Set([kinLower, ...properNouns, ...mentionedNpcs])).slice(0, 5);
    return { grounded: false, ungroundedDetails: details };
  }

  // Check whether ANY verified sentence/window links BOTH the kinship term AND the concrete details/NPC/places
  const concreteAnchors = Array.from(new Set([...mentionedNpcs, ...properNouns]));
  const matchingKinshipSentences = corpusSentences.filter((s) =>
    new RegExp(`\\b${kinLower}\\b`, 'i').test(s)
  );

  if (concreteAnchors.length > 0) {
    const ungroundedAnchors = concreteAnchors.filter((anchor) => {
      const rx = new RegExp(`\\b${anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      // Grounded only if the anchor appears in the SAME verified context as the protagonist's kinship term!
      return !matchingKinshipSentences.some((s) => rx.test(s));
    });
    if (ungroundedAnchors.length > 0) {
      return {
        grounded: false,
        ungroundedDetails: [kinLower, ...ungroundedAnchors].slice(0, 5),
      };
    }
  }

  // Even without proper nouns, check if the core event tokens appear near the kinship term in verified corpus
  if (significantTokens.length >= 2) {
    const bestOverlap = matchingKinshipSentences.reduce((best, s) => {
      const hits = significantTokens.filter((t) => s.includes(t)).length;
      return Math.max(best, hits);
    }, 0);
    if (bestOverlap < Math.min(2, significantTokens.length)) {
      return {
        grounded: false,
        ungroundedDetails: [kinLower, ...significantTokens.slice(0, 3)],
      };
    }
  }

  return { grounded: true, ungroundedDetails: [] };
}

/**
 * Post-generation validator catching:
 *  1. Unprompted AI-manufactured spoken dialogue for the player character (agency violation).
 *  2. Fabricated personal/family history attributed to the player character that is not
 *     grounded in Player Profile, Book Canon, Story Bible, Player Action, or verified Story Memory.
 */
export function detectFabricatedProtagonistHistoryAndAgencyViolation(params: {
  turn: StoryTurn;
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeBook?: BookRecord | null;
  storyBibleText?: string;
  bookCanonRules?: string[];
  storyMemory?: StoryMemoryState | null;
  playerAction?: string;
  recentHistory?: ConversationHistoryBeatLike[];
  characters?: CharacterAsset[];
  protagonistName?: string;
}): PlayerHistoryAuthorityViolation[] {
  const violations: PlayerHistoryAuthorityViolation[] = [];
  const identity = resolveProtagonistIdentityTokens(
    params.playerCharacterProfile,
    params.activeBook,
    params.protagonistName
  );
  const verifiedCorpus = buildVerifiedProtagonistGroundingText({
    playerCharacterProfile: params.playerCharacterProfile,
    activeBook: params.activeBook,
    storyBibleText: params.storyBibleText,
    bookCanonRules: params.bookCanonRules,
    storyMemory: params.storyMemory,
    playerAction: params.playerAction,
    recentHistory: params.recentHistory,
  });
  const verifiedCorpusLower = verifiedCorpus.toLowerCase();

  const knownNpcNames = Array.from(
    new Set(
      [
        ...(params.characters || []).map((c) => c.name),
        ...(params.turn.characters || []).map((c) => c.characterName || c.characterId),
        ...(params.storyMemory?.relationships || []).flatMap((r) => r.participants || []),
        ...(params.storyMemory?.events || []).flatMap((e) => e.participants || []),
      ]
        .map((n) => normalizeText(n))
        .filter(Boolean)
    )
  );

  const spokenLines = collectTurnSpokenLines(params.turn);
  const actionTokens = new Set(tokenizeSignificant(params.playerAction || ''));
  const silentOrContinueAction = isContinueOrSilentAction(params.playerAction);

  let flaggedPersonalHistory = false;
  let flaggedAgency = false;

  // A. Inspect protagonist-attributed spoken lines for BOTH fabricated history AND agency breach
  for (const line of spokenLines) {
    if (!isSpeakerProtagonist(line.speaker, identity)) continue;

    const lineText = line.text;
    const lineWords = lineText.split(/\s+/).filter(Boolean);
    const lineTokens = tokenizeSignificant(lineText);

    // Check 1: Fabricated protagonist personal/family history in protagonist speech
    const firstPersonKinMatch = lineText.match(
      new RegExp(`\\bmy\\s+(?:own\\s+)?(${GENERIC_KINSHIP_TERMS.join('|')})\\b`, 'i')
    );
    const hasPastOrEventAssertion =
      PAST_EVENT_PREDICATE_REGEX.test(lineText) ||
      /\b(from\s+[A-Z][a-z]+|sent\s+for|brought|standing\s+beside|stood|platform|station|years\s+ago|used\s+to|when\s+i\s+was)\b/i.test(
        lineText
      );

    if (!flaggedPersonalHistory && firstPersonKinMatch && hasPastOrEventAssertion) {
      const groundCheck = isProtagonistPersonalHistoryClaimGrounded({
        claimText: lineText,
        kinshipTerm: firstPersonKinMatch[1],
        verifiedCorpusLower,
        protagonistIdentity: identity,
        knownNpcNames,
      });
      if (!groundCheck.grounded) {
        flaggedPersonalHistory = true;
        violations.push({
          code: 'fabricated_protagonist_personal_history',
          message: `Generated dialogue attributed to ${identity.protagonistName} invents unestablished personal/family history (${groundCheck.ungroundedDetails.join(
            ', '
          )}) that does not exist in the Player Character Profile, Book Canon, Story Bible, Player Action, or verified Story Memory.`,
          excerpt: `${line.speaker}: "${lineText.slice(0, 180)}"`,
          correctionFeedback: [
            `FABRICATED PLAYER-CHARACTER HISTORY DETECTED:`,
            `- Remove the invented personal/family history claim for ${identity.protagonistName} (ungrounded details: ${groundCheck.ungroundedDetails.join(
              ', '
            )}).`,
            `- ${identity.protagonistName} has NO established memory or canon event linking those personal/family details.`,
            `- Do NOT transfer or blend any NPC's family conflicts or memories onto ${identity.protagonistName}. Keep unestablished details of ${identity.protagonistName}'s past unknown.`,
          ].join('\n'),
        });
      }
    }

    // Check 2: Unprompted AI-manufactured protagonist dialogue (agency breach)
    if (!flaggedAgency) {
      const overlapCount = lineTokens.filter((t) => actionTokens.has(t)).length;
      const overlapRatio = lineTokens.length > 0 ? overlapCount / lineTokens.length : 0;
      const isSubstantialInventedSpeech =
        (silentOrContinueAction && lineWords.length >= 6) ||
        (!silentOrContinueAction && lineWords.length >= 12 && overlapRatio < 0.35);

      if (isSubstantialInventedSpeech) {
        flaggedAgency = true;
        violations.push({
          code: 'unprompted_protagonist_dialogue_agency',
          message: `AI manufactured unprompted spoken dialogue for the player character (${identity.protagonistName}) that was not supplied by the player's action.`,
          excerpt: `${line.speaker}: "${lineText.slice(0, 180)}"`,
          correctionFeedback: [
            `PLAYER-CHARACTER AGENCY VIOLATION DETECTED:`,
            `- Do NOT write invented spoken dialogue or speeches under ${identity.protagonistName}'s name.`,
            `- Respond with NPC dialogue and grounded third-person narration instead, leaving ${identity.protagonistName}'s words and decisions to the player.`,
          ].join('\n'),
        });
      }
    }
  }

  // B. Also inspect narration sentences attributing ungrounded personal/family history to the protagonist
  if (!flaggedPersonalHistory) {
    const narrationBlocks = collectTurnNarrationBlocks(params.turn);
    const proEsc = identity.firstName
      ? identity.firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      : '';
    const protagonistPossessiveRe = proEsc
      ? new RegExp(
          `\\b(?:your|my|${proEsc}(?:['’]s)?)\\s+(?:own\\s+)?(${GENERIC_KINSHIP_TERMS.join(
            '|'
          )})\\b`,
          'i'
        )
      : new RegExp(`\\b(?:your|my)\\s+(?:own\\s+)?(${GENERIC_KINSHIP_TERMS.join('|')})\\b`, 'i');
    const protagonistThirdPersonSubjectRe = proEsc
      ? new RegExp(
          `\\b${proEsc}\\b[^.!?]{0,90}\\b(?:her|his|their)\\s+(?:own\\s+)?(${GENERIC_KINSHIP_TERMS.join(
            '|'
          )})\\b`,
          'i'
        )
      : null;

    for (const block of narrationBlocks) {
      for (const sentence of splitSentences(block)) {
        const m =
          sentence.match(protagonistPossessiveRe) ||
          (protagonistThirdPersonSubjectRe ? sentence.match(protagonistThirdPersonSubjectRe) : null);
        if (!m) continue;
        if (!PAST_EVENT_PREDICATE_REGEX.test(sentence)) continue;
        const groundCheck = isProtagonistPersonalHistoryClaimGrounded({
          claimText: sentence,
          kinshipTerm: m[1],
          verifiedCorpusLower,
          protagonistIdentity: identity,
          knownNpcNames,
        });
        if (!groundCheck.grounded) {
          flaggedPersonalHistory = true;
          violations.push({
            code: 'fabricated_protagonist_personal_history',
            message: `Narration fabricates unestablished personal/family history for ${identity.protagonistName} (${groundCheck.ungroundedDetails.join(
              ', '
            )}) not present in authoritative player/story records.`,
            excerpt: sentence.slice(0, 180),
            correctionFeedback: [
              `FABRICATED PLAYER-CHARACTER HISTORY IN NARRATION:`,
              `- Remove the unestablished personal/family history attributed to ${identity.protagonistName} (${groundCheck.ungroundedDetails.join(
                ', '
              )}).`,
              `- Leave unestablished facts about ${identity.protagonistName}'s family or past unknown.`,
            ].join('\n'),
          });
          break;
        }
      }
      if (flaggedPersonalHistory) break;
    }
  }

  return violations;
}

/**
 * Classifies an incoming Story Memory fact, event, or relationship update with structured
 * provenance & epistemic reliability BEFORE committing it to Story Memory.
 *
 * Guarantees:
 * - Never auto-promotes uncorroborated AI claims about the protagonist's personal/family history
 *   or speculative dialogue claims into `confidence: 'confirmed'` + `doNotRequestion: true`.
 * - Non-destructive: flagged records are stored cleanly with `provenance: 'ai_claim_unverified'`
 *   and `needsReview: true` so the player can review, confirm, edit, or remove them.
 */
export function classifyIncomingMemoryProvenance(params: {
  summary: string;
  details?: string;
  subjectsOrParticipants?: string[];
  playerAction?: string;
  explicitConfidence?: MemoryConfidenceStatus;
  explicitProvenance?: MemoryProvenance;
  explicitEpistemicStatus?: MemoryEpistemicStatus;
  forceNeedsReview?: boolean;
  extractedFromLegacy?: boolean;
  isRecallOnly?: boolean;
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeBook?: BookRecord | null;
  storyBibleText?: string;
  existingMemory?: StoryMemoryState | null;
  knownNpcNames?: string[];
}): IncomingMemoryProvenanceDecision {
  const combined = `${params.summary || ''} ${params.details || ''}`.trim();
  const identity = resolveProtagonistIdentityTokens(
    params.playerCharacterProfile,
    params.activeBook
  );

  // 1. Respect explicit imported canon / player input provenance when provided by trusted callers
  if (params.explicitProvenance === 'imported_canon') {
    return {
      provenance: 'imported_canon',
      epistemicStatus: params.explicitEpistemicStatus || 'occurred',
      confidence: params.explicitConfidence || 'confirmed',
      needsReview: Boolean(params.forceNeedsReview),
      allowDoNotRequestion: !params.forceNeedsReview,
      reason: 'Explicit imported canon entry.',
    };
  }

  // 2. Check if directly established by the player's own submitted action
  const playerActionClean = normalizeText(params.playerAction);
  if (playerActionClean && !isContinueOrSilentAction(playerActionClean)) {
    const actionTokens = new Set(tokenizeSignificant(playerActionClean));
    const summaryTokens = tokenizeSignificant(combined);
    const matchedInAction = summaryTokens.filter((t) => actionTokens.has(t)).length;
    if (
      summaryTokens.length > 0 &&
      matchedInAction >= Math.min(3, Math.max(2, Math.ceil(summaryTokens.length * 0.45)))
    ) {
      return {
        provenance: 'player_input',
        epistemicStatus: 'occurred',
        confidence: 'confirmed',
        needsReview: false,
        allowDoNotRequestion: true,
        reason: 'Directly grounded in player-submitted action.',
      };
    }
  }

  // 3. Check for speculative / belief / rumor / uncertain wording
  if (SPECULATIVE_MEMORY_REGEX.test(combined)) {
    const isBelief = /\b(believes?|thinks?\s+that|suspects?|claims?\s+that|claimed\s+to)\b/i.test(
      combined
    );
    return {
      provenance: 'speculative',
      epistemicStatus: isBelief ? 'character_belief' : 'uncertain',
      confidence: 'inferred',
      needsReview: true,
      allowDoNotRequestion: false,
      reason: 'Contains speculative, uncertain, or unverified belief phrasing.',
    };
  }

  // 4. Check for uncorroborated protagonist personal/family history claims
  const mentionsProtagonist = Boolean(
    (identity.firstName &&
      identity.firstName.length >= 3 &&
      new RegExp(`\\b${identity.firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(
        combined
      )) ||
      (params.subjectsOrParticipants || []).some((p) => isSpeakerProtagonist(p, identity)) ||
      /\b(protagonist|player(?:'s)?)\b/i.test(combined)
  );
  const kinMatch = combined.match(KINSHIP_REGEX);

  if (mentionsProtagonist && kinMatch) {
    const verifiedCorpus = buildVerifiedProtagonistGroundingText({
      playerCharacterProfile: params.playerCharacterProfile,
      activeBook: params.activeBook,
      storyBibleText: params.storyBibleText,
      storyMemory: params.existingMemory,
      playerAction: params.playerAction,
    });
    const groundCheck = isProtagonistPersonalHistoryClaimGrounded({
      claimText: combined,
      kinshipTerm: kinMatch[1],
      verifiedCorpusLower: verifiedCorpus.toLowerCase(),
      protagonistIdentity: identity,
      knownNpcNames: params.knownNpcNames || [],
    });

    if (!groundCheck.grounded) {
      return {
        provenance: 'ai_claim_unverified',
        epistemicStatus: 'character_claim',
        confidence: 'needs_review',
        needsReview: true,
        allowDoNotRequestion: false,
        reason: `Uncorroborated protagonist personal/family history claim (${groundCheck.ungroundedDetails.join(
          ', '
        )}); held for player review instead of promoting to confirmed memory.`,
      };
    }
  }

  // 5. Legacy / forced-review fallback
  if (params.forceNeedsReview) {
    return {
      provenance: params.extractedFromLegacy ? 'imported_canon' : 'ai_claim_unverified',
      epistemicStatus: params.extractedFromLegacy ? 'occurred' : 'character_claim',
      confidence: params.explicitConfidence || 'needs_review',
      needsReview: true,
      allowDoNotRequestion: false,
      reason: 'Flagged for player review.',
    };
  }

  // 6. Standard verified in-scene event/fact
  return {
    provenance: params.explicitProvenance || 'verified_story_event',
    epistemicStatus:
      params.explicitEpistemicStatus || (params.isRecallOnly ? 'character_claim' : 'occurred'),
    confidence: params.explicitConfidence || 'confirmed',
    needsReview: false,
    allowDoNotRequestion: !params.isRecallOnly,
    reason: 'Witnessed in-scene story event.',
  };
}
