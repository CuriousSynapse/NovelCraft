import {
  BookCanonConfig,
  BookCanonDeviation,
  CanonCollection,
  CanonContradictionItem,
  CanonEntityEntry,
  CanonValidationReport,
  StoryTurn,
} from '../types/vn';
import { collectEffectiveBookDeviations } from './canonKnowledgeService';
import { StoryMemoryState } from '../types/vn';
import {
  buildCheckableCanonFacts,
  detectTextContradictionAgainstCanonFact,
  extractReferencedEntityNames,
} from './canonFactsAuthority';
import {
  hasCodexContent,
  validateTurnAgainstCodex,
} from './bookCanonCodexService';

const HOGWARTS_HOUSES = ['Gryffindor', 'Slytherin', 'Ravenclaw', 'Hufflepuff'] as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeName(value: string): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getAllTextFieldsFromTurn(turn: StoryTurn): string {
  const parts: string[] = [];
  if (turn.narration) parts.push(turn.narration);
  if (turn.dialogue) parts.push(turn.dialogue);
  if (Array.isArray(turn.segments)) {
    for (const seg of turn.segments) {
      if (seg.narration) parts.push(seg.narration);
      if (seg.text) parts.push(seg.text);
    }
  }
  return parts.join('\n');
}

interface HouseAttributionMatch {
  wrongHouse: string;
  matchedPhrase: string;
  isLikelyIntentionalAu: boolean;
}

const AU_HINT_REGEX =
  /\b(alternate universe|different house|unlike before|this timeline|re-sorted|resorted|instead of gryffindor|instead of slytherin|instead of ravenclaw|instead of hufflepuff)\b/i;

// Exclude relational prepositions/verbs that refer to ANOTHER person or visiting a place
const OTHER_TARGET_EXCLUDE_REGEX =
  /\b(talked to|spoke to|asked|looked toward|towards|visiting|entered|entering|outside|common room|table|tower|dungeon|basement|friend from|friends in|teammate|opponent|against)\b/i;

function detectCharacterHouseAttribution(
  text: string,
  entry: CanonEntityEntry,
  wrongHouse: string
): HouseAttributionMatch | null {
  const namesToMatch = [entry.canonicalName, ...(entry.aliases || [])]
    .filter((n) => n.trim().length >= 4)
    // Prefer longer canonical/full names first so "Hermione Granger" matches cleanly
    .sort((a, b) => b.length - a.length);

  const houseRx = escapeRegExp(wrongHouse);

  // Split into sentence-like chunks so we never bridge across unrelated characters in separate sentences
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);

  for (const sentence of sentences) {
    if (!sentence.trim()) continue;
    for (const name of namesToMatch) {
      const nameRx = escapeRegExp(name);
      const hasName = new RegExp(`\\b${nameRx}\\b`, 'i').test(sentence);
      if (!hasName) continue;

      const patterns: RegExp[] = [
        // e.g. "Hermione Granger (Ravenclaw)"
        new RegExp(`\\b${nameRx}\\s*\\(\\s*${houseRx}\\s*\\)`, 'i'),
        // e.g. "Ravenclaw prefect Hermione Granger" / "Ravenclaw witch Hermione"
        new RegExp(
          `\\b${houseRx}\\s+(?:student|witch|wizard|prefect|captain|seeker|keeper|chaser|beater|head girl|head boy|first-year|second-year|third-year|fourth-year|fifth-year|sixth-year|seventh-year|girl|boy)\\s+(?:named\\s+)?${nameRx}\\b`,
          'i'
        ),
        // e.g. "Hermione Granger is a Ravenclaw", "Hermione was Sorted into Ravenclaw", "Hermione is in Ravenclaw"
        new RegExp(
          `\\b${nameRx}\\b[^.\\n]{0,55}\\b(?:is|was|'s|were|are|being|sorted into|sorted to|belongs? to|in)\\s+(?:a\\s+|an\\s+|proud\\s+)?${houseRx}\\b(?!\\s+(?:table|tower|common room|dungeon|basement|quidditch|team|students?|boys?|girls?))`,
          'i'
        ),
        // e.g. "Hermione Granger, a Ravenclaw," / "Hermione, the Ravenclaw"
        new RegExp(
          `\\b${nameRx}\\s*,\\s*(?:a|an|the|proud|fellow)?\\s*${houseRx}\\b(?!\\s+(?:table|tower|common room|dungeon|basement))`,
          'i'
        ),
        // e.g. "Hermione adjusted her Ravenclaw scarf/robes/tie"
        new RegExp(
          `\\b${nameRx}\\b[^.\\n]{0,45}\\b(?:adjusted|wore|wearing|put on|smoothed|tugged)\\s+(?:her|his|their)\\s+${houseRx}\\s+(?:robes|tie|scarf|badge|crest|uniform)\\b`,
          'i'
        ),
      ];

      for (const rx of patterns) {
        const m = sentence.match(rx);
        if (m && m[0]) {
          if (OTHER_TARGET_EXCLUDE_REGEX.test(m[0])) {
            continue;
          }
          return {
            wrongHouse,
            matchedPhrase: m[0],
            isLikelyIntentionalAu: AU_HINT_REGEX.test(sentence),
          };
        }
      }
    }
  }
  return null;
}

function replaceHouseInsidePhrase(
  text: string,
  matchedPhrase: string,
  wrongHouse: string,
  canonicalHouse: string
): string {
  if (!text || !matchedPhrase) return text;
  const wrongRx = new RegExp(`\\b${escapeRegExp(wrongHouse)}\\b`, 'gi');
  const fixedPhrase = matchedPhrase.replace(wrongRx, canonicalHouse);
  return text.split(matchedPhrase).join(fixedPhrase);
}

/**
 * Validates generated StoryTurn content against retrieved/relevant Canon Knowledge entries.
 * - Never treats an explicit book-specific AU override (`BookCanonDeviation`, Story/Game Bible AU, or Story Memory) as an error.
 * - Auto-corrects unambiguous accidental contradictions in `strict_canon` mode.
 * - Flags ambiguous contradictions (or contradictions in `flexible_canon` mode) for user review before committing.
 */
export function validateTurnAgainstCanon(params: {
  turn: StoryTurn;
  collection: CanonCollection | null;
  bookConfig: BookCanonConfig;
  storyBibleText?: string;
  gameBibleText?: string;
  storyMemory?: StoryMemoryState | null;
  bookCanonRules?: string[];
  playerAction?: string;
  recentHistory?: Array<{ speaker?: string; dialogue?: string; narration?: string }>;
  autoCorrectUnambiguous?: boolean;
}): {
  validatedTurn: StoryTurn;
  report: CanonValidationReport;
  requiresUserConfirmation: boolean;
  correctionFeedback?: string;
} {
  const autoCorrect = params.autoCorrectUnambiguous ?? params.bookConfig.adherenceMode === 'strict_canon';
  const normalizedBookCanonRules = (params.bookCanonRules || [])
    .map((r) => (typeof r === 'string' ? r.trim() : ''))
    .filter((r) => r.length > 0);
  const universeCanonActive = Boolean(
    params.collection &&
      params.bookConfig.enabled &&
      params.bookConfig.adherenceMode !== 'disabled'
  );
  const codexActive = hasCodexContent(params.bookConfig.codex);

  if (!universeCanonActive && normalizedBookCanonRules.length === 0 && !codexActive) {
    return {
      validatedTurn: params.turn,
      report: {
        checkedAt: Date.now(),
        adherenceMode: 'disabled',
        contradictions: [],
        autoCorrectedCount: 0,
        unresolvedAmbiguousCount: 0,
        auOverridesRespectedCount: 0,
      },
      requiresUserConfirmation: false,
    };
  }

  const effectiveDeviations: BookCanonDeviation[] = universeCanonActive
    ? collectEffectiveBookDeviations({
        collection: params.collection,
        bookConfig: params.bookConfig,
        storyBibleText: params.storyBibleText,
        gameBibleText: params.gameBibleText,
        storyMemory: params.storyMemory,
      })
    : [];

  const devByCharAndAttr = new Map<string, BookCanonDeviation>();
  for (const dev of effectiveDeviations) {
    devByCharAndAttr.set(
      `${normalizeName(dev.entityName)}::${normalizeName(dev.attributeKey)}`,
      dev
    );
  }

  let workingTurn: StoryTurn = JSON.parse(JSON.stringify(params.turn)) as StoryTurn;
  const combinedText = getAllTextFieldsFromTurn(workingTurn);

  const contradictions: CanonContradictionItem[] = [];
  let autoCorrectedCount = 0;
  let unresolvedAmbiguousCount = 0;
  let auOverridesRespectedCount = 0;

  // Check Hogwarts house attributions for all canonical characters present or named in the turn
  const houseChars = universeCanonActive && params.collection
    ? params.collection.entries.filter((e) => e.category === 'character' && e.attributes?.house)
    : [];

  for (const entry of houseChars) {
    const canonicalHouse = entry.attributes.house;
    const override = devByCharAndAttr.get(`${normalizeName(entry.canonicalName)}::house`);
    const expectedHouse = override ? override.bookOverrideValue : canonicalHouse;

    if (override) {
      // Check if turn honors the AU override or contradicts even the AU
      const overrideMentioned = new RegExp(`\\b${escapeRegExp(override.bookOverrideValue)}\\b`, 'i').test(
        combinedText
      );
      if (overrideMentioned) {
        auOverridesRespectedCount++;
      }
      continue;
    }

    for (const candidateWrongHouse of HOGWARTS_HOUSES) {
      if (candidateWrongHouse.toLowerCase() === expectedHouse.toLowerCase()) continue;

      const match = detectCharacterHouseAttribution(combinedText, entry, candidateWrongHouse);
      if (!match) continue;

      const isUnambiguous =
        params.bookConfig.adherenceMode === 'strict_canon' && !match.isLikelyIntentionalAu;
      const shouldAutoFix = Boolean(autoCorrect && isUnambiguous);

      if (shouldAutoFix) {
        if (workingTurn.narration) {
          workingTurn.narration = replaceHouseInsidePhrase(
            workingTurn.narration,
            match.matchedPhrase,
            match.wrongHouse,
            expectedHouse
          );
        }
        if (workingTurn.dialogue) {
          workingTurn.dialogue = replaceHouseInsidePhrase(
            workingTurn.dialogue,
            match.matchedPhrase,
            match.wrongHouse,
            expectedHouse
          );
        }
        if (Array.isArray(workingTurn.segments)) {
          workingTurn.segments = workingTurn.segments.map((seg) => ({
            ...seg,
            ...(seg.narration
              ? {
                  narration: replaceHouseInsidePhrase(
                    seg.narration,
                    match.matchedPhrase,
                    match.wrongHouse,
                    expectedHouse
                  ),
                }
              : {}),
            ...(seg.text
              ? {
                  text: replaceHouseInsidePhrase(
                    seg.text,
                    match.matchedPhrase,
                    match.wrongHouse,
                    expectedHouse
                  ),
                }
              : {}),
          }));
        }
        autoCorrectedCount++;
      } else {
        unresolvedAmbiguousCount++;
      }

      contradictions.push({
        id: `canon_chk_${entry.id}_house_${Date.now()}`,
        entityId: entry.id,
        entityName: entry.canonicalName,
        category: entry.category,
        attributeKey: 'house',
        canonicalValue: expectedHouse,
        detectedValue: match.wrongHouse,
        detectedExcerpt: match.matchedPhrase,
        severity: isUnambiguous ? 'unambiguous_error' : 'ambiguous_review',
        isIntentionalAuOverride: false,
        autoCorrected: shouldAutoFix,
        reason: shouldAutoFix
          ? `Automatically corrected "${match.wrongHouse}" to canonical House "${expectedHouse}" for ${entry.canonicalName}.`
          : `Generated content attributes ${entry.canonicalName} to "${match.wrongHouse}" instead of canonical House "${expectedHouse}".`,
        sourceReference: entry.sourceReferences?.[0]?.title,
      });
    }
  }

  // Check explicit Tier 1–2 Book Canon Facts, Book AU Overrides, and custom relationship entries
  // (e.g., preventing casual denials like "No, she never looked at me that way" when Canon Facts
  // establish that Pansy Parkinson is romantically interested in Draco Malfoy).
  const checkableFacts = buildCheckableCanonFacts({
    bookCanonRules: normalizedBookCanonRules,
    effectiveDeviations,
    entries: universeCanonActive && params.collection ? params.collection.entries : [],
    allKnownEntries: params.collection?.entries || [],
  });

  const contextCorpus = [
    params.playerAction || '',
    ...(params.recentHistory || [])
      .slice(-6)
      .map((h) => [h.speaker, h.narration, h.dialogue].filter(Boolean).join(' ')),
  ].join(' ');
  const contextMentionedEntities = extractReferencedEntityNames(
    contextCorpus,
    params.collection?.entries || []
  );

  const turnTextBlocks: Array<{ text: string; speaker?: string }> = [];
  if (Array.isArray(workingTurn.segments) && workingTurn.segments.length > 0) {
    for (const seg of workingTurn.segments) {
      if (seg.narration?.trim()) {
        turnTextBlocks.push({ text: seg.narration });
      }
      if (seg.text?.trim()) {
        turnTextBlocks.push({ text: seg.text, speaker: seg.speaker || workingTurn.speaker });
      }
    }
  } else {
    if (workingTurn.narration?.trim()) {
      turnTextBlocks.push({ text: workingTurn.narration });
    }
    if (workingTurn.dialogue?.trim()) {
      turnTextBlocks.push({ text: workingTurn.dialogue, speaker: workingTurn.speaker });
    }
  }

  const seenFactContradictions = new Set<string>();
  for (const fact of checkableFacts) {
    if (!fact.isRomanticOrAttraction) continue;
    for (const block of turnTextBlocks) {
      const hit = detectTextContradictionAgainstCanonFact({
        fact,
        text: block.text,
        speaker: block.speaker,
        contextMentionedEntities,
        allowObliviousFraming: true,
      });
      if (!hit) continue;
      const dedupKey = `${fact.id}::${normalizeName(hit.matchedExcerpt)}`;
      if (seenFactContradictions.has(dedupKey)) continue;
      seenFactContradictions.add(dedupKey);
      unresolvedAmbiguousCount++;
      contradictions.push({
        id: `canon_fact_${fact.id}_${Date.now()}`,
        entityId: fact.id,
        entityName: fact.primaryEntity || fact.label,
        category: 'character',
        attributeKey: fact.attributeKey || 'relationship',
        canonicalValue: fact.factText,
        detectedValue: hit.matchedExcerpt,
        detectedExcerpt: hit.matchedExcerpt,
        severity: 'ambiguous_review',
        isIntentionalAuOverride: false,
        autoCorrected: false,
        reason: hit.explanation,
        sourceReference:
          fact.sourceKind === 'book_canon_rule'
            ? 'Book Canon Facts & Rules'
            : fact.sourceKind === 'book_au_override'
            ? 'Book-Specific AU Override'
            : 'Canon Knowledge Base',
      });
    }
  }

  const relationshipContradictions = contradictions.filter(
    (c) => !c.autoCorrected && c.attributeKey !== 'house'
  );
  const correctionFeedback =
    relationshipContradictions.length > 0
      ? `[CANON FACT CORRECTION REQUIRED — DO NOT CONTRADICT ESTABLISHED BOOK CANON FACTS]:\n${relationshipContradictions
          .map(
            (c, i) =>
              `${i + 1}. Established Canon Fact: "${c.canonicalValue}" — Your previous draft contradicted it with: "${c.detectedExcerpt}". Rewrite this beat so dialogue, narration, and character awareness remain faithful to the established Canon Fact (do NOT casually deny or erase established feelings/relationships without explicit story basis).`
          )
          .join('\n')}`
      : undefined;

  // Run Book Canon Codex character & relationship consistency checks (asymmetry, invented history, attributes, knowledge boundaries)
  let codexFeedback: string | undefined;
  if (codexActive) {
    const codexCheck = validateTurnAgainstCodex({
      turn: workingTurn,
      bookConfig: params.bookConfig,
      storyMemory: params.storyMemory,
      playerAction: params.playerAction,
    });
    if (codexCheck.contradictions.length > 0) {
      const existingIds = new Set(contradictions.map((c) => c.id));
      for (const item of codexCheck.contradictions) {
        if (!existingIds.has(item.id)) {
          contradictions.push(item);
          unresolvedAmbiguousCount++;
        }
      }
      codexFeedback = codexCheck.correctionFeedback;
    }
  }

  const combinedCorrectionFeedback = [correctionFeedback, codexFeedback]
    .filter(Boolean)
    .join('\n\n') || undefined;

  return {
    validatedTurn: workingTurn,
    report: {
      checkedAt: Date.now(),
      adherenceMode: params.bookConfig.adherenceMode,
      contradictions,
      autoCorrectedCount,
      unresolvedAmbiguousCount,
      auOverridesRespectedCount,
    },
    requiresUserConfirmation: unresolvedAmbiguousCount > 0,
    ...(combinedCorrectionFeedback ? { correctionFeedback: combinedCorrectionFeedback } : {}),
  };
}

/**
 * Applies canonical corrections for any remaining unresolved contradictions on a pending turn
 * when the user selects "Apply Canonical Correction" in the confirmation modal.
 */
export function applyCanonicalCorrectionsToTurn(
  turn: StoryTurn,
  contradictions: CanonContradictionItem[]
): StoryTurn {
  let fixed: StoryTurn = JSON.parse(JSON.stringify(turn)) as StoryTurn;
  for (const item of contradictions) {
    if (item.autoCorrected) continue;
    if (fixed.narration) {
      fixed.narration = replaceHouseInsidePhrase(
        fixed.narration,
        item.detectedExcerpt,
        item.detectedValue,
        item.canonicalValue
      );
    }
    if (fixed.dialogue) {
      fixed.dialogue = replaceHouseInsidePhrase(
        fixed.dialogue,
        item.detectedExcerpt,
        item.detectedValue,
        item.canonicalValue
      );
    }
    if (Array.isArray(fixed.segments)) {
      fixed.segments = fixed.segments.map((seg) => ({
        ...seg,
        ...(seg.narration
          ? {
              narration: replaceHouseInsidePhrase(
                seg.narration,
                item.detectedExcerpt,
                item.detectedValue,
                item.canonicalValue
              ),
            }
          : {}),
        ...(seg.text
          ? {
              text: replaceHouseInsidePhrase(
                seg.text,
                item.detectedExcerpt,
                item.detectedValue,
                item.canonicalValue
              ),
            }
          : {}),
      }));
    }
  }
  return fixed;
}
