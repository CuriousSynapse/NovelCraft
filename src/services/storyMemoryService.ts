import {
  BookRecord,
  CharacterAsset,
  CharacterFact,
  CharacterKnowledgeAcquisition,
  CharacterKnowledgeItem,
  CharacterKnowledgeState,
  CompletedActivityOccurrenceRecord,
  DialogueSuggestionContextDiagnostic,
  EventTemporalStatus,
  ImportedMessage,
  ImportedStoryRecord,
  MemoryAgreementStatus,
  MemoryConfidenceStatus,
  MemoryRecallRecord,
  MemoryTemporalRecord,
  OmittedMemoryDiagnosticItem,
  PlayerCharacterProfile,
  RelationshipDevelopmentMemory,
  RelationshipDevelopmentType,
  RetrievedMemoryDiagnosticItem,
  SceneConfig,
  StoryAgreementMemory,
  StoryEventCategory,
  StoryEventMemory,
  StoryFactCategory,
  StoryFactMemory,
  StoryMemoryState,
  StoryTimelineSnapshot,
  StoryTurn,
  TemporalConfidence,
  TurnMemoryUpdatePayload,
} from '../types/vn';
import { classifyIncomingMemoryProvenance } from './playerFactAuthorityService';
import { HistoryTurnInput } from './aiOrchestrator';
import { normalizeAssetSlug, resolveCharacterAsset } from './assetMatcher';
import {
  buildAuthoritativeTimelinePromptSection,
  compareInBookDates,
  detectChronologicalClassAndMilestoneUpdates,
  detectExplicitTimeOfDayInText,
  detectSchoolDayMarkerInText,
  extractCanonicalCalendarDateFromText,
  extractPlayerIdentityContext,
  formatOccurrenceTemporalLabel,
  isRecallOnlyMentionInText,
  resolveAuthoritativeStoryTimeline,
  resolveHistoricalTurnDateContext,
  syncCompletedActivitiesIndex,
} from './storyContinuityEngine';
import {
  buildEventLedgerStats,
  reconstructEventLedgerFromMemory,
} from './eventLedgerService';
import {
  resolveProtagonistHouseAndYear,
  resolveScheduleContext,
  ScheduleResolutionResult,
} from './scheduleEngineService';
import {
  classifyRelationshipStateKind,
  extractActiveConversationContext,
  formatRelationshipStateSummaryForPrompt,
  MemoryTopicRelevanceTier,
  scoreMemoryTopicRelevance,
  synthesizeRelationshipStates,
} from './conversationContinuityService';

export interface CharacterResolverContext {
  characters?: CharacterAsset[];
  characterProfiles?: CharacterFact[];
  detectedCharacters?: string[];
  playerCharacterProfile?: {
    name?: string;
    attributes?: Record<string, string>;
    rawProfileText?: string;
    creationMethod?: string;
    startingScene?: string;
  } | null;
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
  timelineSnapshot?: StoryTimelineSnapshot;
  scheduleContext?: ScheduleResolutionResult;
  eventLedgerSummary?: ReturnType<typeof buildEventLedgerStats>;
  retrievedItemsMetadata: RetrievedMemoryDiagnosticItem[];
  omittedMemories: OmittedMemoryDiagnosticItem[];
  dialogueSuggestionContext?: DialogueSuggestionContextDiagnostic;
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
  'everybody',
  'someone',
  'somebody',
  'anyone',
  'anybody',
  'all',
  'nobody',
  'no one',
  'noone',
  'he',
  'she',
  'they',
  'it',
  'him',
  'her',
  'them',
  'his',
  'hers',
  'theirs',
  'its',
  'himself',
  'herself',
  'themselves',
  'i',
  'me',
  'we',
  'us',
  'you',
  'meanwhile',
  'suddenly',
  'however',
]);

export function createEmptyStoryMemoryState(timestamp = Date.now()): StoryMemoryState {
  return {
    version: 1,
    chronologyVersion: 2,
    temporalVersion: 3,
    updatedAt: timestamp,
    completedActivities: {},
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
    inBookDate?: string;
    inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
    occurredAt?: MemoryTemporalRecord;
    recordedAt?: number;
    recalledAt?: MemoryRecallRecord[];
    temporalConfidence?: TemporalConfidence;
    temporalStatus?: EventTemporalStatus;
    confidence?: MemoryConfidenceStatus;
    evidenceQuote?: string;
    chronologicalOrder?: number;
    extractedFromLegacy?: boolean;
    needsReview?: boolean;
    timestamp: number;
    allowSameTurnOnlyDedup?: boolean;
  }
): void {
  const clean = (item.summary || '').trim();
  if (!clean) return;
  const dup = state.knownFacts.find((kf) => {
    if (item.factId && kf.factId === item.factId) return true;
    if (item.allowSameTurnOnlyDedup) {
      return Boolean(item.turnId && kf.turnId === item.turnId && areMemorySummariesSimilar(kf.summary, clean));
    }
    return areMemorySummariesSimilar(kf.summary, clean);
  });
  if (dup) {
    if (!dup.factId && item.factId) dup.factId = item.factId;
    if (!dup.occurredAt && item.occurredAt) dup.occurredAt = item.occurredAt;
    if (!dup.inBookDate && item.inBookDate) dup.inBookDate = item.inBookDate;
    if (!dup.inBookTimeOfDay && item.inBookTimeOfDay) dup.inBookTimeOfDay = item.inBookTimeOfDay;
    if (!dup.temporalConfidence && item.temporalConfidence) {
      dup.temporalConfidence = item.temporalConfidence;
    }
    if (!dup.recordedAt && item.recordedAt) dup.recordedAt = item.recordedAt;
    if (item.recalledAt?.length) {
      dup.recalledAt = [...(dup.recalledAt || []), ...item.recalledAt];
    }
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
    ...(item.inBookDate ? { inBookDate: item.inBookDate } : {}),
    ...(item.inBookTimeOfDay ? { inBookTimeOfDay: item.inBookTimeOfDay } : {}),
    ...(item.occurredAt ? { occurredAt: item.occurredAt } : {}),
    ...(item.recordedAt ? { recordedAt: item.recordedAt } : {}),
    ...(item.recalledAt?.length ? { recalledAt: [...item.recalledAt] } : {}),
    ...(item.temporalConfidence ? { temporalConfidence: item.temporalConfidence } : {}),
    ...(item.temporalStatus ? { temporalStatus: item.temporalStatus } : {}),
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
  existingMemory?: StoryMemoryState | null;
  timelineSnapshot?: StoryTimelineSnapshot | null;
  chapterLabel?: string;
  skipCurrentDateFallback?: boolean;
  historicalDateContext?: {
    inBookDate?: string;
    inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
    temporalConfidence?: TemporalConfidence;
  };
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

  const isRecallOnlyBeat = isRecallOnlyMentionInText(fullText);
  const explicitDateInBeat = extractCanonicalCalendarDateFromText(
    fullText,
    params.timelineSnapshot?.currentStoryYear
  );
  const explicitTimeInBeat = detectExplicitTimeOfDayInText(fullText);
  const beatDate =
    explicitDateInBeat ||
    params.historicalDateContext?.inBookDate ||
    (params.skipCurrentDateFallback ? undefined : params.timelineSnapshot?.currentStoryDate);
  const beatTime =
    explicitTimeInBeat ||
    params.historicalDateContext?.inBookTimeOfDay ||
    (params.skipCurrentDateFallback ? undefined : params.timelineSnapshot?.currentTimeOfDay);
  const beatTempConf: TemporalConfidence = explicitDateInBeat
    ? 'confirmed'
    : params.historicalDateContext?.temporalConfidence || (beatDate ? 'inferred' : 'unknown');
  const beatTempStatus: EventTemporalStatus | undefined = params.skipCurrentDateFallback
    ? 'historical'
    : undefined;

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
      ...(beatDate ? { inBookDate: beatDate } : {}),
      ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
      temporalConfidence: beatTempConf,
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
      ...(beatDate ? { inBookDate: beatDate } : {}),
      ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
      temporalConfidence: beatTempConf,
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

  // 2. Detect explicit first meetings, introductions & shared encounters (skip if purely recalling a past encounter)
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
  if (!isRecallOnlyBeat && encounteredPartners.size > 0 && (encounterConfidence === 'confirmed' || settingFromText)) {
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
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
        ...(beatTempStatus ? { temporalStatus: beatTempStatus } : {}),
        ...(settingFromText ? { location: settingFromText } : {}),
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
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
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
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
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
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
        temporalStatus: params.skipCurrentDateFallback ? 'historical' : 'ongoing',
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
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
        confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'confirmed',
        evidenceQuote: s.slice(0, 180),
      });
    } else if (fulfillRe.test(s)) {
      updates.agreements!.push({
        participants,
        summary: s.slice(0, 220),
        status: 'fulfilled',
        reason: s.slice(0, 180),
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
        confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'confirmed',
        evidenceQuote: s.slice(0, 180),
      });
    } else if (proposalOnlyRe.test(s) && !/\b(?:i agree|we have a deal|it'?s a deal|you have my word)\b/i.test(s)) {
      updates.agreements!.push({
        participants,
        summary: s.slice(0, 220),
        status: 'proposed',
        reason: 'Proposed; awaiting explicit acceptance',
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
        confidence: 'needs_review',
        evidenceQuote: s.slice(0, 180),
      });
    } else if (acceptanceRe.test(s)) {
      updates.agreements!.push({
        participants,
        summary: s.slice(0, 220),
        status: 'active',
        reason: 'Explicitly accepted in conversation',
        ...(beatDate ? { inBookDate: beatDate } : {}),
        ...(beatTime ? { inBookTimeOfDay: beatTime } : {}),
        temporalConfidence: beatTempConf,
        confidence: params.markUncertainAsNeedsReview ? 'needs_review' : 'confirmed',
        evidenceQuote: s.slice(0, 180),
      });
    }
  }

  // 5. Chronological class attendance & first-day/sorting milestones
  const chronoEvents = detectChronologicalClassAndMilestoneUpdates({
    playerAction: params.playerAction,
    turnText: params.turnText,
    witnesses: params.witnesses,
    existingMemory: params.existingMemory,
    timelineSnapshot: params.timelineSnapshot,
    locationHint: settingFromText || params.locationHint,
    chapterLabel: params.chapterLabel,
    markUncertainAsNeedsReview: params.markUncertainAsNeedsReview,
    skipCurrentDateFallback: params.skipCurrentDateFallback,
  });
  for (const ce of chronoEvents) {
    if (!updates.events!.some((ev) => areMemorySummariesSimilar(ev.summary, ce.summary))) {
      updates.events!.push(ce);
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
  activeBook?: BookRecord | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
  storyBibleText?: string;
  timelineSnapshot?: StoryTimelineSnapshot | null;
  isHistoricalTurn?: boolean;
  temporalConfidenceOverride?: TemporalConfidence;
}): { nextMemory: StoryMemoryState; updatesAppliedCount: number; appliedEvents: StoryEventMemory[] } {
  const ts = params.timestamp ?? Date.now();
  const nextMemory: StoryMemoryState = params.existingMemory
    ? JSON.parse(JSON.stringify(params.existingMemory))
    : createEmptyStoryMemoryState(ts);
  const appliedEvents: StoryEventMemory[] = [];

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

  const resolvedTimeline =
    params.timelineSnapshot ||
    (params.isHistoricalTurn
      ? { updatedAt: ts }
      : resolveAuthoritativeStoryTimeline({
          book: params.activeBook,
          storyMemory: nextMemory,
          currentTurn: params.turn,
        }));
  const beatLocation =
    params.turn.locationName ||
    params.turn.sceneUpdate?.location ||
    params.locationHint ||
    nextMemory.currentLocation;

  const combinedTurnRaw = [params.playerAction, turnText].filter(Boolean).join('\n');
  const explicitDateInTurn = extractCanonicalCalendarDateFromText(
    combinedTurnRaw,
    resolvedTimeline.currentStoryYear ?? params.activeBook?.storyTimeline?.currentStoryYear
  );
  const explicitTimeInTurn = detectExplicitTimeOfDayInText(combinedTurnRaw);

  const inferredDateForTurn = params.isHistoricalTurn
    ? explicitDateInTurn || params.timelineSnapshot?.currentStoryDate
    : explicitDateInTurn || resolvedTimeline.currentStoryDate;
  const inferredTimeForTurn = params.isHistoricalTurn
    ? explicitTimeInTurn || params.timelineSnapshot?.currentTimeOfDay
    : explicitTimeInTurn || resolvedTimeline.currentTimeOfDay;
  const turnTemporalConfidence: TemporalConfidence = explicitDateInTurn
    ? 'confirmed'
    : params.temporalConfidenceOverride
    ? params.temporalConfidenceOverride
    : inferredDateForTurn
    ? params.isHistoricalTurn
      ? 'inferred'
      : params.activeBook?.storyTimeline?.currentStoryDate
      ? 'confirmed'
      : 'inferred'
    : 'unknown';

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
        locationHint: beatLocation,
        existingMemory: nextMemory,
        timelineSnapshot: resolvedTimeline,
        chapterLabel: params.activeBook?.currentChapter,
        skipCurrentDateFallback: params.isHistoricalTurn,
        historicalDateContext: params.isHistoricalTurn
          ? {
              inBookDate: inferredDateForTurn,
              inBookTimeOfDay: inferredTimeForTurn,
              temporalConfidence: turnTemporalConfidence,
            }
          : undefined,
      })
    : {};

  const deriveEventActivityKey = (ev: {
    activityKey?: string;
    category?: string;
    chronologicalEventType?: string;
    subjectName?: string;
  }): string | undefined => {
    if (ev.activityKey) return ev.activityKey;
    const isClass =
      ev.category === 'class_attendance' || ev.chronologicalEventType === 'class_attendance';
    const isMilestone =
      ev.category === 'milestone' ||
      ev.chronologicalEventType === 'milestone' ||
      ev.chronologicalEventType === 'first_day';
    if (ev.subjectName?.trim()) {
      const slug = ev.subjectName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      if (slug) {
        if (isClass) return `class_${slug}`;
        if (isMilestone) return `milestone_${slug}`;
      }
    }
    return undefined;
  };

  // Always check deterministic class attendance & milestones even if AI supplied other updates,
  // so attended classes and first-day milestones are reliably tracked chronologically.
  const deterministicChronoEvents = hasAnyAiUpdates
    ? detectChronologicalClassAndMilestoneUpdates({
        playerAction: params.playerAction,
        turnText,
        witnesses,
        existingMemory: nextMemory,
        timelineSnapshot: resolvedTimeline,
        locationHint: beatLocation,
        chapterLabel: params.activeBook?.currentChapter,
        markUncertainAsNeedsReview: params.forceNeedsReview,
        skipCurrentDateFallback: params.isHistoricalTurn,
      }).filter(
        (ce) =>
          !(aiUpdates.events || []).some((ae) => {
            const aeKey = deriveEventActivityKey(ae);
            const ceKey = deriveEventActivityKey(ce);
            return (
              (ceKey && aeKey === ceKey) ||
              areMemorySummariesSimilar(ae.summary, ce.summary)
            );
          })
      )
    : [];

  const combinedUpdates: TurnMemoryUpdatePayload = {
    agreements: [...(aiUpdates.agreements || []), ...(fallbackUpdates.agreements || [])],
    facts: [...(aiUpdates.facts || []), ...(fallbackUpdates.facts || [])],
    events: [
      ...(aiUpdates.events || []),
      ...(fallbackUpdates.events || []),
      ...deterministicChronoEvents,
    ],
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
      const agDate = rawAg.inBookDate || inferredDateForTurn;
      const agTime = rawAg.inBookTimeOfDay || inferredTimeForTurn;
      const agTempConf: TemporalConfidence =
        rawAg.temporalConfidence || (rawAg.inBookDate ? 'confirmed' : agDate ? turnTemporalConfidence : 'unknown');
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
        ...(agDate ? { inBookDate: agDate } : {}),
        ...(agTime ? { inBookTimeOfDay: agTime } : {}),
        occurredAt: {
          ...(agDate ? { inBookDate: agDate } : {}),
          ...(agTime ? { inBookTimeOfDay: agTime } : {}),
          temporalConfidence: agTempConf,
        },
        recordedAt: ts,
        temporalConfidence: agTempConf,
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
    const agDateResolved = rawAg.inBookDate || inferredDateForTurn;
    const agTimeResolved = rawAg.inBookTimeOfDay || inferredTimeForTurn;
    const agTempConfResolved: TemporalConfidence =
      rawAg.temporalConfidence || (rawAg.inBookDate ? 'confirmed' : agDateResolved ? turnTemporalConfidence : 'unknown');
    for (const learner of agreementLearners) {
      const ck = getOrCreateCharacterKnowledge(nextMemory, learner, params.ctx, ts);
      if (!ck) continue;
      appendKnowledgeFactToCharacter(ck, {
        summary: `Agreement (${targetStatus}): ${summary}`,
        acquisition: participants.includes(learner) ? 'experienced' : 'witnessed',
        turnId: params.turnId,
        sourceMessageIds: params.messageIds,
        ...(agDateResolved ? { inBookDate: agDateResolved } : {}),
        ...(agTimeResolved ? { inBookTimeOfDay: agTimeResolved } : {}),
        occurredAt: {
          ...(agDateResolved ? { inBookDate: agDateResolved } : {}),
          ...(agTimeResolved ? { inBookTimeOfDay: agTimeResolved } : {}),
          temporalConfidence: agTempConfResolved,
        },
        recordedAt: ts,
        temporalConfidence: agTempConfResolved,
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
    let targetFactId = '';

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
    }
    const knownNpcNamesForProvenance = [
      ...(params.ctx.characters || []).map((c) => c.name),
      ...witnesses,
    ];
    const factProv = classifyIncomingMemoryProvenance({
      summary,
      details: rawFact.details,
      subjectsOrParticipants: [...subjects, ...finalKnownBy],
      playerAction: params.playerAction,
      explicitConfidence: rawFact.confidence,
      explicitProvenance: rawFact.provenance,
      explicitEpistemicStatus: rawFact.epistemicStatus,
      forceNeedsReview: params.forceNeedsReview,
      extractedFromLegacy: params.extractedFromLegacy,
      playerCharacterProfile: params.playerCharacterProfile || params.activeBook?.playerCharacterProfile,
      activeBook: params.activeBook,
      storyBibleText: params.storyBibleText,
      existingMemory: params.existingMemory,
      knownNpcNames: knownNpcNamesForProvenance,
    });

    if (!existingFact) {
      targetFactId = `fact_${ts}_${Math.random().toString(36).slice(2, 7)}`;
      const factConfidence: MemoryConfidenceStatus = factProv.confidence;
      const factNeedsReview = factProv.needsReview;
      const factDate = rawFact.inBookDate || inferredDateForTurn;
      const factTime = rawFact.inBookTimeOfDay || inferredTimeForTurn;
      const factTempConf: TemporalConfidence =
        rawFact.temporalConfidence ||
        (rawFact.inBookDate ? 'confirmed' : factDate ? turnTemporalConfidence : 'unknown');
      nextMemory.facts.push({
        id: targetFactId,
        category,
        summary,
        ...(rawFact.details?.trim() ? { details: rawFact.details.trim() } : {}),
        subjects,
        knownBy: finalKnownBy,
        ...(unawareCharacters.length > 0 ? { unawareCharacters } : {}),
        doNotRequestion:
          factProv.allowDoNotRequestion &&
          Boolean(rawFact.doNotRequestion || category === 'revealed_info' || category === 'settled_fact'),
        ...(factDate ? { inBookDate: factDate } : {}),
        ...(factTime ? { inBookTimeOfDay: factTime } : {}),
        occurredAt: {
          ...(factDate ? { inBookDate: factDate } : {}),
          ...(factTime ? { inBookTimeOfDay: factTime } : {}),
          temporalConfidence: factTempConf,
        },
        recordedAt: ts,
        temporalConfidence: factTempConf,
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        confidence: factConfidence,
        provenance: factProv.provenance,
        epistemicStatus: factProv.epistemicStatus,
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

    const factConfResolved: MemoryConfidenceStatus = factProv.confidence;
    const factDateResolved = rawFact.inBookDate || inferredDateForTurn;
    const factTimeResolved = rawFact.inBookTimeOfDay || inferredTimeForTurn;
    const factTempConfResolved: TemporalConfidence =
      rawFact.temporalConfidence ||
      (rawFact.inBookDate ? 'confirmed' : factDateResolved ? turnTemporalConfidence : 'unknown');
    for (const knower of finalKnownBy) {
      const ck = getOrCreateCharacterKnowledge(nextMemory, knower, params.ctx, ts);
      if (ck) {
        appendKnowledgeFactToCharacter(ck, {
          factId: targetFactId,
          summary,
          acquisition: 'witnessed',
          turnId: params.turnId,
          sourceMessageIds: params.messageIds,
          ...(factDateResolved ? { inBookDate: factDateResolved } : {}),
          ...(factTimeResolved ? { inBookTimeOfDay: factTimeResolved } : {}),
          occurredAt: {
            ...(factDateResolved ? { inBookDate: factDateResolved } : {}),
            ...(factTimeResolved ? { inBookTimeOfDay: factTimeResolved } : {}),
            temporalConfidence: factTempConfResolved,
          },
          recordedAt: ts,
          temporalConfidence: factTempConfResolved,
          confidence: factConfResolved,
          evidenceQuote: rawFact.evidenceQuote,
          chronologicalOrder: params.chronologicalOrder,
          extractedFromLegacy: params.extractedFromLegacy,
          needsReview: factProv.needsReview,
          timestamp: ts,
        });
      }
    }
  }

  // 3. Events, Consequences, Class Attendance, Milestones & Unresolved Tasks
  const inferredDayMarker = detectSchoolDayMarkerInText(combinedTurnRaw);
  const beatIsRecallOnly = !params.isHistoricalTurn && isRecallOnlyMentionInText(combinedTurnRaw);

  for (const rawEv of combinedUpdates.events || []) {
    const summary = (rawEv?.summary || '').trim();
    if (!summary) continue;

    const category: StoryEventCategory =
      rawEv.category &&
      ['event', 'consequence', 'conflict', 'unresolved_task', 'class_attendance', 'milestone'].includes(
        rawEv.category
      )
        ? rawEv.category
        : 'event';

    const participants = normalizeParticipantList(rawEv.participants, params.ctx);
    const witnessedBy = normalizeParticipantList(
      rawEv.witnessedBy && rawEv.witnessedBy.length > 0 ? rawEv.witnessedBy : witnesses,
      params.ctx
    ).filter((n) => witnessKeySet.has(resolveCanonicalEntityName(n, params.ctx)?.key || ''));
    const finalWitnesses = witnessedBy.length > 0 ? witnessedBy : witnesses;

    // Recall-only guard: if the AI or text reports remembering/discussing an ALREADY-recorded event,
    // record a `recalledAt` timestamp on the original event and NEVER duplicate it onto today's date!
    const matchingPriorEv = nextMemory.events.find(
      (e) =>
        !e.sourceTurnIds.includes(params.turnId) &&
        areMemorySummariesSimilar(e.summary, summary)
    );
    const isRecallOnly = Boolean(
      rawEv.isRecallOnly || (beatIsRecallOnly && matchingPriorEv && category !== 'unresolved_task')
    );
    if (isRecallOnly) {
      if (matchingPriorEv) {
        const recallDate = resolvedTimeline.currentStoryDate || inferredDateForTurn;
        const recallTime = resolvedTimeline.currentTimeOfDay || inferredTimeForTurn;
        const recallRec: MemoryRecallRecord = {
          ...(recallDate ? { inBookDate: recallDate } : {}),
          ...(recallTime ? { inBookTimeOfDay: recallTime } : {}),
          turnId: params.turnId,
          ...(rawEv.recalledBy || params.turn.speaker
            ? { recalledBy: rawEv.recalledBy || params.turn.speaker }
            : {}),
          recordedAt: ts,
        };
        matchingPriorEv.recalledAt = [...(matchingPriorEv.recalledAt || []), recallRec];
        matchingPriorEv.updatedAt = ts;
        for (const w of finalWitnesses) {
          const ck = getOrCreateCharacterKnowledge(nextMemory, w, params.ctx, ts);
          if (ck) {
            appendKnowledgeFactToCharacter(ck, {
              summary: `${category === 'unresolved_task' ? 'Task' : 'Event'}: ${matchingPriorEv.summary}`,
              acquisition: 'witnessed',
              turnId: params.turnId,
              recalledAt: [recallRec],
              timestamp: ts,
            });
          }
        }
        updatesAppliedCount++;
      }
      continue;
    }

    // Preserve distinct occurrences across DIFFERENT turns!
    // Only merge with an existing event from the SAME turnId, OR when resolving an open unresolved_task.
    const rawActivityKey = deriveEventActivityKey({
      ...rawEv,
      category,
    });
    const existingEv = nextMemory.events.find((e) => {
      if (e.sourceTurnIds.includes(params.turnId)) {
        const existingKey = deriveEventActivityKey(e);
        return (
          (rawActivityKey && existingKey === rawActivityKey) ||
          areMemorySummariesSimilar(e.summary, summary)
        );
      }
      if (e.category === 'unresolved_task' && !e.resolved && rawEv.resolved === true) {
        return areMemorySummariesSimilar(e.summary, summary);
      }
      return false;
    });

    let eventOccDate: string | undefined;
    let eventOccTime: 'morning' | 'afternoon' | 'evening' | 'night' | undefined;
    let eventTempConf: TemporalConfidence = turnTemporalConfidence;
    let eventTempStatus: EventTemporalStatus = params.isHistoricalTurn ? 'historical' : 'current';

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
      // CRITICAL: Only fill missing date/location from the SAME turn — NEVER stamp a later turn's date onto an earlier event!
      if (existingEv.sourceTurnIds.includes(params.turnId)) {
        if (!existingEv.inBookDate && (rawEv.inBookDate || inferredDateForTurn)) {
          existingEv.inBookDate = rawEv.inBookDate || inferredDateForTurn;
        }
        if (!existingEv.inBookTimeOfDay && (rawEv.inBookTimeOfDay || inferredTimeForTurn)) {
          existingEv.inBookTimeOfDay = rawEv.inBookTimeOfDay || inferredTimeForTurn;
        }
        if (!existingEv.location && (rawEv.location || beatLocation)) {
          existingEv.location = rawEv.location || beatLocation;
        }
      }
      if (!existingEv.sourceTurnIds.includes(params.turnId)) {
        existingEv.sourceTurnIds.push(params.turnId);
      }
      for (const mid of params.messageIds) {
        if (!existingEv.sourceMessageIds.includes(mid)) existingEv.sourceMessageIds.push(mid);
      }
      existingEv.updatedAt = ts;
      eventOccDate = existingEv.occurredAt?.inBookDate || existingEv.inBookDate;
      eventOccTime = existingEv.occurredAt?.inBookTimeOfDay || existingEv.inBookTimeOfDay;
      eventTempConf =
        existingEv.occurredAt?.temporalConfidence ||
        existingEv.temporalConfidence ||
        (eventOccDate ? 'confirmed' : 'unknown');
      eventTempStatus = existingEv.temporalStatus || 'current';
      appliedEvents.push(existingEv);
      updatesAppliedCount++;
    }
    const evProv = classifyIncomingMemoryProvenance({
      summary,
      details: rawEv.consequences?.join(' '),
      subjectsOrParticipants: [...participants, ...finalWitnesses],
      playerAction: params.playerAction,
      explicitConfidence: rawEv.confidence,
      explicitProvenance: rawEv.provenance,
      explicitEpistemicStatus: rawEv.epistemicStatus,
      forceNeedsReview: params.forceNeedsReview,
      extractedFromLegacy: params.extractedFromLegacy,
      isRecallOnly: rawEv.isRecallOnly,
      playerCharacterProfile: params.playerCharacterProfile || params.activeBook?.playerCharacterProfile,
      activeBook: params.activeBook,
      storyBibleText: params.storyBibleText,
      existingMemory: params.existingMemory,
      knownNpcNames: [...(params.ctx.characters || []).map((c) => c.name), ...witnesses],
    });

    if (!existingEv) {
      const evConfidence: MemoryConfidenceStatus = evProv.confidence;
      const evNeedsReview = evProv.needsReview;
      const rawDateCanon = rawEv.inBookDate
        ? extractCanonicalCalendarDateFromText(
            rawEv.inBookDate,
            resolvedTimeline.currentStoryYear ?? params.activeBook?.storyTimeline?.currentStoryYear
          ) || rawEv.inBookDate.trim()
        : undefined;
      eventOccDate = rawDateCanon || inferredDateForTurn;
      eventOccTime = rawEv.inBookTimeOfDay || inferredTimeForTurn;
      eventTempConf =
        rawEv.temporalConfidence ||
        (rawDateCanon
          ? 'confirmed'
          : eventOccDate
          ? turnTemporalConfidence
          : 'unknown');
      const rawNeedsDateReview = Boolean(
        params.isHistoricalTurn && eventTempConf === 'unknown'
      );
      eventTempStatus =
        rawEv.temporalStatus ||
        (params.isHistoricalTurn
          ? 'historical'
          : !rawEv.resolved && category === 'unresolved_task'
          ? 'ongoing'
          : 'current');

      const evSchoolDay =
        rawEv.schoolDayLabel ||
        inferredDayMarker.schoolDayLabel ||
        (params.isHistoricalTurn ? undefined : resolvedTimeline.schoolDayLabel);
      const evLocation = rawEv.location || beatLocation;
      const evChapter = rawEv.chapterLabel || params.activeBook?.currentChapter;
      const newEvtId = `evt_${ts}_${Math.random().toString(36).slice(2, 7)}`;
      const occId = `${newEvtId}_occ_1`;

      const occurredRecord: MemoryTemporalRecord = {
        ...(eventOccDate ? { inBookDate: eventOccDate } : {}),
        ...(eventOccTime ? { inBookTimeOfDay: eventOccTime } : {}),
        ...(evSchoolDay ? { schoolDayLabel: evSchoolDay } : {}),
        temporalConfidence: eventTempConf,
      };

      const createdEvent: StoryEventMemory = {
        id: newEvtId,
        occurrenceId: occId,
        category,
        ...(rawEv.chronologicalEventType ? { chronologicalEventType: rawEv.chronologicalEventType } : {}),
        summary,
        ...(rawEv.consequences?.length ? { consequences: mergeStringArrays([], rawEv.consequences) } : {}),
        participants,
        witnessedBy: finalWitnesses,
        resolved: Boolean(rawEv.resolved),
        ...(rawEv.resolutionNote?.trim() ? { resolutionNote: rawEv.resolutionNote.trim() } : {}),
        ...(eventOccDate ? { inBookDate: eventOccDate } : {}),
        ...(eventOccTime ? { inBookTimeOfDay: eventOccTime } : {}),
        ...(evSchoolDay ? { schoolDayLabel: evSchoolDay } : {}),
        ...(evLocation ? { location: evLocation } : {}),
        ...(evChapter ? { chapterLabel: evChapter } : {}),
        ...(rawEv.activityKey ? { activityKey: rawEv.activityKey } : {}),
        ...(rawEv.subjectName ? { subjectName: rawEv.subjectName } : {}),
        ...(typeof rawEv.occurrenceNumber === 'number'
          ? { occurrenceNumber: rawEv.occurrenceNumber }
          : {}),
        occurredAt: occurredRecord,
        recordedAt: ts,
        temporalConfidence: eventTempConf,
        temporalStatus: eventTempStatus,
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        confidence: evConfidence,
        provenance: evProv.provenance,
        epistemicStatus: evProv.epistemicStatus,
        ...(rawEv.evidenceQuote?.trim() ? { evidenceQuote: rawEv.evidenceQuote.trim().slice(0, 200) } : {}),
        ...(typeof params.chronologicalOrder === 'number'
          ? { chronologicalOrder: params.chronologicalOrder }
          : {}),
        ...(typeof params.sourceTurnIndex === 'number' ? { sourceTurnIndex: params.sourceTurnIndex } : {}),
        ...(params.extractedFromLegacy ? { extractedFromLegacy: true } : {}),
        ...(evNeedsReview || rawNeedsDateReview ? { needsReview: true } : {}),
        createdAt: ts,
        updatedAt: ts,
      };
      nextMemory.events.push(createdEvent);
      appliedEvents.push(createdEvent);
      updatesAppliedCount++;
    }

    const evConfResolved: MemoryConfidenceStatus = evProv.confidence;
    for (const w of finalWitnesses) {
      const ck = getOrCreateCharacterKnowledge(nextMemory, w, params.ctx, ts);
      if (ck) {
        appendKnowledgeFactToCharacter(ck, {
          summary: `${category === 'unresolved_task' ? 'Task' : 'Event'}: ${summary}`,
          acquisition: 'witnessed',
          turnId: params.turnId,
          sourceMessageIds: params.messageIds,
          allowSameTurnOnlyDedup: true,
          ...(eventOccDate ? { inBookDate: eventOccDate } : {}),
          ...(eventOccTime ? { inBookTimeOfDay: eventOccTime } : {}),
          occurredAt: {
            ...(eventOccDate ? { inBookDate: eventOccDate } : {}),
            ...(eventOccTime ? { inBookTimeOfDay: eventOccTime } : {}),
            temporalConfidence: eventTempConf,
          },
          recordedAt: ts,
          temporalConfidence: eventTempConf,
          temporalStatus: eventTempStatus,
          confidence: evConfResolved,
          evidenceQuote: rawEv.evidenceQuote,
          chronologicalOrder: params.chronologicalOrder,
          extractedFromLegacy: params.extractedFromLegacy,
          needsReview: evProv.needsReview,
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
        ...(inferredDateForTurn ? { inBookDate: inferredDateForTurn } : {}),
        ...(inferredTimeForTurn ? { inBookTimeOfDay: inferredTimeForTurn } : {}),
        occurredAt: {
          ...(inferredDateForTurn ? { inBookDate: inferredDateForTurn } : {}),
          ...(inferredTimeForTurn ? { inBookTimeOfDay: inferredTimeForTurn } : {}),
          temporalConfidence: turnTemporalConfidence,
        },
        recordedAt: ts,
        temporalConfidence: turnTemporalConfidence,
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
    const inferredStateKind = classifyRelationshipStateKind(summary, rawRel.stateKind, relType);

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
      if (!existingRel.stateKind && inferredStateKind !== 'general') {
        existingRel.stateKind = inferredStateKind;
      }
      if (rawRel.relationshipStatus) {
        existingRel.relationshipStatus = rawRel.relationshipStatus;
      }
      if (!existingRel.sourceTurnIds.includes(params.turnId)) {
        existingRel.sourceTurnIds.push(params.turnId);
      }
      for (const mid of params.messageIds) {
        if (!existingRel.sourceMessageIds.includes(mid)) existingRel.sourceMessageIds.push(mid);
      }
      existingRel.updatedAt = ts;
      updatesAppliedCount++;
    } else {
      const relProv = classifyIncomingMemoryProvenance({
        summary,
        details: rawRel.impact,
        subjectsOrParticipants: pair,
        playerAction: params.playerAction,
        explicitConfidence: rawRel.confidence,
        explicitProvenance: rawRel.provenance,
        explicitEpistemicStatus: rawRel.epistemicStatus,
        forceNeedsReview: params.forceNeedsReview,
        extractedFromLegacy: params.extractedFromLegacy,
        playerCharacterProfile: params.playerCharacterProfile || params.activeBook?.playerCharacterProfile,
        activeBook: params.activeBook,
        storyBibleText: params.storyBibleText,
        existingMemory: params.existingMemory,
        knownNpcNames: [...(params.ctx.characters || []).map((c) => c.name), ...witnesses],
      });
      nextMemory.relationships.push({
        id: `rel_${ts}_${Math.random().toString(36).slice(2, 7)}`,
        participants: pair,
        type: relType,
        ...(inferredStateKind !== 'general' ? { stateKind: inferredStateKind } : {}),
        ...(rawRel.relationshipStatus ? { relationshipStatus: rawRel.relationshipStatus } : {}),
        summary,
        ...(rawRel.impact?.trim() ? { impact: rawRel.impact.trim() } : {}),
        ...(inferredDateForTurn ? { inBookDate: inferredDateForTurn } : {}),
        ...(inferredTimeForTurn ? { inBookTimeOfDay: inferredTimeForTurn } : {}),
        occurredAt: {
          ...(inferredDateForTurn ? { inBookDate: inferredDateForTurn } : {}),
          ...(inferredTimeForTurn ? { inBookTimeOfDay: inferredTimeForTurn } : {}),
          temporalConfidence: turnTemporalConfidence,
        },
        recordedAt: ts,
        temporalConfidence: turnTemporalConfidence,
        sourceTurnIds: [params.turnId],
        sourceMessageIds: [...params.messageIds],
        confidence: relProv.confidence,
        provenance: relProv.provenance,
        epistemicStatus: relProv.epistemicStatus,
        ...(rawRel.evidenceQuote?.trim() ? { evidenceQuote: rawRel.evidenceQuote.trim().slice(0, 200) } : {}),
        ...(typeof params.chronologicalOrder === 'number'
          ? { chronologicalOrder: params.chronologicalOrder }
          : {}),
        ...(typeof params.sourceTurnIndex === 'number' ? { sourceTurnIndex: params.sourceTurnIndex } : {}),
        ...(params.extractedFromLegacy ? { extractedFromLegacy: true } : {}),
        ...(relProv.needsReview ? { needsReview: true } : {}),
        createdAt: ts,
        updatedAt: ts,
      });
      updatesAppliedCount++;
    }
  }

  // 6. Physical Scene Location Tracking & Chronological Transition Events
  const sceneUpdate = params.turn.sceneUpdate;
  const turnBgId = (params.turn.backgroundId || '').trim();
  const turnPhysicalName = (
    params.turn.authoritativeLocation?.physicalLocationName ||
    params.turn.locationDecision?.physicalLocationName ||
    sceneUpdate?.location ||
    params.turn.locationName ||
    (turnBgId && turnBgId !== 'default_bg' && turnBgId !== 'none' && turnBgId !== 'unknown'
      ? turnBgId
      : '')
  ).trim();
  const turnLocName = turnPhysicalName;
  const turnVisualVariant =
    params.turn.authoritativeLocation?.visualVariant ||
    params.turn.locationDecision?.selectedVisualVariant ||
    undefined;

  const isNonPhysicalReason =
    sceneUpdate?.reason === 'dialogue_mention' ||
    sceneUpdate?.reason === 'memory_recall' ||
    sceneUpdate?.reason === 'within_same_location' ||
    sceneUpdate?.reason === 'in_transit' ||
    sceneUpdate?.reason === 'uncertain' ||
    sceneUpdate?.reason === 'unmatched_destination' ||
    sceneUpdate?.reason === 'variant_change' ||
    Boolean(params.turn.locationDecision?.blockedByManualOverride);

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
    const effectiveBgId = sceneUpdate.locationId || turnBgId || undefined;
    const transitionCause =
      params.turn.locationDecision?.decisionReason ||
      (prevLoc && prevLoc.toLowerCase() !== turnLocName.toLowerCase()
        ? `Moved from ${prevLoc} to ${turnLocName}`
        : `Arrived at ${turnLocName}`);
    const bookClockTime = params.activeBook?.timeEngine?.currentTime;
    const bookClockDate = inferredDateForTurn || params.activeBook?.timeEngine?.currentDate;
    const bookTimeOfDay =
      inferredTimeForTurn ||
      params.activeBook?.timeEngine?.timeOfDay ||
      params.activeBook?.storyTimeline?.currentTimeOfDay;

    if (!historyArr.some((entry) => entry.turnId === params.turnId && entry.location === turnLocName)) {
      historyArr.push({
        location: turnLocName,
        physicalLocation: turnLocName,
        ...(effectiveBgId ? { locationId: effectiveBgId, backgroundId: effectiveBgId } : {}),
        ...(turnVisualVariant ? { visualVariant: turnVisualVariant } : {}),
        ...(prevLoc && prevLoc.toLowerCase() !== turnLocName.toLowerCase()
          ? { previousLocation: prevLoc }
          : {}),
        source: params.turn.locationSource === 'manual_override' ? 'manual' : 'automatic',
        cause: transitionCause,
        ...(bookClockDate ? { inBookDate: bookClockDate } : {}),
        ...(bookClockTime ? { inBookTime: bookClockTime } : {}),
        ...(bookTimeOfDay ? { timeOfDay: bookTimeOfDay } : {}),
        turnId: params.turnId,
        timestamp: ts,
      });
    }
    nextMemory.locationHistory = historyArr.slice(-50);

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
      const locEvtId = `evt_loc_${ts}_${Math.random().toString(36).slice(2, 7)}`;
      nextMemory.events.push({
        id: locEvtId,
        occurrenceId: `${locEvtId}_occ_1`,
        category: 'event',
        summary: moveSummary,
        participants: witnesses,
        witnessedBy: witnesses,
        resolved: true,
        ...(inferredDateForTurn ? { inBookDate: inferredDateForTurn } : {}),
        ...(inferredTimeForTurn ? { inBookTimeOfDay: inferredTimeForTurn } : {}),
        occurredAt: {
          ...(inferredDateForTurn ? { inBookDate: inferredDateForTurn } : {}),
          ...(inferredTimeForTurn ? { inBookTimeOfDay: inferredTimeForTurn } : {}),
          temporalConfidence: turnTemporalConfidence,
        },
        recordedAt: ts,
        temporalConfidence: turnTemporalConfidence,
        temporalStatus: params.isHistoricalTurn ? 'historical' : 'current',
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

  // Promote prior-day events to 'historical' once the story calendar advances past their occurrence date
  if (!params.isHistoricalTurn && resolvedTimeline.currentStoryDate) {
    for (const ev of nextMemory.events) {
      const evDate = ev.occurredAt?.inBookDate || ev.inBookDate;
      if (
        evDate &&
        ev.temporalStatus !== 'ongoing' &&
        ev.temporalStatus !== 'recurring'
      ) {
        const cmp = compareInBookDates(
          evDate,
          resolvedTimeline.currentStoryDate,
          resolvedTimeline.currentStoryYear
        );
        if (cmp !== null && cmp < 0) {
          ev.temporalStatus = 'historical';
        }
      }
    }
  }

  // Update tracking cursors & chronological activity/timeline index
  syncCompletedActivitiesIndex(nextMemory);
  if (!params.isHistoricalTurn) {
    nextMemory.timelineSnapshot = resolveAuthoritativeStoryTimeline({
      book: params.activeBook,
      storyMemory: nextMemory,
      currentTurn: params.turn,
    });
  }
  nextMemory.version = 1;
  nextMemory.chronologyVersion = 2;
  nextMemory.temporalVersion = 3;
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

  return { nextMemory, updatesAppliedCount, appliedEvents };
}

/**
 * Computes conservative historical turns from `parsedMessages` without mutating original messages.
 * Also scans partial `storyMemory` records whose `historicalBackfill` has not yet run OR whose
 * `chronologyVersion < 2` so existing stories safely recover attended classes, first-day milestones,
 * and in-book timestamps without deleting or overwriting any existing records or manual overrides.
 */
export function ensureStoryMemoryInitialized(
  story: ImportedStoryRecord | null | undefined,
  ctx: CharacterResolverContext,
  activeBook?: BookRecord | null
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

  const hasChronologyV2 = Boolean(existingMemory && (existingMemory.chronologyVersion || 1) >= 2);
  const hasTemporalV3 = Boolean(existingMemory && (existingMemory.temporalVersion || 1) >= 3);
  const hasEventLedger = Boolean(existingMemory && Array.isArray(existingMemory.eventLedger));
  const alreadyBackfilledAll = Boolean(
    existingMemory &&
      existingMemory.historicalBackfill &&
      (existingMemory.historicalBackfill.status === 'completed' ||
        existingMemory.historicalBackfill.processedMessageIds.length >= eligibleMsgs.length)
  );

  // If already initialized AND historical backfill has scanned all messages AND chronology v2 + temporal v3 + eventLedger are present, return as-is
  if (existingMemory && alreadyBackfilledAll && hasChronologyV2 && hasTemporalV3 && hasEventLedger) {
    return {
      story,
      memory: existingMemory,
      wasInitialized: false,
    };
  }

  // Note: If story.storyMemory exists with NO historicalBackfill tracking yet (or chronologyVersion < 2 or temporalVersion < 3),
  // we non-destructively scan messages in chronological order without touching existing manual overrides, parsedMessages, or Bibles.
  const ts = story.updatedAt || Date.now();
  let memory: StoryMemoryState = existingMemory
    ? (JSON.parse(JSON.stringify(existingMemory)) as StoryMemoryState)
    : createEmptyStoryMemoryState(ts);

  // Preserve a non-destructive pre-upgrade backup snapshot if upgrading an existing StoryMemoryState
  if (existingMemory && !memory.preBackfillBackup) {
    const clone = JSON.parse(JSON.stringify(existingMemory)) as StoryMemoryState;
    delete (clone as any).preBackfillBackup;
    memory.preBackfillBackup = clone;
  }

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
        temporalConfidence: 'confirmed',
        recordedAt: ts,
        chronologicalOrder: 0,
        sourceTurnIds: ['profile_seed'],
        sourceMessageIds: [],
        createdAt: ts,
        updatedAt: ts,
      };
      memory.facts.push(seedFact);
    }
  }

  const bookCurrentDateCanonical = activeBook?.storyTimeline?.currentStoryDate
    ? extractCanonicalCalendarDateFromText(
        activeBook.storyTimeline.currentStoryDate,
        activeBook.storyTimeline.currentStoryYear
      ) || activeBook.storyTimeline.currentStoryDate.trim()
    : undefined;
  const fallbackYear = activeBook?.storyTimeline?.currentStoryYear;

  // Identify the last eligible assistant index so only the latest turn may conservatively inherit currentStoryDate
  let lastAssistantMsgIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (
      m &&
      m.classification !== 'story_bible' &&
      m.classification !== 'system_instruction' &&
      m.classification !== 'prompt_context' &&
      m.role !== 'user' &&
      m.speaker !== 'Player'
    ) {
      lastAssistantMsgIdx = i;
      break;
    }
  }

  const turnDateLookup = new Map<
    string,
    {
      inBookDate?: string;
      inBookTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
      temporalConfidence: TemporalConfidence;
      messageIds: string[];
      combinedRawText: string;
      isLatestTurn: boolean;
      chronologicalOrder: number;
      locationHint?: string;
      timestamp: number;
    }
  >();

  // Conservatively scan existing parsedMessages grouped by user+assistant turn if present
  let pendingUserMsg: ImportedMessage | null = null;
  let lastScannedMsgId: string | undefined = memory.lastProcessedMessageId;
  let lastScannedTurnId: string | undefined = memory.lastProcessedTurnId;
  let recoveredCount = memory.historicalBackfill?.recoveredCount || 0;
  let turnOrdinal = 0;
  let runningHistDate: string | undefined;
  let runningHistTime: 'morning' | 'afternoon' | 'evening' | 'night' | undefined;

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
    const isLatestTurn = i === lastAssistantMsgIdx;
    const msgIds = [pendingUserMsg?.id, msg.id].filter((id): id is string => Boolean(id));
    const alreadyScannedTurn = msgIds.length > 0 && msgIds.every((id) => alreadyProcessedSet.has(id));

    const combinedRawText = [pendingUserMsg?.content, msg.narrative, msg.content].filter(Boolean).join('\n');
    const explicitLocHint = extractExplicitSettingPhraseFromText(combinedRawText);

    // Resolve turn-scoped historical date WITHOUT blindly stamping today's book date onto old turns
    const histDateCtx = resolveHistoricalTurnDateContext({
      turnText: [msg.narrative, msg.content].filter(Boolean).join('\n'),
      playerAction: pendingUserMsg?.content,
      previousTurnDate: runningHistDate,
      previousTurnTime: runningHistTime,
      fallbackYear,
      currentStoryDate: bookCurrentDateCanonical,
      isLatestTurn,
    });
    if (histDateCtx.nextRunningDate) runningHistDate = histDateCtx.nextRunningDate;
    if (histDateCtx.nextRunningTime) runningHistTime = histDateCtx.nextRunningTime;

    const syntheticTurnId = msg.turnId || `legacy_turn_${i}_${msg.id || i}`;
    turnDateLookup.set(syntheticTurnId, {
      inBookDate: histDateCtx.inBookDate,
      inBookTimeOfDay: histDateCtx.inBookTimeOfDay,
      temporalConfidence: histDateCtx.temporalConfidence,
      messageIds: msgIds,
      combinedRawText,
      isLatestTurn,
      chronologicalOrder: turnOrdinal,
      locationHint: explicitLocHint,
      timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : ts,
    });

    const turnScopedTimeline: StoryTimelineSnapshot = {
      ...(fallbackYear !== undefined ? { currentStoryYear: fallbackYear } : {}),
      ...(activeBook?.storyTimeline?.currentYearLabel
        ? { currentYearLabel: activeBook.storyTimeline.currentYearLabel }
        : {}),
      ...(histDateCtx.inBookDate ? { currentStoryDate: histDateCtx.inBookDate } : {}),
      ...(histDateCtx.inBookTimeOfDay ? { currentTimeOfDay: histDateCtx.inBookTimeOfDay } : {}),
      updatedAt: ts,
    };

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

    if (alreadyScannedTurn) {
      // Additive v2 chronological recovery: ONLY recover missing class_attendance / milestone events
      // without touching any previously extracted or manually edited agreements/facts/relationships.
      if (!hasChronologyV2) {
        const chronoOnly = detectChronologicalClassAndMilestoneUpdates({
          playerAction: pendingUserMsg?.content,
          turnText: [msg.narrative, msg.content].filter(Boolean).join('\n'),
          witnesses: collectWitnessesFromTurn(fakeTurn, ctx),
          existingMemory: memory,
          timelineSnapshot: turnScopedTimeline,
          locationHint: explicitLocHint,
          chapterLabel: activeBook?.currentChapter,
          markUncertainAsNeedsReview: true,
          skipCurrentDateFallback: !isLatestTurn,
        }).filter(
          (ce) =>
            !memory.events.some(
              (ex) =>
                (ex.sourceTurnIds.includes(syntheticTurnId) &&
                  ce.activityKey &&
                  ex.activityKey === ce.activityKey) ||
                (!ce.activityKey?.startsWith('class_') &&
                  ce.activityKey &&
                  ex.activityKey === ce.activityKey)
            )
        );
        if (chronoOnly.length > 0) {
          const merged = mergeTurnMemoryUpdates({
            existingMemory: memory,
            memoryUpdates: { events: chronoOnly },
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
            activeBook,
            timelineSnapshot: turnScopedTimeline,
            isHistoricalTurn: !isLatestTurn,
            temporalConfidenceOverride: histDateCtx.temporalConfidence,
          });
          memory = merged.nextMemory;
          recoveredCount += merged.updatesAppliedCount;
        }
      }
      pendingUserMsg = null;
      continue;
    }

    const detected = detectConservativeMemoryUpdatesFromBeat({
      playerAction: pendingUserMsg?.content,
      turnText: [msg.narrative, msg.content].filter(Boolean).join('\n'),
      witnesses: collectWitnessesFromTurn(fakeTurn, ctx),
      ctx,
      markUncertainAsNeedsReview: true,
      locationHint: explicitLocHint,
      existingMemory: memory,
      timelineSnapshot: turnScopedTimeline,
      chapterLabel: activeBook?.currentChapter,
      skipCurrentDateFallback: !isLatestTurn,
      historicalDateContext: {
        inBookDate: histDateCtx.inBookDate,
        inBookTimeOfDay: histDateCtx.inBookTimeOfDay,
        temporalConfidence: histDateCtx.temporalConfidence,
      },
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
        activeBook,
        timelineSnapshot: turnScopedTimeline,
        isHistoricalTurn: !isLatestTurn,
        temporalConfidenceOverride: histDateCtx.temporalConfidence,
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
    const histDateCtx = resolveHistoricalTurnDateContext({
      turnText: '',
      playerAction: pendingUserMsg.content,
      previousTurnDate: runningHistDate,
      previousTurnTime: runningHistTime,
      fallbackYear,
      currentStoryDate: bookCurrentDateCanonical,
      isLatestTurn: true,
    });
    const turnScopedTimeline: StoryTimelineSnapshot = {
      ...(fallbackYear !== undefined ? { currentStoryYear: fallbackYear } : {}),
      ...(histDateCtx.inBookDate ? { currentStoryDate: histDateCtx.inBookDate } : {}),
      ...(histDateCtx.inBookTimeOfDay ? { currentTimeOfDay: histDateCtx.inBookTimeOfDay } : {}),
      updatedAt: ts,
    };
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
      timelineSnapshot: turnScopedTimeline,
      skipCurrentDateFallback: true,
      historicalDateContext: {
        inBookDate: histDateCtx.inBookDate,
        inBookTimeOfDay: histDateCtx.inBookTimeOfDay,
        temporalConfidence: histDateCtx.temporalConfidence,
      },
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
        timelineSnapshot: turnScopedTimeline,
        isHistoricalTurn: false,
        temporalConfidenceOverride: histDateCtx.temporalConfidence,
      });
      memory = merged.nextMemory;
      recoveredCount += merged.updatesAppliedCount;
    }
    alreadyProcessedSet.add(pendingUserMsg.id);
  }

  // Non-destructive v3 Temporal Accuracy upgrade pass:
  // 1) Split merged multi-turn historical occurrences into separate per-turn events preserving dates
  // 2) Repair older events that were falsely stamped with today's currentStoryDate
  // 3) Backfill occurredAt / recordedAt / temporalConfidence / temporalStatus onto existing records & characterKnowledge
  if (!hasTemporalV3) {
    const upgradedEvents: StoryEventMemory[] = [];
    for (const ev of memory.events || []) {
      const knownTurnIds = (ev.sourceTurnIds || []).filter((tid) => turnDateLookup.has(tid));

      // Split non-manualOverride multi-turn events (excluding unresolved tasks) into distinct occurrences
      if (!ev.manualOverride && ev.category !== 'unresolved_task' && knownTurnIds.length > 1) {
        knownTurnIds.forEach((tid, idx) => {
          const info = turnDateLookup.get(tid)!;
          const splitId = idx === 0 ? ev.id : `${ev.id}_split_${idx + 1}`;
          const occDate = info.inBookDate;
          const occTime = info.inBookTimeOfDay;
          const occConf = info.temporalConfidence;
          const occStatus: EventTemporalStatus =
            occDate && bookCurrentDateCanonical && compareInBookDates(occDate, bookCurrentDateCanonical, fallbackYear) === -1
              ? 'historical'
              : !info.isLatestTurn
              ? 'historical'
              : ev.temporalStatus || 'current';
          upgradedEvents.push({
            ...ev,
            id: splitId,
            occurrenceId: `${splitId}_occ_1`,
            occurrenceNumber: idx + 1,
            ...(occDate ? { inBookDate: occDate } : { inBookDate: undefined }),
            ...(occTime ? { inBookTimeOfDay: occTime } : {}),
            occurredAt: {
              ...(occDate ? { inBookDate: occDate } : {}),
              ...(occTime ? { inBookTimeOfDay: occTime } : {}),
              temporalConfidence: occConf,
            },
            recordedAt: ev.recordedAt ?? ev.createdAt,
            temporalConfidence: occConf,
            temporalStatus: occStatus,
            sourceTurnIds: [tid],
            sourceMessageIds: info.messageIds.length > 0 ? [...info.messageIds] : [...(ev.sourceMessageIds || [])],
            chronologicalOrder: info.chronologicalOrder,
            sourceTurnIndex: info.chronologicalOrder - 1,
            ...(occConf === 'unknown' ? { needsReview: true } : {}),
          });
        });
        continue;
      }

      const primaryTid = knownTurnIds[0];
      const turnInfo = primaryTid ? turnDateLookup.get(primaryTid) : undefined;
      let resolvedDate = ev.occurredAt?.inBookDate || ev.inBookDate;
      let resolvedTime = ev.occurredAt?.inBookTimeOfDay || ev.inBookTimeOfDay;
      let resolvedConf: TemporalConfidence =
        ev.occurredAt?.temporalConfidence ||
        ev.temporalConfidence ||
        (resolvedDate ? 'confirmed' : 'unknown');
      let flaggedDateReview = Boolean(ev.needsReview);

      if (!ev.manualOverride && turnInfo && !turnInfo.isLatestTurn) {
        if (turnInfo.inBookDate) {
          // If an earlier event had today's date mistakenly stamped onto it while turn history proves an earlier date, restore true historical date
          if (
            !resolvedDate ||
            (bookCurrentDateCanonical &&
              compareInBookDates(resolvedDate, bookCurrentDateCanonical, fallbackYear) === 0 &&
              compareInBookDates(turnInfo.inBookDate, bookCurrentDateCanonical, fallbackYear) === -1)
          ) {
            resolvedDate = turnInfo.inBookDate;
            resolvedTime = turnInfo.inBookTimeOfDay || resolvedTime;
            resolvedConf = turnInfo.temporalConfidence;
          }
        } else if (
          resolvedDate &&
          bookCurrentDateCanonical &&
          compareInBookDates(resolvedDate, bookCurrentDateCanonical, fallbackYear) === 0
        ) {
          // Earlier undated turn had today's date falsely stamped onto it — clear fabricated today date cleanly
          const explicitInTurn = extractCanonicalCalendarDateFromText(turnInfo.combinedRawText, fallbackYear);
          if (!explicitInTurn) {
            resolvedDate = undefined;
            resolvedConf = 'unknown';
            flaggedDateReview = true;
          }
        }
      }

      const isPastDate =
        Boolean(resolvedDate && bookCurrentDateCanonical) &&
        compareInBookDates(resolvedDate, bookCurrentDateCanonical, fallbackYear) === -1;
      const resolvedStatus: EventTemporalStatus =
        ev.temporalStatus ||
        (ev.category === 'unresolved_task' && !ev.resolved
          ? 'ongoing'
          : isPastDate || (turnInfo && !turnInfo.isLatestTurn) || Boolean(ev.extractedFromLegacy && !resolvedDate)
          ? 'historical'
          : 'current');

      const cleanedEv: StoryEventMemory = {
        ...ev,
        occurrenceId: ev.occurrenceId || `${ev.id}_occ_1`,
        ...(resolvedDate ? { inBookDate: resolvedDate } : {}),
        ...(resolvedTime ? { inBookTimeOfDay: resolvedTime } : {}),
        occurredAt: {
          ...(resolvedDate ? { inBookDate: resolvedDate } : {}),
          ...(resolvedTime ? { inBookTimeOfDay: resolvedTime } : {}),
          ...(ev.schoolDayLabel ? { schoolDayLabel: ev.schoolDayLabel } : {}),
          temporalConfidence: resolvedConf,
        },
        recordedAt: ev.recordedAt ?? ev.createdAt,
        temporalConfidence: resolvedConf,
        temporalStatus: resolvedStatus,
        ...(flaggedDateReview ? { needsReview: true } : {}),
      };
      if (!resolvedDate) {
        delete cleanedEv.inBookDate;
      }
      upgradedEvents.push(cleanedEv);
    }
    memory.events = upgradedEvents;

    // Backfill temporal fields onto agreements, facts, relationships
    for (const ag of memory.agreements || []) {
      const tid = (ag.sourceTurnIds || []).find((t) => turnDateLookup.has(t));
      const tInfo = tid ? turnDateLookup.get(tid) : undefined;
      const d = ag.occurredAt?.inBookDate || ag.inBookDate || tInfo?.inBookDate;
      const tm = ag.occurredAt?.inBookTimeOfDay || ag.inBookTimeOfDay || tInfo?.inBookTimeOfDay;
      const tc: TemporalConfidence =
        ag.occurredAt?.temporalConfidence || ag.temporalConfidence || tInfo?.temporalConfidence || (d ? 'confirmed' : 'unknown');
      if (d) ag.inBookDate = d;
      if (tm) ag.inBookTimeOfDay = tm;
      ag.occurredAt = { ...(d ? { inBookDate: d } : {}), ...(tm ? { inBookTimeOfDay: tm } : {}), temporalConfidence: tc };
      ag.recordedAt = ag.recordedAt ?? ag.createdAt;
      ag.temporalConfidence = tc;
    }

    for (const f of memory.facts || []) {
      const tid = (f.sourceTurnIds || []).find((t) => turnDateLookup.has(t));
      const tInfo = tid ? turnDateLookup.get(tid) : undefined;
      const d = f.occurredAt?.inBookDate || f.inBookDate || tInfo?.inBookDate;
      const tm = f.occurredAt?.inBookTimeOfDay || f.inBookTimeOfDay || tInfo?.inBookTimeOfDay;
      const tc: TemporalConfidence =
        f.occurredAt?.temporalConfidence || f.temporalConfidence || tInfo?.temporalConfidence || (d ? 'confirmed' : 'unknown');
      if (d) f.inBookDate = d;
      if (tm) f.inBookTimeOfDay = tm;
      f.occurredAt = { ...(d ? { inBookDate: d } : {}), ...(tm ? { inBookTimeOfDay: tm } : {}), temporalConfidence: tc };
      f.recordedAt = f.recordedAt ?? f.createdAt;
      f.temporalConfidence = tc;
    }

    for (const r of memory.relationships || []) {
      const tid = (r.sourceTurnIds || []).find((t) => turnDateLookup.has(t));
      const tInfo = tid ? turnDateLookup.get(tid) : undefined;
      const d = r.occurredAt?.inBookDate || r.inBookDate || tInfo?.inBookDate;
      const tm = r.occurredAt?.inBookTimeOfDay || r.inBookTimeOfDay || tInfo?.inBookTimeOfDay;
      const tc: TemporalConfidence =
        r.occurredAt?.temporalConfidence || r.temporalConfidence || tInfo?.temporalConfidence || (d ? 'confirmed' : 'unknown');
      if (d) r.inBookDate = d;
      if (tm) r.inBookTimeOfDay = tm;
      r.occurredAt = { ...(d ? { inBookDate: d } : {}), ...(tm ? { inBookTimeOfDay: tm } : {}), temporalConfidence: tc };
      r.recordedAt = r.recordedAt ?? r.createdAt;
      r.temporalConfidence = tc;
    }

    // Backfill temporal fields onto characterKnowledge items
    for (const ck of Object.values(memory.characterKnowledge || {})) {
      for (const kf of ck.knownFacts || []) {
        const matchedFact = kf.factId
          ? memory.facts.find((f) => f.id === kf.factId)
          : undefined;
        const matchedEv = !matchedFact
          ? memory.events.find(
              (e) =>
                (kf.turnId && e.sourceTurnIds.includes(kf.turnId) && areMemorySummariesSimilar(kf.summary, e.summary)) ||
                areMemorySummariesSimilar(kf.summary.replace(/^(?:Event|Task):\s*/i, ''), e.summary)
            )
          : undefined;
        const tInfo = kf.turnId ? turnDateLookup.get(kf.turnId) : undefined;
        const d =
          kf.occurredAt?.inBookDate ||
          kf.inBookDate ||
          matchedFact?.inBookDate ||
          matchedEv?.inBookDate ||
          tInfo?.inBookDate;
        const tm =
          kf.occurredAt?.inBookTimeOfDay ||
          kf.inBookTimeOfDay ||
          matchedFact?.inBookTimeOfDay ||
          matchedEv?.inBookTimeOfDay ||
          tInfo?.inBookTimeOfDay;
        const tc: TemporalConfidence =
          kf.occurredAt?.temporalConfidence ||
          kf.temporalConfidence ||
          matchedFact?.temporalConfidence ||
          matchedEv?.temporalConfidence ||
          tInfo?.temporalConfidence ||
          (d ? 'confirmed' : 'unknown');

        if (d) kf.inBookDate = d;
        else delete kf.inBookDate;
        if (tm) kf.inBookTimeOfDay = tm;
        kf.occurredAt = { ...(d ? { inBookDate: d } : {}), ...(tm ? { inBookTimeOfDay: tm } : {}), temporalConfidence: tc };
        kf.recordedAt = kf.recordedAt ?? kf.timestamp;
        kf.temporalConfidence = tc;
      }
    }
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

  syncCompletedActivitiesIndex(memory);
  if (!Array.isArray(memory.eventLedger)) {
    memory.eventLedger = reconstructEventLedgerFromMemory({
      book: activeBook,
      story,
      memory,
    }).ledger;
  }
  memory.timelineSnapshot = resolveAuthoritativeStoryTimeline({
    book: activeBook,
    story,
    storyMemory: memory,
  });
  memory.chronologyVersion = 2;
  memory.temporalVersion = 3;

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
 * - Unresolved tasks, prior attended classes, first-day milestones & critical facts are preserved regardless of conversation length.
 * - Character-specific knowledge & STRICT unawareness boundaries are computed for present NPCs.
 * - Reports BOTH retrieved provenance metadata AND explicitly omitted memories due to context limits.
 */
export function retrieveRelevantMemoryForPrompt(params: {
  storyMemory?: StoryMemoryState | null;
  currentScene?: SceneConfig | null;
  playerAction?: string;
  history?: HistoryTurnInput[];
  ctx: CharacterResolverContext;
  activeBook?: BookRecord | null;
  story?: ImportedStoryRecord | null;
  timelineSnapshot?: StoryTimelineSnapshot | null;
}): MemoryRetrievalResult {
  const memory = params.storyMemory;
  const resolvedTimeline =
    params.timelineSnapshot ||
    resolveAuthoritativeStoryTimeline({
      book: params.activeBook,
      story: params.story,
      storyMemory: memory,
      recentHistory: params.history,
    });

  const { house: protagonistHouse, year: protagonistYear } = resolveProtagonistHouseAndYear({
    book: params.activeBook,
    story: params.story,
    playerCharacterProfile: params.ctx.playerCharacterProfile as any,
  });
  const effectiveTimeEngine = params.activeBook?.timeEngine || null;
  const scheduleContext =
    effectiveTimeEngine || params.activeBook?.scheduleConfig
      ? resolveScheduleContext({
          timeState: effectiveTimeEngine,
          scheduleConfig: params.activeBook?.scheduleConfig,
          eventLedger: memory?.eventLedger,
          protagonistHouse,
          protagonistYear,
        })
      : undefined;
  const eventLedgerSummary = buildEventLedgerStats(memory?.eventLedger || []);

  if (!memory) {
    const activeSceneLocFallback =
      params.currentScene?.name &&
      params.currentScene.name !== 'Runtime Scene' &&
      params.currentScene.name !== 'Current Story Scene'
        ? params.currentScene.name
        : undefined;
    const timelineBlock = buildAuthoritativeTimelinePromptSection({
      timeline: resolvedTimeline,
      storyMemory: null,
      timeEngine: effectiveTimeEngine,
      authoritativeLocation: params.activeBook?.authoritativeLocation,
      activeSceneLocation: activeSceneLocFallback,
      scheduleContext,
      eventLedger: [],
      plannedEvents: params.activeBook?.plannedEvents,
    });
    const identity = extractPlayerIdentityContext(
      params.ctx.playerCharacterProfile as any,
      params.activeBook
    );
    return {
      promptSection: timelineBlock ? `${timelineBlock}\n\n` : '',
      retrievedMemoryCount: 0,
      charactersScoped: [],
      agreementsIncluded: [],
      factsIncluded: [],
      eventsIncluded: [],
      relationshipsIncluded: [],
      knowledgeBoundariesApplied: [],
      summaryPreview: '',
      timelineSnapshot: resolvedTimeline,
      scheduleContext,
      eventLedgerSummary,
      retrievedItemsMetadata: [],
      omittedMemories: [],
      dialogueSuggestionContext: {
        protagonistName: identity.protagonistName,
        house: identity.house,
        bloodStatus: identity.bloodStatus,
        yearLabel: identity.yearLabel,
        personalitySummary: identity.personalitySummary,
        location: params.currentScene?.name,
        participants: [],
        knownRelationshipsCount: 0,
        settledFactsCount: 0,
        activeAgreementsCount: 0,
      },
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
  const presentNpcKeySet = new Set(presentNpcs.map((n) => n.key));

  // Build active conversational context from playerAction + immediately preceding dialogue beats
  // so memory retrieval prioritizes what is actually being discussed right now instead of letting
  // unrelated older unresolved conflicts hijack the active conversation.
  const allKnownCharacterNames = Array.from(
    new Set(
      [
        ...(params.ctx.characters || []).map((c) => c.name),
        ...sceneCharEntities.map((c) => c.displayName),
        ...Object.values(memory.characterKnowledge || {}).map((ck) => ck.characterName),
        ...(memory.relationships || []).flatMap((r) => r.participants || []),
        ...(memory.events || []).flatMap((e) => e.participants || []),
      ]
        .map((n) => (n || '').trim())
        .filter(Boolean)
    )
  );
  const activeConversationContext = extractActiveConversationContext({
    playerAction: params.playerAction,
    history: params.history,
    presentCharacterNames: sceneCharEntities.map((c) => c.displayName),
    allKnownCharacterNames,
    protagonistName: getProtagonistDisplayName(params.ctx),
  });
  const recentTurnIdSet = new Set(
    (params.history || [])
      .slice(-6)
      .map((h) => h.turnId || h.id)
      .filter((v): v is string => Boolean(v))
  );

  // 1. Score & select Agreements (prioritize topic-relevant & active agreements involving present cast)
  const scoreAgreement = (ag: StoryAgreementMemory): number => {
    let score = 0;
    const pKeys = ag.participants
      .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key)
      .filter((k): k is string => Boolean(k));
    const involvesPresentNpc = presentNpcs.some((npc) => pKeys.includes(npc.key));
    const involvesProtagonist = pKeys.includes(protagonistKey);
    const isRecent = (ag.sourceTurnIds || []).some((tid) => recentTurnIdSet.has(tid));
    const topicRel = scoreMemoryTopicRelevance({
      text: `${ag.summary} ${(ag.conditions || []).join(' ')} ${(ag.obligations || []).join(' ')}`,
      participantKeys: pKeys,
      activeContext: activeConversationContext,
      isRecentTurn: isRecent,
      isUnresolvedOrConflict: ag.status === 'active' || ag.status === 'proposed',
    });
    if (ag.status === 'active') score += 70;
    else if (ag.status === 'proposed') score += 50;
    else if (ag.status === 'broken') score += 40;
    else if (ag.status === 'fulfilled') score += 20;
    else score += 10;
    if (involvesPresentNpc) score += 60;
    if (involvesProtagonist) score += 20;
    score += topicRel.scoreDelta;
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

  // 2. Score & select Facts & Settled Information (topic-relevant & relationship/settled facts first)
  const scoreFact = (f: StoryFactMemory): number => {
    let score = 0;
    const knowerKeys = f.knownBy
      .map((k) => resolveCanonicalEntityName(k, params.ctx)?.key)
      .filter((k): k is string => Boolean(k));
    const subjectKeys = f.subjects
      .map((s) => resolveCanonicalEntityName(s, params.ctx)?.key)
      .filter((k): k is string => Boolean(k));
    const allKeys = Array.from(new Set([...knowerKeys, ...subjectKeys]));
    const isRecent = (f.sourceTurnIds || []).some((tid) => recentTurnIdSet.has(tid));
    const topicRel = scoreMemoryTopicRelevance({
      text: f.summary,
      participantKeys: allKeys,
      activeContext: activeConversationContext,
      isRecentTurn: isRecent,
      isUnresolvedOrConflict: false,
    });

    if (f.doNotRequestion) score += 45;
    if (f.category === 'secret') score += 30;
    if (f.confidence === 'confirmed' || f.manualOverride) score += 20;
    if (presentNpcs.some((n) => knowerKeys.includes(n.key) || subjectKeys.includes(n.key))) score += 65;
    if (knowerKeys.includes(protagonistKey)) score += 15;
    score += topicRel.scoreDelta;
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

  const currentStoryDate = resolvedTimeline.currentStoryDate;
  const currentStoryYear = resolvedTimeline.currentStoryYear;

  const isChronologicalMilestoneEvent = (ev: StoryEventMemory): boolean =>
    ev.category === 'class_attendance' ||
    ev.category === 'milestone' ||
    ev.chronologicalEventType === 'first_day' ||
    ev.chronologicalEventType === 'class_attendance' ||
    ev.chronologicalEventType === 'milestone';

  const isOlderThanCurrentStoryDate = (ev: StoryEventMemory): boolean => {
    const evDate = ev.occurredAt?.inBookDate || ev.inBookDate;
    if (evDate && currentStoryDate) {
      return compareInBookDates(evDate, currentStoryDate, currentStoryYear) === -1;
    }
    return ev.temporalStatus === 'historical';
  };

  // 3. Events, Consequences, First Meetings & Unresolved Tasks
  // Topic-aware scoring: directly relevant & recent events strongly outrank unrelated older
  // unresolved conflicts so background subplots never hijack the current conversation.
  const eventRelevanceMap = new Map<string, MemoryTopicRelevanceTier>();
  const computeEventRelevance = (ev: StoryEventMemory) => {
    const pKeys = [...ev.participants, ...ev.witnessedBy]
      .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key || '')
      .filter(Boolean);
    const isRecent =
      (ev.sourceTurnIds || []).some((tid) => recentTurnIdSet.has(tid)) ||
      (Boolean(ev.inBookDate && currentStoryDate) &&
        compareInBookDates(ev.inBookDate!, currentStoryDate!, currentStoryYear) === 0 &&
        ev.temporalStatus !== 'historical');
    const isUnresolvedOrConflict =
      !ev.resolved &&
      (ev.category === 'conflict' ||
        ev.category === 'unresolved_task' ||
        ev.temporalStatus === 'ongoing');
    const rel = scoreMemoryTopicRelevance({
      text: `${ev.summary} ${(ev.consequences || []).join(' ')}`,
      participantKeys: pKeys,
      activeContext: activeConversationContext,
      isRecentTurn: isRecent,
      isUnresolvedOrConflict,
      isHistoricalOrOlder: isOlderThanCurrentStoryDate(ev),
    });
    eventRelevanceMap.set(ev.id, rel.tier);
    return { rel, pKeys, isRecent, isUnresolvedOrConflict };
  };

  const scoreEvent = (ev: StoryEventMemory): number => {
    const { rel, pKeys, isRecent } = computeEventRelevance(ev);
    const involvesPresentNpc = pKeys.some((k) => presentNpcKeySet.has(k));
    // Unresolved status only adds a meaningful boost when the event is actually relevant to the current conversation
    let score =
      rel.tier === 'off_topic_background'
        ? ev.resolved
          ? 10
          : 15
        : ev.resolved
        ? 30
        : 65;

    if (involvesPresentNpc) {
      score += rel.tier === 'off_topic_background' ? 35 : 95;
    } else if (pKeys.includes(protagonistKey)) {
      score += rel.tier === 'off_topic_background' ? 10 : 30;
    }
    if (isRecent) score += 55;
    if (ev.confidence === 'confirmed' || ev.manualOverride) score += 20;
    score += rel.scoreDelta;
    if (actionLower) {
      for (const t of tokenizeSimilarity(ev.summary)) {
        if (actionLower.includes(t)) score += 16;
      }
    }
    return score;
  };

  const eventsSorted = [...(memory.events || [])].sort(
    (a, b) =>
      scoreEvent(b) - scoreEvent(a) ||
      (b.chronologicalOrder ?? b.createdAt) - (a.chronologicalOrder ?? a.createdAt)
  );
  // Populate relevance map for every event before filtering/anchoring
  for (const ev of memory.events || []) {
    if (!eventRelevanceMap.has(ev.id)) {
      computeEventRelevance(ev);
    }
  }

  const eventsIncludedMap = new Map<string, StoryEventMemory>();
  let offTopicBackgroundCount = 0;
  for (const ev of eventsSorted) {
    if (eventsIncludedMap.size >= 14) break;
    const tier = eventRelevanceMap.get(ev.id) || 'contextual';
    // Cap unrelated off-topic background events tightly (max 2) when there is an active conversation topic
    if (
      tier === 'off_topic_background' &&
      !isChronologicalMilestoneEvent(ev) &&
      activeConversationContext.immediateTopicTokens.size >= 2
    ) {
      if (offTopicBackgroundCount >= 2) continue;
      offTopicBackgroundCount += 1;
    }
    eventsIncludedMap.set(ev.id, ev);
  }
  // Always anchor chronological milestones (first day, sorting) and attended classes so AI never resets progress
  for (const ev of memory.events || []) {
    if (isChronologicalMilestoneEvent(ev)) {
      eventsIncludedMap.set(ev.id, ev);
    }
  }
  // Anchor present NPCs' topic-relevant or contextual events (up to 2 per present NPC) —
  // NEVER force-anchor unrelated older unresolved conflicts over the active conversation!
  for (const npc of presentNpcs) {
    const npcEvents = (memory.events || [])
      .filter((ev) =>
        [...ev.participants, ...ev.witnessedBy].some(
          (p) => resolveCanonicalEntityName(p, params.ctx)?.key === npc.key
        )
      );
    const relevantNpcEvents = npcEvents
      .filter((ev) => eventRelevanceMap.get(ev.id) !== 'off_topic_background')
      .sort((a, b) => (b.chronologicalOrder ?? b.createdAt) - (a.chronologicalOrder ?? a.createdAt));
    if (relevantNpcEvents.length > 0) {
      for (const anchor of relevantNpcEvents.slice(0, 2)) {
        eventsIncludedMap.set(anchor.id, anchor);
      }
    } else {
      // Only fall back to 1 non-conflict encounter anchor (e.g. first meeting) so known NPCs aren't treated as strangers
      const safeEncounterAnchor = npcEvents
        .filter((ev) => ev.category !== 'conflict' && ev.category !== 'unresolved_task')
        .sort((a, b) => (a.chronologicalOrder ?? a.createdAt) - (b.chronologicalOrder ?? b.createdAt))[0];
      if (safeEncounterAnchor) {
        eventsIncludedMap.set(safeEncounterAnchor.id, safeEncounterAnchor);
      }
    }
  }
  const eventsIncluded = Array.from(eventsIncludedMap.values()).sort(
    (a, b) => (a.chronologicalOrder ?? a.createdAt) - (b.chronologicalOrder ?? b.createdAt)
  );

  // 4. Relationship Developments (topic-aware + chronologically ordered for clarity)
  const scoreRelationship = (rel: RelationshipDevelopmentMemory): number => {
    const pKeys = rel.participants
      .map((p) => resolveCanonicalEntityName(p, params.ctx)?.key || '')
      .filter(Boolean);
    const involvesPresentNpc = pKeys.some((k) => presentNpcKeySet.has(k));
    const isRecent = (rel.sourceTurnIds || []).some((tid) => recentTurnIdSet.has(tid));
    const topicRel = scoreMemoryTopicRelevance({
      text: `${rel.participants.join(' ')} ${rel.summary} ${rel.impact || ''}`,
      participantKeys: pKeys,
      activeContext: activeConversationContext,
      isRecentTurn: isRecent,
      isUnresolvedOrConflict: false,
    });
    const stateKind = classifyRelationshipStateKind(rel.summary, rel.stateKind, rel.type);
    let score = involvesPresentNpc ? 95 : 25;
    if (stateKind === 'established_relationship' || stateKind === 'relationship_decision') {
      score += 65;
    } else if (stateKind === 'romantic_feeling' || stateKind === 'rejected_advance') {
      score += 40;
    }
    score += topicRel.scoreDelta;
    return score;
  };

  const relationshipsIncluded = [...(memory.relationships || [])]
    .sort(
      (a, b) =>
        scoreRelationship(b) - scoreRelationship(a) ||
        (b.chronologicalOrder ?? b.updatedAt) - (a.chronologicalOrder ?? a.updatedAt)
    )
    .slice(0, 14)
    .sort((a, b) => (a.chronologicalOrder ?? a.createdAt) - (b.chronologicalOrder ?? b.createdAt));

  // Chronologically synthesize relationship states (established relationships, decisions, preserved feelings, superseded dilemmas)
  const focusRelationshipEntityKeys = new Set<string>([
    ...Array.from(activeConversationContext.activeEntityKeys),
    ...Array.from(presentNpcKeySet),
    protagonistKey,
  ]);
  const relationshipLedger = synthesizeRelationshipStates({
    relationships: memory.relationships,
    facts: memory.facts,
    events: memory.events,
    focusEntityKeys: focusRelationshipEntityKeys,
    knownCharacterNames: allKnownCharacterNames,
  });

  const classifyEventScope = (
    ev: StoryEventMemory
  ): 'historical' | 'current' | 'ongoing' | 'recurring' => {
    const tier = eventRelevanceMap.get(ev.id) || 'contextual';
    const evDate = ev.occurredAt?.inBookDate || ev.inBookDate;
    const isEarlierDate = Boolean(
      evDate && currentStoryDate && compareInBookDates(evDate, currentStoryDate, currentStoryYear) === -1
    );
    // CRITICAL ANTI-HIJACK RULE: An older or off-topic unresolved conflict MUST NOT be labeled
    // as an active/ongoing current-scene event unless it directly relates to the current conversation!
    if (tier === 'off_topic_background' && (isEarlierDate || ev.temporalStatus === 'historical' || !evDate)) {
      return 'historical';
    }
    if (
      (ev.temporalStatus === 'ongoing' || (ev.category === 'unresolved_task' && !ev.resolved)) &&
      tier !== 'off_topic_background'
    ) {
      return 'ongoing';
    }
    if (evDate && currentStoryDate) {
      const cmp = compareInBookDates(evDate, currentStoryDate, currentStoryYear);
      if (cmp === -1) return 'historical';
      if (cmp === 0) return ev.temporalStatus === 'historical' ? 'historical' : 'current';
    }
    if (ev.temporalStatus === 'historical') return 'historical';
    if (ev.temporalStatus === 'recurring') return 'recurring';
    if (!evDate) return 'historical';
    return 'current';
  };

  const getItemScope = (item: {
    inBookDate?: string;
    occurredAt?: MemoryTemporalRecord;
    temporalStatus?: EventTemporalStatus;
  }): 'historical' | 'current' | 'ongoing' | 'recurring' => {
    const d = item.occurredAt?.inBookDate || item.inBookDate;
    if (d && currentStoryDate) {
      const cmp = compareInBookDates(d, currentStoryDate, currentStoryYear);
      if (cmp === -1) return 'historical';
      if (cmp === 0) return 'current';
    }
    if (item.temporalStatus === 'ongoing') return 'ongoing';
    return d ? 'current' : 'historical';
  };

  const findCompletedActivityForEvent = (ev: StoryEventMemory) => {
    const acts = Object.values(memory.completedActivities || {});
    if (ev.activityKey && memory.completedActivities?.[ev.activityKey]) {
      return memory.completedActivities[ev.activityKey];
    }
    return acts.find((act) =>
      (act.occurrences || []).some(
        (occ) =>
          occ.occurrenceId === ev.occurrenceId ||
          occ.sourceTurnIds.some((tid) => ev.sourceTurnIds.includes(tid))
      )
    );
  };

  // 5. Compute Strict Character-Specific Epistemic Boundaries for each Present NPC (preserving occurrence dates!)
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

    // Anchor past shared encounters & relationships involving this NPC first WITH original dates
    // Prioritize topic-relevant memories so off-topic background conflicts never crowd out the active subject.
    for (const rel of relationshipsIncluded) {
      const rKeys = rel.participants.map((p) => resolveCanonicalEntityName(p, params.ctx)?.key);
      if (rKeys.includes(npc.key)) {
        if (!knowsList.some((k) => areMemorySummariesSimilar(k, rel.summary))) {
          const relWhen = formatOccurrenceTemporalLabel(rel);
          knowsList.push(`Established history (${rel.type}) [Occurred: ${relWhen}]: ${rel.summary}`);
        }
      }
    }
    for (const ev of eventsIncluded) {
      const eKeys = [...ev.participants, ...ev.witnessedBy].map(
        (p) => resolveCanonicalEntityName(p, params.ctx)?.key
      );
      if (eKeys.includes(npc.key)) {
        // Skip off-topic unresolved background conflicts in the NPC's immediate KNOWS list when
        // the NPC already has topic-relevant memories for the active conversation
        const evTier = eventRelevanceMap.get(ev.id) || 'contextual';
        if (evTier === 'off_topic_background' && knowsList.length > 0 && !ev.resolved) {
          continue;
        }
        const evWhen = formatOccurrenceTemporalLabel(ev);
        const recalledNote =
          ev.recalledAt && ev.recalledAt.length > 0
            ? ` (Recalled ${ev.recalledAt.length}×, last ${ev.recalledAt[ev.recalledAt.length - 1].inBookDate || 'later'})`
            : '';
        if (!knowsList.some((k) => k.includes(evWhen) && areMemorySummariesSimilar(k, ev.summary))) {
          knowsList.push(`Shared event [Occurred: ${evWhen}${recalledNote}]: ${ev.summary}`);
        }
      }
    }

    // Collect what this NPC knows (preserving occurrence dates; filter out off-topic conflict noise when active topic exists)
    if (ck) {
      const prioritizedFacts = [...ck.knownFacts].sort((a, b) => {
        const aRel = scoreMemoryTopicRelevance({
          text: a.summary,
          participantKeys: [npc.key],
          activeContext: activeConversationContext,
          isRecentTurn: recentTurnIdSet.has(a.turnId || ''),
        });
        const bRel = scoreMemoryTopicRelevance({
          text: b.summary,
          participantKeys: [npc.key],
          activeContext: activeConversationContext,
          isRecentTurn: recentTurnIdSet.has(b.turnId || ''),
        });
        return bRel.scoreDelta - aRel.scoreDelta || (b.recordedAt ?? 0) - (a.recordedAt ?? 0);
      });
      for (const kf of prioritizedFacts.slice(0, 12)) {
        const kfRel = scoreMemoryTopicRelevance({
          text: kf.summary,
          participantKeys: [npc.key],
          activeContext: activeConversationContext,
          isRecentTurn: recentTurnIdSet.has(kf.turnId || ''),
        });
        if (kfRel.tier === 'off_topic_background' && knowsList.length >= 3) {
          continue;
        }
        const kfWhen = formatOccurrenceTemporalLabel(kf);
        const hasSameText = knowsList.some(
          (k) => areMemorySummariesSimilar(k, kf.summary) && (!kf.inBookDate || k.includes(kf.inBookDate))
        );
        if (!hasSameText) {
          knowsList.push(`${kf.summary} [Occurred: ${kfWhen}]`);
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
        const agWhen = formatOccurrenceTemporalLabel(ag);
        const line = `[${ag.status.toUpperCase()} AGREEMENT with ${ag.participants.join(' & ')} | Occurred: ${agWhen}]: ${ag.summary}${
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
        const fWhen = formatOccurrenceTemporalLabel(f);
        if (!knowsList.some((k) => areMemorySummariesSimilar(k, f.summary))) {
          knowsList.push(`${f.summary} [Occurred: ${fWhen}]`);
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
        lines.push(`  KNOWS & REMEMBERS (WITH ORIGINAL DATES): ${knowsList.slice(0, 12).map((x) => `[${x}]`).join(' | ')}`);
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

  // Build explicit provenance + omitted memory audit lists for Context Inspector transparency
  const includedAgIds = new Set(agreementsIncluded.map((a) => a.id));
  const includedFactIds = new Set(factsIncluded.map((f) => f.id));
  const includedEvIds = new Set(eventsIncluded.map((e) => e.id));
  const includedRelIds = new Set(relationshipsIncluded.map((r) => r.id));

  const getConf = (item: { confidence?: MemoryConfidenceStatus; needsReview?: boolean; manualOverride?: boolean }): MemoryConfidenceStatus => {
    if (item.manualOverride && !item.needsReview) return 'confirmed';
    if (item.confidence) return item.confidence;
    return item.needsReview ? 'needs_review' : 'confirmed';
  };

  const formatRecallLabels = (recalledAt?: MemoryRecallRecord[]): string[] | undefined => {
    if (!recalledAt || recalledAt.length === 0) return undefined;
    return recalledAt.map((rec) => {
      const when = rec.inBookDate
        ? `${rec.inBookDate}${rec.inBookTimeOfDay ? ` (${rec.inBookTimeOfDay})` : ''}`
        : new Date(rec.recordedAt).toISOString().slice(0, 10);
      return `${when}${rec.recalledBy ? ` by ${rec.recalledBy}` : ''}${rec.turnId ? ` [${rec.turnId}]` : ''}`;
    });
  };

  const retrievedItemsMetadata: RetrievedMemoryDiagnosticItem[] = [
    ...agreementsIncluded.map((a) => {
      const occDate = a.occurredAt?.inBookDate || a.inBookDate;
      const occTime = a.occurredAt?.inBookTimeOfDay || a.inBookTimeOfDay;
      const tConf: TemporalConfidence = a.occurredAt?.temporalConfidence || a.temporalConfidence || (occDate ? 'confirmed' : 'unknown');
      return {
        id: a.id,
        kind: 'agreement' as const,
        summary: `[${a.status}] ${a.summary}`,
        confidence: getConf(a),
        sourceTurnIds: a.sourceTurnIds || [],
        ...(occDate ? { inBookDate: occDate } : {}),
        ...(occTime ? { inBookTimeOfDay: occTime } : {}),
        occurredAtLabel: formatOccurrenceTemporalLabel(a),
        recordedAt: a.recordedAt ?? a.createdAt,
        temporalConfidence: tConf,
        retrievalScope: getItemScope(a),
      };
    }),
    ...factsIncluded.map((f) => {
      const occDate = f.occurredAt?.inBookDate || f.inBookDate;
      const occTime = f.occurredAt?.inBookTimeOfDay || f.inBookTimeOfDay;
      const tConf: TemporalConfidence = f.occurredAt?.temporalConfidence || f.temporalConfidence || (occDate ? 'confirmed' : 'unknown');
      return {
        id: f.id,
        kind: 'fact' as const,
        summary: f.summary,
        confidence: getConf(f),
        sourceTurnIds: f.sourceTurnIds || [],
        ...(occDate ? { inBookDate: occDate } : {}),
        ...(occTime ? { inBookTimeOfDay: occTime } : {}),
        occurredAtLabel: formatOccurrenceTemporalLabel(f),
        recordedAt: f.recordedAt ?? f.createdAt,
        temporalConfidence: tConf,
        retrievalScope: getItemScope(f),
      };
    }),
    ...eventsIncluded.map((e) => {
      const occDate = e.occurredAt?.inBookDate || e.inBookDate;
      const occTime = e.occurredAt?.inBookTimeOfDay || e.inBookTimeOfDay;
      const tConf: TemporalConfidence = e.occurredAt?.temporalConfidence || e.temporalConfidence || (occDate ? 'confirmed' : 'unknown');
      const scope = classifyEventScope(e);
      const act = findCompletedActivityForEvent(e);
      const occurrenceDates =
        act?.occurrences && act.occurrences.length > 0
          ? act.occurrences.map((occ: CompletedActivityOccurrenceRecord) => ({
              occurrenceId: occ.occurrenceId,
              occurrenceNumber: occ.occurrenceNumber,
              dateLabel: occ.inBookDate || 'Date unknown',
              ...(occ.inBookTimeOfDay ? { timeOfDay: occ.inBookTimeOfDay } : {}),
              temporalConfidence: occ.temporalConfidence,
              sourceTurnIds: occ.sourceTurnIds || [],
              ...(occ.location ? { location: occ.location } : {}),
            }))
          : undefined;
      const recalledLabels = formatRecallLabels(e.recalledAt);
      return {
        id: e.id,
        kind: 'event' as const,
        summary: e.summary,
        confidence: getConf(e),
        sourceTurnIds: e.sourceTurnIds || [],
        ...(occDate ? { inBookDate: occDate } : {}),
        ...(occTime ? { inBookTimeOfDay: occTime } : {}),
        ...(e.location ? { location: e.location } : {}),
        occurredAtLabel: formatOccurrenceTemporalLabel(e),
        recordedAt: e.recordedAt ?? e.createdAt,
        ...(recalledLabels ? { recalledAtLabels: recalledLabels } : {}),
        temporalConfidence: tConf,
        temporalStatus: e.temporalStatus || scope,
        retrievalScope: scope,
        ...(occurrenceDates ? { occurrenceDates } : {}),
      };
    }),
    ...relationshipsIncluded.map((r) => {
      const occDate = r.occurredAt?.inBookDate || r.inBookDate;
      const occTime = r.occurredAt?.inBookTimeOfDay || r.inBookTimeOfDay;
      const tConf: TemporalConfidence = r.occurredAt?.temporalConfidence || r.temporalConfidence || (occDate ? 'confirmed' : 'unknown');
      return {
        id: r.id,
        kind: 'relationship' as const,
        summary: `${r.participants.join(' & ')}: ${r.summary}`,
        confidence: getConf(r),
        sourceTurnIds: r.sourceTurnIds || [],
        ...(occDate ? { inBookDate: occDate } : {}),
        ...(occTime ? { inBookTimeOfDay: occTime } : {}),
        occurredAtLabel: formatOccurrenceTemporalLabel(r),
        recordedAt: r.recordedAt ?? r.createdAt,
        temporalConfidence: tConf,
        retrievalScope: getItemScope(r),
      };
    }),
  ];

  const omittedMemories: OmittedMemoryDiagnosticItem[] = [
    ...(memory.agreements || [])
      .filter((a) => !includedAgIds.has(a.id))
      .map((a) => ({
        id: a.id,
        kind: 'agreement' as const,
        summary: `[${a.status}] ${a.summary}`,
        reason: 'Exceeded top-15 agreement retrieval slice; lower relevance for current cast',
        sourceTurnIds: a.sourceTurnIds || [],
      })),
    ...(memory.facts || [])
      .filter((f) => !includedFactIds.has(f.id))
      .map((f) => ({
        id: f.id,
        kind: 'fact' as const,
        summary: f.summary,
        reason: 'Exceeded top-18 fact retrieval slice; lower relevance for current scene/action',
        sourceTurnIds: f.sourceTurnIds || [],
      })),
    ...(memory.events || [])
      .filter((e) => !includedEvIds.has(e.id))
      .map((e) => ({
        id: e.id,
        kind: 'event' as const,
        summary: e.summary,
        reason: 'Exceeded top-14 event retrieval slice (non-milestone/non-present NPC event)',
        sourceTurnIds: e.sourceTurnIds || [],
      })),
    ...(memory.relationships || [])
      .filter((r) => !includedRelIds.has(r.id))
      .map((r) => ({
        id: r.id,
        kind: 'relationship' as const,
        summary: `${r.participants.join(' & ')}: ${r.summary}`,
        reason: 'Exceeded top-12 relationship retrieval slice; participants absent from scene',
        sourceTurnIds: r.sourceTurnIds || [],
      })),
  ];

  const identity = extractPlayerIdentityContext(
    params.ctx.playerCharacterProfile as any,
    params.activeBook
  );
  const activePhysicalLocation =
    (params.currentScene?.name &&
    params.currentScene.name !== 'Runtime Scene' &&
    params.currentScene.name !== 'Current Story Scene'
      ? params.currentScene.name
      : undefined) || memory.currentLocation;

  const dialogueSuggestionContext: DialogueSuggestionContextDiagnostic = {
    protagonistName: identity.protagonistName,
    house: identity.house,
    bloodStatus: identity.bloodStatus,
    yearLabel: identity.yearLabel,
    personalitySummary: identity.personalitySummary,
    location: activePhysicalLocation,
    participants: sceneCharEntities.map((c) => c.displayName),
    knownRelationshipsCount: relationshipsIncluded.length,
    settledFactsCount: factsIncluded.filter((f) => f.doNotRequestion).length,
    activeAgreementsCount: agreementsIncluded.filter(
      (a) => a.status === 'active' || a.status === 'proposed'
    ).length,
  };

  const timelineSection = buildAuthoritativeTimelinePromptSection({
    timeline: resolvedTimeline,
    storyMemory: memory,
    timeEngine: effectiveTimeEngine,
    authoritativeLocation: params.activeBook?.authoritativeLocation,
    activeSceneLocation: activePhysicalLocation,
    scheduleContext,
    eventLedger: memory.eventLedger,
    plannedEvents: params.activeBook?.plannedEvents,
  });

  if (totalCount === 0 && knowledgeSections.length === 0 && recentLocTransitions.length === 0) {
    return {
      promptSection: timelineSection ? `${timelineSection}\n\n` : '',
      retrievedMemoryCount: 0,
      charactersScoped: sceneCharEntities.map((c) => c.displayName),
      agreementsIncluded: [],
      factsIncluded: [],
      eventsIncluded: [],
      relationshipsIncluded: [],
      knowledgeBoundariesApplied,
      summaryPreview: '',
      timelineSnapshot: resolvedTimeline,
      scheduleContext,
      eventLedgerSummary,
      retrievedItemsMetadata,
      omittedMemories,
      dialogueSuggestionContext,
    };
  }

  const blocks: string[] = [];
  if (timelineSection) {
    blocks.push(timelineSection);
  }
  blocks.push(
    `=== STORY MEMORY & CONTINUITY LEDGER (CONTEXTUAL MEMORY — NEVER OVERRIDES OR HIJACKS THE ACTIVE CONVERSATION) ===`
  );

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

  const relationshipStateSummaryBlock = formatRelationshipStateSummaryForPrompt(relationshipLedger);
  if (relationshipStateSummaryBlock) {
    blocks.push(relationshipStateSummaryBlock);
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
            const whenTag = formatOccurrenceTemporalLabel(ag);
            return `- [${ag.status.toUpperCase()} | Occurred: ${whenTag}] (${ag.participants.join(' <-> ')}): ${ag.summary}${conds}${obls}${cons}${reviewTag}`;
          })
          .join('\n')
    );
  }

  const isUnverifiedOrSpeculativeClaim = (item: {
    provenance?: string;
    epistemicStatus?: string;
    confidence?: MemoryConfidenceStatus;
    needsReview?: boolean;
    manualOverride?: boolean;
  }): boolean => {
    if (item.manualOverride && !item.needsReview) return false;
    return Boolean(
      item.provenance === 'ai_claim_unverified' ||
        item.provenance === 'speculative' ||
        (item.needsReview && item.confidence === 'needs_review')
    );
  };

  const unverifiedClaimLines: string[] = [];

  if (factsIncluded.length > 0) {
    const verifiedFacts = factsIncluded.filter((f) => !isUnverifiedOrSpeculativeClaim(f));
    const unverifiedFacts = factsIncluded.filter((f) => isUnverifiedOrSpeculativeClaim(f));
    if (verifiedFacts.length > 0) {
      blocks.push(
        `[SETTLED FACTS, REVEALED INFO & SECRETS]:\n` +
          verifiedFacts
            .map((f) => {
              const knownTag = f.knownBy.length > 0 ? ` [Known by: ${f.knownBy.join(', ')}]` : '';
              const doNotAskTag = f.doNotRequestion ? ' [SETTLED — DO NOT RE-ASK]' : '';
              const provTag = f.provenance === 'player_input' ? ' [PLAYER-ESTABLISHED]' : '';
              const whenTag = formatOccurrenceTemporalLabel(f);
              return `- [${f.category.toUpperCase()} | Occurred: ${whenTag}] ${f.summary}${knownTag}${provTag}${doNotAskTag}`;
            })
            .join('\n')
      );
    }
    for (const uf of unverifiedFacts) {
      unverifiedClaimLines.push(
        `- [UNVERIFIED CLAIM (${uf.provenance || 'needs_review'}) — NOT CONFIRMED FACT] ${uf.summary}`
      );
    }
  }

  if (eventsIncluded.length > 0) {
    const verifiedEvents = eventsIncluded.filter((e) => !isUnverifiedOrSpeculativeClaim(e));
    const unverifiedEvents = eventsIncluded.filter((e) => isUnverifiedOrSpeculativeClaim(e));
    for (const ue of unverifiedEvents) {
      unverifiedClaimLines.push(
        `- [UNVERIFIED EVENT CLAIM (${ue.provenance || 'needs_review'}) — NOT CONFIRMED HISTORY] ${ue.summary}`
      );
    }

    const isOffTopicHijackRisk = (e: StoryEventMemory): boolean =>
      eventRelevanceMap.get(e.id) === 'off_topic_background' &&
      !isChronologicalMilestoneEvent(e) &&
      (!e.resolved || e.category === 'conflict' || e.category === 'unresolved_task');
    const offTopicBackgroundEventsList = verifiedEvents.filter(isOffTopicHijackRisk);
    const onTopicEvents = verifiedEvents.filter((e) => !isOffTopicHijackRisk(e));
    const historicalEventsList = onTopicEvents.filter((e) => classifyEventScope(e) === 'historical');
    const currentOngoingEventsList = onTopicEvents.filter((e) => classifyEventScope(e) !== 'historical');

    const formatEventPromptLine = (e: StoryEventMemory) => {
      const statusTag = e.resolved ? 'RESOLVED' : 'OPEN/UNRESOLVED';
      const occurredLabel = formatOccurrenceTemporalLabel(e);
      const locTag = e.location ? ` [${e.location}]` : '';
      const cons = e.consequences?.length ? ` | Consequences: ${e.consequences.join('; ')}` : '';
      const wit = e.witnessedBy.length > 0 ? ` [Witnesses: ${e.witnessedBy.join(', ')}]` : '';
      const recalledTag =
        e.recalledAt && e.recalledAt.length > 0
          ? ` | Recalled: ${e.recalledAt
              .map((rec) => `${rec.inBookDate || 'earlier'}${rec.inBookTimeOfDay ? ` (${rec.inBookTimeOfDay})` : ''}${rec.recalledBy ? ` by ${rec.recalledBy}` : ''}`)
              .join(', ')}`
          : '';
      return `- [${statusTag} · ${e.category} | Occurred: ${occurredLabel}${locTag}] ${e.summary}${cons}${wit}${recalledTag}`;
    };

    if (currentOngoingEventsList.length > 0) {
      blocks.push(
        `[CURRENT / ONGOING SCENE EVENTS (${currentStoryDate || 'Present Turn'})]:\n` +
          currentOngoingEventsList.map(formatEventPromptLine).join('\n')
      );
    }
    if (historicalEventsList.length > 0) {
      blocks.push(
        `[HISTORICAL EVENTS (PAST OCCURRENCES — DO NOT ATTRIBUTE TO CURRENT DATE/TONIGHT)]:\n` +
          historicalEventsList.map(formatEventPromptLine).join('\n')
      );
    }
    if (offTopicBackgroundEventsList.length > 0) {
      blocks.push(
        `[PASSIVE BACKGROUND MEMORY (OFF-TOPIC SUBPLOTS — DO NOT SWITCH SUBJECT OR HIJACK CURRENT CONVERSATION WITH THESE)]:\n` +
          offTopicBackgroundEventsList
            .slice(0, 2)
            .map((e) => `- [BACKGROUND ONLY | Occurred: ${formatOccurrenceTemporalLabel(e)}] ${e.summary}`)
            .join('\n')
      );
    }
  }

  if (unverifiedClaimLines.length > 0) {
    blocks.push(
      `[UNVERIFIED / SPECULATIVE CLAIMS (NOT CONFIRMED CANON — NEVER TREAT AS ESTABLISHED PERSONAL HISTORY OR SETTLED FACT)]:\n` +
        unverifiedClaimLines.slice(0, 4).join('\n')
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
      `[ESTABLISHED RELATIONSHIP DEVELOPMENTS (CHRONOLOGICAL RECORD)]:\n` +
        relationshipsIncluded
          .map((r) => {
            const whenTag = formatOccurrenceTemporalLabel(r);
            const kind = classifyRelationshipStateKind(r.summary, r.stateKind, r.type);
            const kindTag = kind !== 'general' ? ` · ${kind}` : '';
            return `- (${r.participants.join(' & ')} · ${r.type}${kindTag} | Occurred: ${whenTag}): ${r.summary}${
              r.impact ? ` [Impact: ${r.impact}]` : ''
            }`;
          })
          .join('\n')
    );
  }

  blocks.push(
    `[CURRENT CONVERSATION & CONTINUITY CHECKLIST BEFORE WRITING RESPONSE]:\n` +
      `0. ACTIVE CONVERSATION PRIORITY (CRITICAL): Always respond DIRECTLY to the player's latest statement and the immediately preceding dialogue exchange. Story Memory is passive context to keep facts accurate — NEVER hijack or derail the active conversation onto an unrelated older conflict or [BACKGROUND ONLY] subplot.\n` +
      `1. Honor every [ACTIVE] agreement, promise, and obligation involving characters present in this scene.\n` +
      `2. Distinguish [PROPOSED] deals from accepted [ACTIVE] deals — do NOT treat a proposal as accepted unless agreed.\n` +
      `3. Respect chronologically established relationship states: distinguish internal feelings, active pursuit, established relationships, rejected advances, relationship decisions, and unresolved conflicts. Never treat a [SUPERSEDED] choice as still open.\n` +
      `4. NEVER re-ask or treat as unknown any [SETTLED — DO NOT RE-ASK] fact already revealed.\n` +
      `5. Enforce STRICT knowledge boundaries: characters marked DOES NOT KNOW must NOT know, hint at, or react to secrets/private deals they were absent from.\n` +
      `6. NEVER treat previously attended classes or the first day at Hogwarts as happening for the first time, and NEVER advance calendar day/date on chapter/scene changes alone.\n` +
      `7. STRICT TEMPORAL ACCURACY: Keep EVERY historical event anchored to its original "Occurred:" date/time. NEVER claim a past event happened "today" or "tonight", NEVER turn "happened twice yesterday" into "happened twice tonight", and when only recalling an earlier event set "isRecallOnly": true in "memoryUpdates.events" instead of logging a new event today.\n` +
      `8. NEVER invent, swap, or fabricate unestablished shared memories, first meetings, or prior locations/events that contradict established encounters or are absent from history.\n` +
      `9. Report genuinely new or updated agreements, facts, events (including attended classes with category "class_attendance"), knowledge changes, and relationships (including "stateKind" when applicable) in "memoryUpdates".`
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
    timelineSnapshot: resolvedTimeline,
    scheduleContext,
    eventLedgerSummary,
    retrievedItemsMetadata,
    omittedMemories,
    dialogueSuggestionContext,
  };
}
