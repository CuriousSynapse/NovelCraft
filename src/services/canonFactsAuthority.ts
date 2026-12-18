import type {
  BookCanonDeviation,
  CanonAuthorityTier,
  CanonEntityEntry,
  CanonFactConflictItem,
  CanonFactSourceKind,
  CharacterFact,
  StoryMemoryState,
} from '../types/vn.ts';

/**
 * Shared 5-tier Source-of-Truth Hierarchy injected identically into BOTH DeepSeek and Gemini prompts.
 * Guarantees that explicit book-specific Canon Facts and confirmed overrides take clear precedence
 * over lower-priority memory, casual conversational assumptions, and general source material.
 */
export const CANON_SOURCE_OF_TRUTH_HIERARCHY_BLOCK = `CANON FACTS & SOURCE-OF-TRUTH AUTHORITY HIERARCHY (STRICT — HIGHEST PRIORITY TO LOWEST):
1. EXPLICIT USER-ESTABLISHED FACTS & CONFIRMED BOOK-SPECIFIC CANON FACTS (Book Canon Facts & Rules + Confirmed Book-Specific AU Overrides) — AUTHORITATIVE WORLD CONSTRAINTS.
2. EXPLICIT USER-APPROVED CHANGES to those facts established during the story (confirmed overrides or updated Canon Facts).
3. ESTABLISHED EVENTS & DEVELOPMENTS depicted in the current book.
4. STORY MEMORY & CONVERSATION HISTORY (must NEVER override Tier 1–2 Canon Facts; if a past line or memory conflicts with a Tier 1–2 Canon Fact, the Tier 1–2 Canon Fact takes precedence unless explicitly updated by the user).
5. GENERAL CHARACTER KNOWLEDGE, ORIGINAL SOURCE MATERIAL, & AI INFERENCE (lowest priority — NEVER use generic universe assumptions or conversational convenience to contradict Tier 1–2 book-specific facts).

CANON FACT ENFORCEMENT RULES (MANDATORY):
- Treat established Canon Facts as authoritative world constraints, NOT optional flavor or speculation.
- Distinguish established Canon Facts from rumors, guesses, or character speculation.
- Preserve established relationships, romantic feelings, motivations, identities, affiliations, and personal history across all dialogue, narration, internal thoughts, and events.
- NEVER contradict an established Canon Fact in dialogue, narration, thoughts, or events simply to make a conversation sound smooth, witty, or natural.
- A character may hold a mistaken belief about an established fact ONLY when that mistaken belief is explicitly grounded in established story events or explicit framing — NEVER invent a casual flat denial (e.g., claiming someone "never felt that way" or "never looked at them that way") that contradicts an established Canon Fact without story-established basis.
- NEVER silently alter or retcon established Canon Facts; legitimate developments (such as feelings changing over time) must happen organically through depicted story events or explicit user-approved updates.`;

export const CANON_AUTHORITY_TIERS_SUMMARY = [
  '1. Explicit user-established facts & confirmed book-specific Canon Facts',
  '2. Explicit user-approved changes to those facts during the story',
  '3. Established events and developments in the current book',
  '4. Story Memory and conversation history',
  '5. General character knowledge, original source material, and AI inference',
] as const;

export interface NormalizedCanonFactForCheck {
  id: string;
  label: string;
  factText: string;
  sourceKind: CanonFactSourceKind;
  authorityTier: CanonAuthorityTier;
  primaryEntity?: string;
  secondaryEntities: string[];
  attributeKey?: string;
  expectedValue?: string;
  isRomanticOrAttraction: boolean;
  isNegatedRomanticFact: boolean;
  isHouseFact: boolean;
  expectedHouse?: string;
  createdAt?: number;
}

const HOGWARTS_HOUSES = ['Gryffindor', 'Slytherin', 'Ravenclaw', 'Hufflepuff'] as const;

const ROMANTIC_POSITIVE_RE =
  /\b(romantically interested in|in love with|has (?:a )?(?:crush|romantic feelings|feelings) (?:on|for)|loves|crushing on|harbors? (?:romantic )?feelings for|attracted to|pining (?:for|after)|fond of romantically|dating|engaged to|married to|boyfriend|girlfriend|romantic interest|infatuated with|smitten with)\b/i;

const ROMANTIC_NEGATED_FACT_RE =
  /\b(no longer romantically interested|not romantically interested|no romantic interest|no longer has feelings|stopped having feelings|no longer in love|moved on from|purely platonic|ended (?:her|his|their) feelings|no feelings for)\b/i;

const ROMANTIC_DENIAL_IN_TEXT_RE =
  /\b(never looked at (?:me|him|her|them|[A-Z][a-z]+) that way|never felt that way|never liked (?:me|him|her|them|[A-Z][a-z]+) like that|never had (?:any )?(?:romantic )?feelings|no romantic interest|doesn['’]t (?:have feelings|like (?:me|him|her|them) that way|feel that way)|didn['’]t (?:have feelings|like (?:me|him|her|them) that way|feel that way)|not interested in (?:me|him|her|them) (?:romantically|that way)|never interested in (?:me|him|her|them)|purely platonic|nothing romantic|zero romantic interest|never cared for (?:me|him|her|them) like that|never saw (?:me|him|her|them) that way|never thought of (?:me|him|her|them) like that|never fancied (?:me|him|her|them)|would never look at (?:me|him|her|them) like that|not romantically interested)\b/i;

const STORY_SUPPORTED_OBLIVIOUS_RE =
  /\b(oblivious to|unaware of|hadn['’]t realized|didn['’]t realize|missed the signs|failed to notice|mistakenly believed|wrongly assumed)\b/i;

const GENERIC_NON_ENTITY_TOKENS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'about',
  'book',
  'canon',
  'fact',
  'rule',
  'story',
  'override',
  'character',
  'hogwarts',
  'gryffindor',
  'slytherin',
  'ravenclaw',
  'hufflepuff',
  'romantic',
  'romantically',
  'interested',
  'relationship',
  'status',
  'feelings',
  'always',
  'never',
  'house',
  'student',
  'prefect',
  'professor',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeText(value: string): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic lightweight hash for provider parity verification (identical across Node & browser).
 */
export function computeParitySignature(text: string): string {
  const normalized = (text || '').trim();
  if (!normalized) return 'empty';
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `cf_${(hash >>> 0).toString(16).padStart(8, '0')}_${normalized.length}`;
}

const AUTHORITY_WORD_BOUNDARY_CACHE = new Map<string, RegExp>();
function getCachedAuthorityWordRegex(term: string): RegExp {
  const key = term.toLowerCase();
  let rx = AUTHORITY_WORD_BOUNDARY_CACHE.get(key);
  if (!rx) {
    if (AUTHORITY_WORD_BOUNDARY_CACHE.size > 1500) {
      AUTHORITY_WORD_BOUNDARY_CACHE.clear();
    }
    rx = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i');
    AUTHORITY_WORD_BOUNDARY_CACHE.set(key, rx);
  }
  return rx;
}

/**
 * Extracts proper-noun character/entity names referenced in a Canon Fact string,
 * matching known collection entities first and falling back to capitalized proper-name spans.
 */
export function extractReferencedEntityNames(
  text: string,
  knownEntries: CanonEntityEntry[] = []
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const lowerClean = clean.toLowerCase();
  const found: string[] = [];
  const seenNorm = new Set<string>();

  const pushUnique = (name: string) => {
    const trimmed = name.trim();
    const norm = normalizeText(trimmed);
    if (!norm || norm.length < 3 || GENERIC_NON_ENTITY_TOKENS.has(norm)) return;
    if (!seenNorm.has(norm)) {
      seenNorm.add(norm);
      found.push(trimmed);
    }
  };

  for (const entry of knownEntries) {
    if (entry.category !== 'character' && entry.category !== 'family') continue;
    const names = [entry.canonicalName, ...(entry.aliases || [])].filter(
      (n) => n && n.trim().length >= 4
    );
    for (const candidate of names) {
      const trimmedCandidate = candidate.trim();
      if (!lowerClean.includes(trimmedCandidate.toLowerCase())) continue;
      if (getCachedAuthorityWordRegex(trimmedCandidate).test(clean)) {
        pushUnique(entry.canonicalName);
        break;
      }
    }
  }

  // Fallback for proper names not yet in knownEntries (e.g., custom OCs or characters)
  const properNameMatches = clean.match(/\b[A-Z][a-z'’-]+(?:\s+[A-Z][a-z'’-]+){0,2}\b/g) || [];
  for (const raw of properNameMatches) {
    const norm = normalizeText(raw);
    if (GENERIC_NON_ENTITY_TOKENS.has(norm)) continue;
    // Skip if already covered as a token of a matched full canonical name
    const alreadySubsumed = found.some((existing) => {
      const exNorm = normalizeText(existing);
      return exNorm === norm || exNorm.split(' ').includes(norm);
    });
    if (!alreadySubsumed) {
      pushUnique(raw);
    }
  }

  return found;
}

/**
 * Checks if a text mentions a character by full name or distinctive first/last name token.
 */
export function textMentionsEntityName(text: string, entityName: string): boolean {
  const clean = (text || '').trim();
  const target = (entityName || '').trim();
  if (!clean || !target) return false;
  const lowerClean = clean.toLowerCase();
  const lowerTarget = target.toLowerCase();
  if (lowerClean.includes(lowerTarget) && getCachedAuthorityWordRegex(target).test(clean)) {
    return true;
  }
  const tokens = target.split(/\s+/).filter((t) => t.length >= 4 && !GENERIC_NON_ENTITY_TOKENS.has(t.toLowerCase()));
  for (const tok of tokens) {
    if (lowerClean.includes(tok.toLowerCase()) && getCachedAuthorityWordRegex(tok).test(clean)) {
      return true;
    }
  }
  return false;
}

/**
 * Builds normalized checkable Canon Facts from Book Canon Rules, Book AU Overrides, and custom/relationship Canon entries.
 * Respects Tier 2 user-approved updates: if a newer explicit fact/override updates the same entity pair & topic
 * (e.g. "Pansy Parkinson is no longer romantically interested in Draco Malfoy"), it supersedes the older polarity.
 */
export function buildCheckableCanonFacts(params: {
  bookCanonRules?: string[];
  effectiveDeviations?: BookCanonDeviation[];
  entries?: CanonEntityEntry[];
  allKnownEntries?: CanonEntityEntry[];
}): NormalizedCanonFactForCheck[] {
  const known = params.allKnownEntries || params.entries || [];
  const items: NormalizedCanonFactForCheck[] = [];

  const classifyFact = (
    id: string,
    label: string,
    factText: string,
    sourceKind: CanonFactSourceKind,
    authorityTier: CanonAuthorityTier,
    primaryEntity?: string,
    attributeKey?: string,
    expectedValue?: string,
    createdAt?: number
  ) => {
    const referenced = extractReferencedEntityNames(factText, known);
    const primary = primaryEntity || referenced[0];
    const secondary = referenced.filter(
      (n) => !primary || normalizeText(n) !== normalizeText(primary)
    );
    const isNegatedRomantic = ROMANTIC_NEGATED_FACT_RE.test(factText);
    const isPositiveRomantic = !isNegatedRomantic && ROMANTIC_POSITIVE_RE.test(factText);
    const houseMatch =
      attributeKey?.toLowerCase() === 'house' && expectedValue
        ? HOGWARTS_HOUSES.find((h) => h.toLowerCase() === expectedValue.trim().toLowerCase())
        : undefined;

    items.push({
      id,
      label,
      factText,
      sourceKind,
      authorityTier,
      primaryEntity: primary,
      secondaryEntities: secondary,
      attributeKey,
      expectedValue,
      isRomanticOrAttraction: isPositiveRomantic,
      isNegatedRomanticFact: isNegatedRomantic,
      isHouseFact: Boolean(houseMatch),
      expectedHouse: houseMatch,
      createdAt,
    });
  };

  (params.bookCanonRules || []).forEach((rawRule, idx) => {
    const rule = (rawRule || '').trim();
    if (!rule) return;
    classifyFact(
      `book_rule_${idx + 1}`,
      `Book Canon Rule #${idx + 1}`,
      rule,
      'book_canon_rule',
      1,
      undefined,
      undefined,
      undefined,
      idx + 1
    );
  });

  (params.effectiveDeviations || []).forEach((dev) => {
    const factText = `${dev.entityName} (${dev.attributeKey}): ${dev.bookOverrideValue}${
      dev.reason ? ` — ${dev.reason}` : ''
    }`;
    const tier: CanonAuthorityTier =
      dev.sourceType === 'canon_review_confirmation' ? 2 : 1;
    classifyFact(
      dev.id,
      `${dev.entityName} · ${dev.attributeKey}`,
      factText,
      'book_au_override',
      tier,
      dev.entityName,
      dev.attributeKey,
      dev.bookOverrideValue,
      dev.createdAt || 100
    );
  });

  (params.entries || []).forEach((entry) => {
    for (const rel of entry.relationships || []) {
      const factText = `${entry.canonicalName}: ${rel.relation} (${rel.targetName})`;
      classifyFact(
        `${entry.id}_rel_${normalizeText(rel.targetName).replace(/\s+/g, '_')}`,
        `${entry.canonicalName} ↔ ${rel.targetName}`,
        factText,
        'universe_canon_entry',
        entry.isCustomOrEdited || entry.verificationStatus === 'user_custom' ? 1 : 5,
        entry.canonicalName,
        'relationship',
        `${rel.relation} ${rel.targetName}`,
        entry.updatedAt
      );
    }
    for (const [k, v] of Object.entries(entry.attributes || {})) {
      if (ROMANTIC_POSITIVE_RE.test(`${k} ${v}`) || ROMANTIC_NEGATED_FACT_RE.test(`${k} ${v}`)) {
        classifyFact(
          `${entry.id}_attr_${normalizeText(k)}`,
          `${entry.canonicalName} · ${k}`,
          `${entry.canonicalName} (${k}): ${v}`,
          'universe_canon_entry',
          entry.isCustomOrEdited || entry.verificationStatus === 'user_custom' ? 1 : 5,
          entry.canonicalName,
          k,
          v,
          entry.updatedAt
        );
      }
    }
    if (
      entry.description &&
      (ROMANTIC_POSITIVE_RE.test(entry.description) || ROMANTIC_NEGATED_FACT_RE.test(entry.description))
    ) {
      classifyFact(
        `${entry.id}_desc`,
        `${entry.canonicalName} (Description)`,
        `${entry.canonicalName}: ${entry.description}`,
        'universe_canon_entry',
        entry.isCustomOrEdited || entry.verificationStatus === 'user_custom' ? 1 : 5,
        entry.canonicalName,
        'description',
        entry.description,
        entry.updatedAt
      );
    }
  });

  // Resolve Tier 2 / newer explicit user-approved updates superseding older positive romantic facts
  // for the same pair of entities (e.g., user explicitly updated Pansy -> no longer interested in Draco).
  const negatedPairs = new Set<string>();
  for (const item of items) {
    if (!item.isNegatedRomanticFact || !item.primaryEntity) continue;
    const targets = item.secondaryEntities.length > 0 ? item.secondaryEntities : ['*'];
    for (const target of targets) {
      const pairKey = [normalizeText(item.primaryEntity), normalizeText(target)].sort().join('::');
      negatedPairs.add(pairKey);
    }
  }

  return items.filter((item) => {
    if (!item.isRomanticOrAttraction || !item.primaryEntity) return true;
    const targets = item.secondaryEntities.length > 0 ? item.secondaryEntities : ['*'];
    for (const target of targets) {
      const pairKey = [normalizeText(item.primaryEntity), normalizeText(target)].sort().join('::');
      if (negatedPairs.has(pairKey)) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Checks whether a single candidate text excerpt contradicts a normalized Canon Fact.
 */
export function detectTextContradictionAgainstCanonFact(params: {
  fact: NormalizedCanonFactForCheck;
  text: string;
  speaker?: string;
  contextMentionedEntities?: string[];
  allowObliviousFraming?: boolean;
}): { contradicted: boolean; matchedExcerpt: string; explanation: string } | null {
  const cleanText = (params.text || '').trim();
  if (!cleanText) return null;

  const { fact } = params;

  // 1. Romantic interest / relationship denial check
  if (fact.isRomanticOrAttraction && fact.primaryEntity) {
    const sentences = cleanText.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim().length > 0);
    const speaker = (params.speaker || '').trim();
    const contextEntities = params.contextMentionedEntities || [];

    for (const sentence of sentences) {
      const denialMatch = sentence.match(ROMANTIC_DENIAL_IN_TEXT_RE);
      if (!denialMatch) continue;

      if (params.allowObliviousFraming && STORY_SUPPORTED_OBLIVIOUS_RE.test(sentence)) {
        continue;
      }

      const mentionsPrimary = textMentionsEntityName(sentence, fact.primaryEntity);
      const mentionsSecondary = fact.secondaryEntities.some((sec) =>
        textMentionsEntityName(sentence, sec)
      );
      const speakerIsSecondary =
        Boolean(speaker) &&
        fact.secondaryEntities.some((sec) => textMentionsEntityName(speaker, sec));
      const speakerIsPrimary =
        Boolean(speaker) && textMentionsEntityName(speaker, fact.primaryEntity);

      // Case A: Sentence explicitly names BOTH entities (e.g. "Pansy never had romantic interest in Draco")
      const directBoth = mentionsPrimary && mentionsSecondary;

      // Case B: The target of affection (e.g. Draco) is speaking in first person ("she never looked at me that way")
      // and either names Pansy, OR Pansy is in the conversation/action context, OR only she is referenced via "she/her"
      const hasThirdPersonPronoun = /\b(she|her|he|him)\b/i.test(sentence);
      const primaryInContext =
        mentionsPrimary ||
        contextEntities.some((e) => textMentionsEntityName(e, fact.primaryEntity!)) ||
        textMentionsEntityName(cleanText, fact.primaryEntity);
      const speakerDeniesPrimary =
        speakerIsSecondary &&
        (mentionsPrimary ||
          (hasThirdPersonPronoun && (primaryInContext || fact.authorityTier <= 2)));

      // Case C: Primary entity (e.g. Pansy) explicitly denies interest in secondary entity (e.g. Draco)
      const primaryDeniesSecondary =
        speakerIsPrimary &&
        (mentionsSecondary ||
          (hasThirdPersonPronoun &&
            fact.secondaryEntities.some((sec) =>
              contextEntities.some((e) => textMentionsEntityName(e, sec)) ||
              textMentionsEntityName(cleanText, sec)
            )));

      // Case D: Third-person sentence referencing primary entity with romantic denial when primary is known
      const singleEntityDenial =
        mentionsPrimary &&
        /\b(no romantic interest|never felt that way|never had (?:any )?romantic feelings|not romantically interested)\b/i.test(
          sentence
        );

      if (directBoth || speakerDeniesPrimary || primaryDeniesSecondary || singleEntityDenial) {
        return {
          contradicted: true,
          matchedExcerpt: sentence.trim().slice(0, 220),
          explanation: `Contradicts established Canon Fact "${fact.factText}" via denial "${denialMatch[0]}".`,
        };
      }
    }
  }

  // 2. Confirmed Book House Override contradiction check
  if (fact.isHouseFact && fact.primaryEntity && fact.expectedHouse) {
    for (const wrongHouse of HOGWARTS_HOUSES) {
      if (wrongHouse.toLowerCase() === fact.expectedHouse.toLowerCase()) continue;
      if (!textMentionsEntityName(cleanText, fact.primaryEntity)) continue;
      const nameRx = escapeRegExp(fact.primaryEntity);
      const firstName = fact.primaryEntity.split(/\s+/)[0];
      const nameAlt =
        firstName && firstName.length >= 4
          ? `(?:${nameRx}|${escapeRegExp(firstName)})`
          : nameRx;
      const houseRx = escapeRegExp(wrongHouse);
      const attrRx = new RegExp(
        `\\b${nameAlt}\\b[^.\\n]{0,50}\\b(?:is|was|'s|belongs? to|sorted into|in)\\s+(?:a\\s+|an\\s+)?${houseRx}\\b(?!\\s+(?:table|common room|tower|dungeon|corridor|students?))`,
        'i'
      );
      const m = cleanText.match(attrRx);
      if (m && m[0]) {
        return {
          contradicted: true,
          matchedExcerpt: m[0].trim().slice(0, 220),
          explanation: `Attributes ${fact.primaryEntity} to "${wrongHouse}", conflicting with confirmed Canon Fact (${fact.expectedHouse}).`,
        };
      }
    }
  }

  return null;
}

/**
 * Non-destructively scans lower-priority context systems (Story Memory, Conversation History,
 * Character Profiles, Story Summary) for potential contradictions against explicit Tier 1–2 Canon Facts.
 * NEVER deletes or modifies any existing Story Memory, history, or Canon Fact records.
 */
export function detectCanonFactsConflicts(params: {
  checkableFacts: NormalizedCanonFactForCheck[];
  storyMemory?: StoryMemoryState | null;
  history?: Array<{ id?: string; speaker?: string; dialogue?: string; narration?: string }>;
  characterProfiles?: CharacterFact[];
  storySoFarSummary?: string;
}): CanonFactConflictItem[] {
  const tier12Facts = params.checkableFacts.filter((f) => f.authorityTier <= 2);
  if (tier12Facts.length === 0) return [];

  const conflicts: CanonFactConflictItem[] = [];
  const seenKeys = new Set<string>();

  const pushConflict = (item: CanonFactConflictItem) => {
    const key = `${item.canonFactId}::${item.conflictSource}::${normalizeText(item.conflictExcerpt).slice(0, 80)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    conflicts.push(item);
  };

  const recentHistoryEntities: string[] = [];
  for (const h of (params.history || []).slice(-10)) {
    if (h.speaker) recentHistoryEntities.push(h.speaker);
    const joined = [h.narration, h.dialogue].filter(Boolean).join(' ');
    for (const fact of tier12Facts) {
      if (fact.primaryEntity && textMentionsEntityName(joined, fact.primaryEntity)) {
        recentHistoryEntities.push(fact.primaryEntity);
      }
      for (const sec of fact.secondaryEntities) {
        if (textMentionsEntityName(joined, sec)) recentHistoryEntities.push(sec);
      }
    }
  }

  for (const fact of tier12Facts) {
    // A. Story Memory facts
    for (const mf of params.storyMemory?.facts || []) {
      const text = [mf.summary, mf.details, mf.evidenceQuote].filter(Boolean).join(' ');
      const hit = detectTextContradictionAgainstCanonFact({
        fact,
        text,
        contextMentionedEntities: [...(mf.subjects || []), ...(mf.knownBy || [])],
      });
      if (hit) {
        pushConflict({
          id: `conflict_${fact.id}_smf_${mf.id}`,
          canonFactId: fact.id,
          canonFactLabel: fact.label,
          canonFactText: fact.factText,
          conflictSource: 'story_memory_fact',
          conflictSourceLabel: 'Story Memory · Fact',
          conflictSourceId: mf.id,
          conflictExcerpt: hit.matchedExcerpt,
          explanation: hit.explanation,
          resolutionDirective: `Tier 1–2 Canon Fact ("${fact.factText}") takes precedence over Story Memory fact "${mf.summary}".`,
        });
      }
    }

    // B. Story Memory relationships
    for (const rel of params.storyMemory?.relationships || []) {
      const text = `${rel.participants.join(' & ')}: ${rel.summary} ${rel.impact || ''}`;
      const hit = detectTextContradictionAgainstCanonFact({
        fact,
        text,
        contextMentionedEntities: rel.participants,
      });
      if (hit) {
        pushConflict({
          id: `conflict_${fact.id}_smr_${rel.id}`,
          canonFactId: fact.id,
          canonFactLabel: fact.label,
          canonFactText: fact.factText,
          conflictSource: 'story_memory_relationship',
          conflictSourceLabel: 'Story Memory · Relationship',
          conflictSourceId: rel.id,
          conflictExcerpt: hit.matchedExcerpt,
          explanation: hit.explanation,
          resolutionDirective: `Tier 1–2 Canon Fact ("${fact.factText}") takes precedence over Story Memory relationship note.`,
        });
      }
    }

    // C. Story Memory events
    for (const ev of params.storyMemory?.events || []) {
      const text = [ev.summary, ...(ev.consequences || [])].filter(Boolean).join(' ');
      const hit = detectTextContradictionAgainstCanonFact({
        fact,
        text,
        contextMentionedEntities: ev.participants || [],
      });
      if (hit) {
        pushConflict({
          id: `conflict_${fact.id}_sme_${ev.id}`,
          canonFactId: fact.id,
          canonFactLabel: fact.label,
          canonFactText: fact.factText,
          conflictSource: 'story_memory_event',
          conflictSourceLabel: 'Story Memory · Event',
          conflictSourceId: ev.id,
          conflictExcerpt: hit.matchedExcerpt,
          explanation: hit.explanation,
          resolutionDirective: `Tier 1–2 Canon Fact ("${fact.factText}") takes precedence over Story Memory event.`,
        });
      }
    }

    // D. Conversation history (last 20 turns)
    (params.history || []).slice(-20).forEach((turn, idx) => {
      const text = [turn.narration, turn.dialogue].filter(Boolean).join(' ');
      const hit = detectTextContradictionAgainstCanonFact({
        fact,
        text,
        speaker: turn.speaker,
        contextMentionedEntities: recentHistoryEntities,
      });
      if (hit) {
        pushConflict({
          id: `conflict_${fact.id}_hist_${turn.id || idx}`,
          canonFactId: fact.id,
          canonFactLabel: fact.label,
          canonFactText: fact.factText,
          conflictSource: 'conversation_history',
          conflictSourceLabel: `Conversation History (${turn.speaker || 'Turn'})`,
          conflictSourceId: turn.id,
          conflictExcerpt: hit.matchedExcerpt,
          explanation: hit.explanation,
          resolutionDirective: `Tier 1–2 Canon Fact ("${fact.factText}") overrides earlier conflicting dialogue/narration; treat prior denial as unsupported or mistaken rather than overwriting the Canon Fact.`,
        });
      }
    });

    // E. Character profiles
    for (const cp of params.characterProfiles || []) {
      const text = [cp.name, cp.personality, ...(cp.facts || []), ...(cp.relationships || [])]
        .filter(Boolean)
        .join('. ');
      const hit = detectTextContradictionAgainstCanonFact({
        fact,
        text,
        contextMentionedEntities: [cp.name],
      });
      if (hit) {
        pushConflict({
          id: `conflict_${fact.id}_prof_${normalizeText(cp.name)}`,
          canonFactId: fact.id,
          canonFactLabel: fact.label,
          canonFactText: fact.factText,
          conflictSource: 'character_profile',
          conflictSourceLabel: `Character Profile (${cp.name})`,
          conflictExcerpt: hit.matchedExcerpt,
          explanation: hit.explanation,
          resolutionDirective: `Tier 1–2 Canon Fact ("${fact.factText}") takes precedence over extracted Character Profile notes for ${cp.name}.`,
        });
      }
    }

    // F. Story So Far / Rolling Summary
    if (params.storySoFarSummary?.trim()) {
      const hit = detectTextContradictionAgainstCanonFact({
        fact,
        text: params.storySoFarSummary,
        contextMentionedEntities: recentHistoryEntities,
      });
      if (hit) {
        pushConflict({
          id: `conflict_${fact.id}_summary`,
          canonFactId: fact.id,
          canonFactLabel: fact.label,
          canonFactText: fact.factText,
          conflictSource: 'story_summary',
          conflictSourceLabel: 'Story So Far Summary',
          conflictExcerpt: hit.matchedExcerpt,
          explanation: hit.explanation,
          resolutionDirective: `Tier 1–2 Canon Fact ("${fact.factText}") takes precedence over generated summary text.`,
        });
      }
    }
  }

  return conflicts;
}
