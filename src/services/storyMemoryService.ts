import {
  BookRecord,
  CharacterAsset,
  CharacterFact,
  CharacterKnowledgeAcquisition,
  CharacterKnowledgeItem,
  CharacterKnowledgeState,
  ImportedMessage,
  ImportedStoryRecord,
  MemoryAgreementStatus,
  MemoryConfidenceStatus,
  RelationshipDevelopmentMemory,
  RelationshipDevelopmentType,
  SceneConfig,
  StoryAgreementMemory,
  StoryEventCategory,
  StoryEventMemory,
  StoryFactCategory,
  StoryFactMemory,
  StoryMemoryState,
  StoryTurn,
  TurnMemoryUpdatePayload,
} from '../types/vn';
import { HistoryTurnInput } from './aiOrchestrator';
import { normalizeAssetSlug, resolveCharacterAsset } from './assetMatcher';

export interface CharacterResolverContext {
  characters?: CharacterAsset[];
  characterProfiles?: CharacterFact[];
  detectedCharacters?: string[];
  playerCharacterProfile?: { name?: string; attributes?: Record<string, string> } | null;
}

export interface MemoryRetrievalResult {
  promptSection: string;
  retrievedMemoryCount: number;
  charactersScoped: string[];
  agreementsIncluded: StoryAgreementMemory[];
  factsIncluded: StoryFactMemory[];
  eventsIncluded: StoryEventMemory[];
  relationshipsIncluded: RelationshipDevelopmentMemory[];
  knowledgeBoundariesApplied: Array<{ characterName: string; knowsCount: number; unawareCount: number }>;
  summaryPreview: string;
}

const NON_CHARACTER_LABELS = new Set([
  '',
  'narrator',
  'narrative',
  'narration',
  'assistant',
  'system',
  'model',
  'user',
  'speaker',
  'unspecified',
  'unknown',
  'everyone',
  'all',
  'nobody',
]);

export function createEmptyStoryMemoryState(timestamp = Date.now()): StoryMemoryState {
  return {
    version: 1,
    updatedAt: timestamp,
    agreements: [],
    facts: [],
    events: [],
    characterKnowledge: {},
    relationships: [],
  };
}

export function normalizeMemoryText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeSimilarity(text: string): Set<string> {
  const stopWords = new Set([
    'the',
    'a',
    'an',
    'to',
    'of',
    'and',
    'or',
    'in',
    'on',
    'at',
    'for',
    'with',
    'that',
    'this',
    'they',
    'she',
    'he',
    'you',
    'will',
    'would',
    'agreed',
    'agreement',
    'promise',
    'deal',
  ]);
  const tokens = normalizeMemoryText(text)
    .split(' ')
    .filter((w) => w.length >= 3 && !stopWords.has(w));
  return new Set(tokens);
}

export function areMemorySummariesSimilar(a: string, b: string): boolean {
  const na = normalizeMemoryText(a);
  const nb = normalizeMemoryText(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 16 && nb.length >= 16 && (na.includes(nb) || nb.includes(na))) {
    return true;
  }
  const ta = tokenizeSimilarity(a);
  const tb = tokenizeSimilarity(b);
  if (ta.size < 2 || tb.size < 2) return false;
  let overlap = 0;
  for (const t of ta) {
    if (tb.has(t)) overlap++;
  }
  const minSize = Math.min(ta.size, tb.size);
  return overlap / minSize >= 0.72;
}

export function getProtagonistDisplayName(ctx: CharacterResolverContext): string {
  const raw = ctx.playerCharacterProfile?.name?.trim();
  if (raw) return raw;
  const protagonistAsset = (ctx.characters || []).find((c) => c.role === 'protagonist');
  if (protagonistAsset?.name?.trim()) return protagonistAsset.name.trim();
  return 'Player';
}

export function resolveCanonicalEntityName(
  rawName: string | undefined | null,
  ctx: CharacterResolverContext
): { key: string; displayName: string; characterId?: string; isProtagonist: boolean } | null {
  const trimmed = (rawName || '').trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (NON_CHARACTER_LABELS.has(lower)) return null;

  const protagonistName = getProtagonistDisplayName(ctx);
  const protagonistFirst = protagonistName.toLowerCase().split(/\s+/)[0];

  if (
    lower === 'you' ||
    lower === 'player' ||
    lower === 'protagonist' ||
    lower === 'mc' ||
    lower === 'the player' ||
    (protagonistName !== 'Player' &&
      (lower === protagonistName.toLowerCase() ||
        (protagonistFirst && protagonistFirst.length >= 2 && lower === protagonistFirst)))
  ) {
    return {
      key: normalizeAssetSlug(protagonistName) || 'player',
      displayName: protagonistName,
      isProtagonist: true,
    };
  }

  const chars = ctx.characters || [];
  if (chars.length > 0) {
    const matched = resolveCharacterAsset(trimmed, trimmed, chars);
    if (matched) {
      return {
        key: normalizeAssetSlug(matched.id || matched.name) || matched.id,
        displayName: matched.name,
        characterId: matched.id,
        isProtagonist: matched.role === 'protagonist',
      };
    }
    // Check unique first/token match
    const singleToken = lower.replace(/[^a-z0-9'-]/g, '');
    if (singleToken && !lower.includes(' ')) {
      const tokenMatches = chars.filter((c) => {
        const nameTokens = c.name.toLowerCase().split(/\s+/);
        const aliasTokens = (c.aliases || []).flatMap((a) => a.toLowerCase().split(/\s+/));
        return nameTokens.includes(singleToken) || aliasTokens.includes(singleToken);
      });
      if (tokenMatches.length === 1) {
        const m = tokenMatches[0];
        return {
          key: normalizeAssetSlug(m.id || m.name) || m.id,
          displayName: m.name,
          characterId: m.id,
          isProtagonist: m.role === 'protagonist',
        };
      }
    }
  }

  // Check profiles / detectedCharacters for canonical full name match
  const allNamed = [
    ...(ctx.characterProfiles || []).map((p) => p.name),
    ...(ctx.detectedCharacters || []),
  ].filter(Boolean);

  for (const cand of allNamed) {
    const cTrim = cand.trim();
    const cLower = cTrim.toLowerCase();
    if (cLower === lower || (!lower.includes(' ') && cLower.split(/\s+/).includes(lower))) {
      return {
        key: normalizeAssetSlug(cTrim) || lower,
        displayName: cTrim,
        isProtagonist: false,
      };
    }
  }

  const slug = normalizeAssetSlug(trimmed);
  if (!slug) return null;
  return {
    key: slug,
    displayName: trimmed,
    isProtagonist: false,
  };
}

function normalizeParticipantList(
  names: (string | undefined | null)[] | undefined,
  ctx: CharacterResolverContext
): string[] {
  const seenKeys = new Set<string>();
  const result: string[] = [];
  for (const raw of names || []) {
    const resolved = resolveCanonicalEntityName(raw, ctx);
    if (!resolved) continue;
    if (!seenKeys.has(resolved.key)) {
      seenKeys.add(resolved.key);
      result.push(resolved.displayName);
    }
  }
  return result;
}

function getOrCreateCharacterKnowledge(
  memory: StoryMemoryState,
  rawName: string,
  ctx: CharacterResolverContext,
  timestamp: number
): CharacterKnowledgeState | null {
  const resolved = resolveCanonicalEntityName(rawName, ctx);
  if (!resolved) return null;
  const existing = memory.characterKnowledge[resolved.key];
  if (existing) {
    return existing;
  }
  const created: CharacterKnowledgeState = {
    characterKey: resolved.key,
    ...(resolved.characterId ? { characterId: resolved.characterId } : {}),
    characterName: resolved.displayName,
    knownFacts: [],
    beliefs: [],
    unawareOf: [],
    obligations: [],
    updatedAt: timestamp,
  };
  memory.characterKnowledge[resolved.key] = created;
  return created;
}

function appendUniqueString(list: string[] | undefined, value: string): string[] {
  const clean = (value || '').trim();
  if (!clean) return list ? [...list] : [];
  const base = list ? [...list] : [];
  const normClean = normalizeMemoryText(clean);
  if (base.some((item) => normalizeMemoryText(item) === normClean || areMemorySummariesSimilar(item, clean))) {
    return base;
  }
  base.push(clean);
  return base;
}

function mergeStringArrays(a: string[] | undefined, b: string[] | undefined): string[] {
  let out = [...(a || [])];
  for (const item of b || []) {
    out = appendUniqueString(out, item);
  }
  return out;
}

function appendKnowledgeFactToCharacter(
  state: CharacterKnowledgeState,
  item: {
    factId?: string;
    summary: string;
    acquisition: CharacterKnowledgeAcquisition;
    sourceCharacter?: string;
    turnId?: string;
    sourceMessageIds?: string[];
    confidence?: MemoryConfidenceStatus;
    evidenceQuote?: string;
    chronologicalOrder?: number;
    extractedFromLegacy?: boolean;
    needsReview?: boolean;
    timestamp: number;
  }
): void {
  const clean = (item.summary || '').trim();
  if (!clean) return;
  const dup = state.knownFacts.find(
    (kf) =>
      (item.factId && kf.factId === item.factId) ||
      areMemorySummariesSimilar(kf.summary, clean)
  );
  if (dup) {
    if (!dup.factId && item.factId) dup.factId = item.factId;
    if (item.sourceMessageIds?.length) {
      dup.sourceMessageIds = Array.from(new Set([...(dup.sourceMessageIds || []), ...item.sourceMessageIds]));
    }
    return;
  }
  const newEntry: CharacterKnowledgeItem = {
    id: `ck_${state.characterKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ...(item.factId ? { factId: item.factId } : {}),
    summary: clean,
    acquisition: item.acquisition,
    ...(item.sourceCharacter ? { sourceCharacter: item.sourceCharacter } : {}),
    ...(item.turnId ? { turnId: item.turnId } : {}),
    ...(item.sourceMessageIds?.length ? { sourceMessageIds: [...item.sourceMessageIds] } : {}),
    ...(item.confidence ? { confidence: item.confidence } : {}),
    ...(item.evidenceQuote ? { evidenceQuote: item.evidenceQuote } : {}),
    ...(typeof item.chronologicalOrder === 'number' ? { chronologicalOrder: item.chronologicalOrder } : {}),
    ...(item.extractedFromLegacy ? { extractedFromLegacy: true } : {}),
    ...(item.needsReview ? { needsReview: true } : {}),
    timestamp: item.timestamp,
  };
  state.knownFacts.push(newEntry);
  // Remove matching unawareOf entries now that they know
  state.unawareOf = state.unawareOf.filter((u) => !areMemorySummariesSimilar(u, clean));
  state.updatedAt = item.timestamp;
}

function getAllKnownCastNames(
  memory: StoryMemoryState,
  ctx: CharacterResolverContext
): Array<{ key: string; displayName: string; characterId?: string; isProtagonist: boolean }> {
  const byKey = new Map<
    string,
    { key: string; displayName: string; characterId?: string; isProtagonist: boolean }
  >();

  const register = (raw: string | undefined | null) => {
    const r = resolveCanonicalEntityName(raw, ctx);
    if (r && !byKey.has(r.key)) {
      byKey.set(r.key, r);
    }
  };

  register(getProtagonistDisplayName(ctx));
  for (const c of ctx.characters || []) register(c.name);
  for (const p of ctx.characterProfiles || []) register(p.name);
  for (const d of ctx.detectedCharacters || []) register(d);
  for (const ck of Object.values(memory.characterKnowledge || {})) {
    byKey.set(ck.characterKey, {
      key: ck.characterKey,
      displayName: ck.characterName,
      characterId: ck.characterId,
      isProtagonist: false,
    });
  }
  return Array.from(byKey.values());
}

/**
 * Computes which characters were physically present / spoken in a turn.
 * Always includes protagonist unless strictly absent, plus turn.characters and spoken dialogue speakers.
 */
export function collectWitnessesFromTurn(
  turn: StoryTurn,
  ctx: CharacterResolverContext
): string[] {
  const candidates: string[] = [getProtagonistDisplayName(ctx)];
  for (const ch of turn.characters || []) {
    if (ch.characterName) candidates.push(ch.characterName);
    else if (ch.characterId) candidates.push(ch.characterId);
  }
  if (turn.speaker && !NON_CHARACTER_LABELS.has(turn.speaker.toLowerCase().trim())) {
    candidates.push(turn.speaker);
  }
  for (const seg of turn.segments || []) {
    if (seg.speaker && !NON_CHARACTER_LABELS.has(seg.speaker.toLowerCase().trim())) {
      candidates.push(seg.speaker);
    }
  }
  return normalizeParticipantList(candidates, ctx);
}

/**
 * Finds canonical character names explicitly referenced in prose or dialogue.
 * Only matches registered/detected/profiled story characters to avoid false positives.
 */
export function collectNamedCharactersInText(
  text: string,
  ctx: CharacterResolverContext
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const candidates: string[] = [];
  const allCast = [
    getProtagonistDisplayName(ctx),
    ...(ctx.characters || []).map((c) => c.name),
    ...(ctx.characterProfiles || []).map((p) => p.name),
    ...(ctx.detectedCharacters || []),
  ].filter(Boolean);

  const uniqueCast = Array.from(new Set(allCast.map((n) => n.trim()).filter(Boolean)));
  for (const fullName of uniqueCast) {
    if (NON_CHARACTER_LABELS.has(fullName.toLowerCase())) continue;
    const escapedFull = fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const fullRe = new RegExp(`\\b${escapedFull}\\b`, 'i');
    if (fullRe.test(clean)) {
      candidates.push(fullName);
      continue;
    }
    const firstWord = fullName.split(/\s+/)[0];
    if (firstWord && firstWord.length >= 4) {
      const escapedFirst = firstWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const firstRe = new RegExp(`\\b${escapedFirst}\\b`, 'i');
      if (firstRe.test(clean)) {
        candidates.push(fullName);
      }
    }
  }
  return normalizeParticipantList(candidates, ctx);
}

/**
 * Extracts a physical setting / location phrase ONLY when explicitly stated in the beat text.
 * Returns undefined rather than inventing or guessing unmentioned details.
 */
export function extractExplicitSettingPhraseFromText(text: string): string | undefined {
  const clean = (text || '').trim();
  if (!clean) return undefined;
  const settingMatch = clean.match(
    /\b(?:in|inside|into|on|aboard|at|through)\s+(?:the|a|an)\s+((?:[A-Z][a-zA-Z0-9'’-]+\s+){0,3}(?:carriage|compartment|train|express|corridor|hall|library|courtyard|classroom|dormitory|common room|station|platform|shop|village|woods|forest|grounds|office|infirmary|observatory|greenhouse|dungeon|tower|kitchen|bridge|deck|street|cafe|inn|tavern))\b/
  );
  if (settingMatch && settingMatch[1]) {
    return settingMatch[1].trim().replace(/\s+/g, ' ');
  }
  const bareLocMatch = clean.match(
    /\b(Hogwarts Express(?:\s+(?:carriage|compartment))?|Platform\s+9(?:¾|3\/4)|Great Hall|Hogwarts Library|Forbidden Forest|King's Cross(?:\s+Station)?|Leaky Cauldron|Diagon Alley|Hogsmeade|Three Broomsticks)\b/i
  );
  if (bareLocMatch && bareLocMatch[1]) {
    return bareLocMatch[1].trim();
  }
  return undefined;
}

/**
 * Deterministic conservative extractor when AI doesn't return explicit `memoryUpdates`,
 * and used during non-destructive historical backfill across saved conversation turns.
 * Strictly avoids fabricating unstated details and tags confidence levels conservatively.
 */
export function detectConservativeMemoryUpdatesFromBeat(params: {
  playerAction?: string;
  turnText: string;
  witnesses: string[];
  ctx: CharacterResolverContext;
  markUncertainAsNeedsReview?: boolean;
  locationHint?: string;
}): TurnMemoryUpdatePayload {
  const updates: TurnMemoryUpdatePayload = {
    agreements: [],
    facts: [],
    events: [],
    characterKnowledge: [],
    relationships: [],
  };

  const fullText = [params.playerAction, params.turnText].filter(Boolean).join('\n').trim();
  if (!fullText) return updates;

  const protagonistName = getProtagonistDisplayName(params.ctx);
  const nonProtagonistWitnesses = params.witnesses.filter(
    (w) => normalizeAssetSlug(w) !== normalizeAssetSlug(protagonistName)
  );
  const otherPartner = nonProtagonistWitnesses[0];

  // 1. Detect explicit player revelation of identity (name, house, blood status, etc.)
  const nameRevealMatch = (params.playerAction || '').match(
    /(?:my name is|i am called|i'm called|call me)\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?)/i
  );
  if (nameRevealMatch && nameRevealMatch[1]) {
    updates.facts!.push({
      category: 'revealed_info',
      summary: `${protagonistName}'s name is ${nameRevealMatch[1].trim()} (revealed to ${
        nonProtagonistWitnesses.length > 0 ? nonProtagonistWitnesses.join(', ') : 'the scene'
      }).`,
      subjects: [protagonistName],
      knownBy: params.witnesses,
      doNotRequestion: true,
      confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'confirmed',
      evidenceQuote: nameRevealMatch[0].slice(0, 180),
    });
  }

  const houseRevealMatch = (params.playerAction || '').match(
    /\b(?:i am in|i'm in|sorted into|belong to|my house is)\s+(Slytherin|Gryffindor|Ravenclaw|Hufflepuff)\b/i
  );
  if (houseRevealMatch && houseRevealMatch[1]) {
    updates.facts!.push({
      category: 'revealed_info',
      summary: `${protagonistName} is in ${houseRevealMatch[1]} House.`,
      subjects: [protagonistName],
      knownBy: params.witnesses,
      doNotRequestion: true,
      confidence: 'confirmed',
      evidenceQuote: houseRevealMatch[0].slice(0, 180),
    });
  }

  // Split beat into clean sentences for conservative clause-level inspection
  const sentences = fullText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10);

  const settingFromText =
    extractExplicitSettingPhraseFromText(fullText) ||
    (params.locationHint &&
    params.locationHint !== 'Runtime Scene' &&
    params.locationHint !== 'Current Story Scene' &&
    params.locationHint !== 'Unspecified'
      ? params.locationHint
      : undefined);

  // 2. Detect explicit first meetings, introductions & shared encounters
  const explicitMeetRe =
    /\b(?:first\s+met|met\s+(?:with)?|introduced\s+(?:herself|himself|themselves|myself)|bumped\s+into|came\s+across|sat\s+(?:across\s+from|beside|with|next\s+to)|shared\s+(?:a|the)\s+(?:carriage|compartment|table|ride|seat)|joined\s+(?:you|me|us|her|him|[A-Z][a-z]+)|greeted)\b/i;
  const selfIntroRe =
    /\b(?:I['’]?m|I\s+am|My\s+name\s+is)\s+([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+)?)/;

  const encounteredPartners = new Set<string>(nonProtagonistWitnesses);
  let encounterEvidenceQuote: string | undefined;
  let encounterConfidence: MemoryConfidenceStatus = 'inferred';

  for (const s of sentences) {
    if (explicitMeetRe.test(s)) {
      const mentionedInSentence = collectNamedCharactersInText(s, params.ctx).filter(
        (n) => normalizeAssetSlug(n) !== normalizeAssetSlug(protagonistName)
      );
      if (mentionedInSentence.length > 0 || nonProtagonistWitnesses.length > 0) {
        for (const m of mentionedInSentence) encounteredPartners.add(m);
        if (!encounterEvidenceQuote) encounterEvidenceQuote = s.slice(0, 180);
        encounterConfidence = 'confirmed';
      }
    }
    const selfMatch = s.match(selfIntroRe);
    if (selfMatch && selfMatch[1]) {
      const resolvedIntro = resolveCanonicalEntityName(selfMatch[1], params.ctx);
      if (resolvedIntro && !resolvedIntro.isProtagonist) {
        encounteredPartners.add(resolvedIntro.displayName);
        if (!encounterEvidenceQuote) encounterEvidenceQuote = s.slice(0, 180);
        encounterConfidence = 'confirmed';
      }
    }
  }

  // Also check if turnText names a registered/known NPC directly speaking or acting alongside a physical setting
  if (encounteredPartners.size > 0 && (encounterConfidence === 'confirmed' || settingFromText)) {
    for (const partner of encounteredPartners) {
      const locSuffix = settingFromText ? ` in ${/^(?:the|a|an)\b/i.test(settingFromText) ? settingFromText : `the ${settingFromText}`}` : '';
      const encounterSummary = `${protagonistName} met and interacted with ${partner}${locSuffix}.`;
      const participants = normalizeParticipantList([protagonistName, partner], params.ctx);
      const quote =
        encounterEvidenceQuote ||
        sentences.find((s) => s.toLowerCase().includes(partner.split(' ')[0].toLowerCase()))?.slice(0, 180) ||
        fullText.slice(0, 180);

      updates.events!.push({
        category: 'event',
        summary: encounterSummary,
        participants,
        witnessedBy: params.witnesses.length > 0 ? params.witnesses : participants,
        resolved: true,
        confidence: encounterConfidence,
        evidenceQuote: quote,
      });

      updates.relationships!.push({
        participants,
        type: 'shared_experience',
        summary: `${protagonistName} and ${partner} shared an encounter${locSuffix}.`,
        confidence: encounterConfidence,
        evidenceQuote: quote,
      });
    }
  }

  // 3. Detect revealed secrets, discoveries & key decisions (conservatively scoped to witnesses)
  const secretOrRevealRe =
    /\b(confess(?:ed)?|secret(?:ly)?|whispered|admitted\s+that|revealed\s+that|told\s+(?:you|me|him|her)\s+in\s+confidence|nobody\s+else\s+knows|between\s+us)\b/i;
  const discoveryRe =
    /\b(discovered\s+that|found\s+out\s+that|uncovered|noticed\s+that|realized\s+that)\b/i;
  const unresolvedTaskRe =
    /\b(need\s+to\s+find|must\s+(?:find|stop|protect|deliver|meet|investigate)|agreed\s+to\s+meet\s+later|have\s+to\s+deliver|owed\s+(?:a|one)\s+favor)\b/i;

  for (const s of sentences) {
    if (secretOrRevealRe.test(s)) {
      const isPrivateSecret = /\b(secret|whispered|confidence|nobody else knows|between us)\b/i.test(s);
      updates.facts!.push({
        category: isPrivateSecret ? 'secret' : 'revealed_info',
        summary: s.slice(0, 220),
        subjects: collectNamedCharactersInText(s, params.ctx),
        knownBy: params.witnesses,
        doNotRequestion: true,
        confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'inferred',
        evidenceQuote: s.slice(0, 180),
      });
    } else if (discoveryRe.test(s)) {
      updates.facts!.push({
        category: 'discovery',
        summary: s.slice(0, 220),
        subjects: collectNamedCharactersInText(s, params.ctx),
        knownBy: params.witnesses,
        doNotRequestion: true,
        confidence: params.markUncertainAsNeedsReview ? 'inferred' : 'confirmed',
        evidenceQuote: s.slice(0, 180),
      });
    }
    if (unresolvedTaskRe.test(s)) {
      updates.events!.push({
        category: 'unresolved_task',
        summary: s.slice(0, 220),
        participants: params.witnesses,
        witnessedBy: params.witnesses,
        resolved: false,
        confidence: 'inferred',
        evidenceQuote: s.slice(0, 180),
      });
    }
  }

  // 4. Detect explicit agreements / proposals / fulfillment / breach ONLY when unambiguous
  const agreementContextRe =
    /\b(deal|bargain|pact|truce|alliance|promise|swear|vow|agree(?:d|ment)?|favor|favour|terms|in exchange|cover for)\b/i;
  const acceptanceRe =
    /\b(you have a deal|it'?s a deal|we have a deal|you have my word|i agree|agreed|i promise|i swear|count me in|then we agree|accepted|handshake|shook hands)\b/i;
  const proposalOnlyRe =
    /\b(what if we|shall we make a deal|propose a deal|offer you|would you agree|make you a deal|how about a deal|if you help me|right\?)\b/i;
  const fulfillRe =
    /\b(kept (?:my|your|his|her|our) (?:word|promise)|fulfilled the (?:deal|agreement|bargain)|held up (?:my|your|his|her) end)\b/i;
  const breakRe =
    /\b(broke (?:my|your|his|her|our) (?:word|promise|deal)|betrayed the (?:deal|agreement|pact)|backed out of the (?:deal|agreement)|violated the agreement)\b/i;

  for (const s of sentences) {
    if (!agreementContextRe.test(s) && !acceptanceRe.test(s) && !fulfillRe.test(s) && !breakRe.test(s)) {
      continue;
    }

    const participants = otherPartner
      ? [protagonistName, otherPartner]
      : params.witnesses.slice(0, 2);
    if (participants.length < 2) continue;

    if (breakRe.test(s)) {
      updates.agreements!.push({
        participants,
        summary: s.slice(0, 220),
        status: 'broken',
        reason: s.slice(0, 180),
        confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'confirmed',
        evidenceQuote: s.slice(0, 180),
      });
    } else if (fulfillRe.test(s)) {
      updates.agreements!.push({
        participants,
        summary: s.slice(0, 220),
        status: 'fulfilled',
        reason: s.slice(0, 180),
        confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'confirmed',
        evidenceQuote: s.slice(0, 180),
      });
    } else if (proposalOnlyRe.test(s) && !/\b(?:i agree|we have a deal|it'?s a deal|you have my word)\b/i.test(s)) {
      updates.agreements!.push({
        participants,
        summary: s.slice(0, 220),
        status: 'proposed',
        reason: 'Proposed; awaiting explicit acceptance',
        confidence: 'needs_review',
        evidenceQuote: s.slice(0, 180),
      });
    } else if (acceptanceRe.test(s)) {
      updates.agreements!.push({
        participants,
        summary: s.slice(0, 220),
        status: 'active',
        reason: 'Explicitly accepted in conversation',
        confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'confirmed',
        evidenceQuote: s.slice(0, 180),
      });
    }
  }

  return updates;
}

/**
 * Merges structured memory updates from a single committed turn into StoryMemoryState.
 * Guarantees:
 * - Clones cleanly (never mutates prior state in-place across books/sessions).
 * - Distinguishes proposals (`proposed`) from accepted deals (`active`), preserving status history.
 * - Preserves `manualOverride` records against automatic overwrites.
 * - Preserves turn/message IDs (`sourceTurnIds`, `sourceMessageIds`).
 * - Enforces epistemic boundaries: absent characters never auto-learn private turn events.
 */
export function mergeTurnMemoryUpdates(params: {
  existingMemory?: StoryMemoryState | null;
  memoryUpdates?: TurnMemoryUpdatePayload | null;
  turn: StoryTurn;
  turnId: string;
  messageIds: string[];
  playerAction?: string;
  ctx: CharacterResolverContext;
  timestamp?: number;
  forceNeedsReview?: boolean;
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  extractedFromLegacy?: boolean;
  locationHint?: string;
}): { nextMemory: StoryMemoryState; updatesAppliedCount: number } {
  const ts = params.timestamp ?? Date.now();
  const nextMemory: StoryMemoryState = params.existingMemory
    ? JSON.parse(JSON.stringify(params.existingMemory))
    : createEmptyStoryMemoryState(ts);

  const witnesses = collectWitnessesFromTurn(params.turn, params.ctx);
  const witnessKeySet = new Set(
    witnesses
      .map((w) => resolveCanonicalEntityName(w, params.ctx)?.key)
      .filter((k): k is string => Boolean(k))
  );

  // Merge AI-reported updates with conservative deterministic verification when AI omitted updates
  const aiUpdates = params.memoryUpdates || {};
  const turnText = [
    params.turn.narration,
    params.turn.dialogue,
    ...(params.turn.segments || []).flatMap((seg) => [seg.narration, seg.text]),
  ]
    .filter(Boolean)
    .join('\n');

  const hasAnyAiUpdates = Boolean(
    (aiUpdates.agreements && aiUpdates.agreements.length > 0) ||
      (aiUpdates.facts && aiUpdates.facts.length > 0) ||
      (aiUpdates.events && aiUpdates.events.length > 0) ||
      (aiUpdates.characterKnowledge && aiUpdates.characterKnowledge.length > 0) ||
      (aiUpdates.relationships && aiUpdates.relationships.length > 0)
  );

  const fallbackUpdates = !hasAnyAiUpdates
    ? detectConservativeMemoryUpdatesFromBeat({
        playerAction: params.playerAction,
        turnText,
        witnesses,
        ctx: params.ctx,
        markUncertainAsNeedsReview: params.forceNeedsReview,
        locationHint: params.locationHint,
      })
    : {};

  const combinedUpdates: TurnMemoryUpdatePayload = {
    agreements: [...(aiUpdates.agreements || []), ...(fallbackUpdates.agreements || [])],
    facts: [...(aiUpdates.facts || []), ...(fallbackUpdates.facts || [])],
    events: [...(aiUpdates.events || []), ...(fallbackUpdates.events || [])],
    characterKnowledge: [...(aiUpdates.characterKnowledge || []), ...(fallbackUpdates.characterKnowledge || [])],
    relationships: [...(aiUpdates.relationships || []), ...(fallbackUpdates.relationships || [])],
  };

  let updatesAppliedCount = 0;

  // 1. Agreements & Promises
  for (const rawAg of combinedUpdates.agreements || []) {
    const summary = (rawAg?.summary || '').trim();
    if (!summary) continue;

    const validStatuses: MemoryAgreementStatus[] = [
      'proposed',
      'active',
      'fulfilled',
      'broken',
      'rejected',
    ];
    const targetStatus: MemoryAgreementStatus = validStatuses.includes(rawAg.status)
      ? rawAg.status
      : 'proposed';

    let participants = normalizeParticipantList(
      [...(rawAg.participants || []), rawAg.proposer, rawAg.accepter],
      params.ctx
    );
    if (participants.length === 0) {
      participants = witnesses.slice(0, 2);
    }

    const participantKeys = new Set(
      participants
        .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key)
        .filter((k): k is string => Boolean(k))
    );

    // Try finding an existing agreement with same/overlapping participants and similar summary or related transition
    const existing = nextMemory.agreements.find((ex) => {
      if (areMemorySummariesSimilar(ex.summary, summary)) return true;
      // Also allow status transitions ('fulfilled' | 'broken' | 'rejected' | 'active') targeting an open agreement with shared participants & topic overlap
      if (targetStatus !== 'proposed') {
        const exKeys = new Set(
          ex.participants
            .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key)
            .filter((k): k is string => Boolean(k))
        );
        const sharedParticipant = Array.from(participantKeys).some((k) => exKeys.has(k));
        if (sharedParticipant && (ex.status === 'proposed' || ex.status === 'active')) {
          const tA = tokenizeSimilarity(ex.summary);
          const tB = tokenizeSimilarity(summary);
          let overlap = 0;
          for (const t of tB) {
            if (tA.has(t)) overlap++;
          }
          if (overlap >= 2) return true;
        }
      }
      return false;
    });

    if (existing) {
      if (existing.manualOverride) {
        // Respect manual user overrides; just append turn provenance if absent
        if (!existing.sourceTurnIds.includes(params.turnId)) {
          existing.sourceTurnIds.push(params.turnId);
        }
        continue;
      }

      const prevStatus = existing.status;
      existing.participants = mergeStringArrays(existing.participants, participants);
      existing.conditions = mergeStringArrays(existing.conditions, rawAg.conditions);
      existing.obligations = mergeStringArrays(existing.obligations, rawAg.obligations);
      if (rawAg.consequences?.trim()) {
        existing.consequences = rawAg.consequences.trim();
      }
      if (rawAg.proposer?.trim() && !existing.proposer) {
        existing.proposer = resolveCanonicalEntityName(rawAg.proposer, params.ctx)?.displayName || rawAg.proposer.trim();
      }
      if (rawAg.accepter?.trim()) {
        existing.accepter = resolveCanonicalEntityName(rawAg.accepter, params.ctx)?.displayName || rawAg.accepter.trim();
      }

      // Valid lifecycle progression: proposed -> active -> fulfilled/broken; proposed -> rejected
      // Prevent regressing a fulfilled/broken agreement back to proposed/active automatically
      const isTerminal = prevStatus === 'fulfilled' || prevStatus === 'broken' || prevStatus === 'rejected';
      if (targetStatus !== prevStatus && (!isTerminal || targetStatus === 'broken' || targetStatus === 'fulfilled')) {
        existing.status = targetStatus;
        existing.statusHistory.push({
          status: targetStatus,
          reason: rawAg.reason?.trim() || `Updated during turn ${params.turnId}`,
          turnId: params.turnId,
          timestamp: ts,
        });
      }

      if (!existing.sourceTurnIds.includes(params.turnId)) {
        existing.sourceTurnIds.push(params.turnId);
      }
      for (const mid of params.messageIds) {
        if (!existing.sourceMessageIds.includes(mid)) existing.sourceMessageIds.push(mid);
      }
      existing.updatedAt = ts;
      updatesAppliedCount++;
    } else {
      const createdConfidence: MemoryConfidenceStatus =
        rawAg.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed');
      const createdNeedsReview = Boolean(
        createdConfidence === 'needs_review' ||
          (params.forceNeedsReview && createdConfidence !== 'confirmed')
      );
      const created: StoryAgreementMemory = {
        id: `agr_${ts}_${Math.random().toString(36).slice(2, 7)}`,
        participants,
        ...(rawAg.proposer
          ? { proposer: resolveCanonicalEntityName(rawAg.proposer, params.ctx)?.displayName || rawAg.proposer.trim() }
          : {}),
        ...(rawAg.accepter
          ? { accepter: resolveCanonicalEntityName(rawAg.accepter, params.ctx)?.displayName || rawAg.accepter.trim() }
          : {}),
        summary,
        conditions: mergeStringArrays([], rawAg.conditions),
        obligations: mergeStringArrays([], rawAg.obligations),
        ...(rawAg.consequences?.trim() ? { consequences: rawAg.consequences.trim() } : {}),
        status: targetStatus,
        statusHistory: [
          {
            status: targetStatus,
            reason: rawAg.reason?.trim() || 'Recorded from story turn',
            turnId: params.turnId,
            timestamp: ts,
          },
        ],
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        confidence: createdConfidence,
        ...(rawAg.evidenceQuote?.trim() ? { evidenceQuote: rawAg.evidenceQuote.trim().slice(0, 200) } : {}),
        ...(typeof params.chronologicalOrder === 'number'
          ? { chronologicalOrder: params.chronologicalOrder }
          : {}),
        ...(typeof params.sourceTurnIndex === 'number' ? { sourceTurnIndex: params.sourceTurnIndex } : {}),
        ...(params.extractedFromLegacy ? { extractedFromLegacy: true } : {}),
        ...(createdNeedsReview ? { needsReview: true } : {}),
        createdAt: ts,
        updatedAt: ts,
      };
      nextMemory.agreements.push(created);
      updatesAppliedCount++;
    }

    // Grant knowledge & obligations ONLY to agreement participants / present witnesses (NOT absent 3rd characters)
    const agreementLearners = normalizeParticipantList(
      [...participants, ...witnesses],
      params.ctx
    );
    const obligationsText = (rawAg.obligations || []).join('; ');
    for (const learner of agreementLearners) {
      const ck = getOrCreateCharacterKnowledge(nextMemory, learner, params.ctx, ts);
      if (!ck) continue;
      appendKnowledgeFactToCharacter(ck, {
        summary: `Agreement (${targetStatus}): ${summary}`,
        acquisition: participants.includes(learner) ? 'experienced' : 'witnessed',
        turnId: params.turnId,
        sourceMessageIds: params.messageIds,
        confidence: rawAg.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed'),
        evidenceQuote: rawAg.evidenceQuote,
        chronologicalOrder: params.chronologicalOrder,
        extractedFromLegacy: params.extractedFromLegacy,
        needsReview:
          rawAg.confidence === 'needs_review' ||
          Boolean(params.forceNeedsReview && rawAg.confidence !== 'confirmed'),
        timestamp: ts,
      });
      if (targetStatus === 'active' || targetStatus === 'proposed') {
        if (obligationsText) {
          ck.obligations = appendUniqueString(ck.obligations, `${summary} (${obligationsText})`);
        } else {
          ck.obligations = appendUniqueString(ck.obligations, `${targetStatus.toUpperCase()}: ${summary}`);
        }
      }
    }
  }

  // 2. Important Facts, Revealed Information, Secrets & Settled Decisions
  for (const rawFact of combinedUpdates.facts || []) {
    const summary = (rawFact?.summary || '').trim();
    if (!summary) continue;

    const category: StoryFactCategory =
      rawFact.category &&
      ['revealed_info', 'secret', 'discovery', 'decision', 'settled_fact'].includes(rawFact.category)
        ? rawFact.category
        : 'revealed_info';

    // Epistemic guard: Only characters physically present in this scene (or already explicit knownBy if validated against scene witnesses) can learn from this beat
    const requestedKnownBy = normalizeParticipantList(
      rawFact.knownBy && rawFact.knownBy.length > 0 ? rawFact.knownBy : witnesses,
      params.ctx
    );
    const verifiedKnownBy = requestedKnownBy.filter((name) => {
      const key = resolveCanonicalEntityName(name, params.ctx)?.key;
      return key ? witnessKeySet.has(key) : false;
    });
    const finalKnownBy = verifiedKnownBy.length > 0 ? verifiedKnownBy : witnesses;

    const subjects = normalizeParticipantList(rawFact.subjects, params.ctx);
    const knownKeys = new Set(
      finalKnownBy
        .map((n) => resolveCanonicalEntityName(n, params.ctx)?.key)
        .filter((k): k is string => Boolean(k))
    );

    const cast = getAllKnownCastNames(nextMemory, params.ctx);
    const derivedUnaware = cast
      .filter((c) => !knownKeys.has(c.key))
      .map((c) => c.displayName);
    const unawareCharacters = mergeStringArrays(
      rawFact.unawareCharacters
        ? normalizeParticipantList(rawFact.unawareCharacters, params.ctx).filter(
            (n) => !knownKeys.has(resolveCanonicalEntityName(n, params.ctx)?.key || '')
          )
        : [],
      derivedUnaware
    );

    const existingFact = nextMemory.facts.find((f) => areMemorySummariesSimilar(f.summary, summary));
    let targetFactId: string;

    if (existingFact) {
      if (existingFact.manualOverride) {
        if (!existingFact.sourceTurnIds.includes(params.turnId)) {
          existingFact.sourceTurnIds.push(params.turnId);
        }
        targetFactId = existingFact.id;
      } else {
        existingFact.knownBy = mergeStringArrays(existingFact.knownBy, finalKnownBy);
        const updatedKnownKeys = new Set(
          existingFact.knownBy
            .map((n) => resolveCanonicalEntityName(n, params.ctx)?.key)
            .filter((k): k is string => Boolean(k))
        );
        existingFact.unawareCharacters = (existingFact.unawareCharacters || []).filter(
          (u) => !updatedKnownKeys.has(resolveCanonicalEntityName(u, params.ctx)?.key || '')
        );
        existingFact.subjects = mergeStringArrays(existingFact.subjects, subjects);
        if (rawFact.details?.trim() && !existingFact.details) {
          existingFact.details = rawFact.details.trim();
        }
        if (rawFact.doNotRequestion) existingFact.doNotRequestion = true;
        if (!existingFact.sourceTurnIds.includes(params.turnId)) {
          existingFact.sourceTurnIds.push(params.turnId);
        }
        for (const mid of params.messageIds) {
          if (!existingFact.sourceMessageIds.includes(mid)) existingFact.sourceMessageIds.push(mid);
        }
        existingFact.updatedAt = ts;
        targetFactId = existingFact.id;
        updatesAppliedCount++;
      }
    } else {
      targetFactId = `fact_${ts}_${Math.random().toString(36).slice(2, 7)}`;
      const factConfidence: MemoryConfidenceStatus =
        rawFact.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed');
      const factNeedsReview = Boolean(
        factConfidence === 'needs_review' ||
          (params.forceNeedsReview && factConfidence !== 'confirmed')
      );
      nextMemory.facts.push({
        id: targetFactId,
        category,
        summary,
        ...(rawFact.details?.trim() ? { details: rawFact.details.trim() } : {}),
        subjects,
        knownBy: finalKnownBy,
        ...(unawareCharacters.length > 0 ? { unawareCharacters } : {}),
        doNotRequestion: Boolean(rawFact.doNotRequestion || category === 'revealed_info' || category === 'settled_fact'),
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        confidence: factConfidence,
        ...(rawFact.evidenceQuote?.trim() ? { evidenceQuote: rawFact.evidenceQuote.trim().slice(0, 200) } : {}),
        ...(typeof params.chronologicalOrder === 'number'
          ? { chronologicalOrder: params.chronologicalOrder }
          : {}),
        ...(typeof params.sourceTurnIndex === 'number' ? { sourceTurnIndex: params.sourceTurnIndex } : {}),
        ...(params.extractedFromLegacy ? { extractedFromLegacy: true } : {}),
        ...(factNeedsReview ? { needsReview: true } : {}),
        createdAt: ts,
        updatedAt: ts,
      });
      updatesAppliedCount++;
    }

    const factConfResolved: MemoryConfidenceStatus =
      rawFact.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed');
    for (const knower of finalKnownBy) {
      const ck = getOrCreateCharacterKnowledge(nextMemory, knower, params.ctx, ts);
      if (ck) {
        appendKnowledgeFactToCharacter(ck, {
          factId: targetFactId,
          summary,
          acquisition: 'witnessed',
          turnId: params.turnId,
          sourceMessageIds: params.messageIds,
          confidence: factConfResolved,
          evidenceQuote: rawFact.evidenceQuote,
          chronologicalOrder: params.chronologicalOrder,
          extractedFromLegacy: params.extractedFromLegacy,
          needsReview:
            factConfResolved === 'needs_review' ||
            Boolean(params.forceNeedsReview && factConfResolved !== 'confirmed'),
          timestamp: ts,
        });
      }
    }
  }

  // 3. Events, Consequences & Unresolved Tasks
  for (const rawEv of combinedUpdates.events || []) {
    const summary = (rawEv?.summary || '').trim();
    if (!summary) continue;

    const category: StoryEventCategory =
      rawEv.category && ['event', 'consequence', 'conflict', 'unresolved_task'].includes(rawEv.category)
        ? rawEv.category
        : 'event';

    const participants = normalizeParticipantList(rawEv.participants, params.ctx);
    const witnessedBy = normalizeParticipantList(
      rawEv.witnessedBy && rawEv.witnessedBy.length > 0 ? rawEv.witnessedBy : witnesses,
      params.ctx
    ).filter((n) => witnessKeySet.has(resolveCanonicalEntityName(n, params.ctx)?.key || ''));
    const finalWitnesses = witnessedBy.length > 0 ? witnessedBy : witnesses;

    const existingEv = nextMemory.events.find((e) => areMemorySummariesSimilar(e.summary, summary));
    if (existingEv) {
      if (existingEv.manualOverride) {
        if (!existingEv.sourceTurnIds.includes(params.turnId)) {
          existingEv.sourceTurnIds.push(params.turnId);
        }
        continue;
      }
      existingEv.consequences = mergeStringArrays(existingEv.consequences, rawEv.consequences);
      existingEv.participants = mergeStringArrays(existingEv.participants, participants);
      existingEv.witnessedBy = mergeStringArrays(existingEv.witnessedBy, finalWitnesses);
      if (typeof rawEv.resolved === 'boolean') {
        existingEv.resolved = rawEv.resolved;
      }
      if (rawEv.resolutionNote?.trim()) {
        existingEv.resolutionNote = rawEv.resolutionNote.trim();
      }
      if (!existingEv.sourceTurnIds.includes(params.turnId)) {
        existingEv.sourceTurnIds.push(params.turnId);
      }
      for (const mid of params.messageIds) {
        if (!existingEv.sourceMessageIds.includes(mid)) existingEv.sourceMessageIds.push(mid);
      }
      existingEv.updatedAt = ts;
      updatesAppliedCount++;
    } else {
      const evConfidence: MemoryConfidenceStatus =
        rawEv.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed');
      const evNeedsReview = Boolean(
        evConfidence === 'needs_review' || (params.forceNeedsReview && evConfidence !== 'confirmed')
      );
      nextMemory.events.push({
        id: `evt_${ts}_${Math.random().toString(36).slice(2, 7)}`,
        category,
        summary,
        ...(rawEv.consequences?.length ? { consequences: mergeStringArrays([], rawEv.consequences) } : {}),
        participants,
        witnessedBy: finalWitnesses,
        resolved: Boolean(rawEv.resolved),
        ...(rawEv.resolutionNote?.trim() ? { resolutionNote: rawEv.resolutionNote.trim() } : {}),
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        confidence: evConfidence,
        ...(rawEv.evidenceQuote?.trim() ? { evidenceQuote: rawEv.evidenceQuote.trim().slice(0, 200) } : {}),
        ...(typeof params.chronologicalOrder === 'number'
          ? { chronologicalOrder: params.chronologicalOrder }
          : {}),
        ...(typeof params.sourceTurnIndex === 'number' ? { sourceTurnIndex: params.sourceTurnIndex } : {}),
        ...(params.extractedFromLegacy ? { extractedFromLegacy: true } : {}),
        ...(evNeedsReview ? { needsReview: true } : {}),
        createdAt: ts,
        updatedAt: ts,
      });
      updatesAppliedCount++;
    }

    const evConfResolved: MemoryConfidenceStatus =
      rawEv.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed');
    for (const w of finalWitnesses) {
      const ck = getOrCreateCharacterKnowledge(nextMemory, w, params.ctx, ts);
      if (ck) {
        appendKnowledgeFactToCharacter(ck, {
          summary: `${category === 'unresolved_task' ? 'Task' : 'Event'}: ${summary}`,
          acquisition: 'witnessed',
          turnId: params.turnId,
          sourceMessageIds: params.messageIds,
          confidence: evConfResolved,
          evidenceQuote: rawEv.evidenceQuote,
          chronologicalOrder: params.chronologicalOrder,
          extractedFromLegacy: params.extractedFromLegacy,
          needsReview:
            evConfResolved === 'needs_review' ||
            Boolean(params.forceNeedsReview && evConfResolved !== 'confirmed'),
          timestamp: ts,
        });
      }
    }
  }

  // 4. Explicit Per-Character Knowledge Updates (restricted to scene witnesses for newly learned items)
  for (const rawCk of combinedUpdates.characterKnowledge || []) {
    if (!rawCk?.character) continue;
    const resolvedChar = resolveCanonicalEntityName(rawCk.character, params.ctx);
    if (!resolvedChar) continue;

    const ck = getOrCreateCharacterKnowledge(nextMemory, resolvedChar.displayName, params.ctx, ts);
    if (!ck) continue;

    const isPresentInTurn = witnessKeySet.has(resolvedChar.key);
    const ckConf: MemoryConfidenceStatus =
      rawCk.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed');
    if (rawCk.knownFact?.trim() && isPresentInTurn) {
      appendKnowledgeFactToCharacter(ck, {
        summary: rawCk.knownFact.trim(),
        acquisition: rawCk.acquisition || 'witnessed',
        sourceCharacter: rawCk.sourceCharacter?.trim(),
        turnId: params.turnId,
        sourceMessageIds: params.messageIds,
        confidence: ckConf,
        evidenceQuote: rawCk.evidenceQuote,
        chronologicalOrder: params.chronologicalOrder,
        extractedFromLegacy: params.extractedFromLegacy,
        needsReview:
          ckConf === 'needs_review' || Boolean(params.forceNeedsReview && ckConf !== 'confirmed'),
        timestamp: ts,
      });
      updatesAppliedCount++;
    }
    if (rawCk.belief?.trim() && isPresentInTurn) {
      ck.beliefs = appendUniqueString(ck.beliefs, rawCk.belief.trim());
      updatesAppliedCount++;
    }
    if (rawCk.unawareOf?.trim()) {
      ck.unawareOf = appendUniqueString(ck.unawareOf, rawCk.unawareOf.trim());
      updatesAppliedCount++;
    }
    if (rawCk.obligation?.trim() && isPresentInTurn) {
      ck.obligations = appendUniqueString(ck.obligations, rawCk.obligation.trim());
      updatesAppliedCount++;
    }
  }

  // 5. Relationship Developments
  for (const rawRel of combinedUpdates.relationships || []) {
    const summary = (rawRel?.summary || '').trim();
    if (!summary) continue;
    let parts = normalizeParticipantList(rawRel.participants, params.ctx);
    if (parts.length < 2) {
      const protagonistName = getProtagonistDisplayName(params.ctx);
      if (parts.length === 1 && parts[0] !== protagonistName) {
        parts = [protagonistName, parts[0]];
      } else if (witnesses.length >= 2) {
        parts = [witnesses[0], witnesses[1]];
      } else {
        continue;
      }
    }
    const pair: [string, string] = [parts[0], parts[1]];
    const pairKeys = pair
      .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key || normalizeAssetSlug(p))
      .sort()
      .join('__');

    const validRelTypes: RelationshipDevelopmentType[] = [
      'trust',
      'conflict',
      'alliance',
      'betrayal',
      'romantic',
      'shared_experience',
      'other',
    ];
    const relType: RelationshipDevelopmentType =
      rawRel.type && validRelTypes.includes(rawRel.type) ? rawRel.type : 'shared_experience';

    const existingRel = nextMemory.relationships.find((r) => {
      const rKeys = r.participants
        .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key || normalizeAssetSlug(p))
        .sort()
        .join('__');
      return rKeys === pairKeys && areMemorySummariesSimilar(r.summary, summary);
    });

    if (existingRel) {
      if (existingRel.manualOverride) continue;
      if (rawRel.impact?.trim()) existingRel.impact = rawRel.impact.trim();
      if (!existingRel.sourceTurnIds.includes(params.turnId)) {
        existingRel.sourceTurnIds.push(params.turnId);
      }
      for (const mid of params.messageIds) {
        if (!existingRel.sourceMessageIds.includes(mid)) existingRel.sourceMessageIds.push(mid);
      }
      existingRel.updatedAt = ts;
      updatesAppliedCount++;
    } else {
      const relConfidence: MemoryConfidenceStatus =
        rawRel.confidence || (params.forceNeedsReview ? 'needs_review' : 'confirmed');
      const relNeedsReview = Boolean(
        relConfidence === 'needs_review' ||
          (params.forceNeedsReview && relConfidence !== 'confirmed')
      );
      nextMemory.relationships.push({
        id: `rel_${ts}_${Math.random().toString(36).slice(2, 7)}`,
        participants: pair,
        type: relType,
        summary,
        ...(rawRel.impact?.trim() ? { impact: rawRel.impact.trim() } : {}),
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        confidence: relConfidence,
        ...(rawRel.evidenceQuote?.trim() ? { evidenceQuote: rawRel.evidenceQuote.trim().slice(0, 200) } : {}),
        ...(typeof params.chronologicalOrder === 'number'
          ? { chronologicalOrder: params.chronologicalOrder }
          : {}),
        ...(typeof params.sourceTurnIndex === 'number' ? { sourceTurnIndex: params.sourceTurnIndex } : {}),
        ...(params.extractedFromLegacy ? { extractedFromLegacy: true } : {}),
        ...(relNeedsReview ? { needsReview: true } : {}),
        createdAt: ts,
        updatedAt: ts,
      });
      updatesAppliedCount++;
    }
  }

  // 6. Physical Scene Location Tracking & Chronological Transition Events
  const sceneUpdate = params.turn.sceneUpdate;
  const turnBgId = (params.turn.backgroundId || '').trim();
  const turnLocName = (
    sceneUpdate?.location ||
    params.turn.locationName ||
    (turnBgId && turnBgId !== 'default_bg' && turnBgId !== 'none' && turnBgId !== 'unknown'
      ? turnBgId
      : '')
  ).trim();

  const isNonPhysicalReason =
    sceneUpdate?.reason === 'dialogue_mention' ||
    sceneUpdate?.reason === 'memory_recall' ||
    sceneUpdate?.reason === 'within_same_location';

  if (sceneUpdate?.transition && !isNonPhysicalReason && turnLocName) {
    const prevLoc =
      sceneUpdate.previousLocation?.trim() || nextMemory.currentLocation || undefined;
    nextMemory.currentLocation = turnLocName;
    if (sceneUpdate.locationId || turnBgId) {
      nextMemory.currentLocationId = sceneUpdate.locationId || turnBgId;
    }

    const historyArr = Array.isArray(nextMemory.locationHistory)
      ? [...nextMemory.locationHistory]
      : [];
    if (!historyArr.some((entry) => entry.turnId === params.turnId && entry.location === turnLocName)) {
      historyArr.push({
        location: turnLocName,
        ...(sceneUpdate.locationId || turnBgId
          ? { locationId: sceneUpdate.locationId || turnBgId }
          : {}),
        ...(prevLoc && prevLoc.toLowerCase() !== turnLocName.toLowerCase()
          ? { previousLocation: prevLoc }
          : {}),
        turnId: params.turnId,
        timestamp: ts,
      });
    }
    nextMemory.locationHistory = historyArr.slice(-30);

    const moveSummary =
      prevLoc && prevLoc.toLowerCase() !== turnLocName.toLowerCase()
        ? `Characters physically moved from ${prevLoc} to ${turnLocName}.`
        : `Characters physically arrived at ${turnLocName}.`;

    const existingLocEv = nextMemory.events.find(
      (e) =>
        e.sourceTurnIds.includes(params.turnId) &&
        areMemorySummariesSimilar(e.summary, moveSummary)
    );
    if (!existingLocEv) {
      nextMemory.events.push({
        id: `evt_loc_${ts}_${Math.random().toString(36).slice(2, 7)}`,
        category: 'event',
        summary: moveSummary,
        participants: witnesses,
        witnessedBy: witnesses,
        resolved: true,
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        ...(params.forceNeedsReview ? { needsReview: true } : {}),
        createdAt: ts,
        updatedAt: ts,
      });
      updatesAppliedCount++;
    }
  } else if (turnLocName && (!nextMemory.currentLocation || sceneUpdate?.reason === 'manual_override')) {
    nextMemory.currentLocation = turnLocName;
    if (turnBgId) {
      nextMemory.currentLocationId = turnBgId;
    }
  }

  // Update tracking cursors
  nextMemory.version = 1;
  nextMemory.lastProcessedTurnId = params.turnId;
  if (params.messageIds.length > 0) {
    nextMemory.lastProcessedMessageId = params.messageIds[params.messageIds.length - 1];
    if (nextMemory.historicalBackfill) {
      const mergedProcessed = Array.from(
        new Set([...(nextMemory.historicalBackfill.processedMessageIds || []), ...params.messageIds])
      );
      nextMemory.historicalBackfill = {
        ...nextMemory.historicalBackfill,
        processedMessageIds: mergedProcessed,
      };
    }
  }
  nextMemory.updatedAt = ts;

  return { nextMemory, updatesAppliedCount };
}

/**
 * Computes conservative historical turns from `parsedMessages` without mutating original messages.
 * Also scans partial `storyMemory` records whose `historicalBackfill` has not yet run so books created
 * before Historical Memory Backfill recover encounters/facts from earlier turns seamlessly.
 */
export function ensureStoryMemoryInitialized(
  story: ImportedStoryRecord | null | undefined,
  ctx: CharacterResolverContext
): { story: ImportedStoryRecord | null | undefined; memory: StoryMemoryState; wasInitialized: boolean } {
  if (!story) {
    return {
      story,
      memory: createEmptyStoryMemoryState(),
      wasInitialized: false,
    };
  }

  const existingMemory = story.storyMemory && typeof story.storyMemory === 'object' ? story.storyMemory : null;
  const messages = Array.isArray(story.parsedMessages) ? story.parsedMessages : [];
  const eligibleMsgs = messages.filter(
    (msg) =>
      msg &&
      msg.classification !== 'story_bible' &&
      msg.classification !== 'system_instruction' &&
      msg.classification !== 'prompt_context'
  );

  // If already initialized AND historical backfill has already scanned these messages (or there are none), return as-is
  if (
    existingMemory &&
    existingMemory.historicalBackfill &&
    (existingMemory.historicalBackfill.status === 'completed' ||
      existingMemory.historicalBackfill.processedMessageIds.length >= eligibleMsgs.length)
  ) {
    return {
      story,
      memory: existingMemory,
      wasInitialized: false,
    };
  }

  // Note: If story.storyMemory exists with NO historicalBackfill tracking yet, we non-destructively scan
  // unprocessed messages in chronological order without touching existing manual overrides or records.
  const ts = story.updatedAt || Date.now();
  let memory: StoryMemoryState = existingMemory
    ? (JSON.parse(JSON.stringify(existingMemory)) as StoryMemoryState)
    : createEmptyStoryMemoryState(ts);

  const alreadyProcessedSet = new Set<string>(memory.historicalBackfill?.processedMessageIds || []);

  const protagonistName = getProtagonistDisplayName(ctx);
  // Seed settled protagonist identity facts from explicit profile (certain, no needsReview)
  if (ctx.playerCharacterProfile?.name?.trim()) {
    const hasSeed = memory.facts.some((f) => f.sourceTurnIds.includes('profile_seed'));
    if (!hasSeed) {
      const attrSummaryParts = Object.entries(ctx.playerCharacterProfile.attributes || {})
        .slice(0, 6)
        .map(([k, v]) => `${k}: ${v}`)
        .filter(Boolean);
      const seedFact: StoryFactMemory = {
        id: `fact_seed_profile_${ts}`,
        category: 'settled_fact',
        summary: `${protagonistName}'s established identity${
          attrSummaryParts.length > 0 ? ` (${attrSummaryParts.join(', ')})` : ''
        }.`,
        subjects: [protagonistName],
        knownBy: [protagonistName],
        doNotRequestion: true,
        confidence: 'confirmed',
        chronologicalOrder: 0,
        sourceTurnIds: ['profile_seed'],
        sourceMessageIds: [],
        createdAt: ts,
        updatedAt: ts,
      };
      memory.facts.push(seedFact);
    }
  }

  // Conservatively scan existing parsedMessages grouped by user+assistant turn if present
  let pendingUserMsg: ImportedMessage | null = null;
  let lastScannedMsgId: string | undefined = memory.lastProcessedMessageId;
  let lastScannedTurnId: string | undefined = memory.lastProcessedTurnId;
  let recoveredCount = memory.historicalBackfill?.recoveredCount || 0;
  let turnOrdinal = 0;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg) continue;
    lastScannedMsgId = msg.id;
    if (msg.turnId) lastScannedTurnId = msg.turnId;

    if (
      msg.classification === 'story_bible' ||
      msg.classification === 'system_instruction' ||
      msg.classification === 'prompt_context'
    ) {
      continue;
    }

    if (msg.role === 'user' || msg.speaker === 'Player') {
      pendingUserMsg = msg;
      continue;
    }

    turnOrdinal += 1;
    const msgIds = [pendingUserMsg?.id, msg.id].filter((id): id is string => Boolean(id));
    if (msgIds.length > 0 && msgIds.every((id) => alreadyProcessedSet.has(id))) {
      pendingUserMsg = null;
      continue;
    }

    const combinedRawText = [pendingUserMsg?.content, msg.narrative, msg.content].filter(Boolean).join('\n');
    const explicitLocHint = extractExplicitSettingPhraseFromText(combinedRawText);

    const namedInBeat = collectNamedCharactersInText(combinedRawText, ctx);
    const assistantSpeaker =
      msg.speaker && !NON_CHARACTER_LABELS.has(msg.speaker.toLowerCase().trim())
        ? msg.speaker
        : undefined;
    const fakeTurnCharacters = Array.from(
      new Set([
        ...(assistantSpeaker ? [assistantSpeaker] : []),
        ...namedInBeat.filter((n) => normalizeAssetSlug(n) !== normalizeAssetSlug(protagonistName)),
      ])
    ).map((name) => ({
      characterId: normalizeAssetSlug(name),
      characterName: name,
      expression: 'neutral',
      position: 'right' as const,
      isSpeaking: Boolean(assistantSpeaker && normalizeAssetSlug(assistantSpeaker) === normalizeAssetSlug(name)),
    }));

    const fakeTurn: StoryTurn = {
      backgroundId: story.continuationPoint?.backgroundId || 'unknown',
      ...(explicitLocHint ? { locationName: explicitLocHint } : {}),
      characters: fakeTurnCharacters,
      speaker: assistantSpeaker || '',
      dialogue: msg.content || '',
      narration: msg.narrative,
    };

    const syntheticTurnId = msg.turnId || `legacy_turn_${i}_${msg.id || i}`;
    const detected = detectConservativeMemoryUpdatesFromBeat({
      playerAction: pendingUserMsg?.content,
      turnText: [msg.narrative, msg.content].filter(Boolean).join('\n'),
      witnesses: collectWitnessesFromTurn(fakeTurn, ctx),
      ctx,
      markUncertainAsNeedsReview: true,
      locationHint: explicitLocHint,
    });

    const hasDetected = Boolean(
      (detected.agreements && detected.agreements.length > 0) ||
        (detected.facts && detected.facts.length > 0) ||
        (detected.events && detected.events.length > 0) ||
        (detected.relationships && detected.relationships.length > 0)
    );

    if (hasDetected) {
      const merged = mergeTurnMemoryUpdates({
        existingMemory: memory,
        memoryUpdates: detected,
        turn: fakeTurn,
        turnId: syntheticTurnId,
        messageIds: msgIds,
        playerAction: pendingUserMsg?.content,
        ctx,
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : ts,
        forceNeedsReview: true,
        chronologicalOrder: turnOrdinal,
        sourceTurnIndex: turnOrdinal - 1,
        extractedFromLegacy: true,
        locationHint: explicitLocHint,
      });
      memory = merged.nextMemory;
      recoveredCount += merged.updatesAppliedCount;
    }

    for (const id of msgIds) alreadyProcessedSet.add(id);
    pendingUserMsg = null;
  }

  // Handle trailing standalone user action message if conversation ended on user line
  if (pendingUserMsg && !alreadyProcessedSet.has(pendingUserMsg.id)) {
    turnOrdinal += 1;
    const explicitLocHint = extractExplicitSettingPhraseFromText(pendingUserMsg.content || '');
    const fakeTurn: StoryTurn = {
      backgroundId: story.continuationPoint?.backgroundId || 'unknown',
      characters: collectNamedCharactersInText(pendingUserMsg.content || '', ctx)
        .filter((n) => normalizeAssetSlug(n) !== normalizeAssetSlug(protagonistName))
        .map((name) => ({
          characterId: normalizeAssetSlug(name),
          characterName: name,
          expression: 'neutral',
          position: 'right' as const,
          isSpeaking: false,
        })),
      speaker: '',
      dialogue: '',
    };
    const detected = detectConservativeMemoryUpdatesFromBeat({
      playerAction: pendingUserMsg.content,
      turnText: '',
      witnesses: collectWitnessesFromTurn(fakeTurn, ctx),
      ctx,
      markUncertainAsNeedsReview: true,
      locationHint: explicitLocHint,
    });
    const hasDetected = Boolean(
      (detected.agreements && detected.agreements.length > 0) ||
        (detected.facts && detected.facts.length > 0) ||
        (detected.events && detected.events.length > 0) ||
        (detected.relationships && detected.relationships.length > 0)
    );
    if (hasDetected) {
      const merged = mergeTurnMemoryUpdates({
        existingMemory: memory,
        memoryUpdates: detected,
        turn: fakeTurn,
        turnId: pendingUserMsg.turnId || `legacy_user_${pendingUserMsg.id}`,
        messageIds: [pendingUserMsg.id],
        playerAction: pendingUserMsg.content,
        ctx,
        timestamp: typeof pendingUserMsg.timestamp === 'number' ? pendingUserMsg.timestamp : ts,
        forceNeedsReview: true,
        chronologicalOrder: turnOrdinal,
        sourceTurnIndex: turnOrdinal - 1,
        extractedFromLegacy: true,
        locationHint: explicitLocHint,
      });
      memory = merged.nextMemory;
      recoveredCount += merged.updatesAppliedCount;
    }
    alreadyProcessedSet.add(pendingUserMsg.id);
  }

  const totalNeedsReview =
    memory.agreements.filter((a) => a.needsReview).length +
    memory.facts.filter((f) => f.needsReview).length +
    memory.events.filter((e) => e.needsReview).length +
    memory.relationships.filter((r) => r.needsReview).length;

  memory.historicalBackfill = {
    status: 'completed',
    mode: memory.historicalBackfill?.mode || 'conservative',
    totalEligibleMessages: eligibleMsgs.length,
    totalTurnGroups: turnOrdinal,
    processedMessageIds: Array.from(alreadyProcessedSet),
    lastProcessedIndex: messages.length - 1,
    batchSize: memory.historicalBackfill?.batchSize || 8,
    recoveredCount,
    needsReviewCount: totalNeedsReview,
    lastBatchAt: Date.now(),
    completedAt: Date.now(),
  };

  if (lastScannedMsgId) memory.lastProcessedMessageId = lastScannedMsgId;
  if (lastScannedTurnId) memory.lastProcessedTurnId = lastScannedTurnId;
  memory.updatedAt = Date.now();

  const updatedStory: ImportedStoryRecord = {
    ...story,
    storyMemory: memory,
  };

  return {
    story: updatedStory,
    memory,
    wasInitialized: true,
  };
}

/**
 * Retrieves the most relevant structured memories for the upcoming AI generation turn.
 * Guarantees:
 * - Active & proposed agreements involving present scene characters or protagonist are NEVER omitted.
 * - Unresolved tasks & critical facts/revealed info are preserved regardless of conversation length.
 * - Character-specific knowledge & STRICT unawareness boundaries are computed for present NPCs.
 */
export function retrieveRelevantMemoryForPrompt(params: {
  storyMemory?: StoryMemoryState | null;
  currentScene?: SceneConfig | null;
  playerAction?: string;
  history?: HistoryTurnInput[];
  ctx: CharacterResolverContext;
}): MemoryRetrievalResult {
  const memory = params.storyMemory;
  if (!memory) {
    return {
      promptSection: '',
      retrievedMemoryCount: 0,
      charactersScoped: [],
      agreementsIncluded: [],
      factsIncluded: [],
      eventsIncluded: [],
      relationshipsIncluded: [],
      knowledgeBoundariesApplied: [],
      summaryPreview: '',
    };
  }

  const protagonistName = getProtagonistDisplayName(params.ctx);
  const protagonistKey = resolveCanonicalEntityName(protagonistName, params.ctx)?.key || 'player';

  // Identify present characters in the current scene + characters named in playerAction
  const sceneCharEntities: Array<{ key: string; displayName: string }> = [];
  const seenKeys = new Set<string>();

  const registerSceneChar = (raw: string | undefined | null) => {
    const resolved = resolveCanonicalEntityName(raw, params.ctx);
    if (!resolved) return;
    if (!seenKeys.has(resolved.key)) {
      seenKeys.add(resolved.key);
      sceneCharEntities.push({ key: resolved.key, displayName: resolved.displayName });
    }
  };

  for (const pl of params.currentScene?.characters || []) {
    registerSceneChar(pl.characterName || pl.characterId);
  }

  // Also check if playerAction explicitly mentions another known character in the story
  const actionLower = (params.playerAction || '').toLowerCase();
  if (actionLower) {
    for (const cast of getAllKnownCastNames(memory, params.ctx)) {
      const firstWord = cast.displayName.toLowerCase().split(/\s+/)[0];
      if (
        actionLower.includes(cast.displayName.toLowerCase()) ||
        (firstWord.length >= 3 && new RegExp(`\\b${firstWord}\\b`, 'i').test(actionLower))
      ) {
        registerSceneChar(cast.displayName);
      }
    }
  }

  const presentNpcs = sceneCharEntities.filter((e) => e.key !== protagonistKey);
  const relevantKeySet = new Set(sceneCharEntities.map((e) => e.key));
  relevantKeySet.add(protagonistKey);

  // 1. Score & select Agreements (MANDATORY: active / proposed / recently broken agreements involving present chars or protagonist)
  const scoreAgreement = (ag: StoryAgreementMemory): number => {
    let score = 0;
    const pKeys = ag.participants
      .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key)
      .filter((k): k is string => Boolean(k));
    const involvesPresentNpc = presentNpcs.some((npc) => pKeys.includes(npc.key));
    const involvesProtagonist = pKeys.includes(protagonistKey);
    if (ag.status === 'active') score += 100;
    else if (ag.status === 'proposed') score += 75;
    else if (ag.status === 'broken') score += 55;
    else if (ag.status === 'fulfilled') score += 30;
    else score += 15;
    if (involvesPresentNpc) score += 80;
    if (involvesProtagonist) score += 25;
    if (actionLower && tokenizeSimilarity(ag.summary).size > 0) {
      for (const t of tokenizeSimilarity(ag.summary)) {
        if (actionLower.includes(t)) score += 15;
      }
    }
    return score;
  };

  const agreementsIncluded = [...(memory.agreements || [])]
    .sort((a, b) => scoreAgreement(b) - scoreAgreement(a) || b.updatedAt - a.updatedAt)
    .slice(0, 15);

  const presentNpcKeySet = new Set(presentNpcs.map((n) => n.key));

  // 2. Score & select Facts & Settled Information (boost present NPCs so historical secrets/info aren't evicted)
  const scoreFact = (f: StoryFactMemory): number => {
    let score = 0;
    const knowerKeys = f.knownBy
      .map((k) => resolveCanonicalEntityName(k, params.ctx)?.key)
      .filter((k): k is string => Boolean(k));
    const subjectKeys = f.subjects
      .map((s) => resolveCanonicalEntityName(s, params.ctx)?.key)
      .filter((k): k is string => Boolean(k));

    if (f.doNotRequestion) score += 60;
    if (f.category === 'secret') score += 45;
    if (f.confidence === 'confirmed' || f.manualOverride) score += 25;
    if (presentNpcs.some((n) => knowerKeys.includes(n.key) || subjectKeys.includes(n.key))) score += 120;
    if (knowerKeys.includes(protagonistKey)) score += 20;
    if (actionLower) {
      for (const t of tokenizeSimilarity(f.summary)) {
        if (actionLower.includes(t)) score += 12;
      }
    }
    return score;
  };

  const factsSorted = [...(memory.facts || [])].sort(
    (a, b) => scoreFact(b) - scoreFact(a) || b.updatedAt - a.updatedAt
  );
  const factsIncluded = factsSorted.slice(0, 18);

  // 3. Events, Consequences, First Meetings & Unresolved Tasks
  // Prioritize unresolved tasks + ANY event/encounter involving NPCs in this scene (so older encounters aren't evicted)
  const scoreEvent = (ev: StoryEventMemory): number => {
    let score = ev.resolved ? 20 : 85;
    const pKeys = [...ev.participants, ...ev.witnessedBy]
      .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key || '')
      .filter(Boolean);
    const involvesPresentNpc = pKeys.some((k) => presentNpcKeySet.has(k));
    if (involvesPresentNpc) score += 130;
    else if (pKeys.includes(protagonistKey)) score += 30;
    if (ev.confidence === 'confirmed' || ev.manualOverride) score += 25;
    if (actionLower) {
      for (const t of tokenizeSimilarity(ev.summary)) {
        if (actionLower.includes(t)) score += 12;
      }
    }
    return score;
  };

  const eventsSorted = [...(memory.events || [])].sort(
    (a, b) => scoreEvent(b) - scoreEvent(a) || (a.chronologicalOrder ?? a.createdAt) - (b.chronologicalOrder ?? b.createdAt)
  );
  const eventsIncludedMap = new Map<string, StoryEventMemory>();
  for (const ev of eventsSorted.slice(0, 14)) {
    eventsIncludedMap.set(ev.id, ev);
  }
  // Guarantee every present NPC keeps at least their top 2 historical encounters/events
  for (const npc of presentNpcs) {
    const npcEvents = (memory.events || [])
      .filter((ev) =>
        [...ev.participants, ...ev.witnessedBy].some(
          (p) => resolveCanonicalEntityName(p, params.ctx)?.key === npc.key
        )
      )
      .sort((a, b) => (a.chronologicalOrder ?? a.createdAt) - (b.chronologicalOrder ?? b.createdAt));
    for (const anchor of npcEvents.slice(0, 2)) {
      eventsIncludedMap.set(anchor.id, anchor);
    }
  }
  const eventsIncluded = Array.from(eventsIncludedMap.values()).sort(
    (a, b) => (a.chronologicalOrder ?? a.createdAt) - (b.chronologicalOrder ?? b.createdAt)
  );

  // 4. Relationship Developments
  const relationshipsIncluded = [...(memory.relationships || [])]
    .sort((a, b) => {
      const aMatch = a.participants.some((p) => presentNpcKeySet.has(resolveCanonicalEntityName(p, params.ctx)?.key || '')) ? 120 : 0;
      const bMatch = b.participants.some((p) => presentNpcKeySet.has(resolveCanonicalEntityName(p, params.ctx)?.key || '')) ? 120 : 0;
      return bMatch - aMatch || b.updatedAt - a.updatedAt;
    })
    .slice(0, 12);

  // 5. Compute Strict Character-Specific Epistemic Boundaries for each Present NPC
  const knowledgeSections: string[] = [];
  const knowledgeBoundariesApplied: Array<{
    characterName: string;
    knowsCount: number;
    unawareCount: number;
  }> = [];

  for (const npc of presentNpcs) {
    const ck = memory.characterKnowledge?.[npc.key];
    const knowsList: string[] = [];
    const unawareList: string[] = [];

    // Anchor past shared encounters & relationships involving this NPC first
    for (const rel of relationshipsIncluded) {
      const rKeys = rel.participants.map((p) => resolveCanonicalEntityName(p, params.ctx)?.key);
      if (rKeys.includes(npc.key)) {
        if (!knowsList.some((k) => areMemorySummariesSimilar(k, rel.summary))) {
          knowsList.push(`Established history (${rel.type}): ${rel.summary}`);
        }
      }
    }
    for (const ev of eventsIncluded) {
      const eKeys = [...ev.participants, ...ev.witnessedBy].map(
        (p) => resolveCanonicalEntityName(p, params.ctx)?.key
      );
      if (eKeys.includes(npc.key)) {
        if (!knowsList.some((k) => areMemorySummariesSimilar(k, ev.summary))) {
          knowsList.push(`Shared event: ${ev.summary}`);
        }
      }
    }

    // Collect what this NPC knows
    if (ck) {
      for (const kf of ck.knownFacts.slice(-10)) {
        if (!knowsList.some((k) => areMemorySummariesSimilar(k, kf.summary))) {
          knowsList.push(kf.summary);
        }
      }
      for (const ob of ck.obligations.slice(-6)) {
        knowsList.push(`Obligation: ${ob}`);
      }
      for (const u of ck.unawareOf.slice(-8)) {
        unawareList.push(u);
      }
    }

    // Cross-check ALL agreements for strict isolation:
    for (const ag of agreementsIncluded) {
      const pKeys = ag.participants
        .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key)
        .filter((k): k is string => Boolean(k));
      if (pKeys.includes(npc.key)) {
        const line = `[${ag.status.toUpperCase()} AGREEMENT with ${ag.participants.join(' & ')}]: ${ag.summary}${
          ag.obligations.length > 0 ? ` | Obligations: ${ag.obligations.join('; ')}` : ''
        }`;
        if (!knowsList.some((k) => areMemorySummariesSimilar(k, ag.summary))) {
          knowsList.unshift(line);
        }
      } else {
        const learned = ck?.knownFacts.some((kf) => areMemorySummariesSimilar(kf.summary, ag.summary));
        if (!learned && (ag.status === 'active' || ag.status === 'proposed' || ag.status === 'broken')) {
          const boundaryItem = `Private agreement (${ag.status}) between ${ag.participants.join(' & ')}: "${ag.summary}"`;
          if (!unawareList.some((u) => areMemorySummariesSimilar(u, ag.summary))) {
            unawareList.push(boundaryItem);
          }
        }
      }
    }

    // Cross-check ALL facts/secrets for strict isolation:
    for (const f of factsIncluded) {
      const knowerKeys = f.knownBy
        .map((k) => resolveCanonicalEntityName(k, params.ctx)?.key)
        .filter((k): k is string => Boolean(k));
      if (knowerKeys.includes(npc.key)) {
        if (!knowsList.some((k) => areMemorySummariesSimilar(k, f.summary))) {
          knowsList.push(f.summary);
        }
      } else if (f.category === 'secret' || f.category === 'revealed_info' || f.unawareCharacters?.includes(npc.displayName)) {
        const learned = ck?.knownFacts.some((kf) => areMemorySummariesSimilar(kf.summary, f.summary));
        if (!learned) {
          const boundaryItem = `${f.category === 'secret' ? 'Secret' : 'Unshared fact'}: "${f.summary}"`;
          if (!unawareList.some((u) => areMemorySummariesSimilar(u, f.summary))) {
            unawareList.push(boundaryItem);
          }
        }
      }
    }

    knowledgeBoundariesApplied.push({
      characterName: npc.displayName,
      knowsCount: knowsList.length,
      unawareCount: unawareList.length,
    });

    if (knowsList.length > 0 || unawareList.length > 0) {
      const lines: string[] = [`• ${npc.displayName}:`];
      if (knowsList.length > 0) {
        lines.push(`  KNOWS & REMEMBERS: ${knowsList.slice(0, 10).map((x) => `[${x}]`).join(' | ')}`);
      }
      if (unawareList.length > 0) {
        lines.push(
          `  DOES NOT KNOW (NOT PRESENT — STRICT BOUNDARY: do NOT mention, hint, or act on unless explicitly told right now): ${unawareList
            .slice(0, 8)
            .map((x) => `[${x}]`)
            .join(' | ')}`
        );
      }
      knowledgeSections.push(lines.join('\n'));
    }
  }

  const totalCount =
    agreementsIncluded.length +
    factsIncluded.length +
    eventsIncluded.length +
    relationshipsIncluded.length;

  const recentLocTransitions = (memory.locationHistory || []).slice(-4);

  if (totalCount === 0 && knowledgeSections.length === 0 && recentLocTransitions.length === 0) {
    return {
      promptSection: '',
      retrievedMemoryCount: 0,
      charactersScoped: sceneCharEntities.map((c) => c.displayName),
      agreementsIncluded: [],
      factsIncluded: [],
      eventsIncluded: [],
      relationshipsIncluded: [],
      knowledgeBoundariesApplied,
      summaryPreview: '',
    };
  }

  const blocks: string[] = [];
  blocks.push(
    `=== AUTHORITATIVE STORY MEMORY & CONTINUITY LEDGER (MANDATORY — NEVER IGNORE OR RESET) ===`
  );

  const activePhysicalLocation =
    (params.currentScene?.name &&
    params.currentScene.name !== 'Runtime Scene' &&
    params.currentScene.name !== 'Current Story Scene'
      ? params.currentScene.name
      : undefined) || memory.currentLocation;

  if (activePhysicalLocation || recentLocTransitions.length > 0) {
    const locLines: string[] = [];
    if (activePhysicalLocation) {
      locLines.push(`- Current physical location: ${activePhysicalLocation}`);
    }
    if (recentLocTransitions.length > 0) {
      locLines.push(
        `- Verified chronological travel log: ${recentLocTransitions
          .map((lt) => (lt.previousLocation ? `${lt.previousLocation} -> ${lt.location}` : lt.location))
          .join(' | ')}`
      );
    }
    blocks.push(`[PHYSICAL LOCATION & TRAVEL TIMELINE]:\n${locLines.join('\n')}`);
  }

  if (agreementsIncluded.length > 0) {
    blocks.push(
      `[AGREEMENTS, DEALS & PROMISES]:\n` +
        agreementsIncluded
          .map((ag) => {
            const conds = ag.conditions.length > 0 ? ` | Conditions: ${ag.conditions.join('; ')}` : '';
            const obls = ag.obligations.length > 0 ? ` | Obligations: ${ag.obligations.join('; ')}` : '';
            const cons = ag.consequences ? ` | Consequences: ${ag.consequences}` : '';
            const reviewTag = ag.needsReview ? ' [flagged-from-legacy]' : '';
            return `- [${ag.status.toUpperCase()}] (${ag.participants.join(' <-> ')}): ${ag.summary}${conds}${obls}${cons}${reviewTag}`;
          })
          .join('\n')
    );
  }

  if (factsIncluded.length > 0) {
    blocks.push(
      `[SETTLED FACTS, REVEALED INFO & SECRETS]:\n` +
        factsIncluded
          .map((f) => {
            const knownTag = f.knownBy.length > 0 ? ` [Known by: ${f.knownBy.join(', ')}]` : '';
            const doNotAskTag = f.doNotRequestion ? ' [SETTLED — DO NOT RE-ASK]' : '';
            return `- [${f.category.toUpperCase()}] ${f.summary}${knownTag}${doNotAskTag}`;
          })
          .join('\n')
    );
  }

  if (eventsIncluded.length > 0) {
    blocks.push(
      `[KEY EVENTS, CONSEQUENCES & UNRESOLVED TASKS]:\n` +
        eventsIncluded
          .map((e) => {
            const statusTag = e.resolved ? 'RESOLVED' : 'OPEN/UNRESOLVED';
            const cons = e.consequences?.length ? ` | Consequences: ${e.consequences.join('; ')}` : '';
            const wit = e.witnessedBy.length > 0 ? ` [Witnesses: ${e.witnessedBy.join(', ')}]` : '';
            return `- [${statusTag} · ${e.category}] ${e.summary}${cons}${wit}`;
          })
          .join('\n')
    );
  }

  if (knowledgeSections.length > 0) {
    blocks.push(
      `[CHARACTER-SPECIFIC KNOWLEDGE & EPISTEMIC BOUNDARIES FOR CURRENT SCENE]:\n` +
        knowledgeSections.join('\n')
    );
  }

  if (relationshipsIncluded.length > 0) {
    blocks.push(
      `[ESTABLISHED RELATIONSHIP DEVELOPMENTS]:\n` +
        relationshipsIncluded
          .map(
            (r) =>
              `- (${r.participants.join(' & ')} · ${r.type}): ${r.summary}${
                r.impact ? ` [Impact: ${r.impact}]` : ''
              }`
          )
          .join('\n')
    );
  }

  blocks.push(
    `[MANDATORY CONTINUITY CHECKLIST BEFORE WRITING RESPONSE]:\n` +
      `1. Honor every [ACTIVE] agreement, promise, and obligation involving characters present in this scene.\n` +
      `2. Distinguish [PROPOSED] deals from accepted [ACTIVE] deals — do NOT treat a proposal as accepted unless agreed.\n` +
      `3. NEVER re-ask or treat as unknown any [SETTLED — DO NOT RE-ASK] fact already revealed.\n` +
      `4. Enforce STRICT knowledge boundaries: characters marked DOES NOT KNOW must NOT know, hint at, or react to secrets/private deals they were absent from.\n` +
      `5. NEVER invent, swap, or fabricate unestablished shared memories, first meetings, or prior locations/events that contradict established encounters or are absent from history.\n` +
      `6. Report genuinely new or updated agreements, facts, events, knowledge changes, and relationships in the optional "memoryUpdates" JSON field.`
  );

  const promptSection = blocks.join('\n\n') + '\n\n';
  const summaryPreview = [
    agreementsIncluded.length > 0 ? `${agreementsIncluded.length} agreements` : '',
    factsIncluded.length > 0 ? `${factsIncluded.length} facts` : '',
    eventsIncluded.length > 0 ? `${eventsIncluded.length} events` : '',
    relationshipsIncluded.length > 0 ? `${relationshipsIncluded.length} relationships` : '',
    knowledgeSections.length > 0 ? `${knowledgeSections.length} char scopes` : '',
  ]
    .filter(Boolean)
    .join(', ');

  return {
    promptSection,
    retrievedMemoryCount: totalCount,
    charactersScoped: sceneCharEntities.map((c) => c.displayName),
    agreementsIncluded,
    factsIncluded,
    eventsIncluded,
    relationshipsIncluded,
    knowledgeBoundariesApplied,
    summaryPreview,
  };
}
