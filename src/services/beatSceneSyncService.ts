import {
  BackgroundAsset,
  BeatCharacterPresenceSource,
  BeatSceneCharacterState,
  BeatSceneState,
  BookAuthoritativeLocationState,
  BookRecord,
  CharacterAsset,
  CharacterPosition,
  InteractionAssetType,
  LocationTransitionDecisionRecord,
  PlayerCharacterProfile,
  SceneCharacterPlacement,
  SceneConfig,
  SceneSyncDiagnostics,
  SceneTransitionReason,
  StoryBeatSegment,
  StoryTurn,
} from '../types/vn';
import {
  isNonSpriteSpeaker,
  isPronounOrNarrativeFragment,
  normalizeAssetSlug,
  normalizeComparisonKey,
  prettifyAssetName,
  resolveCharacterAsset,
} from './assetMatcher';
import { getCanonicalStagingKey } from './characterStagingService';
import { selectCharacterExpressionForBeat } from './expressionSelectionService';
import { areLocationsEquivalent, isGenericLocationPlaceholder } from './sceneTransitionService';
import { DEFAULT_CHARACTER_POSITION } from './stagePositioning';

const PROSE_RECALL_OR_HYPOTHETICAL_CLAUSE_RE =
  /\b(?:remember(?:s|ed|ing)?|recalled?|reminisc(?:e|ed|ing)|memory\s+of|flashback|yesterday|last\s+(?:night|week|month|year|time)|earlier\s+(?:that|today|when)|used\s+to|talked\s+about|spoke\s+of|imagined?|dreamed?\s+of|if\s+[a-z]+\s+(?:ever|were\s+to|had)|wish(?:es|ed)?\s+(?:we|you|they|he|she)\s+could|wasn['’]?t\s+(?:there|here)|not\s+(?:here|present)|didn['’]?t\s+come)\b/i;

const DEPARTURE_VERB_RE =
  /\b(?:walk(?:s|ed|ing)?\s+(?:away|out|off|back\s+(?:inside|to))|step(?:s|ped|ping)?\s+(?:away|out|outside|inside)|head(?:s|ed|ing)?\s+(?:out|away|off|back|inside|upstairs|downstairs)|hurr(?:y|ies|ied|ying)\s+(?:away|out|off|inside)|rush(?:es|ed|ing)?\s+(?:away|out|off)|slip(?:s|ped|ping)?\s+(?:away|out)|vanish(?:es|ed|ing)?\s+(?:around|down|into|behind)|disappear(?:s|ed|ing)?\s+(?:around|down|into|behind)|leav(?:e|es|ing)\s+(?:the\s+(?:room|hall|bench|lake|library|corridor|courtyard|tower|grounds|scene)|you(?:\s+alone|\s+behind)?|them(?:\s+alone|\s+behind)?)|left\s+(?:the\s+(?:room|hall|bench|lake|library|corridor|courtyard|tower|grounds|scene)|you(?:\s+alone|\s+behind)?|them(?:\s+alone|\s+behind)?)|already\s+gone|no\s+longer\s+(?:here|there|in\s+sight)|storm(?:s|ed|ing)?\s+out|exit(?:s|ed|ing)?\s+(?:the|through))\b/i;

const TRAVELER_VERB_RE =
  /\b(?:lead(?:s|ing)?\s+(?:you|us|him|her|them)|led\s+(?:you|us|him|her|them)|guid(?:e|es|ed|ing)\s+(?:you|us|him|her|them)|escort(?:s|ed|ing)?\s+(?:you|us|him|her|them)|follow(?:s|ed|ing)?\s+(?:you|us|behind|along)|walk(?:s|ed|ing)?\s+(?:beside|alongside|with)\s+(?:you|us|her|him)|accompan(?:y|ies|ied|ing)\s+(?:you|us)|bring(?:s|ing)?\s+(?:you|us)|brought\s+(?:you|us)|motion(?:s|ed|ing)?\s+(?:for\s+)?you\s+to\s+follow)\b/i;

const PHYSICAL_ACTION_VERB_RE =
  /\b(?:lead(?:s|ing)?|led|sit(?:s|ting)?|sat|seat(?:s|ed|ing)?|stand(?:s|ing)?|stood|lean(?:s|ed|ing)?|kneel(?:s|ing)?|knelt|crouch(?:es|ed|ing)?|open(?:s|ed|ing)?|clos(?:e|es|ed|ing)|skip(?:s|ped|ping)?|toss(?:es|ed|ing)?|throw(?:s|ing)?|threw|read(?:s|ing)?|watch(?:es|ed|ing)?|look(?:s|ed|ing)?|gaz(?:e|es|ed|ing)|star(?:e|es|ed|ing)|glanc(?:e|es|ed|ing)|turn(?:s|ed|ing)?|nod(?:s|ded|ding)?|shak(?:e|es|ing)|shook|smil(?:e|es|ed|ing)|grin(?:s|ned|ning)?|laugh(?:s|ed|ing)?|frown(?:s|ed|ing)?|sigh(?:s|ed|ing)?|wav(?:e|es|ed|ing)|point(?:s|ed|ing)?|reach(?:es|ed|ing)?|grab(?:s|bed|bing)?|hold(?:s|ing)?|held|pick(?:s|ed|ing)?|pull(?:s|ed|ing)?|push(?:es|ed|ing)?|step(?:s|ped|ping)?|walk(?:s|ed|ing)?|stroll(?:s|ed|ing)?|perch(?:es|ed|ing)?|rest(?:s|ed|ing)?|cross(?:es|ed|ing)?|fold(?:s|ed|ing)?|speak(?:s|ing)?|spoke|whisper(?:s|ed|ing)?|mutter(?:s|ed|ing)?|say(?:s|ing)?|said|ask(?:s|ed|ing)?|repl(?:y|ies|ied)|answer(?:s|ed|ing)?|call(?:s|ed|ing)?|wait(?:s|ed|ing)?|hover(?:s|ed|ing)?|arrive(?:s|d|ing)?|enter(?:s|ed|ing)?)\b/i;

const NON_ACTOR_CAPITALIZED_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'but',
  'or',
  'if',
  'when',
  'while',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'into',
  'near',
  'beside',
  'on',
  'onto',
  'over',
  'through',
  'to',
  'toward',
  'towards',
  'under',
  'with',
  'without',
  'outside',
  'inside',
  'across',
  'around',
  'behind',
  'between',
  'great',
  'hall',
  'hogwarts',
  'gryffindor',
  'slytherin',
  'ravenclaw',
  'hufflepuff',
  'black',
  'lake',
  'lakeside',
  'library',
  'courtyard',
  'forbidden',
  'forest',
  'platform',
  'station',
  'kings',
  'cross',
  'diagon',
  'alley',
  'hogsmeade',
  'tower',
  'dungeons',
  'dungeon',
  'common',
  'room',
  'kitchen',
  'greenhouse',
  'owlery',
  'hospital',
  'wing',
  'quidditch',
  'pitch',
  'magic',
  'wand',
  'stone',
  'bench',
  'water',
  'grass',
  'book',
  'sunlight',
  'morning',
  'afternoon',
  'evening',
  'night',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'september',
  'october',
  'november',
  'december',
  'you',
  'your',
  'yours',
  'she',
  'he',
  'they',
  'her',
  'his',
  'their',
  'narrator',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripQuotedDialogue(text: string): string {
  return (text || '').replace(/["“][^"”\n]{1,650}["”]/g, ' ');
}

function splitActiveUnquotedClauses(text: string): string[] {
  const unquoted = stripQuotedDialogue(text || '');
  const sentences = unquoted
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const s of sentences) {
    const subClauses = s
      .split(/\s*;\s*|\s*,\s+(?=(?:while|whereas|and|then|until|though|although|but)\b)/i)
      .map((c) => c.trim())
      .filter(Boolean);
    for (const c of subClauses) {
      if (PROSE_RECALL_OR_HYPOTHETICAL_CLAUSE_RE.test(c)) {
        continue;
      }
      out.push(c);
    }
  }
  return out;
}

function buildCharacterSearchTerms(
  char: CharacterAsset,
  allCharacters: CharacterAsset[]
): string[] {
  const terms = new Set<string>();
  const full = (char.name || '').trim();
  if (full.length >= 2 && !isPronounOrNarrativeFragment(full)) {
    terms.add(full);
  }
  const tokens = full.split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (tok.length < 3 || isPronounOrNarrativeFragment(tok)) continue;
    // Only add standalone first/last token if not shared ambiguously with another character in library
    const tokKey = normalizeComparisonKey(tok);
    const matchesOther = allCharacters.some((other) => {
      if (other.id === char.id) return false;
      const otherTokens = normalizeComparisonKey(other.name).split(/\s+/).filter(Boolean);
      return otherTokens.includes(tokKey);
    });
    if (!matchesOther) {
      terms.add(tok);
    }
  }
  for (const alias of char.aliases || []) {
    const clean = (alias || '').trim();
    if (clean.length >= 3 && !isPronounOrNarrativeFragment(clean)) {
      terms.add(clean);
    }
  }
  return Array.from(terms).sort((a, b) => b.length - a.length);
}

export interface ExtractedBeatOccupants {
  presentCharacterIds: string[];
  accompanyingTravelerIds: string[];
  departedCharacterIds: string[];
  mentionedOnlyCharacterIds: string[];
  unregisteredActors: Array<{ characterId: string; characterName: string; actionCue: string }>;
  protagonistActiveInBeat: boolean;
}

/**
 * Inspects unquoted active narrative prose + spoken speaker of a single beat to identify:
 * - Who is physically acting/occupying the scene (including silent actors like Ron skipping stones)
 * - Who is escorting/traveling with the protagonist during transitions ("Hermione leads you...")
 * - Who explicitly left/departed in this beat ("Ron walks out")
 * - Who was only mentioned in dialogue/recall/possessive phrases (must NOT be staged)
 */
export function extractBeatOccupantsFromProse(params: {
  narrationText?: string;
  dialogueText?: string;
  speaker?: string;
  playerAction?: string;
  allCharacters: CharacterAsset[];
  protagonist?: CharacterAsset | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
}): ExtractedBeatOccupants {
  const {
    narrationText = '',
    dialogueText = '',
    speaker = '',
    playerAction = '',
    allCharacters,
    protagonist = null,
    playerCharacterProfile = null,
  } = params;

  const combinedNarration = [playerAction, narrationText].filter(Boolean).join('. ').trim();
  const activeClauses = splitActiveUnquotedClauses(combinedNarration);
  const quotedOnlyText = (
    (narrationText.match(/["“][^"”\n]{1,650}["”]/g) || []).join(' ') +
    ' ' +
    dialogueText
  ).trim();

  const presentSet = new Set<string>();
  const travelerSet = new Set<string>();
  const departedSet = new Set<string>();
  const mentionedOnlySet = new Set<string>();

  const protagonistName = protagonist?.name || playerCharacterProfile?.name || '';
  const speakerClean = (speaker || '').trim();
  const speakerMatched =
    speakerClean && dialogueText.trim() && speakerClean.toLowerCase() !== 'narrator'
      ? resolveCharacterAsset(speakerClean, speakerClean, allCharacters)
      : null;

  if (speakerMatched) {
    presentSet.add(speakerMatched.id);
  }

  let protagonistActiveInBeat = Boolean(
    (protagonist && speakerMatched && speakerMatched.id === protagonist.id) ||
      (protagonistName &&
        speakerClean &&
        normalizeComparisonKey(speakerClean) === normalizeComparisonKey(protagonistName)) ||
      /\b(?:you|your|yourself)\b/i.test(combinedNarration) ||
      /\b(?:you|your|yourself)\b/i.test(dialogueText) ||
      Boolean(playerAction && playerAction.trim())
  );
  if (protagonist && protagonistActiveInBeat) {
    presentSet.add(protagonist.id);
  }

  // Evaluate each known character in library against active clauses vs dialogue/recall-only mentions
  for (const char of allCharacters) {
    if (isPronounOrNarrativeFragment(char.name) && char.id !== protagonist?.id) {
      continue;
    }
    const terms = buildCharacterSearchTerms(char, allCharacters);
    if (terms.length === 0) continue;

    let hasActiveClauseActor = false;
    let hasTravelCue = false;
    let hasDepartureCue = false;

    for (const clause of activeClauses) {
      let matchedTermInClause: string | null = null;
      for (const term of terms) {
        const re = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i');
        if (re.test(clause)) {
          matchedTermInClause = term;
          break;
        }
      }
      if (!matchedTermInClause) continue;

      const esc = escapeRegex(matchedTermInClause);
      // Check if mention is ONLY a possessive like "Harry's book" without Harry acting
      const strippedPossessive = clause.replace(
        new RegExp(`\\b${esc}['’]s\\b`, 'gi'),
        ' '
      );
      const stillMentionedNonPossessive = new RegExp(`\\b${esc}\\b`, 'i').test(
        strippedPossessive
      );
      if (!stillMentionedNonPossessive) {
        continue;
      }

      // Check clause window after/around character's name for departure vs travel vs physical action
      const afterNameMatch = strippedPossessive.match(
        new RegExp(`\\b${esc}\\b([^.!?;]{0,120})`, 'i')
      );
      const windowAfter = afterNameMatch ? afterNameMatch[1] : strippedPossessive;

      // Ignore conversation-topic mentions like "spoke about Ron" / "asked after Harry"
      const isTopicMentionOnly = new RegExp(
        `\\b(?:about|mention(?:ed|s|ing)?|remember(?:ed|s|ing)?|miss(?:ed|es|ing)?|ask(?:ed|s|ing)?\\s+(?:for|about)|wait(?:ing|ed)?\\s+for)\\s+(?:[a-z]+\\s+){0,2}${esc}\\b`,
        'i'
      ).test(strippedPossessive);

      if (DEPARTURE_VERB_RE.test(windowAfter)) {
        hasDepartureCue = true;
      } else if (TRAVELER_VERB_RE.test(windowAfter) || TRAVELER_VERB_RE.test(strippedPossessive)) {
        hasTravelCue = true;
        hasActiveClauseActor = true;
      } else if (
        !isTopicMentionOnly &&
        (PHYSICAL_ACTION_VERB_RE.test(windowAfter) ||
          PHYSICAL_ACTION_VERB_RE.test(strippedPossessive) ||
          new RegExp(`\\b(?:beside|with|near|next\\s+to)\\s+${esc}\\b`, 'i').test(
            strippedPossessive
          ))
      ) {
        hasActiveClauseActor = true;
      }
    }

    if (hasDepartureCue && !hasTravelCue) {
      departedSet.add(char.id);
      presentSet.delete(char.id);
      continue;
    }

    if (hasTravelCue) {
      travelerSet.add(char.id);
      presentSet.add(char.id);
    } else if (hasActiveClauseActor) {
      presentSet.add(char.id);
    } else {
      // Check if only mentioned in dialogue/recall/possessive
      const mentionedInQuotesOrRecall = terms.some((term) => {
        const re = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i');
        return re.test(quotedOnlyText) || re.test(narrationText);
      });
      if (mentionedInQuotesOrRecall && !presentSet.has(char.id)) {
        mentionedOnlySet.add(char.id);
      }
    }
  }

  // Also detect clearly acting unregistered proper-named characters (e.g. "Ron sits on the grass skipping stones")
  // when Ron isn't in `allCharacters` yet
  const unregisteredActors: Array<{
    characterId: string;
    characterName: string;
    actionCue: string;
  }> = [];
  const seenUnregIds = new Set<string>();
  const actorVerbPattern =
    /(?:^|[.!?;]\s+|\b(?:while|and|meanwhile|nearby)\s+)([A-Z][a-zA-Z'’-]{2,20}(?:\s+[A-Z][a-zA-Z'’-]{2,20})?)\s+(sits?|sat|stands?|stood|walks?|walked|leads?|led|opens?|opened|skips?|skipped|reads?|read|watches?|watched|looks?|looked|turns?|turned|steps?|stepped|enters?|entered|waves?|waved|smiles?|smiled|grins?|grinned|laughs?|laughed|frowns?|frowned|nods?|nodded|speaks?|spoke|whispers?|whispered|leans?|leaned|waits?|waited)\b/g;

  for (const clause of activeClauses) {
    let m: RegExpExecArray | null;
    actorVerbPattern.lastIndex = 0;
    while ((m = actorVerbPattern.exec(clause)) !== null) {
      const candidateName = (m[1] || '').trim();
      const verb = (m[2] || '').trim();
      if (!candidateName) continue;
      const words = candidateName.split(/\s+/);
      if (words.some((w) => NON_ACTOR_CAPITALIZED_WORDS.has(w.toLowerCase()))) continue;
      if (
        isPronounOrNarrativeFragment(candidateName) ||
        isNonSpriteSpeaker(candidateName, protagonistName)
      ) {
        continue;
      }
      const existingMatch = resolveCharacterAsset(candidateName, candidateName, allCharacters);
      if (existingMatch) {
        presentSet.add(existingMatch.id);
        continue;
      }
      const slug = normalizeAssetSlug(candidateName);
      if (!slug || seenUnregIds.has(slug)) continue;
      seenUnregIds.add(slug);
      unregisteredActors.push({
        characterId: slug,
        characterName: candidateName,
        actionCue: `${candidateName} ${verb}`,
      });
    }
  }

  if (speakerMatched && protagonist && speakerMatched.id === protagonist.id) {
    protagonistActiveInBeat = true;
  }

  return {
    presentCharacterIds: Array.from(presentSet),
    accompanyingTravelerIds: Array.from(travelerSet),
    departedCharacterIds: Array.from(departedSet),
    mentionedOnlyCharacterIds: Array.from(mentionedOnlySet),
    unregisteredActors,
    protagonistActiveInBeat,
  };
}

function getCharacterIdKey(
  idOrName: string | undefined,
  nameFallback: string | undefined,
  allCharacters: CharacterAsset[]
): string {
  const matched = resolveCharacterAsset(idOrName, nameFallback, allCharacters);
  if (matched) return matched.id;
  return normalizeAssetSlug(idOrName || nameFallback || '');
}

function buildBeatCharacterState(params: {
  characterId: string;
  characterName?: string;
  requestedExpression?: string;
  requestedEmotion?: string;
  outfitId?: string;
  position?: CharacterPosition;
  customX?: number;
  customY?: number;
  scale?: number;
  yOffset?: number;
  flipped?: boolean;
  isSpeaking?: boolean;
  presenceSource: BeatCharacterPresenceSource;
  actionCue?: string;
  narrationText: string;
  dialogueText: string;
  playerAction?: string;
  previousExpression?: string | null;
  allCharacters: CharacterAsset[];
  protagonist?: CharacterAsset | null;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  evaluateOutfitForChar?: (char: CharacterAsset, slotOutfitHint?: string) => string | undefined;
}): BeatSceneCharacterState {
  const {
    characterId,
    characterName,
    requestedExpression,
    requestedEmotion,
    outfitId,
    position,
    customX,
    customY,
    scale,
    yOffset,
    flipped,
    isSpeaking = false,
    presenceSource,
    actionCue,
    narrationText,
    dialogueText,
    playerAction,
    previousExpression,
    allCharacters,
    protagonist,
    activeBook,
    allBooks,
    evaluateOutfitForChar,
  } = params;

  const matched = resolveCharacterAsset(characterId, characterName, allCharacters);
  const isProtagonist = Boolean(protagonist && matched && matched.id === protagonist.id);
  const resolvedOutfitId =
    matched && evaluateOutfitForChar
      ? evaluateOutfitForChar(matched, outfitId)
      : outfitId;

  const resolvedExpression = matched
    ? selectCharacterExpressionForBeat({
        character: matched,
        isProtagonist,
        isSpeaking,
        requestedExpression: requestedExpression || matched.defaultExpression || 'neutral',
        requestedEmotion,
        dialogueText: isSpeaking ? dialogueText : '',
        narrationText,
        playerAction: isProtagonist ? playerAction : undefined,
        allCharacters,
        previousExpression: previousExpression || undefined,
        outfitId: resolvedOutfitId,
        activeBook,
        allBooks,
        preferPersistenceOnNeutralBeat: Boolean(!requestedExpression && previousExpression),
      }).selectedExpression
    : requestedExpression || 'neutral';

  return {
    characterId: matched?.id || normalizeAssetSlug(characterId) || characterId,
    characterName: matched?.name || characterName || prettifyAssetName(characterId),
    expression: resolvedExpression,
    ...(requestedEmotion ? { emotion: requestedEmotion } : {}),
    ...(resolvedOutfitId ? { outfitId: resolvedOutfitId } : {}),
    position: position || matched?.defaultPosition || DEFAULT_CHARACTER_POSITION,
    ...(typeof customX === 'number' ? { customX } : {}),
    ...(typeof customY === 'number' ? { customY } : {}),
    ...(typeof scale === 'number' ? { scale } : {}),
    ...(typeof yOffset === 'number' ? { yOffset } : {}),
    ...(typeof flipped === 'boolean' ? { flipped } : {}),
    isSpeaking,
    presenceSource,
    ...(actionCue ? { actionCue } : {}),
  };
}

export interface ReconcileTurnBeatSceneStatesParams {
  segments?: StoryBeatSegment[];
  rawTurnCharacters?: any[];
  sanitizedTurnCharacters: SceneCharacterPlacement[];
  topLevelDialogue: string;
  topLevelNarration?: string;
  topLevelSpeaker: string;
  didTurnTransition: boolean;
  turnBackgroundId: string;
  turnLocationName?: string;
  turnLocationDescription?: string;
  turnSceneId?: string;
  turnTransitionReason?: SceneTransitionReason;
  previousTurn?: StoryTurn | null;
  currentScene?: SceneConfig | null;
  allCharacters: CharacterAsset[];
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  playerCharacterProfile?: PlayerCharacterProfile | null;
  protagonist?: CharacterAsset | null;
  playerAction?: string;
  evaluateOutfitForChar?: (char: CharacterAsset, slotOutfitHint?: string) => string | undefined;
}

export interface ReconcileTurnBeatSceneStatesResult {
  segments?: StoryBeatSegment[];
  turnBeatSceneState: BeatSceneState;
  reconciledTurnCharacters: SceneCharacterPlacement[];
}

/**
 * Reconciles per-beat location + physical character occupancy + expressions chronologically
 * across all StoryBeatSegments (or single turn beat), ensuring:
 * - Physical transitions drop stationary characters left behind at old locations
 * - Accompanying travelers and newly introduced silent actors (e.g. Ron & Harry at the lake)
 *   enter at the exact beat they appear
 * - Characters explicitly leaving in a beat exit at that beat
 * - Characters staying in the same location persist across consecutive beats even when silent
 * - Dialogue/memory-only mentions never ghost onto the visual stage
 */
export function reconcileTurnBeatSceneStates(
  params: ReconcileTurnBeatSceneStatesParams
): ReconcileTurnBeatSceneStatesResult {
  const {
    segments,
    rawTurnCharacters = [],
    sanitizedTurnCharacters,
    topLevelDialogue,
    topLevelNarration = '',
    topLevelSpeaker,
    didTurnTransition,
    turnBackgroundId,
    turnLocationName,
    turnLocationDescription,
    turnSceneId,
    turnTransitionReason,
    previousTurn,
    currentScene,
    allCharacters,
    activeBook,
    allBooks,
    playerCharacterProfile,
    protagonist,
    playerAction = '',
    evaluateOutfitForChar,
  } = params;

  const protagonistName = protagonist?.name || playerCharacterProfile?.name || '';
  const hasMultiSegments = Array.isArray(segments) && segments.length > 0;
  const beats: StoryBeatSegment[] = hasMultiSegments
    ? segments!
    : [
        {
          id: 'seg_0',
          speaker: topLevelSpeaker,
          text: topLevelDialogue,
          narration: topLevelNarration,
          sceneId: turnSceneId,
          backgroundId: turnBackgroundId,
          locationName: turnLocationName,
          locationDescription: turnLocationDescription,
          sceneUpdate: {
            transition: didTurnTransition,
            location: turnLocationName || prettifyAssetName(turnBackgroundId),
            locationId: turnBackgroundId,
            reason: turnTransitionReason,
          },
          characters: sanitizedTurnCharacters.map((c) => ({
            ...c,
            presenceSource: 'ai_beat' as const,
          })),
        },
      ];

  // Seed initial prior beat state from previousTurn or currentScene
  const initialPrevBgId = (
    previousTurn?.beatSceneState?.locationId ||
    previousTurn?.backgroundId ||
    currentScene?.backgroundId ||
    ''
  ).trim();
  const initialPrevLocName = (
    previousTurn?.beatSceneState?.locationName ||
    previousTurn?.locationName ||
    currentScene?.name ||
    ''
  ).trim();

  const seedPriorRoster: BeatSceneCharacterState[] = (
    previousTurn?.beatSceneState?.presentCharacters ||
    previousTurn?.characters ||
    currentScene?.characters ||
    []
  )
    .filter((c) => {
      const m = resolveCharacterAsset(c.characterId, c.characterName, allCharacters);
      if (protagonist && m && m.id === protagonist.id) return true;
      return !isNonSpriteSpeaker(c.characterId || c.characterName, protagonistName);
    })
    .map((c) => ({
      characterId: getCharacterIdKey(c.characterId, c.characterName, allCharacters),
      characterName: c.characterName,
      expression: c.expression || 'neutral',
      outfitId: c.outfitId,
      position: c.position || DEFAULT_CHARACTER_POSITION,
      customX: c.customX,
      customY: c.customY,
      scale: c.scale,
      yOffset: c.yOffset,
      flipped: c.flipped,
      isSpeaking: false,
      presenceSource: 'carried_same_location' as const,
    }));

  // Index turn-level AI characters as supplementary hints
  const turnLevelCharHintByKey = new Map<string, SceneCharacterPlacement>();
  for (const tc of sanitizedTurnCharacters) {
    const key = getCharacterIdKey(tc.characterId, tc.characterName, allCharacters);
    if (key && !turnLevelCharHintByKey.has(key)) {
      turnLevelCharHintByKey.set(key, tc);
    }
  }
  for (const rc of rawTurnCharacters) {
    if (!rc || typeof rc !== 'object') continue;
    const key = getCharacterIdKey(rc.characterId, rc.characterName, allCharacters);
    if (key && !turnLevelCharHintByKey.has(key)) {
      const matched = resolveCharacterAsset(rc.characterId, rc.characterName, allCharacters);
      if (
        !matched &&
        isNonSpriteSpeaker(rc.characterId || rc.characterName, protagonistName)
      ) {
        continue;
      }
      turnLevelCharHintByKey.set(key, {
        characterId: matched?.id || key,
        characterName: matched?.name || rc.characterName || prettifyAssetName(key),
        expression: rc.expression || matched?.defaultExpression || 'neutral',
        outfitId: rc.outfitId,
        position: ['left', 'center', 'right'].includes(rc.position)
          ? rc.position
          : matched?.defaultPosition || DEFAULT_CHARACTER_POSITION,
        isSpeaking: Boolean(rc.isSpeaking),
      });
    }
  }

  const rawTurnCharKeys = new Set<string>();
  for (const rc of rawTurnCharacters) {
    if (!rc || typeof rc !== 'object') continue;
    const key = getCharacterIdKey(rc.characterId, rc.characterName, allCharacters);
    if (key) {
      rawTurnCharKeys.add(key);
    }
  }

  const precomputedBeats = beats.map((seg, idx) => {
    const beatNarration = [idx === 0 ? topLevelNarration : '', seg.narration]
      .filter(Boolean)
      .join(' ')
      .trim();
    const beatDialogue = (seg.text || (idx === 0 ? topLevelDialogue : '') || '').trim();
    const beatSpeaker = (seg.speaker || (idx === 0 ? topLevelSpeaker : '') || '').trim();

    const extracted = extractBeatOccupantsFromProse({
      narrationText: beatNarration,
      dialogueText: beatDialogue,
      speaker: beatSpeaker,
      playerAction: idx === 0 ? playerAction : '',
      allCharacters,
      protagonist,
      playerCharacterProfile,
    });

    const explicitSegChars = Array.isArray(seg.characters) ? seg.characters : [];
    const explicitSegLeaveIds = new Set(
      (seg.leavingCharacterIds || []).map((id) => getCharacterIdKey(id, id, allCharacters))
    );
    const explicitSegEnterIds = new Set(
      (seg.enteringCharacterIds || []).map((id) => getCharacterIdKey(id, id, allCharacters))
    );

    const speakerMatched =
      beatSpeaker && beatDialogue && beatSpeaker.toLowerCase() !== 'narrator'
        ? resolveCharacterAsset(seg.characterId || beatSpeaker, beatSpeaker, allCharacters)
        : null;
    const speakerKey =
      beatSpeaker && beatDialogue && beatSpeaker.toLowerCase() !== 'narrator'
        ? speakerMatched?.id ||
          getCharacterIdKey(seg.characterId || beatSpeaker, beatSpeaker, allCharacters)
        : '';

    const departedKeys = new Set<string>([
      ...extracted.departedCharacterIds,
      ...explicitSegLeaveIds,
    ]);

    const explicitlyActiveKeys = new Set<string>();
    for (const id of extracted.presentCharacterIds) {
      if (!departedKeys.has(id)) explicitlyActiveKeys.add(id);
    }
    for (const unreg of extracted.unregisteredActors) {
      if (!departedKeys.has(unreg.characterId)) explicitlyActiveKeys.add(unreg.characterId);
    }
    for (const id of explicitSegEnterIds) {
      if (!departedKeys.has(id)) explicitlyActiveKeys.add(id);
    }
    for (const sc of explicitSegChars) {
      const k = getCharacterIdKey(sc.characterId, sc.characterName, allCharacters);
      if (k && !departedKeys.has(k)) explicitlyActiveKeys.add(k);
    }
    if (speakerKey && !departedKeys.has(speakerKey)) {
      if (speakerMatched || !isNonSpriteSpeaker(beatSpeaker, protagonistName)) {
        explicitlyActiveKeys.add(speakerKey);
      }
    }

    return {
      beatNarration,
      beatDialogue,
      beatSpeaker,
      extracted,
      explicitSegChars,
      explicitSegLeaveIds,
      explicitSegEnterIds,
      speakerMatched,
      speakerKey,
      departedKeys,
      explicitlyActiveKeys,
    };
  });

  const firstActiveBeatIndexByKey = new Map<string, number>();
  precomputedBeats.forEach((pb, idx) => {
    for (const key of pb.explicitlyActiveKeys) {
      if (!firstActiveBeatIndexByKey.has(key)) {
        firstActiveBeatIndexByKey.set(key, idx);
      }
    }
  });

  let cursorBgId = initialPrevBgId;
  let cursorLocName = initialPrevLocName;
  let cursorRoster: BeatSceneCharacterState[] = seedPriorRoster;
  const cumulativeDepartedKeys = new Set<string>();

  const updatedSegments: StoryBeatSegment[] = beats.map((seg, idx) => {
    const beatBgId = (seg.backgroundId || turnBackgroundId || cursorBgId || '').trim();
    const beatLocName = (
      seg.locationName ||
      seg.sceneUpdate?.location ||
      turnLocationName ||
      prettifyAssetName(beatBgId)
    ).trim();

    const hadValidCursorLoc = Boolean(cursorBgId && !isGenericLocationPlaceholder(cursorBgId));
    const beatDidTransition = Boolean(
      seg.sceneUpdate?.transition ||
        (hadValidCursorLoc &&
          beatBgId &&
          !isGenericLocationPlaceholder(beatBgId) &&
          !areLocationsEquivalent(cursorBgId, beatBgId))
    );

    const {
      beatNarration,
      beatDialogue,
      beatSpeaker,
      extracted,
      explicitSegChars,
      explicitSegEnterIds,
      speakerMatched,
      speakerKey,
      departedKeys,
      explicitlyActiveKeys,
    } = precomputedBeats[idx];

    for (const activeKey of explicitlyActiveKeys) {
      cumulativeDepartedKeys.delete(activeKey);
    }

    const nextMap = new Map<string, BeatSceneCharacterState>();

    // Helper to add or merge into nextMap cleanly
    const upsertBeatChar = (
      key: string,
      opts: {
        charName?: string;
        requestedExpression?: string;
        requestedEmotion?: string;
        outfitId?: string;
        position?: CharacterPosition;
        customX?: number;
        customY?: number;
        scale?: number;
        yOffset?: number;
        flipped?: boolean;
        isSpeaking?: boolean;
        presenceSource: BeatCharacterPresenceSource;
        actionCue?: string;
        previousExpression?: string | null;
      }
    ) => {
      if (!key || departedKeys.has(key)) return;
      const hint = turnLevelCharHintByKey.get(key);
      const prevEntry = cursorRoster.find((p) => p.characterId === key);
      const existing = nextMap.get(key);
      const isSpk = Boolean(opts.isSpeaking || existing?.isSpeaking);

      if (
        existing &&
        !opts.requestedExpression &&
        !opts.requestedEmotion &&
        opts.presenceSource === 'narrative_action'
      ) {
        nextMap.set(key, {
          ...existing,
          isSpeaking: isSpk,
          ...(opts.actionCue && !existing.actionCue ? { actionCue: opts.actionCue } : {}),
        });
        return;
      }

      const effectiveRequestedExpr =
        opts.requestedExpression ||
        (existing?.expression && existing.expression !== 'neutral'
          ? existing.expression
          : undefined);

      const built = buildBeatCharacterState({
        characterId: key,
        characterName: opts.charName || existing?.characterName || hint?.characterName || prevEntry?.characterName,
        requestedExpression: effectiveRequestedExpr,
        requestedEmotion: opts.requestedEmotion,
        outfitId: opts.outfitId ?? existing?.outfitId ?? hint?.outfitId ?? prevEntry?.outfitId,
        position: opts.position || existing?.position || hint?.position || prevEntry?.position,
        customX: opts.customX ?? existing?.customX ?? hint?.customX ?? prevEntry?.customX,
        customY: opts.customY ?? existing?.customY ?? hint?.customY ?? prevEntry?.customY,
        scale: opts.scale ?? existing?.scale ?? hint?.scale ?? prevEntry?.scale,
        yOffset: opts.yOffset ?? existing?.yOffset ?? hint?.yOffset ?? prevEntry?.yOffset,
        flipped: opts.flipped ?? existing?.flipped ?? hint?.flipped ?? prevEntry?.flipped,
        isSpeaking: isSpk,
        presenceSource: opts.presenceSource,
        actionCue: opts.actionCue || existing?.actionCue,
        narrationText: beatNarration,
        dialogueText: beatDialogue,
        playerAction: idx === 0 ? playerAction : undefined,
        previousExpression: opts.previousExpression ?? prevEntry?.expression ?? null,
        allCharacters,
        protagonist,
        activeBook,
        allBooks,
        evaluateOutfitForChar,
      });

      if (existing) {
        nextMap.set(key, {
          ...existing,
          ...built,
          isSpeaking: Boolean(existing.isSpeaking || built.isSpeaking),
          presenceSource:
            opts.presenceSource === 'dialogue_speaker' ||
            opts.presenceSource === 'narrative_action' ||
            opts.presenceSource === 'ai_beat'
              ? opts.presenceSource
              : existing.presenceSource,
        });
      } else {
        nextMap.set(key, built);
      }
    };

    // 1. Continuity from previous beat:
    //    - Same location -> carry forward non-departed occupants
    //    - Physical transition -> drop stationary occupants; keep ONLY protagonist + accompanying travelers
    for (const prevChar of cursorRoster) {
      if (departedKeys.has(prevChar.characterId)) continue;
      const isProt = Boolean(protagonist && prevChar.characterId === protagonist.id);
      const isTraveler = extracted.accompanyingTravelerIds.includes(prevChar.characterId);
      const isExplicitSegEnter = explicitSegEnterIds.has(prevChar.characterId);

      if (!beatDidTransition || isProt || isTraveler || isExplicitSegEnter) {
        upsertBeatChar(prevChar.characterId, {
          charName: prevChar.characterName,
          outfitId: prevChar.outfitId,
          position: prevChar.position,
          customX: prevChar.customX,
          customY: prevChar.customY,
          scale: prevChar.scale,
          yOffset: prevChar.yOffset,
          flipped: prevChar.flipped,
          isSpeaking: speakerKey === prevChar.characterId,
          presenceSource: beatDidTransition ? 'accompanying_traveler' : 'carried_same_location',
          previousExpression: prevChar.expression,
        });
      }
    }

    // 2. Per-segment AI-explicit characters (when AI emitted per-segment casts)
    for (const sc of explicitSegChars) {
      const matched = resolveCharacterAsset(sc.characterId, sc.characterName, allCharacters);
      if (
        !matched &&
        isNonSpriteSpeaker(sc.characterId || sc.characterName, protagonistName)
      ) {
        continue;
      }
      const key = matched?.id || getCharacterIdKey(sc.characterId, sc.characterName, allCharacters);
      if (!key || departedKeys.has(key)) continue;
      // Do not allow an AI carryover of an unrelated mentioned-only character during transition
      if (
        beatDidTransition &&
        extracted.mentionedOnlyCharacterIds.includes(key) &&
        !extracted.presentCharacterIds.includes(key) &&
        speakerKey !== key
      ) {
        continue;
      }
      upsertBeatChar(key, {
        charName: sc.characterName || matched?.name,
        requestedExpression: sc.expression,
        requestedEmotion: sc.emotion,
        outfitId: sc.outfitId,
        position: sc.position,
        customX: sc.customX,
        customY: sc.customY,
        scale: sc.scale,
        yOffset: sc.yOffset,
        flipped: sc.flipped,
        isSpeaking: Boolean(sc.isSpeaking || speakerKey === key),
        presenceSource: 'ai_beat',
      });
    }

    // 3. Turn-level AI-proposed characters (applied on beats whose location matches the turn's
    //    destination or when there is no intra-turn transition splitting pre-arrival vs post-arrival)
    const beatAtTurnDestination =
      !beatBgId ||
      !turnBackgroundId ||
      areLocationsEquivalent(beatBgId, turnBackgroundId);
    if (beatAtTurnDestination && explicitSegChars.length === 0) {
      for (const tc of sanitizedTurnCharacters) {
        const key = getCharacterIdKey(tc.characterId, tc.characterName, allCharacters);
        if (!key || departedKeys.has(key)) continue;
        // Do not resurrect a character who explicitly departed in an earlier beat of this same turn
        if (cumulativeDepartedKeys.has(key) && !explicitlyActiveKeys.has(key)) {
          continue;
        }
        const alreadyCarried = cursorRoster.some(
          (p) => p.characterId === key && !beatDidTransition
        );
        // Do not let speakers synthesized purely from OTHER segments leak into earlier beats
        if (
          beats.length > 1 &&
          !rawTurnCharKeys.has(key) &&
          !alreadyCarried &&
          !explicitlyActiveKeys.has(key)
        ) {
          continue;
        }
        // If this character's first appearance in the turn happens in a later beat, wait until then
        const firstActiveIdx = firstActiveBeatIndexByKey.get(key);
        if (
          beats.length > 1 &&
          !alreadyCarried &&
          firstActiveIdx !== undefined &&
          idx < firstActiveIdx
        ) {
          continue;
        }
        // If character is merely mentioned in dialogue/recall without acting, skip unless also active
        if (
          extracted.mentionedOnlyCharacterIds.includes(key) &&
          !extracted.presentCharacterIds.includes(key) &&
          speakerKey !== key &&
          !alreadyCarried
        ) {
          continue;
        }
        upsertBeatChar(key, {
          charName: tc.characterName,
          requestedExpression:
            speakerKey === key ? seg.expression || tc.expression : tc.expression,
          requestedEmotion: speakerKey === key ? seg.emotion : undefined,
          outfitId: tc.outfitId,
          position: tc.position,
          customX: tc.customX,
          customY: tc.customY,
          scale: tc.scale,
          yOffset: tc.yOffset,
          flipped: tc.flipped,
          isSpeaking: Boolean(
            beatDialogue &&
              (speakerKey === key || (!speakerKey && tc.isSpeaking && idx === 0))
          ),
          presenceSource: 'ai_beat',
        });
      }
    }

    // 4. Deterministic prose extraction (catches silent physical actors like Ron skipping stones
    //    and Harry sitting on the bench even if the AI forgot to list them!)
    for (const actorId of extracted.presentCharacterIds) {
      if (departedKeys.has(actorId)) continue;
      const isSpk = speakerKey === actorId;
      upsertBeatChar(actorId, {
        requestedExpression: isSpk ? seg.expression : undefined,
        requestedEmotion: isSpk ? seg.emotion : undefined,
        isSpeaking: isSpk,
        presenceSource: isSpk
          ? 'dialogue_speaker'
          : extracted.accompanyingTravelerIds.includes(actorId)
          ? 'accompanying_traveler'
          : 'narrative_action',
      });
    }

    for (const unreg of extracted.unregisteredActors) {
      if (departedKeys.has(unreg.characterId)) continue;
      upsertBeatChar(unreg.characterId, {
        charName: unreg.characterName,
        isSpeaking: speakerKey === unreg.characterId,
        presenceSource: 'narrative_action',
        actionCue: unreg.actionCue,
      });
    }

    // 5. Ensure active dialogue speaker is always staged in this beat
    if (speakerKey && !departedKeys.has(speakerKey)) {
      if (
        speakerMatched ||
        !isNonSpriteSpeaker(beatSpeaker, protagonistName)
      ) {
        upsertBeatChar(speakerKey, {
          charName: speakerMatched?.name || beatSpeaker,
          requestedExpression: seg.expression,
          requestedEmotion: seg.emotion,
          isSpeaking: true,
          presenceSource: 'dialogue_speaker',
        });
      }
    }

    // 6. Ensure protagonist expression from beat metadata is respected if protagonist is present
    if (protagonist && nextMap.has(protagonist.id)) {
      const protEntry = nextMap.get(protagonist.id)!;
      const requestedProtExpr =
        (speakerKey === protagonist.id ? seg.expression : undefined) ||
        seg.protagonistExpression;
      const requestedProtEmotion =
        (speakerKey === protagonist.id ? seg.emotion : undefined) ||
        seg.protagonistEmotion;
      if (requestedProtExpr || requestedProtEmotion) {
        const updatedProt = buildBeatCharacterState({
          ...protEntry,
          requestedExpression: requestedProtExpr || protEntry.expression,
          requestedEmotion: requestedProtEmotion,
          isSpeaking: speakerKey === protagonist.id,
          presenceSource: protEntry.presenceSource || 'ai_beat',
          narrationText: beatNarration,
          dialogueText: beatDialogue,
          playerAction: idx === 0 ? playerAction : undefined,
          allCharacters,
          protagonist,
          activeBook,
          allBooks,
          evaluateOutfitForChar,
        });
        nextMap.set(protagonist.id, updatedProt);
      }
    }

    const presentCharacters = Array.from(nextMap.values());
    const prevIds = new Set(cursorRoster.map((c) => c.characterId));
    const nextIds = new Set(presentCharacters.map((c) => c.characterId));

    const enteringCharacterIds = Array.from(
      new Set([
        ...Array.from(explicitSegEnterIds),
        ...presentCharacters
          .filter((c) => !prevIds.has(c.characterId) || beatDidTransition)
          .map((c) => c.characterId),
      ])
    );

    const leavingCharacterIds = Array.from(
      new Set([
        ...Array.from(departedKeys),
        ...cursorRoster
          .filter((c) => !nextIds.has(c.characterId))
          .map((c) => c.characterId),
      ])
    );

    const beatSceneState: BeatSceneState = {
      beatId: seg.id || `seg_${idx}`,
      segmentIndex: idx,
      locationId: beatBgId || 'unknown_location',
      ...(beatLocName ? { locationName: beatLocName } : {}),
      ...(seg.locationDescription || turnLocationDescription
        ? { locationDescription: seg.locationDescription || turnLocationDescription }
        : {}),
      ...(seg.sceneId || turnSceneId ? { sceneId: seg.sceneId || turnSceneId } : {}),
      didTransition: beatDidTransition,
      ...(seg.sceneUpdate?.reason || turnTransitionReason
        ? { transitionReason: seg.sceneUpdate?.reason || turnTransitionReason }
        : {}),
      ...(beatDidTransition && cursorBgId ? { previousLocationId: cursorBgId } : {}),
      ...(beatDidTransition && cursorLocName ? { previousLocationName: cursorLocName } : {}),
      presentCharacters,
      enteringCharacterIds,
      leavingCharacterIds,
      mentionedOnlyCharacterIds: extracted.mentionedOnlyCharacterIds.filter(
        (id) => !nextIds.has(id)
      ),
      activeInteractionId: seg.activeInteraction?.interactionId ?? null,
    };

    // Advance chronological cursor for the next segment beat
    for (const departedKey of departedKeys) {
      cumulativeDepartedKeys.add(departedKey);
    }
    if (beatBgId) cursorBgId = beatBgId;
    if (beatLocName) cursorLocName = beatLocName;
    cursorRoster = presentCharacters;

    return {
      ...seg,
      characters: presentCharacters,
      ...(enteringCharacterIds.length > 0 ? { enteringCharacterIds } : {}),
      ...(leavingCharacterIds.length > 0 ? { leavingCharacterIds } : {}),
      beatSceneState,
    };
  });

  // Final beat defines the turn's ending continuation state (so next turn starts seamlessly from here)
  const finalBeat = updatedSegments[updatedSegments.length - 1];
  const firstBeat = updatedSegments[0];
  const turnBeatSceneState = finalBeat.beatSceneState!;

  // Turn.characters represents the authoritative cast at the end of the turn (or current beat when single-beat)
  const reconciledTurnCharacters: SceneCharacterPlacement[] = (
    turnBeatSceneState.presentCharacters || []
  ).map((c) => ({
    characterId: c.characterId,
    ...(c.characterName ? { characterName: c.characterName } : {}),
    expression: c.expression,
    ...(c.outfitId ? { outfitId: c.outfitId } : {}),
    position: c.position,
    ...(typeof c.customX === 'number' ? { customX: c.customX } : {}),
    ...(typeof c.customY === 'number' ? { customY: c.customY } : {}),
    ...(typeof c.scale === 'number' ? { scale: c.scale } : {}),
    ...(typeof c.yOffset === 'number' ? { yOffset: c.yOffset } : {}),
    ...(typeof c.flipped === 'boolean' ? { flipped: c.flipped } : {}),
    isSpeaking: Boolean(firstBeat === finalBeat ? c.isSpeaking : false),
  }));

  return {
    ...(hasMultiSegments ? { segments: updatedSegments } : {}),
    turnBeatSceneState,
    reconciledTurnCharacters,
  };
}

export interface StageRenderSnapshot {
  backgroundId: string | null;
  backgroundStatus: 'image' | 'full_scene_interaction' | 'fallback_placeholder' | 'loading';
  renderedCharacters: Array<{
    characterId: string;
    characterName: string;
    expression: string;
    x: number;
    y: number;
    isSpeaking: boolean;
    spriteStatus: 'resolved' | 'silhouette' | 'interaction_replaced';
    outfitId?: string;
    outfitSource?: string;
    season?: string | null;
    locationEnvironment?: 'indoor' | 'outdoor';
    winterOuterwear?: {
      active: boolean;
      jacket: boolean;
      scarf: boolean;
    };
  }>;
  failedAssets: string[];
}

export function buildSceneSyncDiagnostics(params: {
  beatId: string;
  segmentIndex: number;
  totalSegments: number;
  expectedBackgroundId: string;
  expectedBackgroundName: string;
  currentBackground: BackgroundAsset | null | undefined;
  beatSceneState?: BeatSceneState | null;
  stageDiagnostics: {
    renderedSlots: Array<{
      characterId: string;
      characterName: string;
      slot: 'LEFT' | 'RIGHT';
      x: number;
      expression: string;
      isProtagonist: boolean;
      isSpeaking: boolean;
    }>;
  };
  stagedCharacters: SceneCharacterPlacement[];
  renderSnapshot?: StageRenderSnapshot | null;
  activeInteraction?: {
    interactionId: string;
    interactionType: InteractionAssetType;
  } | null;
  allCharacters: CharacterAsset[];
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  locationDecision?: LocationTransitionDecisionRecord | null;
}): SceneSyncDiagnostics {
  const {
    beatId,
    segmentIndex,
    totalSegments,
    expectedBackgroundId,
    expectedBackgroundName,
    currentBackground,
    beatSceneState,
    stageDiagnostics,
    stagedCharacters,
    renderSnapshot,
    activeInteraction,
    allCharacters,
    authoritativeLocation,
    locationDecision,
  } = params;

  const expectedChars = (
    beatSceneState?.presentCharacters ||
    stagedCharacters.map((c) => ({
      characterId: c.characterId,
      characterName: c.characterName,
      expression: c.expression,
      position: c.position,
      isSpeaking: Boolean(c.isSpeaking),
    }))
  ).map((c) => {
    const matched = resolveCharacterAsset(c.characterId, c.characterName, allCharacters);
    const slot = stageDiagnostics.renderedSlots.find(
      (rs) =>
        normalizeAssetSlug(rs.characterId) ===
        normalizeAssetSlug(matched?.id || c.characterId)
    );
    return {
      characterId: matched?.id || c.characterId,
      characterName: matched?.name || c.characterName || c.characterId,
      expression: slot?.expression || c.expression || 'neutral',
      position: c.position,
      ...(typeof slot?.x === 'number' ? { x: slot.x } : {}),
      isSpeaking: Boolean(slot?.isSpeaking ?? c.isSpeaking),
    };
  });

  const renderedChars: SceneSyncDiagnostics['renderedCharacters'] =
    renderSnapshot?.renderedCharacters && renderSnapshot.renderedCharacters.length > 0
      ? renderSnapshot.renderedCharacters
      : stagedCharacters.map((c) => ({
          characterId: c.characterId,
          characterName: c.characterName || c.characterId,
          expression: c.expression,
          x: typeof c.x === 'number' ? c.x : 50,
          y: typeof c.y === 'number' ? c.y : 56,
          isSpeaking: Boolean(c.isSpeaking),
          spriteStatus: resolveCharacterAsset(c.characterId, c.characterName, allCharacters)
            ? 'resolved'
            : 'silhouette',
        }));

  const renderedBgId =
    renderSnapshot?.backgroundId ?? (currentBackground?.id || expectedBackgroundId || null);
  const renderedBgStatus: SceneSyncDiagnostics['renderedBackgroundStatus'] =
    renderSnapshot?.backgroundStatus ||
    (activeInteraction?.interactionType === 'full_scene'
      ? 'full_scene_interaction'
      : currentBackground
      ? 'image'
      : 'fallback_placeholder');

  const backgroundMatch = Boolean(
    activeInteraction?.interactionType === 'full_scene' ||
      (expectedBackgroundId &&
        renderedBgId &&
        areLocationsEquivalent(expectedBackgroundId, renderedBgId))
  );

  // Visual presentation is strictly <= 2 characters (protagonist + current active speaking character);
  // compare actual rendered sprites against the directed visual presentation cast (`stagedCharacters`).
  const expectedVisualIds = new Set(stagedCharacters.map((c) => normalizeAssetSlug(c.characterId)));
  const renderedIds = new Set(renderedChars.map((c) => normalizeAssetSlug(c.characterId)));
  const missingRendered = Array.from(expectedVisualIds).filter(
    (id) => !renderedIds.has(id) && activeInteraction?.interactionType !== 'full_scene'
  );

  const skippedOrFailedUpdates: string[] = [];
  if (!currentBackground && activeInteraction?.interactionType !== 'full_scene') {
    skippedOrFailedUpdates.push(
      `Background asset not initialized for "${expectedBackgroundName || expectedBackgroundId}" (showing fallback scene card).`
    );
  }
  if (!backgroundMatch) {
    skippedOrFailedUpdates.push(
      `Background mismatch: expected "${expectedBackgroundId}", rendered "${renderedBgId || 'none'}".`
    );
  }
  if (missingRendered.length > 0 && activeInteraction?.interactionType !== 'character_sprite') {
    skippedOrFailedUpdates.push(
      `Expected presentation sprite(s) missing from rendered stage: ${missingRendered.join(', ')}.`
    );
  }
  if (renderSnapshot?.failedAssets?.length) {
    skippedOrFailedUpdates.push(...renderSnapshot.failedAssets);
  }

  const effectiveDecision = locationDecision || authoritativeLocation?.lastDecision || null;
  const authLocId = authoritativeLocation?.locationId || expectedBackgroundId;
  const authLocName =
    authoritativeLocation?.locationName ||
    expectedBackgroundName ||
    prettifyAssetName(expectedBackgroundId);

  return {
    beatId,
    segmentIndex,
    totalSegments,
    locationId: expectedBackgroundId,
    locationName: expectedBackgroundName || prettifyAssetName(expectedBackgroundId),
    authoritativeLocationId: authLocId,
    authoritativeLocationName: authLocName,
    locationSource: authoritativeLocation?.source || effectiveDecision?.locationSource || 'initialization',
    overrideActive: Boolean(authoritativeLocation?.overrideActive ?? effectiveDecision?.overrideActive),
    ...(authoritativeLocation?.lastConfirmedTransition
      ? { lastConfirmedTransition: authoritativeLocation.lastConfirmedTransition }
      : {}),
    ...(effectiveDecision?.aiProposedLocationId
      ? { aiProposedLocationId: effectiveDecision.aiProposedLocationId }
      : {}),
    ...(effectiveDecision?.aiProposedLocationName
      ? { aiProposedLocationName: effectiveDecision.aiProposedLocationName }
      : {}),
    acceptedLocationId: effectiveDecision?.acceptedLocationId || authLocId,
    acceptedLocationName: effectiveDecision?.acceptedLocationName || authLocName,
    ...(effectiveDecision?.decisionReason
      ? { transitionDecisionReason: effectiveDecision.decisionReason }
      : {}),
    journeyPending: Boolean(
      authoritativeLocation?.pendingJourney || effectiveDecision?.journeyPending
    ),
    ...(authoritativeLocation?.pendingJourney?.destinationName ||
    effectiveDecision?.pendingDestinationName
      ? {
          pendingDestinationName:
            authoritativeLocation?.pendingJourney?.destinationName ||
            effectiveDecision?.pendingDestinationName,
        }
      : {}),
    expectedBackgroundId,
    expectedBackgroundName: expectedBackgroundName || prettifyAssetName(expectedBackgroundId),
    expectedBackgroundResolved: Boolean(currentBackground),
    renderedBackgroundId: renderedBgId,
    renderedBackgroundStatus: renderedBgStatus,
    backgroundMatch,
    expectedCharacters: expectedChars,
    renderedCharacters: renderedChars,
    charactersMatch:
      activeInteraction?.interactionType === 'full_scene' ||
      activeInteraction?.interactionType === 'character_sprite' ||
      missingRendered.length === 0,
    enteringCharacterIds: beatSceneState?.enteringCharacterIds || [],
    leavingCharacterIds: beatSceneState?.leavingCharacterIds || [],
    mentionedOnlyCharacterIds: beatSceneState?.mentionedOnlyCharacterIds || [],
    activeInteractionId: activeInteraction?.interactionId ?? null,
    activeInteractionType: activeInteraction?.interactionType ?? null,
    skippedOrFailedUpdates,
  };
}
