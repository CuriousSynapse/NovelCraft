import {
  RelationshipDevelopmentMemory,
  RelationshipDevelopmentType,
  RelationshipStateKind,
  StoryEventMemory,
  StoryFactMemory,
  StoryMemoryState,
  StoryTurn,
} from '../types/vn';
import { CONTINUE_SCENE_CANONICAL_TEXT } from './playerActionService';

export interface ConversationHistoryBeatLike {
  id?: string;
  role?: 'user' | 'assistant';
  turnId?: string;
  speaker?: string;
  dialogue?: string;
  narration?: string;
}

export interface ActiveConversationContext {
  latestPlayerStatement: string;
  isContinueScene: boolean;
  immediateExchangeLines: string[];
  immediateExchangeText: string;
  playerActionTokens: Set<string>;
  immediateTopicTokens: Set<string>;
  activeEntityNames: string[];
  activeEntityKeys: Set<string>;
  presentEntityKeys: Set<string>;
  activeTopicKeywords: string[];
}

export type MemoryTopicRelevanceTier = 'direct' | 'contextual' | 'off_topic_background';

export interface MemoryTopicRelevanceScore {
  tier: MemoryTopicRelevanceTier;
  tokenOverlapCount: number;
  playerActionOverlapCount: number;
  matchedTokens: string[];
  mentionsActiveEntity: boolean;
  involvesPresentEntity: boolean;
  isRecentTurn: boolean;
  scoreDelta: number;
}

export interface SynthesizedRelationshipEntry {
  id: string;
  sourceType: 'relationship' | 'fact' | 'event';
  participants: string[];
  participantKeys: string[];
  summary: string;
  impact?: string;
  stateKind: RelationshipStateKind;
  status: 'active' | 'superseded' | 'resolved';
  supersededById?: string;
  supersededBySummary?: string;
  chronologicalRank: number;
  inBookDate?: string;
}

export interface SynthesizedRelationshipLedger {
  entries: SynthesizedRelationshipEntry[];
  establishedAndDecisions: SynthesizedRelationshipEntry[];
  preservedFeelingsAndTensions: SynthesizedRelationshipEntry[];
  supersededSituations: SynthesizedRelationshipEntry[];
  chronologicalNotes: string[];
}

export interface OffTopicHijackDetectionResult {
  detected: boolean;
  hijackedMemorySummary?: string;
  hijackedMemoryId?: string;
  offTopicTokens: string[];
  activeOverlapCount: number;
  reason?: string;
  correctionFeedback?: string;
}

export interface SupersededRelationshipRegressionResult {
  detected: boolean;
  supersededSummary?: string;
  newerDecisionSummary?: string;
  reason?: string;
  correctionFeedback?: string;
}

const CONVERSATION_STOPWORDS = new Set<string>([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'onto',
  'over',
  'under',
  'about',
  'after',
  'before',
  'while',
  'where',
  'when',
  'what',
  'which',
  'who',
  'whom',
  'whose',
  'why',
  'how',
  'have',
  'has',
  'had',
  'having',
  'been',
  'being',
  'were',
  'was',
  'are',
  'will',
  'would',
  'could',
  'should',
  'might',
  'must',
  'shall',
  'can',
  'cannot',
  'cant',
  'dont',
  'doesnt',
  'didnt',
  'wont',
  'wouldnt',
  'couldnt',
  'shouldnt',
  'isnt',
  'arent',
  'wasnt',
  'werent',
  'not',
  'never',
  'always',
  'still',
  'already',
  'just',
  'only',
  'even',
  'also',
  'very',
  'more',
  'most',
  'much',
  'many',
  'some',
  'any',
  'all',
  'both',
  'each',
  'other',
  'another',
  'such',
  'than',
  'then',
  'there',
  'here',
  'they',
  'them',
  'their',
  'theirs',
  'themself',
  'themselves',
  'she',
  'her',
  'hers',
  'herself',
  'him',
  'his',
  'himself',
  'you',
  'your',
  'yours',
  'yourself',
  'yourselves',
  'our',
  'ours',
  'ourselves',
  'its',
  'itself',
  'said',
  'says',
  'saying',
  'asked',
  'asks',
  'asking',
  'told',
  'tells',
  'telling',
  'spoke',
  'speak',
  'speaking',
  'talk',
  'talked',
  'talking',
  'looked',
  'looking',
  'looks',
  'look',
  'felt',
  'feel',
  'feels',
  'feeling',
  'know',
  'knows',
  'knew',
  'known',
  'think',
  'thinks',
  'thought',
  'want',
  'wants',
  'wanted',
  'need',
  'needs',
  'needed',
  'make',
  'makes',
  'made',
  'take',
  'takes',
  'took',
  'give',
  'gives',
  'gave',
  'come',
  'comes',
  'came',
  'going',
  'gone',
  'went',
  'back',
  'away',
  'down',
  'out',
  'off',
  'again',
  'once',
  'now',
  'today',
  'tonight',
  'yesterday',
  'tomorrow',
  'moment',
  'time',
  'times',
  'thing',
  'things',
  'something',
  'anything',
  'nothing',
  'everything',
  'someone',
  'anyone',
  'everyone',
  'nobody',
  'really',
  'actually',
  'maybe',
  'perhaps',
  'probably',
  'though',
  'although',
  'because',
  'since',
  'until',
  'unless',
  'whether',
  'either',
  'neither',
  'between',
  'among',
  'through',
  'across',
  'against',
  'without',
  'within',
  'around',
  'quietly',
  'softly',
  'slowly',
  'voice',
  'eyes',
  'face',
  'hand',
  'hands',
  'head',
  'silence',
  'breath',
  'pause',
  'continue',
  'scene',
  'player',
  'narrator',
  'character',
  'turn',
  'beat',
  'story',
  'dialogue',
  'narration',
  'right',
  'wrong',
  'good',
  'well',
  'fine',
  'okay',
  'sure',
  'yes',
  'yeah',
  'no',
  'nope',
  'please',
  'thank',
  'thanks',
  'sorry',
  'mean',
  'meant',
  'means',
  'trying',
  'tried',
  'try',
  'keep',
  'kept',
  'keeps',
  'stop',
  'stopped',
  'start',
  'started',
  'seem',
  'seems',
  'seemed',
  'turn',
  'turned',
  'walk',
  'walked',
  'stand',
  'stood',
  'standing',
  'wait',
  'waited',
  'waiting',
  'hear',
  'heard',
  'listen',
  'listened',
  'watch',
  'watched',
  'around',
  'toward',
  'towards',
  'instead',
  'enough',
  'matter',
  'matters',
  'point',
  'place',
  'front',
  'side',
  'long',
  'little',
  'still',
  'does',
  'doing',
  'done',
  'getting',
  'gets',
  'got',
  'into',
  'over',
  'been',
  'were',
  'have',
  'that',
  'this',
  'with',
  'from',
]);

export function normalizeEntitySlug(value: string): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Extracts salient content tokens (lowercased, >= 3 chars, stopwords removed).
 * Preserves proper names and substantive topic nouns/verbs.
 */
export function extractSalientContentTokens(text: string): Set<string> {
  const cleaned = (text || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  const tokens = new Set<string>();
  for (const raw of cleaned.split(/\s+/)) {
    const t = raw.trim();
    if (t.length < 3) continue;
    if (CONVERSATION_STOPWORDS.has(t)) continue;
    tokens.add(t);
  }
  return tokens;
}

/**
 * Matches known character names (and first-name aliases) appearing in a text block.
 */
function findMentionedEntities(
  text: string,
  knownNames: string[]
): Array<{ displayName: string; key: string }> {
  if (!text || !knownNames.length) return [];
  const lower = text.toLowerCase();
  const found = new Map<string, { displayName: string; key: string }>();
  for (const name of knownNames) {
    const clean = (name || '').trim();
    if (!clean || clean === 'Narrator' || clean === 'Player') continue;
    const key = normalizeEntitySlug(clean);
    if (!key) continue;
    const fullEsc = clean.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const firstToken = clean.split(/\s+/)[0]?.trim() || '';
    const firstEsc = firstToken.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const fullMatch = new RegExp(`\\b${fullEsc}\\b`, 'i').test(lower);
    const firstMatch =
      firstToken.length >= 3 && new RegExp(`\\b${firstEsc}\\b`, 'i').test(lower);
    if (fullMatch || firstMatch) {
      found.set(key, { displayName: clean, key });
    }
  }
  return Array.from(found.values());
}

/**
 * Builds the active conversational focus from the player's latest action and
 * the immediately preceding dialogue exchange. Works identically for DeepSeek and Gemini.
 */
export function extractActiveConversationContext(params: {
  playerAction?: string;
  history?: ConversationHistoryBeatLike[];
  presentCharacterNames?: string[];
  allKnownCharacterNames?: string[];
  protagonistName?: string;
  maxExchangeBeats?: number;
}): ActiveConversationContext {
  const maxBeats = params.maxExchangeBeats ?? 6;
  const history = Array.isArray(params.history) ? params.history : [];
  const rawAction = (params.playerAction || '').replace(/\s+/g, ' ').trim();
  const isContinueScene =
    !rawAction || rawAction.toLowerCase() === CONTINUE_SCENE_CANONICAL_TEXT.toLowerCase();

  // Format the last N completed beats verbatim so neither provider loses the immediate exchange
  const recentBeats = history.slice(-maxBeats);
  const immediateExchangeLines: string[] = [];
  for (const beat of recentBeats) {
    const parts: string[] = [];
    const narr = (beat.narration || '').replace(/\s+/g, ' ').trim();
    const dial = (beat.dialogue || '').replace(/\s+/g, ' ').trim();
    const isUser = beat.role === 'user' || beat.speaker === 'Player';
    if (isUser) {
      if (dial && dial.toLowerCase() !== CONTINUE_SCENE_CANONICAL_TEXT.toLowerCase()) {
        const label = params.protagonistName?.trim()
          ? `${params.protagonistName.trim()} (Player)`
          : 'Player';
        parts.push(`${label}: ${dial}`);
      }
    } else {
      if (narr) parts.push(`[Narration]: ${narr.slice(0, 420)}`);
      if (dial) {
        const spk = beat.speaker && beat.speaker !== 'Narrator' ? beat.speaker : 'Narrator';
        parts.push(`${spk}: "${dial.slice(0, 520)}"`);
      }
    }
    if (parts.length > 0) {
      immediateExchangeLines.push(parts.join('\n'));
    }
  }

  // Determine the latest substantive player statement (for Continue Scene, fall back to latest player beat)
  let latestPlayerStatement = isContinueScene ? '' : rawAction;
  if (!latestPlayerStatement) {
    for (let i = history.length - 1; i >= 0; i--) {
      const b = history[i];
      if (b.role === 'user' || b.speaker === 'Player') {
        const txt = (b.dialogue || '').replace(/\s+/g, ' ').trim();
        if (txt && txt.toLowerCase() !== CONTINUE_SCENE_CANONICAL_TEXT.toLowerCase()) {
          latestPlayerStatement = txt;
          break;
        }
      }
    }
  }

  const playerActionTokens = extractSalientContentTokens(latestPlayerStatement);

  // Combine latest player statement + immediately preceding 3 beats for active conversational topic tokens
  const immediateTopicTokens = new Set<string>(playerActionTokens);
  const tailWindow = history.slice(-3);
  const activeTextParts: string[] = [];
  if (latestPlayerStatement) activeTextParts.push(latestPlayerStatement);

  const knownNamesPool = Array.from(
    new Set(
      [
        ...(params.allKnownCharacterNames || []),
        ...(params.presentCharacterNames || []),
        ...(params.protagonistName ? [params.protagonistName] : []),
      ]
        .map((n) => (n || '').trim())
        .filter(Boolean)
    )
  );

  const activeEntityMap = new Map<string, string>();
  const presentEntityKeys = new Set<string>(['protagonist', 'player']);

  if (params.protagonistName?.trim()) {
    const protKey = normalizeEntitySlug(params.protagonistName.trim());
    if (protKey) {
      presentEntityKeys.add(protKey);
      activeEntityMap.set(protKey, params.protagonistName.trim());
    }
  }

  for (const pName of params.presentCharacterNames || []) {
    const clean = (pName || '').trim();
    if (!clean || clean === 'Narrator' || clean === 'Player') continue;
    const k = normalizeEntitySlug(clean);
    if (k) presentEntityKeys.add(k);
  }

  for (const beat of tailWindow) {
    const dial = (beat.dialogue || '').trim();
    const narr = (beat.narration || '').trim();
    if (dial && dial.toLowerCase() !== CONTINUE_SCENE_CANONICAL_TEXT.toLowerCase()) {
      activeTextParts.push(dial);
      for (const tok of extractSalientContentTokens(dial)) {
        immediateTopicTokens.add(tok);
      }
    }
    if (narr) {
      activeTextParts.push(narr);
      for (const tok of extractSalientContentTokens(narr)) {
        immediateTopicTokens.add(tok);
      }
    }
    if (beat.speaker && beat.speaker !== 'Narrator' && beat.speaker !== 'Player') {
      const spkKey = normalizeEntitySlug(beat.speaker);
      if (spkKey) activeEntityMap.set(spkKey, beat.speaker);
    }
  }

  const combinedActiveText = activeTextParts.join('\n');
  for (const ent of findMentionedEntities(combinedActiveText, knownNamesPool)) {
    activeEntityMap.set(ent.key, ent.displayName);
  }
  // Ensure present speakers / protagonist are included as active participants when present
  for (const pName of params.presentCharacterNames || []) {
    const clean = (pName || '').trim();
    if (!clean || clean === 'Narrator' || clean === 'Player') continue;
    const k = normalizeEntitySlug(clean);
    if (k && !activeEntityMap.has(k)) {
      activeEntityMap.set(k, clean);
    }
  }

  const activeEntityNames = Array.from(activeEntityMap.values());
  const activeEntityKeys = new Set<string>(activeEntityMap.keys());

  // Surface top non-entity topic keywords (prioritizing playerActionTokens first)
  const entityWordTokens = new Set<string>();
  for (const name of activeEntityNames) {
    for (const part of name.toLowerCase().split(/\s+/)) {
      if (part.length >= 2) entityWordTokens.add(part);
    }
  }
  const orderedKeywords: string[] = [];
  for (const t of playerActionTokens) {
    if (!entityWordTokens.has(t) && !orderedKeywords.includes(t)) {
      orderedKeywords.push(t);
    }
  }
  for (const t of immediateTopicTokens) {
    if (!entityWordTokens.has(t) && !orderedKeywords.includes(t)) {
      orderedKeywords.push(t);
    }
  }

  return {
    latestPlayerStatement,
    isContinueScene,
    immediateExchangeLines,
    immediateExchangeText: immediateExchangeLines.join('\n\n'),
    playerActionTokens,
    immediateTopicTokens,
    activeEntityNames,
    activeEntityKeys,
    presentEntityKeys,
    activeTopicKeywords: orderedKeywords.slice(0, 14),
  };
}

/**
 * Classifies a relationship summary into one of 6 distinct relationship dimensions
 * so feelings, pursuit, established relationships, rejections, decisions, and
 * unresolved conflicts are never conflated.
 */
export function classifyRelationshipStateKind(
  summary: string,
  explicitKind?: RelationshipStateKind,
  relType?: RelationshipDevelopmentType
): RelationshipStateKind {
  if (explicitKind && explicitKind !== 'general') {
    return explicitKind;
  }
  const text = (summary || '').trim();
  if (!text) return 'general';

  // 1. Established romantic partnership / accepted romantic relationship
  if (
    /\b(is now with|are now together|now together with|in a relationship with|entered a relationship|accepted\s+[a-z][a-z'’\s-]{0,28}\s*(romantic\s+interest|feelings|confession|proposal|courtship)|official(?:ly)?\s+(together|dating|a couple)|boyfriend|girlfriend|committed partner|engaged to|married to|became a couple|now dating|started dating)\b/i.test(
      text
    )
  ) {
    return 'established_relationship';
  }

  // 2. Relationship decision (stepping back, moving on, ending a pursuit, making a choice)
  if (
    /\b(stepped back|stepping back|moved on|moving on|made (?:her|his|their|my) (?:own )?(?:decision|choice)|left [a-z][a-z'’-]* to [a-z][a-z'’-]*|no longer (?:needs? to|has to) choose|ended (?:the |their |his |her )?(?:pursuit|relationship|courtship)|broke up|broken up|decided to (?:end|step back|move on|choose|be with|stay with|leave)|chose [a-z][a-z'’-]* over|withdrew from|let [a-z][a-z'’-]* go)\b/i.test(
      text
    )
  ) {
    return 'relationship_decision';
  }

  // 3. Rejected romantic advance / boundary
  if (
    /\b(rejected|turned down|declined\s+(?:the |his |her |their )?(?:advance|advances|interest|offer|pursuit|courtship|feelings)|refused to date|refused\s+(?:his |her |their )?advances|would not (?:date|be with)|cannot be with|cannot work if)\b/i.test(
      text
    )
  ) {
    return 'rejected_advance';
  }

  // 4. Active romantic pursuit (distinct from internal feelings and established relationship)
  if (
    /\b(pursuing|pursued|courting|chasing|making advances|trying to win|flirting with|seeking a relationship|pressing\s+[a-z][a-z'’-]*\s+romantically|romantically pursuing)\b/i.test(
      text
    )
  ) {
    return 'romantic_pursuit';
  }

  // 5. Internal / admitted romantic feelings (persists independently of relationship status)
  if (
    /\b(admitted\s+(?:he|she|they)?\s*(?:has\s+|have\s+)?(?:liked|likes|loved|loves|feelings)|has\s+(?:romantic\s+)?feelings\s+for|harbors?\s+feelings\s+for|liked\s+[a-z][a-z'’-]*\s+since|has\s+liked\s+[a-z][a-z'’-]*|in love with|loves\s+[a-z][a-z'’-]*|attracted to|fond of|cares romantically|still has feelings|secretly likes)\b/i.test(
      text
    )
  ) {
    return 'romantic_feeling';
  }

  // 6. Unresolved emotional or interpersonal conflict / ultimatum
  if (
    relType === 'conflict' ||
    relType === 'betrayal' ||
    /\b(confronted|ultimatum|must choose|needs? to choose|choose between|torn between|jealous|resentment|argument|clash|strained|tension|hurt by|betrayed|conflict|confrontation|unresolved)\b/i.test(
      text
    )
  ) {
    return 'unresolved_conflict';
  }

  return 'general';
}

function isChoiceOrPursuitDilemmaText(text: string): boolean {
  return /\b(choose between|needs? to choose|must choose|pursuing two|two people simultaneously|simultaneously|torn between|pursuing|pursued|courting|ultimatum|cannot work if)\b/i.test(
    text || ''
  );
}

function isRelationshipRelevantText(text: string): boolean {
  return /\b(romantic|relationship|feelings|liked|likes|love|loves|pursuing|pursued|courting|dating|together|couple|choose between|must choose|needs? to choose|stepped back|moved on|accepted|rejected|turned down|confronted|jealous|boyfriend|girlfriend|partner|heart|affection|decision)\b/i.test(
    text || ''
  );
}

function computeChronologicalRank(item: {
  chronologicalOrder?: number;
  sourceTurnIndex?: number;
  recordedAt?: number;
  createdAt?: number;
}, fallbackIndex: number): number {
  if (typeof item.chronologicalOrder === 'number' && Number.isFinite(item.chronologicalOrder)) {
    return item.chronologicalOrder * 1_000_000 + fallbackIndex;
  }
  if (typeof item.sourceTurnIndex === 'number' && Number.isFinite(item.sourceTurnIndex)) {
    return item.sourceTurnIndex * 1_000_000 + fallbackIndex;
  }
  if (typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt > 0) {
    return item.createdAt;
  }
  if (typeof item.recordedAt === 'number' && Number.isFinite(item.recordedAt) && item.recordedAt > 0) {
    return item.recordedAt;
  }
  return fallbackIndex;
}

/**
 * Non-destructively synthesizes relationship memories (plus relationship-relevant facts/events)
 * in chronological order, separating:
 * - Current established relationships & decisions
 * - Preserved romantic feelings & emotional tensions (never falsely erased!)
 * - Earlier pursuits or choice dilemmas chronologically superseded by later decisions
 */
export function synthesizeRelationshipStates(params: {
  relationships?: RelationshipDevelopmentMemory[];
  facts?: StoryFactMemory[];
  events?: StoryEventMemory[];
  focusEntityKeys?: Set<string>;
  knownCharacterNames?: string[];
}): SynthesizedRelationshipLedger {
  const rawEntries: SynthesizedRelationshipEntry[] = [];
  const knownNames = params.knownCharacterNames || [];

  const rels = Array.isArray(params.relationships) ? params.relationships : [];
  rels.forEach((rel, idx) => {
    const summary = (rel.summary || '').trim();
    if (!summary) return;
    const stateKind = classifyRelationshipStateKind(summary, rel.stateKind, rel.type);
    const participants = Array.from(new Set((rel.participants || []).map((p) => p.trim()).filter(Boolean)));
    const mentioned = findMentionedEntities(summary, knownNames);
    for (const m of mentioned) {
      if (!participants.some((p) => normalizeEntitySlug(p) === m.key)) {
        participants.push(m.displayName);
      }
    }
    rawEntries.push({
      id: rel.id,
      sourceType: 'relationship',
      participants,
      participantKeys: participants.map(normalizeEntitySlug).filter(Boolean),
      summary,
      ...(rel.impact ? { impact: rel.impact } : {}),
      stateKind,
      status: rel.relationshipStatus === 'superseded'
        ? 'superseded'
        : rel.relationshipStatus === 'resolved'
        ? 'resolved'
        : 'active',
      chronologicalRank: computeChronologicalRank(rel, idx),
      ...(rel.inBookDate ? { inBookDate: rel.inBookDate } : {}),
    });
  });

  // Also inspect relationship-relevant facts/events non-destructively (avoiding duplicates already in relationships)
  const existingSummaryNorms = new Set(
    rawEntries.map((e) => e.summary.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
  );

  const facts = Array.isArray(params.facts) ? params.facts : [];
  facts.forEach((fact, idx) => {
    const summary = (fact.summary || '').trim();
    if (!summary) return;
    if (!isRelationshipRelevantText(summary)) return;
    const norm = summary.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (existingSummaryNorms.has(norm)) return;
    const stateKind = classifyRelationshipStateKind(summary);
    if (stateKind === 'general') return;

    const participants = Array.from(
      new Set([
        ...(fact.subjects || []).map((c: string) => c.trim()).filter(Boolean),
        ...findMentionedEntities(summary, knownNames).map((m) => m.displayName),
      ])
    );
    existingSummaryNorms.add(norm);
    rawEntries.push({
      id: fact.id,
      sourceType: 'fact',
      participants,
      participantKeys: participants.map(normalizeEntitySlug).filter(Boolean),
      summary,
      stateKind,
      status: 'active',
      chronologicalRank: computeChronologicalRank(fact, 10_000 + idx),
      ...(fact.inBookDate ? { inBookDate: fact.inBookDate } : {}),
    });
  });

  const events = Array.isArray(params.events) ? params.events : [];
  events.forEach((ev, idx) => {
    const summary = (ev.summary || '').trim();
    if (!summary || !isRelationshipRelevantText(summary)) return;
    const norm = summary.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (existingSummaryNorms.has(norm)) return;
    const stateKind = classifyRelationshipStateKind(summary);
    if (stateKind === 'general') return;

    const participants = Array.from(
      new Set([
        ...(ev.participants || []).map((c) => c.trim()).filter(Boolean),
        ...findMentionedEntities(summary, knownNames).map((m) => m.displayName),
      ])
    );
    existingSummaryNorms.add(norm);
    rawEntries.push({
      id: ev.id,
      sourceType: 'event',
      participants,
      participantKeys: participants.map(normalizeEntitySlug).filter(Boolean),
      summary,
      stateKind,
      status: ev.resolved ? 'resolved' : 'active',
      chronologicalRank: computeChronologicalRank(ev, 20_000 + idx),
      ...(ev.inBookDate ? { inBookDate: ev.inBookDate } : {}),
    });
  });

  // Sort strictly chronologically (oldest -> newest)
  const entries = [...rawEntries].sort((a, b) => a.chronologicalRank - b.chronologicalRank);
  const chronologicalNotes: string[] = [];

  // Chronological Supersession & Contradiction Reconciliation:
  // Never erase romantic_feeling entries; ONLY supersede earlier pursuits or choice/ultimatum dilemmas
  // when a LATER chronological entry establishes a relationship or explicit relationship decision
  // involving at least one shared participant.
  for (let i = 0; i < entries.length; i++) {
    const earlier = entries[i];
    if (earlier.status === 'superseded') continue;

    // Never supersede pure internal romantic feelings — those persist unless explicitly stated to have ended
    if (earlier.stateKind === 'romantic_feeling') continue;

    const earlierIsSupersedeableDilemma =
      earlier.stateKind === 'romantic_pursuit' ||
      (earlier.stateKind === 'unresolved_conflict' && isChoiceOrPursuitDilemmaText(earlier.summary));

    if (!earlierIsSupersedeableDilemma) continue;

    // Scan chronologically LATER entries for an established relationship or explicit relationship decision
    for (let j = entries.length - 1; j > i; j--) {
      const later = entries[j];
      const laterIsResolvingDecision =
        later.stateKind === 'established_relationship' ||
        later.stateKind === 'relationship_decision' ||
        later.stateKind === 'rejected_advance';
      if (!laterIsResolvingDecision) continue;

      const sharedParticipantKeys = earlier.participantKeys.filter((k) =>
        later.participantKeys.includes(k)
      );
      if (sharedParticipantKeys.length === 0) continue;

      // Require either a shared direct participant who chose/entered a relationship with another person,
      // OR both participants overlap in a step-back/rejection/decision.
      const laterEstablishesNewPartner =
        later.stateKind === 'established_relationship' &&
        later.participantKeys.some((k) => !earlier.participantKeys.includes(k));
      const laterStepsBackOrRejects =
        (later.stateKind === 'relationship_decision' || later.stateKind === 'rejected_advance') &&
        sharedParticipantKeys.length >= 1;

      if (laterEstablishesNewPartner || laterStepsBackOrRejects) {
        earlier.status = 'superseded';
        earlier.supersededById = later.id;
        earlier.supersededBySummary = later.summary;
        chronologicalNotes.push(
          `Earlier situation ("${earlier.summary}") is superseded chronologically by later development ("${later.summary}"). Do NOT treat the earlier choice/pursuit as still open, while preserving any genuine underlying emotional feelings.`
        );
        break;
      }
    }
  }

  // Chronological contradiction resolution for same-pair established relationships vs breakups
  for (let i = 0; i < entries.length; i++) {
    const earlier = entries[i];
    if (earlier.stateKind !== 'established_relationship' || earlier.status === 'superseded') continue;
    for (let j = entries.length - 1; j > i; j--) {
      const later = entries[j];
      if (later.stateKind !== 'relationship_decision') continue;
      const isBreakup = /\b(broke up|broken up|ended (?:the |their )?relationship|separated|split up)\b/i.test(
        later.summary
      );
      if (!isBreakup) continue;
      const overlapCount = earlier.participantKeys.filter((k) =>
        later.participantKeys.includes(k)
      ).length;
      if (overlapCount >= 2) {
        earlier.status = 'superseded';
        earlier.supersededById = later.id;
        earlier.supersededBySummary = later.summary;
        chronologicalNotes.push(
          `Earlier relationship ("${earlier.summary}") was chronologically ended by ("${later.summary}").`
        );
        break;
      }
    }
  }

  // Filter to focus entities when provided (while always keeping entries touching any focus entity)
  const focusKeys = params.focusEntityKeys;
  const relevantEntries =
    focusKeys && focusKeys.size > 0
      ? entries.filter(
          (e) =>
            e.participantKeys.length === 0 ||
            e.participantKeys.some((k) => focusKeys.has(k))
        )
      : entries;

  const establishedAndDecisions = relevantEntries.filter(
    (e) =>
      e.status !== 'superseded' &&
      (e.stateKind === 'established_relationship' ||
        e.stateKind === 'relationship_decision' ||
        e.stateKind === 'rejected_advance')
  );

  const preservedFeelingsAndTensions = relevantEntries.filter(
    (e) =>
      e.status !== 'superseded' &&
      (e.stateKind === 'romantic_feeling' ||
        e.stateKind === 'romantic_pursuit' ||
        e.stateKind === 'unresolved_conflict')
  );

  const supersededSituations = relevantEntries.filter((e) => e.status === 'superseded');

  return {
    entries: relevantEntries,
    establishedAndDecisions,
    preservedFeelingsAndTensions,
    supersededSituations,
    chronologicalNotes: Array.from(new Set(chronologicalNotes)),
  };
}

const STATE_KIND_DISPLAY_LABEL: Record<RelationshipStateKind, string> = {
  established_relationship: 'ESTABLISHED RELATIONSHIP',
  relationship_decision: 'RELATIONSHIP DECISION',
  rejected_advance: 'REJECTED ADVANCE',
  romantic_pursuit: 'ROMANTIC PURSUIT',
  romantic_feeling: 'ROMANTIC FEELING',
  unresolved_conflict: 'EMOTIONAL TENSION/CONFLICT',
  general: 'RELATIONSHIP',
};

/**
 * Formats the chronologically synthesized relationship ledger for prompt injection.
 */
export function formatRelationshipStateSummaryForPrompt(
  ledger: SynthesizedRelationshipLedger
): string {
  if (
    ledger.establishedAndDecisions.length === 0 &&
    ledger.preservedFeelingsAndTensions.length === 0 &&
    ledger.supersededSituations.length === 0
  ) {
    return '';
  }

  const lines: string[] = [
    '[CURRENT RELATIONSHIP STATE SUMMARY (CHRONOLOGICALLY RESOLVED — DO NOT CONFLATE FEELINGS WITH STATUS)]',
  ];

  if (ledger.establishedAndDecisions.length > 0) {
    lines.push('Current Established Relationships & Decisions (AUTHORITATIVE CURRENT STATUS):');
    for (const e of ledger.establishedAndDecisions.slice(-8)) {
      const dateTag = e.inBookDate ? ` [${e.inBookDate}]` : '';
      const pairTag = e.participants.length ? `${e.participants.join(' & ')} — ` : '';
      lines.push(
        `- [${STATE_KIND_DISPLAY_LABEL[e.stateKind]}]${dateTag} ${pairTag}${e.summary}${
          e.impact ? ` (Impact: ${e.impact})` : ''
        }`
      );
    }
  }

  if (ledger.preservedFeelingsAndTensions.length > 0) {
    lines.push(
      'Preserved Emotional Feelings & Tensions (Separate from relationship status — do NOT assume feelings vanished unless explicitly resolved):'
    );
    for (const e of ledger.preservedFeelingsAndTensions.slice(-8)) {
      const dateTag = e.inBookDate ? ` [${e.inBookDate}]` : '';
      const pairTag = e.participants.length ? `${e.participants.join(' & ')} — ` : '';
      lines.push(
        `- [${STATE_KIND_DISPLAY_LABEL[e.stateKind]}]${dateTag} ${pairTag}${e.summary}${
          e.impact ? ` (Impact: ${e.impact})` : ''
        }`
      );
    }
  }

  if (ledger.supersededSituations.length > 0) {
    lines.push(
      'Superseded Earlier Situations (HISTORICAL CONTEXT ONLY — already overtaken by later decisions; do NOT treat as still open/undecided):'
    );
    for (const e of ledger.supersededSituations.slice(-5)) {
      lines.push(
        `- [SUPERSEDED ${STATE_KIND_DISPLAY_LABEL[e.stateKind]}] ${e.summary}${
          e.supersededBySummary ? ` -> Superseded by: "${e.supersededBySummary}"` : ''
        }`
      );
    }
  }

  if (ledger.chronologicalNotes.length > 0) {
    lines.push('Chronological Consistency Notes:');
    for (const note of ledger.chronologicalNotes.slice(0, 4)) {
      lines.push(`- ${note}`);
    }
  }

  return lines.join('\n');
}

/**
 * Evaluates how relevant a memory item (event, fact, agreement, relationship) is to the
 * CURRENT ACTIVE CONVERSATION so unrelated older unresolved conflicts cannot hijack the scene.
 */
export function scoreMemoryTopicRelevance(params: {
  text: string;
  participantKeys?: string[];
  activeContext: ActiveConversationContext;
  isRecentTurn?: boolean;
  isUnresolvedOrConflict?: boolean;
  isHistoricalOrOlder?: boolean;
}): MemoryTopicRelevanceScore {
  const { activeContext } = params;
  const itemTokens = extractSalientContentTokens(params.text || '');

  // Exclude names of present NPCs when measuring topical subject overlap so that
  // an unrelated old conflict merely mentioning a present NPC's name doesn't fake topic relevance!
  const presentNameWordSet = new Set<string>();
  for (const key of activeContext.presentEntityKeys) {
    for (const part of key.split('_')) {
      if (part.length >= 2) presentNameWordSet.add(part);
    }
  }

  const matchedTokens: string[] = [];
  let playerActionOverlapCount = 0;

  for (const tok of itemTokens) {
    if (presentNameWordSet.has(tok)) continue;
    if (activeContext.immediateTopicTokens.has(tok)) {
      matchedTokens.push(tok);
      if (activeContext.playerActionTokens.has(tok)) {
        playerActionOverlapCount += 1;
      }
    }
  }

  // Also check if the memory mentions a NON-present active entity who is being discussed right now
  // (e.g. player mentions a third character while talking to the present NPC)
  const itemParticipantKeys = (params.participantKeys || [])
    .map((k) => normalizeEntitySlug(k))
    .filter(Boolean);
  const discussedNonPresentEntityMatch = itemParticipantKeys.some(
    (k) => activeContext.activeEntityKeys.has(k) && !activeContext.presentEntityKeys.has(k)
  );
  const involvesPresentEntity = itemParticipantKeys.some((k) =>
    activeContext.presentEntityKeys.has(k)
  );
  const mentionsActiveEntity =
    discussedNonPresentEntityMatch ||
    itemParticipantKeys.some((k) => activeContext.activeEntityKeys.has(k));

  const tokenOverlapCount = matchedTokens.length;
  const isRecentTurn = Boolean(params.isRecentTurn);

  let tier: MemoryTopicRelevanceTier;
  let scoreDelta = 0;

  if (
    playerActionOverlapCount >= 1 ||
    tokenOverlapCount >= 2 ||
    discussedNonPresentEntityMatch ||
    (tokenOverlapCount >= 1 && isRecentTurn)
  ) {
    tier = 'direct';
    scoreDelta =
      140 +
      playerActionOverlapCount * 55 +
      tokenOverlapCount * 35 +
      (discussedNonPresentEntityMatch ? 90 : 0) +
      (isRecentTurn ? 45 : 0);
  } else if (tokenOverlapCount === 1 || isRecentTurn) {
    tier = 'contextual';
    scoreDelta = 40 + tokenOverlapCount * 25 + (isRecentTurn ? 45 : 0);
  } else {
    // ZERO topical overlap with the active conversation and NOT from a recent turn!
    // Even if it involves a present NPC or is an "unresolved" older conflict, treat as passive off-topic background.
    tier = 'off_topic_background';
    scoreDelta = params.isUnresolvedOrConflict ? -95 : -55;
    if (params.isHistoricalOrOlder) {
      scoreDelta -= 30;
    }
  }

  return {
    tier,
    tokenOverlapCount,
    playerActionOverlapCount,
    matchedTokens,
    mentionsActiveEntity,
    involvesPresentEntity,
    isRecentTurn,
    scoreDelta,
  };
}

/**
 * Builds the shared authoritative Active Conversation Continuity prompt section
 * used identically by BOTH DeepSeek and Gemini right before CURRENT SCENE & PLAYER ACTION.
 */
export function buildAuthoritativeActiveConversationBlock(params: {
  activeContext: ActiveConversationContext;
  currentSceneName?: string;
}): string {
  const { activeContext } = params;
  const lines: string[] = [
    '=== ACTIVE CONVERSATION CONTINUITY (HIGHEST PRIORITY — RESPOND DIRECTLY TO THIS) ===',
  ];

  if (activeContext.immediateExchangeText) {
    lines.push(
      'IMMEDIATE PRECEDING EXCHANGE (VERBATIM — STAY LOCKED TO THIS EXACT CONVERSATION):'
    );
    lines.push(activeContext.immediateExchangeText);
  }

  if (activeContext.isContinueScene) {
    if (activeContext.latestPlayerStatement) {
      lines.push(
        'LATEST ACTION: Continue Scene (advance directly from the exact closing moment and active topic above; do not derail from the ongoing exchange).'
      );
    } else {
      lines.push(
        'LATEST ACTION: Continue Scene (advance directly from the exact closing moment and topic above).'
      );
    }
  } else if (activeContext.latestPlayerStatement) {
    lines.push(
      'RESPONSE TARGET: Directly answer and react to the latest PLAYER ACTION immediately below (staying locked to the immediate exchange above).'
    );
  }

  if (activeContext.activeEntityNames.length > 0) {
    lines.push(`ACTIVE CONVERSATIONAL PARTICIPANTS / SUBJECTS: ${activeContext.activeEntityNames.join(', ')}`);
  }
  if (activeContext.activeTopicKeywords.length > 0) {
    lines.push(`ACTIVE TOPIC FOCUS: ${activeContext.activeTopicKeywords.slice(0, 10).join(', ')}`);
  }

  lines.push('MANDATORY CONVERSATIONAL CONTINUITY RULES:');
  lines.push(
    '1. DIRECT RESPONSE AUTHORITY: Your response MUST directly engage with the latest player statement and the immediately preceding dialogue exchange above. Answer what was actually said right now.'
  );
  lines.push(
    '2. NO OFF-TOPIC MEMORY HIJACKING: Older Story Memory entries, background character arcs, and unrelated unresolved conflicts are PASSIVE BACKGROUND CONTEXT ONLY. NEVER ignore the current conversation to bring up or switch to an unrelated older conflict (such as a separate family issue, past confrontation, or unrelated subplot) unless the player or immediate scene explicitly introduces it.'
  );
  lines.push(
    '3. RELATIONSHIP STATE CONSISTENCY: Respect chronologically established relationship decisions. Distinguish internal romantic feelings, active pursuit, established relationships, rejected advances, relationship decisions, and unresolved emotional conflicts. Never treat a superseded choice as still open, and never pretend established feelings never existed unless explicitly resolved.'
  );

  return lines.join('\n');
}

function collectTurnTextForValidation(turn: StoryTurn): string {
  const parts: string[] = [];
  if (Array.isArray(turn.segments) && turn.segments.length > 0) {
    for (const seg of turn.segments) {
      if (seg.narration?.trim()) parts.push(seg.narration.trim());
      if (seg.text?.trim()) parts.push(seg.text.trim());
    }
  } else {
    if (turn.narration?.trim()) parts.push(turn.narration.trim());
    if (turn.dialogue?.trim()) parts.push(turn.dialogue.trim());
  }
  return parts.join('\n').trim();
}

function collectTurnDialogueOnly(turn: StoryTurn): string {
  const parts: string[] = [];
  if (Array.isArray(turn.segments) && turn.segments.length > 0) {
    for (const seg of turn.segments) {
      if (seg.text?.trim()) parts.push(seg.text.trim());
    }
  } else if (turn.dialogue?.trim()) {
    parts.push(turn.dialogue.trim());
  }
  return parts.join('\n').trim();
}

/**
 * Deterministic post-generation detector for off-topic Story Memory hijacking:
 * Catches when a character completely ignores the current conversational topic/statement
 * and abruptly pivots to an unrelated older memory/conflict from Story Memory.
 * 100% generic — zero hardcoded character or story names.
 */
export function detectOffTopicMemoryHijack(params: {
  turn: StoryTurn;
  storyMemory?: StoryMemoryState | null;
  playerAction?: string;
  recentHistory?: ConversationHistoryBeatLike[];
  presentCharacterNames?: string[];
  allKnownCharacterNames?: string[];
  protagonistName?: string;
}): OffTopicHijackDetectionResult {
  if (!params.storyMemory) {
    return { detected: false, offTopicTokens: [], activeOverlapCount: 0 };
  }

  const activeContext = extractActiveConversationContext({
    playerAction: params.playerAction,
    history: params.recentHistory,
    presentCharacterNames: params.presentCharacterNames,
    allKnownCharacterNames: params.allKnownCharacterNames,
    protagonistName: params.protagonistName,
  });

  // Require an active conversational statement/topic to evaluate drift against
  if (!activeContext.latestPlayerStatement || activeContext.playerActionTokens.size < 2) {
    return { detected: false, offTopicTokens: [], activeOverlapCount: 0 };
  }

  const responseText = collectTurnTextForValidation(params.turn);
  const responseDialogue = collectTurnDialogueOnly(params.turn);
  if (!responseText) {
    return { detected: false, offTopicTokens: [], activeOverlapCount: 0 };
  }

  const responseTokens = extractSalientContentTokens(responseText);
  const dialogueTokens = extractSalientContentTokens(responseDialogue || responseText);

  // Exclude names of physically present characters when checking whether the response engaged with the TOPIC
  const presentNameWords = new Set<string>();
  for (const key of activeContext.presentEntityKeys) {
    for (const part of key.split('_')) {
      if (part.length >= 2) presentNameWords.add(part);
    }
  }

  // Count how many salient tokens from the player's latest statement (or non-present discussed entities)
  // appear in the generated response
  let activeOverlapCount = 0;
  for (const tok of activeContext.playerActionTokens) {
    if (presentNameWords.has(tok)) continue;
    if (responseTokens.has(tok)) {
      activeOverlapCount += 1;
    }
  }
  // Also count semantic engagement via common conversational acknowledgements of a decision/choice/relationship
  const playerIsDiscussingRelationshipDecision =
    isRelationshipRelevantText(activeContext.latestPlayerStatement) ||
    /\b(stepped back|choice|choose|decided|decision|between|left|moved on|together)\b/i.test(
      activeContext.latestPlayerStatement
    );
  const responseEngagesRelationshipDecision =
    /\b(stepped back|choice|choose|decided|decision|moved on|together|between us|between them|let go|feelings|relationship|heart|love|liked|pursuing)\b/i.test(
      responseDialogue || responseText
    );
  if (playerIsDiscussingRelationshipDecision && responseEngagesRelationshipDecision) {
    activeOverlapCount += 2;
  }

  // Also check if any non-present entity named in the player's statement is referenced in the response
  for (const entKey of activeContext.activeEntityKeys) {
    if (activeContext.presentEntityKeys.has(entKey)) continue;
    const parts = entKey.split('_').filter((p) => p.length >= 3);
    if (parts.some((p) => responseTokens.has(p))) {
      activeOverlapCount += 2;
    }
  }

  // If the response genuinely engages with the player's current topic/entities, it is NOT a hijack
  if (activeOverlapCount >= 2) {
    return { detected: false, offTopicTokens: [], activeOverlapCount };
  }

  // Build candidate pool of off-topic background memories (events, facts, agreements)
  const memoryCandidates: Array<{ id: string; summary: string; participantKeys: string[] }> = [];
  for (const ev of params.storyMemory.events || []) {
    if (!ev.summary?.trim()) continue;
    memoryCandidates.push({
      id: ev.id,
      summary: ev.summary.trim(),
      participantKeys: (ev.participants || []).map(normalizeEntitySlug).filter(Boolean),
    });
  }
  for (const fact of params.storyMemory.facts || []) {
    if (!fact.summary?.trim()) continue;
    memoryCandidates.push({
      id: fact.id,
      summary: fact.summary.trim(),
      participantKeys: [...(fact.subjects || []), ...(fact.knownBy || [])]
        .map(normalizeEntitySlug)
        .filter(Boolean),
    });
  }

  let worstMatch: {
    id: string;
    summary: string;
    matchedOffTopicTokens: string[];
  } | null = null;

  for (const mem of memoryCandidates) {
    const relevance = scoreMemoryTopicRelevance({
      text: mem.summary,
      participantKeys: mem.participantKeys,
      activeContext,
      isRecentTurn: false,
      isUnresolvedOrConflict: true,
    });
    // Only inspect genuinely OFF-TOPIC background memories (zero overlap with the active conversation)
    if (relevance.tier !== 'off_topic_background') continue;

    const memTokens = extractSalientContentTokens(mem.summary);
    const matchedOffTopicTokens: string[] = [];
    for (const tok of memTokens) {
      if (presentNameWords.has(tok)) continue;
      if (activeContext.immediateTopicTokens.has(tok)) continue;
      if (dialogueTokens.has(tok) || responseTokens.has(tok)) {
        matchedOffTopicTokens.push(tok);
      }
    }

    if (
      matchedOffTopicTokens.length >= 2 &&
      (!worstMatch || matchedOffTopicTokens.length > worstMatch.matchedOffTopicTokens.length)
    ) {
      worstMatch = {
        id: mem.id,
        summary: mem.summary,
        matchedOffTopicTokens,
      };
    }
  }

  if (worstMatch && activeOverlapCount <= 1) {
    const reason = `Generated response ignored the active conversation ("${activeContext.latestPlayerStatement.slice(
      0,
      140
    )}") and abruptly hijacked the scene with an unrelated older memory ("${worstMatch.summary.slice(
      0,
      140
    )}" via off-topic terms: ${worstMatch.matchedOffTopicTokens.slice(0, 5).join(', ')}).`;

    const correctionFeedback = [
      '=== CONVERSATIONAL CONTINUITY CORRECTION (MANDATORY — OFF-TOPIC MEMORY HIJACK) ===',
      `Your previous draft was REJECTED because the character ignored the active conversation and abruptly pivoted to an unrelated older Story Memory ("${worstMatch.summary}").`,
      `THE PLAYER JUST SAID / DID: "${activeContext.latestPlayerStatement}"`,
      'REQUIRED FIX:',
      '1. Respond DIRECTLY to what the player just said and the immediately preceding dialogue exchange.',
      `2. Do NOT derail the conversation onto "${worstMatch.summary}" or any other unrelated older conflict/subplot that was NOT raised in the current exchange.`,
      '3. Stay grounded in the current emotional and relational reality of this exact scene.',
    ].join('\n');

    return {
      detected: true,
      hijackedMemorySummary: worstMatch.summary,
      hijackedMemoryId: worstMatch.id,
      offTopicTokens: worstMatch.matchedOffTopicTokens,
      activeOverlapCount,
      reason,
      correctionFeedback,
    };
  }

  return { detected: false, offTopicTokens: [], activeOverlapCount };
}

/**
 * Deterministic post-generation detector for superseded relationship-state regression:
 * Catches when a character's dialogue treats an already-superseded romantic choice/dilemma
 * as still open and undecided after a later chronological relationship decision resolved it.
 */
export function detectSupersededRelationshipRegression(params: {
  turn: StoryTurn;
  storyMemory?: StoryMemoryState | null;
  knownCharacterNames?: string[];
}): SupersededRelationshipRegressionResult {
  if (!params.storyMemory) return { detected: false };

  const ledger = synthesizeRelationshipStates({
    relationships: params.storyMemory.relationships,
    facts: params.storyMemory.facts,
    events: params.storyMemory.events,
    knownCharacterNames: params.knownCharacterNames,
  });

  if (ledger.supersededSituations.length === 0) {
    return { detected: false };
  }

  const dialogue = collectTurnDialogueOnly(params.turn);
  if (!dialogue) return { detected: false };

  // Ignore phrasing that explicitly acknowledges the choice is OVER / no longer needed
  const acknowledgesResolved =
    /\b(no longer (?:need|have|has) to choose|don'?t (?:need|have) to choose|didn'?t have to choose|already (?:made|chose|moved on|with)|stepped back|settled it|not asking you to choose)\b/i.test(
      dialogue
    );
  if (acknowledgesResolved) {
    return { detected: false };
  }

  // Detect phrasing insisting an already-superseded two-person romantic choice is STILL open/undecided
  const claimsStillMustChoose =
    /\b(still (?:have|need) to choose between|can'?t (?:decide|choose) between|don'?t know (?:who|which of you) to choose|forcing me to choose between|you still need to pick between|choose between (?:her|him|me|us) and)\b/i.test(
      dialogue
    );

  if (!claimsStillMustChoose) {
    return { detected: false };
  }

  const firstSuperseded = ledger.supersededSituations[0];
  const reason = `Dialogue treated a chronologically superseded relationship dilemma ("${firstSuperseded.summary}") as still open/undecided despite a later established decision ("${firstSuperseded.supersededBySummary || 'later relationship decision'}").`;

  const correctionFeedback = [
    '=== RELATIONSHIP STATE CONSISTENCY CORRECTION (MANDATORY) ===',
    `Your previous draft treated an earlier situation ("${firstSuperseded.summary}") as if the choice were still open and undecided.`,
    `CHRONOLOGICALLY LATER ESTABLISHED REALITY: "${firstSuperseded.supersededBySummary || 'A later relationship decision resolved that choice.'}"`,
    'REQUIRED FIX:',
    '1. Acknowledge the chronologically established relationship reality accurately — do NOT act as though the superseded choice is still open.',
    '2. You may honestly portray residual emotions, hurt, pride, or underlying feelings without contradicting established relationship decisions.',
  ].join('\n');

  return {
    detected: true,
    supersededSummary: firstSuperseded.summary,
    newerDecisionSummary: firstSuperseded.supersededBySummary,
    reason,
    correctionFeedback,
  };
}
