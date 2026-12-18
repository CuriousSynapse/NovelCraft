import {
  BookAuthoritativeLocationState,
  BookRecord,
  BookTimeEngineState,
  CharacterAsset,
  CharacterFact,
  CompletedActivityOccurrenceRecord,
  CompletedStoryActivityRecord,
  DialogueSuggestionContextDiagnostic,
  EventLedgerEntry,
  EventTemporalStatus,
  ImportedStoryRecord,
  MemoryConfidenceStatus,
  PlannedEventRecord,
  PlayerCharacterProfile,
  StoryEventMemory,
  StoryMemoryState,
  StoryTimelineSnapshot,
  StoryTurn,
  TemporalConfidence,
  TurnMemoryEventUpdateInput,
} from '../types/vn';
import {
  computeGregorianWeekday,
  formatDiaryMonthDayYear,
  InBookTimeOfDay,
  parseFictionalCalendarDate,
  resolveCurrentInBookTimeline,
} from './diaryTimelineService';
import { extractStructuredAttributesFromText } from './playerCharacterProfileService';
import type { ScheduleResolutionResult } from './scheduleEngineService';
import { deriveWeekdayFromDate, formatDisplayDateFromIso } from './timeEngineService';
import { buildPlannedEventsPromptSection } from './plannedEventsService';
import {
  ConversationHistoryBeatLike,
  detectOffTopicMemoryHijack,
  detectSupersededRelationshipRegression,
} from './conversationContinuityService';
import { detectFabricatedProtagonistHistoryAndAgencyViolation } from './playerFactAuthorityService';

export interface PlayerIdentityContext {
  protagonistName: string;
  house?: string;
  bloodStatus?: string;
  family?: string;
  yearLabel?: string;
  personalitySummary?: string;
  wand?: string;
  backstorySummary?: string;
}

export interface ContinuityValidationIssue {
  code:
    | 'repeated_first_day'
    | 'repeated_first_class'
    | 'stranger_treatment_of_known_npc'
    | 'protagonist_house_outsider_framing'
    | 'reasked_settled_identity'
    | 'epistemic_boundary_breach'
    | 'temporal_misattribution'
    | 'schedule_contradiction'
    | 'off_topic_memory_hijack'
    | 'superseded_relationship_regression'
    | 'unprompted_protagonist_dialogue_agency'
    | 'fabricated_protagonist_personal_history';
  severity: 'error' | 'warning';
  message: string;
  excerpt?: string;
}

export interface ContinuityValidationResult {
  passed: boolean;
  issues: ContinuityValidationIssue[];
  correctionFeedback: string;
}

interface SubjectDescriptor {
  key: string;
  label: string;
  subjectRegex: RegExp;
  professorHints: string[];
}

const KNOWN_SUBJECTS: SubjectDescriptor[] = [
  {
    key: 'class_charms',
    label: 'Charms',
    subjectRegex: /\bcharms(?:\s+(?:class|lesson|period|classroom|lecture|homework|essay))?\b/i,
    professorHints: ['flitwick'],
  },
  {
    key: 'class_potions',
    label: 'Potions',
    subjectRegex: /\bpotions(?:\s+(?:class|lesson|period|classroom|dungeon|lecture|homework|essay))?\b/i,
    professorHints: ['snape', 'slughorn'],
  },
  {
    key: 'class_transfiguration',
    label: 'Transfiguration',
    subjectRegex: /\btransfiguration(?:\s+(?:class|lesson|period|classroom|lecture|homework|essay))?\b/i,
    professorHints: ['mcgonagall'],
  },
  {
    key: 'class_dada',
    label: 'Defense Against the Dark Arts',
    subjectRegex: /\b(?:defense against the dark arts|defence against the dark arts|dada)(?:\s+(?:class|lesson|period|classroom|lecture))?\b/i,
    professorHints: ['lupin', 'moody', 'umbridge', 'quirrell', 'lockhart'],
  },
  {
    key: 'class_herbology',
    label: 'Herbology',
    subjectRegex: /\bherbology(?:\s+(?:class|lesson|period|greenhouse|lecture))?\b/i,
    professorHints: ['sprout'],
  },
  {
    key: 'class_history_of_magic',
    label: 'History of Magic',
    subjectRegex: /\bhistory of magic(?:\s+(?:class|lesson|period|classroom|lecture))?\b/i,
    professorHints: ['binns'],
  },
  {
    key: 'class_astronomy',
    label: 'Astronomy',
    subjectRegex: /\bastronomy(?:\s+(?:class|lesson|period|tower|lecture))?\b/i,
    professorHints: ['sinistra'],
  },
  {
    key: 'class_flying',
    label: 'Flying',
    subjectRegex: /\bflying(?:\s+(?:class|lesson|practice))\b/i,
    professorHints: ['hooch'],
  },
  {
    key: 'class_care_of_magical_creatures',
    label: 'Care of Magical Creatures',
    subjectRegex: /\bcare of magical creatures(?:\s+(?:class|lesson|period))?\b/i,
    professorHints: ['hagrid', 'grubbly-plank'],
  },
  {
    key: 'class_divination',
    label: 'Divination',
    subjectRegex: /\bdivination(?:\s+(?:class|lesson|period|classroom|tower))?\b/i,
    professorHints: ['trelawney', 'firenze'],
  },
  {
    key: 'class_arithmancy',
    label: 'Arithmancy',
    subjectRegex: /\barithmancy(?:\s+(?:class|lesson|period|classroom))?\b/i,
    professorHints: ['vector'],
  },
  {
    key: 'class_ancient_runes',
    label: 'Ancient Runes',
    subjectRegex: /\b(?:study of\s+)?ancient runes(?:\s+(?:class|lesson|period|classroom))?\b/i,
    professorHints: ['babbling'],
  },
  {
    key: 'class_muggle_studies',
    label: 'Muggle Studies',
    subjectRegex: /\bmuggle studies(?:\s+(?:class|lesson|period|classroom))?\b/i,
    professorHints: ['burbage'],
  },
];

// Active classroom/lesson attendance verbs (excludes mere future anticipation like "before Charms later")
const CLASS_ATTENDANCE_VERBS_RE =
  /\b(entered\s+the\s+classroom|took\s+(?:a|her|his|their|your)\s+seat|sat\s+at\s+(?:a|the)\s+desk|class\s+began|lesson\s+began|lesson\s+started|bell\s+rang|dismissed\s+(?:the\s+)?class|practiced|practised|demonstrated|cast(?:ing)?|brew(?:ed|ing)|transfigur(?:ed|ing)|assigned\s+(?:an?\s+essay|homework)|wand\s+movement|swish\s+and\s+flick|cauldron|professor\s+\w+\s+(?:addressed|instructed|explained|graded|watched|nodded|turned\s+to\s+the\s+class|stood\s+at\s+the\s+front)|attended|during\s+(?:the\s+)?(?:class|lesson)|in\s+(?:charms|potions|transfiguration|herbology|astronomy|divination|arithmancy|ancient runes|history of magic|dada|defense against the dark arts|defence against the dark arts)\s+(?:class|lesson)?)\b/i;

const FUTURE_ONLY_CLASS_MENTION_RE =
  /\b(before\s+(?:class|charms|potions|transfiguration|herbology|dada)|later\s+today|tomorrow(?:'s)?\s+(?:class|lesson)|have\s+\w+\s+next|on\s+the\s+schedule|looking\s+forward\s+to)\b/i;

const TIME_OF_DAY_PATTERNS: Array<{ regex: RegExp; period: InBookTimeOfDay }> = [
  { regex: /\b(?:early morning|this morning|morning|dawn|sunrise|breakfast)\b/gi, period: 'morning' },
  { regex: /\b(?:this afternoon|late afternoon|early afternoon|afternoon|midday|noon|lunch(?:time)?)\b/gi, period: 'afternoon' },
  { regex: /\b(?:this evening|late evening|early evening|evening|dusk|sunset|twilight|supper|dinner)\b/gi, period: 'evening' },
  { regex: /\b(?:tonight|late at night|past midnight|midnight|curfew|moonlight|dead of night|night)\b/gi, period: 'night' },
];

export function detectExplicitTimeOfDayInText(text?: string | null): InBookTimeOfDay | undefined {
  if (!text || typeof text !== 'string') return undefined;
  let bestIdx = -1;
  let bestPeriod: InBookTimeOfDay | undefined;
  for (const item of TIME_OF_DAY_PATTERNS) {
    item.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = item.regex.exec(text)) !== null) {
      if (m.index >= bestIdx) {
        bestIdx = m.index;
        bestPeriod = item.period;
      }
    }
  }
  return bestPeriod;
}

export function detectSchoolDayMarkerInText(
  text?: string | null
): { schoolDayNumber?: number; schoolDayLabel?: string; isFirstDay?: boolean } {
  if (!text || typeof text !== 'string') return {};
  const clean = text.trim();
  if (!clean) return {};

  const ordinalDayMatch = clean.match(
    /\bday\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b(?:\s+(?:at\s+hogwarts|of\s+term|of\s+classes))?/i
  );
  if (ordinalDayMatch && ordinalDayMatch[1]) {
    const wordToNum: Record<string, number> = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
    };
    const rawVal = ordinalDayMatch[1].toLowerCase();
    const num = /^\d+$/.test(rawVal) ? parseInt(rawVal, 10) : wordToNum[rawVal];
    if (num && num >= 1) {
      return {
        schoolDayNumber: num,
        schoolDayLabel: `Day ${num} of term`,
        isFirstDay: num === 1,
      };
    }
  }

  if (
    /\b(?:first\s+day\s+(?:at\s+hogwarts|of\s+classes|of\s+term|of\s+school)|first\s+morning\s+(?:at\s+hogwarts|of\s+term))\b/i.test(
      clean
    )
  ) {
    return {
      schoolDayNumber: 1,
      schoolDayLabel: 'Day 1 of term (First Day at Hogwarts)',
      isFirstDay: true,
    };
  }

  if (
    /\b(?:second\s+day\s+(?:at\s+hogwarts|of\s+classes|of\s+term)|next\s+morning|following\s+morning|following\s+day|the\s+next\s+day)\b/i.test(
      clean
    )
  ) {
    return {
      schoolDayLabel: 'Subsequent school day (after earlier day)',
      isFirstDay: false,
    };
  }

  return {};
}

export function extractExplicitDateLabelFromText(
  text?: string | null,
  fallbackYear?: number
): string | undefined {
  if (!text) return undefined;
  const parsed = parseFictionalCalendarDate(text, fallbackYear);
  if (!parsed) return undefined;
  const weekday = computeGregorianWeekday(parsed.year, parsed.month, parsed.day);
  const formatted = formatDiaryMonthDayYear(parsed.year, parsed.month, parsed.day);
  return weekday ? `${formatted} (${weekday})` : formatted;
}

export function extractCanonicalCalendarDateFromText(
  text?: string | null,
  fallbackYear?: number
): string | undefined {
  if (!text) return undefined;
  const parsed = parseFictionalCalendarDate(text, fallbackYear);
  if (!parsed) return undefined;
  return formatDiaryMonthDayYear(parsed.year, parsed.month, parsed.day);
}

export function shiftFormattedDateByDays(
  dateStr: string | undefined | null,
  deltaDays: number,
  fallbackYear?: number
): string | undefined {
  const parsed = parseFictionalCalendarDate(dateStr, fallbackYear);
  if (!parsed) return undefined;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
  return formatDiaryMonthDayYear(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Compares two fictional calendar date strings.
 * Returns -1 if a < b, 0 if equal calendar day, 1 if a > b, or null if either cannot be parsed.
 */
export function compareInBookDates(
  dateA?: string | null,
  dateB?: string | null,
  fallbackYear?: number
): -1 | 0 | 1 | null {
  const pa = parseFictionalCalendarDate(dateA, fallbackYear);
  const pb = parseFictionalCalendarDate(dateB, fallbackYear);
  if (!pa || !pb) return null;
  const ta = Date.UTC(pa.year, pa.month - 1, pa.day);
  const tb = Date.UTC(pb.year, pb.month - 1, pb.day);
  if (ta < tb) return -1;
  if (ta > tb) return 1;
  return 0;
}

/**
 * Resolves the fictional in-book date/time for a HISTORICAL turn during backfill or migration.
 * CRITICAL: Never blindly stamps today's `book.storyTimeline.currentStoryDate` onto an older
 * turn whose date cannot be verified from explicit text or preceding historical day sequence.
 */
export function resolveHistoricalTurnDateContext(params: {
  turnText: string;
  playerAction?: string;
  previousTurnDate?: string;
  previousTurnTime?: InBookTimeOfDay;
  fallbackYear?: number;
  currentStoryDate?: string;
  isLatestTurn?: boolean;
}): {
  inBookDate?: string;
  inBookTimeOfDay?: InBookTimeOfDay;
  temporalConfidence: TemporalConfidence;
  nextRunningDate?: string;
  nextRunningTime?: InBookTimeOfDay;
} {
  const combined = [params.playerAction, params.turnText].filter(Boolean).join('\n').trim();
  const explicitDate = extractCanonicalCalendarDateFromText(combined, params.fallbackYear);
  const explicitTime = detectExplicitTimeOfDayInText(combined);

  if (explicitDate) {
    return {
      inBookDate: explicitDate,
      ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
      temporalConfidence: 'confirmed',
      nextRunningDate: explicitDate,
      ...(explicitTime ? { nextRunningTime: explicitTime } : {}),
    };
  }

  // Detect explicit narrative day-advance transitions ("next morning", "following day", "the next day")
  const hasNextDayTransition =
    /\b(?:the\s+next\s+(?:morning|day)|next\s+morning|following\s+(?:morning|day)|dawn\s+of\s+the\s+next\s+day)\b/i.test(
      combined
    ) && !/\b(?:remember(?:ing|ed)?|until\s+the\s+next\s+day|see\s+you\s+tomorrow)\b/i.test(combined);

  if (hasNextDayTransition && params.previousTurnDate) {
    const shifted = shiftFormattedDateByDays(params.previousTurnDate, 1, params.fallbackYear);
    if (shifted) {
      return {
        inBookDate: shifted,
        ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
        temporalConfidence: 'inferred',
        nextRunningDate: shifted,
        ...(explicitTime ? { nextRunningTime: explicitTime } : {}),
      };
    }
  }

  // Carry forward an explicitly established earlier running date ONLY if we haven't jumped blindly from today
  if (params.previousTurnDate) {
    return {
      inBookDate: params.previousTurnDate,
      ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
      temporalConfidence: 'inferred',
      nextRunningDate: params.previousTurnDate,
      ...(explicitTime ? { nextRunningTime: explicitTime } : {}),
    };
  }

  // Only the latest turn may conservatively inherit currentStoryDate if no prior date discrepancy exists
  if (params.isLatestTurn && params.currentStoryDate) {
    return {
      inBookDate: params.currentStoryDate,
      ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
      temporalConfidence: 'inferred',
      nextRunningDate: params.currentStoryDate,
      ...(explicitTime ? { nextRunningTime: explicitTime } : {}),
    };
  }

  // Undated historical turn: NEVER substitute today's current date!
  return {
    ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
    temporalConfidence: 'unknown',
    ...(params.previousTurnDate ? { nextRunningDate: params.previousTurnDate } : {}),
    ...(explicitTime ? { nextRunningTime: explicitTime } : {}),
  };
}

/**
 * Formats a human-readable occurrence temporal label without ever substituting today's date for unknown dates.
 */
export function formatOccurrenceTemporalLabel(item: {
  inBookDate?: string;
  inBookTimeOfDay?: InBookTimeOfDay;
  occurredAt?: {
    inBookDate?: string;
    inBookTimeOfDay?: InBookTimeOfDay;
    temporalConfidence?: TemporalConfidence;
  };
  temporalConfidence?: TemporalConfidence;
}): string {
  const date = item.occurredAt?.inBookDate || item.inBookDate;
  const time = item.occurredAt?.inBookTimeOfDay || item.inBookTimeOfDay;
  const conf: TemporalConfidence =
    item.occurredAt?.temporalConfidence ||
    item.temporalConfidence ||
    (date ? 'confirmed' : 'unknown');

  if (!date && !time) {
    return 'Date unknown (historical; do NOT substitute today)';
  }
  const parts: string[] = [];
  parts.push(date || 'Date unknown');
  if (time) parts.push(`(${time})`);
  if (conf !== 'confirmed') parts.push(`[${conf}]`);
  return parts.join(' ');
}

/**
 * Resolves the authoritative timeline snapshot for prompts, event stamping, and Context Inspector.
 * Strictly honors manual BookRecord timeline & ensures chapter/scene transitions never auto-advance dates.
 */
export function resolveAuthoritativeStoryTimeline(params: {
  book?: BookRecord | null;
  story?: ImportedStoryRecord | null;
  storyMemory?: StoryMemoryState | null;
  recentHistory?: Array<{ narration?: string; dialogue?: string; speaker?: string }>;
  currentTurn?: StoryTurn | null;
}): StoryTimelineSnapshot {
  const { book, story, storyMemory, recentHistory, currentTurn } = params;
  const timeEngine = book?.timeEngine;
  const diaryTimeline = resolveCurrentInBookTimeline(book, story);
  const explicitYear =
    (timeEngine?.currentDate ? parseFictionalCalendarDate(timeEngine.currentDate)?.year : undefined) ??
    book?.storyTimeline?.currentStoryYear;

  const recentTurnText = [
    currentTurn?.narration,
    currentTurn?.dialogue,
    ...(recentHistory || []).slice(-4).flatMap((h) => [h.narration, h.dialogue]),
  ]
    .filter(Boolean)
    .join('\n');

  const recentTimeOfDay = detectExplicitTimeOfDayInText(recentTurnText);
  const effectiveTimeOfDay =
    timeEngine?.timeOfDay ||
    book?.storyTimeline?.currentTimeOfDay ||
    recentTimeOfDay ||
    diaryTimeline.timeOfDay ||
    storyMemory?.timelineSnapshot?.currentTimeOfDay;

  let currentStoryDate: string | undefined;
  if (timeEngine?.currentDate) {
    currentStoryDate = formatDisplayDateFromIso(timeEngine.currentDate, explicitYear);
  } else if (diaryTimeline.hasExactDate && diaryTimeline.year && diaryTimeline.month && diaryTimeline.day) {
    currentStoryDate = formatDiaryMonthDayYear(
      diaryTimeline.year,
      diaryTimeline.month,
      diaryTimeline.day
    );
  } else if (book?.storyTimeline?.currentStoryDate?.trim()) {
    currentStoryDate = book.storyTimeline.currentStoryDate.trim();
  } else if (storyMemory?.timelineSnapshot?.currentStoryDate) {
    currentStoryDate = storyMemory.timelineSnapshot.currentStoryDate;
  }

  const derivedWeekday =
    (timeEngine?.currentDate ? deriveWeekdayFromDate(timeEngine.currentDate, explicitYear) : undefined) ||
    timeEngine?.currentWeekday ||
    diaryTimeline.weekday;

  const events = storyMemory?.events || [];
  const completedActivities = storyMemory?.completedActivities || {};
  const firstDayRecorded = Boolean(
    completedActivities['milestone_first_day_hogwarts'] ||
      events.some(
        (e) =>
          e.activityKey === 'milestone_first_day_hogwarts' ||
          e.chronologicalEventType === 'first_day'
      )
  );

  let schoolDayNumber = storyMemory?.timelineSnapshot?.schoolDayNumber;
  let schoolDayLabel = storyMemory?.timelineSnapshot?.schoolDayLabel;

  const markerFromRecent = detectSchoolDayMarkerInText(recentTurnText);
  if (markerFromRecent.schoolDayNumber) {
    schoolDayNumber = Math.max(schoolDayNumber || 0, markerFromRecent.schoolDayNumber);
  }

  const distinctDates = Array.from(
    new Set(
      events
        .map((e) => e.inBookDate)
        .filter((d): d is string => Boolean(d && d.trim()))
    )
  );
  if (distinctDates.length >= 2 && (!schoolDayNumber || schoolDayNumber < distinctDates.length)) {
    schoolDayNumber = distinctDates.length;
  }

  if (!schoolDayLabel) {
    if (schoolDayNumber === 1) {
      schoolDayLabel = 'Day 1 of term (First Day at Hogwarts)';
    } else if (schoolDayNumber && schoolDayNumber > 1) {
      schoolDayLabel = `Day ${schoolDayNumber} of term (First Day already passed)`;
    } else if (firstDayRecorded && currentStoryDate) {
      const firstDayEv = events.find(
        (e) =>
          e.activityKey === 'milestone_first_day_hogwarts' ||
          e.chronologicalEventType === 'first_day'
      );
      if (firstDayEv?.inBookDate && !currentStoryDate.includes(firstDayEv.inBookDate)) {
        schoolDayLabel = 'Subsequent school day (First Day already passed)';
      }
    }
  }

  return {
    ...(book?.storyTimeline?.currentYearLabel
      ? { currentYearLabel: book.storyTimeline.currentYearLabel }
      : storyMemory?.timelineSnapshot?.currentYearLabel
      ? { currentYearLabel: storyMemory.timelineSnapshot.currentYearLabel }
      : {}),
    ...(explicitYear !== undefined ? { currentStoryYear: explicitYear } : {}),
    ...(currentStoryDate ? { currentStoryDate } : {}),
    ...(derivedWeekday ? { weekday: derivedWeekday } : {}),
    ...(timeEngine?.currentTime ? { currentTime: timeEngine.currentTime } : {}),
    ...(effectiveTimeOfDay ? { currentTimeOfDay: effectiveTimeOfDay } : {}),
    ...(timeEngine?.timelineStatus ? { timelineStatus: timeEngine.timelineStatus } : {}),
    ...(timeEngine?.lastConfirmedUpdate?.sourceTurnId || timeEngine?.sourceTurnId
      ? { sourceTurnId: timeEngine.lastConfirmedUpdate?.sourceTurnId || timeEngine.sourceTurnId }
      : {}),
    ...(schoolDayNumber !== undefined ? { schoolDayNumber } : {}),
    ...(schoolDayLabel ? { schoolDayLabel } : {}),
    ...(book?.currentChapter?.trim() ? { chapterLabel: book.currentChapter.trim() } : {}),
    firstDayCompleted: firstDayRecorded || (schoolDayNumber !== undefined && schoolDayNumber > 1),
    source: timeEngine?.currentDate ? 'time_engine' : diaryTimeline.source,
    updatedAt: Date.now(),
  };
}

/**
 * Extracts structured protagonist identity from PlayerCharacterProfile (both attributes & rawProfileText)
 * so both AI prompts, dialogue suggestion grounding, and post-generation validators share one truth.
 */
export function extractPlayerIdentityContext(
  profile?: PlayerCharacterProfile | null,
  book?: BookRecord | null
): PlayerIdentityContext {
  const rawText = profile?.rawProfileText || '';
  const parsedFromRaw = rawText ? extractStructuredAttributesFromText(rawText) : {};
  const mergedAttrs: Record<string, string> = {};

  for (const [k, v] of Object.entries(parsedFromRaw)) {
    if (v) mergedAttrs[k.toLowerCase()] = v;
  }
  for (const [k, v] of Object.entries(profile?.attributes || {})) {
    if (v) mergedAttrs[k.toLowerCase()] = v;
  }

  const findAttr = (keys: string[]): string | undefined => {
    for (const [k, v] of Object.entries(mergedAttrs)) {
      if (keys.some((needle) => k.includes(needle))) {
        return v;
      }
    }
    return undefined;
  };

  let house = findAttr(['hogwarts house', 'house']);
  if (!house && rawText) {
    const hm = rawText.match(/\b(Gryffindor|Slytherin|Ravenclaw|Hufflepuff)\b/i);
    if (hm) house = hm[1];
  }
  if (house) {
    const cleanHouse = house.match(/\b(Gryffindor|Slytherin|Ravenclaw|Hufflepuff)\b/i);
    house = cleanHouse ? cleanHouse[1] : house.trim();
  }

  const bloodStatus = findAttr(['blood status', 'blood', 'heritage', 'background']);
  const family = findAttr(['family', 'lineage', 'parents', 'relatives']);
  const personalitySummary = findAttr(['personality', 'traits', 'temperament', 'demeanor']);
  const wand = findAttr(['wand']);
  const backstorySummary = findAttr(['backstory', 'relationships', 'history']);
  const yearLabel =
    findAttr(['year', 'school year', 'grade']) ||
    book?.storyTimeline?.currentYearLabel ||
    undefined;

  return {
    protagonistName: profile?.name?.trim() || 'Protagonist',
    ...(house ? { house } : {}),
    ...(bloodStatus ? { bloodStatus: bloodStatus.slice(0, 120) } : {}),
    ...(family ? { family: family.slice(0, 140) } : {}),
    ...(yearLabel ? { yearLabel } : {}),
    ...(personalitySummary ? { personalitySummary: personalitySummary.slice(0, 220) } : {}),
    ...(wand ? { wand: wand.slice(0, 120) } : {}),
    ...(backstorySummary ? { backstorySummary: backstorySummary.slice(0, 260) } : {}),
  };
}

/**
 * Formats the authoritative Dialogue Suggestion (choices) grounding block from character identity,
 * current location, scene participants, relationships, settled facts, and timeline.
 */
export function buildDialogueSuggestionGroundingSection(params: {
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeBook?: BookRecord | null;
  storyMemory?: StoryMemoryState | null;
  timelineSnapshot?: StoryTimelineSnapshot | null;
  scheduleContext?: ScheduleResolutionResult | null;
  currentLocation?: string;
  presentParticipants?: string[];
}): { promptSection: string; diagnosticContext: DialogueSuggestionContextDiagnostic } {
  const identity = extractPlayerIdentityContext(params.playerCharacterProfile, params.activeBook);
  const memory = params.storyMemory;

  const activeAgreements = (memory?.agreements || []).filter(
    (a) => a.status === 'active' || a.status === 'proposed'
  );
  const settledFactsCount = (memory?.facts || []).filter((f) => f.doNotRequestion).length;
  const relationships = memory?.relationships || [];

  const relevantRelationships = relationships
    .filter((r) =>
      (params.presentParticipants || []).some((p) =>
        r.participants.some((rp) => rp.toLowerCase().includes(p.toLowerCase().split(' ')[0]))
      )
    )
    .slice(0, 4);

  const lines: string[] = [
    '=== DIALOGUE SUGGESTION & PLAYER PERSPECTIVE GROUNDING (STRICT FOR "choices") ===',
    `Protagonist Identity: ${identity.protagonistName}${
      identity.house ? ` | Hogwarts House: ${identity.house}` : ''
    }${identity.yearLabel ? ` | Year: ${identity.yearLabel}` : ''}${
      identity.bloodStatus ? ` | Blood Status: ${identity.bloodStatus}` : ''
    }`,
  ];

  if (identity.family) lines.push(`Family / Lineage: ${identity.family}`);
  if (identity.personalitySummary) lines.push(`Personality Traits: ${identity.personalitySummary}`);
  if (params.currentLocation) lines.push(`Current Physical Location: ${params.currentLocation}`);
  if (params.presentParticipants && params.presentParticipants.length > 0) {
    lines.push(`Present Characters in Scene: ${params.presentParticipants.join(', ')}`);
  }
  if (
    params.timelineSnapshot?.currentStoryDate ||
    params.timelineSnapshot?.currentTime ||
    params.timelineSnapshot?.schoolDayLabel
  ) {
    lines.push(
      `Timeline Context: ${[
        params.timelineSnapshot.currentStoryDate,
        params.timelineSnapshot.weekday,
        params.timelineSnapshot.currentTime,
        params.timelineSnapshot.currentTimeOfDay,
        params.timelineSnapshot.schoolDayLabel,
      ]
        .filter(Boolean)
        .join(' · ')}`
    );
  }
  if (params.scheduleContext) {
    const sc = params.scheduleContext;
    if (sc.currentLesson) {
      lines.push(
        `Active Protagonist Class Now: ${sc.currentLesson.subject} (${sc.currentLesson.startTime}–${sc.currentLesson.endTime}${sc.currentLesson.classroom ? `, ${sc.currentLesson.classroom}` : ''})`
      );
    } else if (sc.nextLessonToday) {
      lines.push(
        `Next Protagonist Class Today: ${sc.nextLessonToday.subject} at ${sc.nextLessonToday.startTime}${typeof sc.minutesUntilNextLesson === 'number' ? ` (in ${sc.minutesUntilNextLesson}m)` : ''}`
      );
    } else if (sc.nextChronologicalLesson) {
      lines.push(
        `Next Scheduled Class: ${sc.nextChronologicalLesson.subject} on ${sc.nextChronologicalLesson.weekday} ${sc.nextChronologicalLesson.dateIso} at ${sc.nextChronologicalLesson.startTime}`
      );
    }
    const attendedToday = sc.todaysLessons.filter((l) => l.alreadyAttendedToday);
    if (attendedToday.length > 0) {
      lines.push(
        `Already Attended Today: ${attendedToday
          .map((l) => `${l.subject}${l.startTime ? ` (${l.startTime})` : ''}`)
          .join(', ')}`
      );
    }
  }
  if (relevantRelationships.length > 0) {
    lines.push(
      `Established Scene Relationships: ${relevantRelationships
        .map((r) => `${r.participants.join(' & ')} (${r.type}): ${r.summary}`)
        .join(' | ')}`
    );
  }

  lines.push('RULES FOR GENERATING "choices" (WHEN AT A MEANINGFUL DECISION POINT):');
  lines.push(
    `1. INSIDER HOUSE/IDENTITY VOICE: Write every choice strictly from ${identity.protagonistName}'s authentic perspective.`
  );
  if (identity.house) {
    lines.push(
      `   - ${identity.protagonistName} IS a ${identity.house}. Refer to ${identity.house} as their OWN house ("our ${identity.house} table", "fellow ${identity.house}s", "we have Potions") — NEVER phrase ${identity.house} as outsiders (e.g., NEVER say "with the ${identity.house}s" or "ask the ${identity.house}s" as if ${identity.protagonistName} does not belong to ${identity.house}).`
    );
  }
  lines.push(
    '2. CONTINUITY-AWARE & SCHEDULE-AWARE OPTIONS: Never suggest asking questions whose answers are already settled facts, never treat known companions/professors as strangers, never offer attending a class already completed today unless another session exists, and respect active promises/agreements unless deliberately testing or breaking them.'
  );
  lines.push(
    '3. PLAYER AGENCY & TONAL VARIETY: Offer 3–5 genuinely distinct choices spanning varied natural reactions (e.g., observant/analytical, dryly witty or guarded, direct/honest, cooperative or empathetic) consistent with their personality—NEVER force one single attitude or cliché.'
  );

  return {
    promptSection: lines.join('\n'),
    diagnosticContext: {
      protagonistName: identity.protagonistName,
      house: identity.house,
      bloodStatus: identity.bloodStatus,
      yearLabel: identity.yearLabel,
      personalitySummary: identity.personalitySummary,
      location: params.currentLocation,
      participants: params.presentParticipants,
      knownRelationshipsCount: relationships.length,
      settledFactsCount,
      activeAgreementsCount: activeAgreements.length,
    },
  };
}

/**
 * Formats authoritative chronological timeline + completed classes/milestones block for prompts.
 */
export function buildAuthoritativeTimelinePromptSection(params: {
  timeline: StoryTimelineSnapshot;
  storyMemory?: StoryMemoryState | null;
  timeEngine?: BookTimeEngineState | null;
  authoritativeLocation?: BookAuthoritativeLocationState | null;
  activeSceneLocation?: string;
  scheduleContext?: ScheduleResolutionResult | null;
  eventLedger?: EventLedgerEntry[];
  plannedEvents?: PlannedEventRecord[];
}): string {
  const { timeline, storyMemory, timeEngine, authoritativeLocation, activeSceneLocation, scheduleContext } = params;
  const ledger = params.eventLedger || storyMemory?.eventLedger || [];
  const lines: string[] = [
    '=== AUTHORITATIVE APPLICATION TIME, SCHEDULE & CHRONOLOGY ENGINE (APP-OWNED — NEVER INVENT OR OVERRIDE) ===',
    '1. CURRENT STORY TIME (AUTHORITATIVE FICTIONAL CLOCK):',
  ];

  const teYear =
    (timeEngine?.currentDate ? parseFictionalCalendarDate(timeEngine.currentDate)?.year : undefined) ??
    timeline.currentStoryYear;
  const teDateDisplay = timeEngine?.currentDate
    ? formatDisplayDateFromIso(timeEngine.currentDate, teYear)
    : timeline.currentStoryDate;
  const teWeekday =
    (timeEngine?.currentDate ? deriveWeekdayFromDate(timeEngine.currentDate, teYear) : undefined) ||
    timeEngine?.currentWeekday ||
    timeline.weekday;
  const teTime = timeEngine?.currentTime || timeline.currentTime;
  const tePeriod = timeEngine?.timeOfDay || timeline.currentTimeOfDay;
  const teStatus = timeEngine?.timelineStatus || timeline.timelineStatus || 'confirmed';
  const teLocation =
    authoritativeLocation?.physicalLocationName ||
    authoritativeLocation?.locationName ||
    activeSceneLocation ||
    timeEngine?.currentLocation ||
    storyMemory?.currentLocation;

  lines.push(
    `- Date: ${teDateDisplay || 'Date not set'}${timeEngine?.currentDate ? ` (${timeEngine.currentDate})` : ''}`
  );
  if (teWeekday) lines.push(`- Weekday: ${teWeekday} (authoritatively derived from calendar)`);
  if (teTime) lines.push(`- Current Time (24h): ${teTime}`);
  if (tePeriod) lines.push(`- Time of Day: ${tePeriod}`);
  if (timeline.currentYearLabel) lines.push(`- School / Story Year: ${timeline.currentYearLabel}`);
  if (timeline.schoolDayLabel) lines.push(`- Term Day Marker: ${timeline.schoolDayLabel}`);
  if (teLocation) {
    lines.push(
      `- Current Location: ${teLocation}${
        authoritativeLocation?.overrideActive
          ? ' (Authoritative manual correction — treat this as the exact current physical location; do NOT revert to earlier locations from prior turns)'
          : ''
      }`
    );
  }
  if (timeline.chapterLabel) lines.push(`- Chapter Label (NEVER auto-advances date): ${timeline.chapterLabel}`);
  lines.push(
    `- Timeline Status: ${teStatus}${
      teStatus === 'uncertain'
        ? ' (Vague/ambiguous previous transition — avoid inventing an exact new clock time or day jump unless narrative explicitly establishes it in timeProposal)'
        : ''
    }`
  );
  if (timeEngine?.lastConfirmedUpdate?.currentDate) {
    lines.push(
      `- Last Confirmed Anchor: ${formatDisplayDateFromIso(timeEngine.lastConfirmedUpdate.currentDate, teYear)}${
        timeEngine.lastConfirmedUpdate.currentTime ? ` @ ${timeEngine.lastConfirmedUpdate.currentTime}` : ''
      }`
    );
  }

  lines.push('');
  lines.push('2. CURRENT & UPCOMING SCHEDULE (PROTAGONIST HOUSE/YEAR FILTERED):');
  if (scheduleContext) {
    const sc = scheduleContext;
    lines.push(
      `- Protagonist Filter: House=${sc.protagonistHouse || 'Unspecified'} | Year=${sc.protagonistYear ?? 'Unspecified'}`
    );
    if (sc.currentLesson) {
      const l = sc.currentLesson;
      lines.push(
        `- CURRENT LESSON IN PROGRESS: ${l.subject} (${l.startTime}–${l.endTime})${
          l.classroom ? ` @ ${l.classroom}` : ''
        }${l.teacher ? ` | Teacher: ${l.teacher}` : ''}${
          l.houses.length > 0 ? ` | Houses: ${l.houses.join(' + ')}` : ''
        }`
      );
    } else {
      lines.push('- CURRENT LESSON IN PROGRESS: None (free period / outside class hours)');
    }
    if (sc.nextLessonToday) {
      const l = sc.nextLessonToday;
      lines.push(
        `- NEXT LESSON TODAY: ${l.subject} (${l.startTime}–${l.endTime})${
          typeof sc.minutesUntilNextLesson === 'number' ? ` [in ${sc.minutesUntilNextLesson} min]` : ''
        }${l.classroom ? ` @ ${l.classroom}` : ''}${l.teacher ? ` | Teacher: ${l.teacher}` : ''}`
      );
    } else if (sc.nextChronologicalLesson) {
      const n = sc.nextChronologicalLesson;
      lines.push(
        `- NEXT CHRONOLOGICAL LESSON: ${n.subject} on ${n.weekday} (${n.dateIso}) at ${n.startTime}–${n.endTime}${
          n.classroom ? ` @ ${n.classroom}` : ''
        }`
      );
    } else {
      lines.push('- UPCOMING LESSONS: None scheduled in current timetable.');
    }
    if (sc.todaysLessons.length > 0) {
      lines.push(
        `- TODAY'S FULL TIMETABLE (${sc.currentWeekday || teWeekday || 'Today'}): ${sc.todaysLessons
          .map(
            (r) =>
              `${r.startTime}–${r.endTime} ${r.subject}${
                r.alreadyAttendedToday ? ' [ATTENDED]' : ''
              }${r.isCancelled ? ' [CANCELLED]' : ''}${r.teacher ? ` (${r.teacher})` : ''}`
          )
          .join(' | ')}`
      );
    }
    const cancelledToday = sc.todaysLessons.filter((l) => l.isCancelled);
    if (cancelledToday.length > 0 || sc.activeExceptionsToday.length > 0) {
      const cancelTexts = [
        ...cancelledToday.map(
          (r) => `${r.subject} (${r.startTime}–${r.endTime}): ${r.exceptionReason || 'cancelled'}`
        ),
        ...sc.activeExceptionsToday
          .filter((ex) => ex.type === 'cancelled' && !cancelledToday.some((c) => c.lessonId === ex.lessonId))
          .map((ex) => `${ex.subject || 'Class'}: ${ex.reason || ex.type}`),
      ];
      if (cancelTexts.length > 0) {
        lines.push(`- CANCELLED / EXCEPTIONS TODAY: ${cancelTexts.join(' | ')}`);
      }
    }
    if (sc.tomorrowsLessons.length > 0) {
      const tomorrowWd = sc.tomorrowsLessons[0]?.weekday || 'Tomorrow';
      lines.push(
        `- TOMORROW'S SCHEDULE (${tomorrowWd}): ${sc.tomorrowsLessons
          .map((r) => `${r.startTime} ${r.subject}`)
          .join(' | ')}`
      );
    }
    if (sc.otherHouseLessonsToday.length > 0) {
      lines.push(
        `- OTHER-HOUSE SCHEDULE ISOLATION (NOT PROTAGONIST'S CLASSES TODAY): ${sc.otherHouseLessonsToday
          .map((r) => `${r.subject} (${r.houses.join('/')}, ${r.startTime})`)
          .join(' | ')} — NEVER claim the protagonist has these classes today.`
      );
    }
    if (sc.otherCharacterScheduleNotice) {
      lines.push(`- HOUSE SCHEDULE ISOLATION NOTE: ${sc.otherCharacterScheduleNotice}`);
    }
  } else {
    lines.push('- No timetable lessons configured yet. Do NOT invent weekly timetable classes as established canon.');
  }

  const plannedEventsBlock = buildPlannedEventsPromptSection({
    plannedEvents: params.plannedEvents,
    timeState: timeEngine,
  });
  if (plannedEventsBlock) {
    lines.push('');
    lines.push(`2B. ${plannedEventsBlock}`);
  }

  lines.push('');
  lines.push('3. EVENT LEDGER (FACTUAL CHRONOLOGICAL RECORD):');
  if (ledger.length > 0) {
    for (const ev of ledger.slice(-14)) {
      const evWd = ev.occurrenceDate ? deriveWeekdayFromDate(ev.occurrenceDate, teYear) : undefined;
      const dateStr = ev.occurrenceDate
        ? `${formatDisplayDateFromIso(ev.occurrenceDate, teYear)}${evWd ? ` (${evWd})` : ''}`
        : 'Date unknown';
      const slotStr = ev.startTime
        ? `${ev.startTime}${ev.endTime ? `–${ev.endTime}` : ''}`
        : ev.timeOfDay || '';
      lines.push(
        `- [${ev.status.toUpperCase()} | ${ev.eventType}] ${ev.subjectOrActivity} | When: ${dateStr}${
          slotStr ? ` ${slotStr}` : ''
        }${ev.location ? ` @ ${ev.location}` : ''}${
          ev.participants.length > 0 ? ` | Present: ${ev.participants.join(', ')}` : ''
        }`
      );
    }
  } else {
    lines.push('- No factual Event Ledger occurrences recorded yet.');
  }

  lines.push('');
  lines.push(
    '4. STRICT TEMPORAL, SCHEDULE & CHRONOLOGY RULES:',
    '- APPLICATION OWNS CLOCK & CALENDAR: Never invent a date/weekday/hour or auto-advance the day on scene/chapter changes. Propose explicit narrative time changes via "timeProposal" ONLY when the story depicts time passing or skipping.',
    '- DISTINGUISH OCCURRENCE TIME FROM RECOLLECTION TIME: A historical event remains historical even when remembered, mentioned, or discussed in the present scene.',
    '- NEVER CONFUSE "RECALLED TONIGHT/TODAY" WITH "HAPPENED TONIGHT/TODAY": Mentioning or remembering an earlier event does NOT make it happen again today.',
    '- NEVER move an earlier historical event to the current in-book date without explicit evidence in the scene, and NEVER use today\'s date as a fallback for an undated historical event.',
    '- WHEN DESCRIBING MULTIPLE OCCURRENCES: Preserve the exact date and time slot of each occurrence.',
    '- IF ORIGINAL DATE IS UNKNOWN OR UNCERTAIN: Use neutral temporal phrasing such as "earlier" or "previously".',
    '- SCHEDULE INTEGRITY: Do NOT treat an already-attended or cancelled class today as still upcoming today, and NEVER assign another House\'s class to the protagonist.',
    timeline.firstDayCompleted
      ? '- FIRST DAY STATUS: The protagonist has ALREADY experienced arrival / first day at Hogwarts. NEVER treat today as the first day at Hogwarts or introduce Hogwarts/rules as brand new.'
      : '- FIRST DAY STATUS: Keep arrival/first-day progress consistent with recorded events below.'
  );

  // Summarize completed classes, milestones & recurring historical activities WITH individual occurrence dates
  const completedActivities = Object.values(storyMemory?.completedActivities || {});
  const classEvents = (storyMemory?.events || []).filter(
    (e) => e.category === 'class_attendance' || e.chronologicalEventType === 'class_attendance'
  );
  const milestoneEvents = (storyMemory?.events || []).filter(
    (e) =>
      e.category === 'milestone' ||
      e.chronologicalEventType === 'first_day' ||
      e.chronologicalEventType === 'milestone'
  );

  if (completedActivities.length > 0 || classEvents.length > 0 || milestoneEvents.length > 0) {
    lines.push('');
    lines.push('5. HISTORICAL ACTIVITIES, ATTENDED CLASSES & MILESTONES (IMMUTABLE PAST — WITH INDIVIDUAL OCCURRENCE DATES):');
    const seenKeys = new Set<string>();
    for (const act of completedActivities) {
      seenKeys.add(act.activityKey);
      const occDatesText =
        act.occurrences && act.occurrences.length > 0
          ? ` | Occurrences: ${act.occurrences
              .map(
                (occ) =>
                  `#${occ.occurrenceNumber}: ${occ.inBookDate || 'Date unknown'}${
                    occ.inBookTimeOfDay ? ` (${occ.inBookTimeOfDay})` : ''
                  } [${occ.temporalConfidence}]`
              )
              .join('; ')}`
          : act.lastDate
          ? ` (last on ${act.lastDate})`
          : ' (date unknown)';

      if (act.category === 'class') {
        lines.push(
          `- [ATTENDED CLASS] ${act.displayName}: already attended ${act.occurrenceCount} time(s) prior${occDatesText}${
            act.participants.length > 0 ? ` with ${act.participants.join(', ')}` : ''
          }. Any upcoming ${act.displayName} session is lesson #${
            act.occurrenceCount + 1
          } — NEVER treat it as the protagonist's first ${act.displayName} class!`
        );
      } else if (act.category === 'milestone') {
        lines.push(
          `- [COMPLETED MILESTONE] ${act.displayName}${occDatesText} — already happened; do NOT replay as happening for the first time.`
        );
      } else {
        lines.push(
          `- [HISTORICAL REPEATED EVENT] ${act.displayName}: happened ${act.occurrenceCount} time(s)${occDatesText}${
            act.participants.length > 0 ? ` (${act.participants.join(', ')})` : ''
          } — preserve each occurrence's original date when characters recall it.`
        );
      }
    }

    for (const ev of [...milestoneEvents, ...classEvents]) {
      const k = ev.activityKey || ev.id;
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      const dateLabel = formatOccurrenceTemporalLabel(ev);
      lines.push(
        `- [${ev.category.toUpperCase()}] ${ev.summary} [Occurred: ${dateLabel}]${
          ev.location ? ` @ ${ev.location}` : ''
        }`
      );
    }
  }

  return lines.join('\n');
}

/**
 * Extracts chronological class-attendance & milestone events from a story beat or historical turn.
 * Conservative: ignores future anticipation ("before Charms later") and records only depicted events.
 */
export function detectChronologicalClassAndMilestoneUpdates(params: {
  playerAction?: string;
  turnText: string;
  witnesses: string[];
  existingMemory?: StoryMemoryState | null;
  timelineSnapshot?: StoryTimelineSnapshot | null;
  locationHint?: string;
  chapterLabel?: string;
  markUncertainAsNeedsReview?: boolean;
  skipCurrentDateFallback?: boolean;
}): TurnMemoryEventUpdateInput[] {
  const combined = [params.playerAction, params.turnText].filter(Boolean).join('\n').trim();
  if (!combined) return [];

  const events: TurnMemoryEventUpdateInput[] = [];
  const lower = combined.toLowerCase();
  const explicitDateInText = extractCanonicalCalendarDateFromText(
    combined,
    params.timelineSnapshot?.currentStoryYear
  );
  const explicitDate =
    explicitDateInText ||
    (params.skipCurrentDateFallback ? undefined : params.timelineSnapshot?.currentStoryDate);
  const resolvedTempConf: TemporalConfidence = explicitDateInText
    ? 'confirmed'
    : explicitDate
    ? 'inferred'
    : 'unknown';
  const explicitTimeInText = detectExplicitTimeOfDayInText(combined);
  const explicitTime =
    explicitTimeInText ||
    (params.skipCurrentDateFallback ? undefined : params.timelineSnapshot?.currentTimeOfDay);
  const dayMarker = detectSchoolDayMarkerInText(combined);
  const schoolDayLabel = dayMarker.schoolDayLabel || params.timelineSnapshot?.schoolDayLabel;

  // Count prior occurrences from existingMemory
  const countPrior = (activityKey: string): number => {
    const recorded = params.existingMemory?.completedActivities?.[activityKey]?.occurrenceCount;
    if (typeof recorded === 'number' && recorded > 0) return recorded;
    return (params.existingMemory?.events || []).filter((e) => e.activityKey === activityKey).length;
  };

  // 1. Detect First Day / Arrival / Sorting milestones
  if (
    /\b(?:sorting ceremony|sorting hat|sorted into|placed the sorting hat)\b/i.test(combined) &&
    !/\b(?:remembered|recalled|years ago|back when)\b/i.test(combined)
  ) {
    events.push({
      category: 'milestone',
      chronologicalEventType: 'milestone',
      activityKey: 'milestone_sorting',
      subjectName: 'Sorting Ceremony',
      occurrenceNumber: countPrior('milestone_sorting') + 1,
      summary: 'Protagonist completed the Hogwarts Sorting Ceremony.',
      participants: params.witnesses,
      witnessedBy: params.witnesses,
      resolved: true,
      ...(explicitDate ? { inBookDate: explicitDate } : {}),
      ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
      temporalConfidence: resolvedTempConf,
      ...(params.skipCurrentDateFallback ? { temporalStatus: 'historical' as const } : {}),
      ...(schoolDayLabel ? { schoolDayLabel } : {}),
      ...(params.locationHint ? { location: params.locationHint } : {}),
      ...(params.chapterLabel ? { chapterLabel: params.chapterLabel } : {}),
      confidence: 'confirmed',
      evidenceQuote: combined.slice(0, 180),
    });
  }

  if (
    (/\b(?:first\s+day\s+(?:at\s+hogwarts|of\s+classes|of\s+term)|start(?:ing)?\s+(?:the\s+)?first\s+day\s+at\s+hogwarts)\b/i.test(
      combined
    ) ||
      dayMarker.isFirstDay) &&
    !/\b(?:remember(?:ed|ing)?|recalled|since\s+my\s+first\s+day|after\s+(?:our|the)\s+first\s+day)\b/i.test(
      combined
    )
  ) {
    events.push({
      category: 'milestone',
      chronologicalEventType: 'first_day',
      activityKey: 'milestone_first_day_hogwarts',
      subjectName: 'First Day at Hogwarts',
      occurrenceNumber: 1,
      summary: 'Protagonist experienced their first day at Hogwarts.',
      participants: params.witnesses,
      witnessedBy: params.witnesses,
      resolved: true,
      ...(explicitDate ? { inBookDate: explicitDate } : {}),
      ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
      temporalConfidence: resolvedTempConf,
      ...(params.skipCurrentDateFallback ? { temporalStatus: 'historical' as const } : {}),
      schoolDayLabel: dayMarker.schoolDayLabel || 'Day 1 of term (First Day at Hogwarts)',
      ...(params.locationHint ? { location: params.locationHint } : {}),
      ...(params.chapterLabel ? { chapterLabel: params.chapterLabel } : {}),
      confidence: params.markUncertainAsNeedsReview ? 'inferred' : 'confirmed',
      evidenceQuote: combined.slice(0, 180),
    });
  }

  // 2. Detect Class Attendance
  const sentences = combined
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const subj of KNOWN_SUBJECTS) {
    const hasSubjMention = subj.subjectRegex.test(combined);
    const hasProfHint = subj.professorHints.some((p) => lower.includes(p));
    if (!hasSubjMention && !hasProfHint) continue;

    // Look for a sentence showing actual attendance / teaching / classroom presence (not just future talk)
    const attendanceSentence = sentences.find((s) => {
      const matchesSubjOrProf =
        subj.subjectRegex.test(s) || subj.professorHints.some((p) => s.toLowerCase().includes(p));
      if (!matchesSubjOrProf) return false;
      if (FUTURE_ONLY_CLASS_MENTION_RE.test(s) && !CLASS_ATTENDANCE_VERBS_RE.test(s)) {
        return false;
      }
      return (
        CLASS_ATTENDANCE_VERBS_RE.test(s) ||
        /\b(in\s+(?:the\s+)?(?:charms|potions|transfiguration|herbology)\s+(?:class|classroom|lesson|dungeon|greenhouse))\b/i.test(
          s
        ) ||
        (hasSubjMention &&
          /\b(?:taught|instructed|practiced|brewed|cast|levitated|conjured|demonstrated|assigned|homework|class)\b/i.test(
            s
          ))
      );
    });

    if (!attendanceSentence) continue;

    const priorCount = countPrior(subj.key);
    const occ = priorCount + 1;
    const labelSuffix = occ === 1 ? 'First attended lesson' : `Subsequent attended lesson (#${occ})`;
    events.push({
      category: 'class_attendance',
      chronologicalEventType: 'class_attendance',
      activityKey: subj.key,
      subjectName: subj.label,
      occurrenceNumber: occ,
      summary: `${labelSuffix} of ${subj.label}${
        params.locationHint ? ` in ${params.locationHint}` : ''
      }.`,
      participants: params.witnesses,
      witnessedBy: params.witnesses,
      resolved: true,
      ...(explicitDate ? { inBookDate: explicitDate } : {}),
      ...(explicitTime ? { inBookTimeOfDay: explicitTime } : {}),
      temporalConfidence: resolvedTempConf,
      ...(params.skipCurrentDateFallback ? { temporalStatus: 'historical' as const } : {}),
      ...(schoolDayLabel ? { schoolDayLabel } : {}),
      ...(params.locationHint ? { location: params.locationHint } : {}),
      ...(params.chapterLabel ? { chapterLabel: params.chapterLabel } : {}),
      confidence: params.markUncertainAsNeedsReview ? 'inferred' : 'confirmed',
      evidenceQuote: attendanceSentence.slice(0, 180),
    });
  }

  return events;
}

/**
 * Detects whether text is purely recalling/discussing a past interaction vs performing a new one.
 */
export function isRecallOnlyMentionInText(text: string): boolean {
  if (!text) return false;
  return (
    /\b(?:remember(?:ed|ing)?\s+(?:when|how|that)|recalled|back\s+when|yesterday\s+(?:you|i|we|he|she)|last\s+night\s+(?:you|i|we|he|she)|the\s+other\s+(?:day|night)|earlier\s+(?:you|i|we|he|she)\s+(?:already|had)|you\s+already\s+\w+(?:ed)?\s+(?:me|us)\s+(?:twice|before)|(?:has|have)\s+walked\s+.*?\s+(?:twice|before))\b/i.test(
      text
    ) &&
    !/\b(?:walked\s+up\s+the\s+(?:moving\s+)?staircase\s+now|stepped\s+onto\s+the\s+stairs|began\s+climbing|climbed\s+the\s+staircase\s+together|currently\s+walking)\b/i.test(
      text
    )
  );
}

/**
 * Rebuilds/updates `memory.completedActivities` safely from all stored class_attendance, milestone,
 * AND multi-occurrence / keyed historical events, preserving every individual occurrence date.
 */
export function syncCompletedActivitiesIndex(memory: StoryMemoryState): void {
  const index: Record<string, CompletedStoryActivityRecord> = {};
  const ordered = [...(memory.events || [])].sort(
    (a, b) => (a.chronologicalOrder ?? a.createdAt) - (b.chronologicalOrder ?? b.createdAt)
  );

  // Also group unkeyed repeated events that share a normalized recurring summary signature
  const summarySignatureCounts = new Map<string, number>();
  for (const ev of ordered) {
    if (ev.activityKey) continue;
    const normSig = (ev.summary || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\b(?:first|second|third|occurrence|#\d+|today|yesterday|tonight|morning|afternoon|evening|night)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (normSig.length >= 12) {
      summarySignatureCounts.set(normSig, (summarySignatureCounts.get(normSig) || 0) + 1);
    }
  }

  for (const ev of ordered) {
    const isClass =
      ev.category === 'class_attendance' || ev.chronologicalEventType === 'class_attendance';
    const isMilestone =
      ev.category === 'milestone' ||
      ev.chronologicalEventType === 'milestone' ||
      ev.chronologicalEventType === 'first_day';

    let effectiveKey = ev.activityKey;
    if (!effectiveKey && isClass && ev.subjectName?.trim()) {
      const slug = ev.subjectName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (slug) {
        effectiveKey = `class_${slug}`;
        ev.activityKey = effectiveKey;
      }
    } else if (!effectiveKey && isMilestone && ev.subjectName?.trim()) {
      const slug = ev.subjectName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (slug) {
        effectiveKey = `milestone_${slug}`;
        ev.activityKey = effectiveKey;
      }
    } else if (!effectiveKey && !isClass && !isMilestone) {
      const normSig = (ev.summary || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\b(?:first|second|third|occurrence|#\d+|today|yesterday|tonight|morning|afternoon|evening|night)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (normSig.length >= 12 && (summarySignatureCounts.get(normSig) || 0) >= 2) {
        effectiveKey = `event_${normSig.slice(0, 48).replace(/\s+/g, '_')}`;
      }
    }

    if (!effectiveKey) continue;

    const category: CompletedStoryActivityRecord['category'] = isClass
      ? 'class'
      : isMilestone
      ? 'milestone'
      : 'event';

    const occDate = ev.occurredAt?.inBookDate || ev.inBookDate;
    const occTime = ev.occurredAt?.inBookTimeOfDay || ev.inBookTimeOfDay;
    const occConf: TemporalConfidence =
      ev.occurredAt?.temporalConfidence ||
      ev.temporalConfidence ||
      (occDate ? 'confirmed' : 'unknown');

    const firstTurn = ev.sourceTurnIds?.[0];
    const lastTurn = ev.sourceTurnIds?.[ev.sourceTurnIds.length - 1];
    const existing = index[effectiveKey];
    const nextOccNum = existing ? existing.occurrenceCount + 1 : 1;
    const occId = ev.occurrenceId || `${ev.id}_occ_${nextOccNum}`;

    if (!ev.occurrenceId) ev.occurrenceId = occId;
    if (typeof ev.occurrenceNumber !== 'number') ev.occurrenceNumber = nextOccNum;

    const occRecord: CompletedActivityOccurrenceRecord = {
      occurrenceId: occId,
      occurrenceNumber: nextOccNum,
      ...(occDate ? { inBookDate: occDate } : {}),
      ...(occTime ? { inBookTimeOfDay: occTime } : {}),
      temporalConfidence: occConf,
      ...(ev.location ? { location: ev.location } : {}),
      ...(ev.participants?.length ? { participants: [...ev.participants] } : {}),
      sourceTurnIds: [...(ev.sourceTurnIds || [])],
      summary: ev.summary,
    };

    if (!existing) {
      index[effectiveKey] = {
        activityKey: effectiveKey,
        displayName: ev.subjectName || ev.summary,
        category,
        occurrenceCount: 1,
        ...(firstTurn ? { firstTurnId: firstTurn } : {}),
        ...(lastTurn ? { lastTurnId: lastTurn } : {}),
        ...(occDate ? { firstDate: occDate, lastDate: occDate } : {}),
        participants: Array.from(new Set(ev.participants || [])),
        occurrences: [occRecord],
      };
    } else {
      existing.occurrenceCount += 1;
      if (lastTurn) existing.lastTurnId = lastTurn;
      if (occDate) {
        if (!existing.firstDate) existing.firstDate = occDate;
        existing.lastDate = occDate;
      }
      existing.participants = Array.from(
        new Set([...existing.participants, ...(ev.participants || [])])
      );
      existing.occurrences = [...(existing.occurrences || []), occRecord];
    }
  }

  memory.completedActivities = index;
}

function getAllProseAndDialogueText(turn: StoryTurn): string {
  const parts: string[] = [];
  if (turn.narration) parts.push(turn.narration);
  if (turn.dialogue) parts.push(turn.dialogue);
  for (const seg of turn.segments || []) {
    if (seg.narration) parts.push(seg.narration);
    if (seg.text) parts.push(seg.text);
  }
  return parts.join('\n');
}

function getAllSpokenDialogueBySpeaker(turn: StoryTurn): Array<{ speaker: string; text: string }> {
  const out: Array<{ speaker: string; text: string }> = [];
  if (turn.segments && turn.segments.length > 0) {
    for (const seg of turn.segments) {
      if (seg.text && seg.text.trim()) {
        out.push({ speaker: seg.speaker || turn.speaker || 'Speaker', text: seg.text.trim() });
      }
    }
  } else if (turn.dialogue && turn.dialogue.trim()) {
    out.push({ speaker: turn.speaker || 'Speaker', text: turn.dialogue.trim() });
  }
  return out;
}

/**
 * Validates generated turn prose, dialogue, and `choices` against Story Memory, Timeline,
 * Attended Classes, First-Day milestones, Protagonist House perspective, and Epistemic Boundaries.
 */
export function validateTurnContinuityAndPerspective(params: {
  turn: StoryTurn;
  storyMemory?: StoryMemoryState | null;
  timelineSnapshot?: StoryTimelineSnapshot | null;
  scheduleContext?: ScheduleResolutionResult | null;
  eventLedger?: EventLedgerEntry[];
  playerCharacterProfile?: PlayerCharacterProfile | null;
  activeBook?: BookRecord | null;
  characters?: CharacterAsset[];
  characterProfiles?: CharacterFact[];
  storyBibleText?: string;
  playerAction?: string;
  recentHistory?: ConversationHistoryBeatLike[];
}): ContinuityValidationResult {
  const issues: ContinuityValidationIssue[] = [];
  const fullText = getAllProseAndDialogueText(params.turn);
  const spokenLines = getAllSpokenDialogueBySpeaker(params.turn);
  const memory = params.storyMemory;
  const identity = extractPlayerIdentityContext(params.playerCharacterProfile, params.activeBook);

  // 1. Repeated First Day at Hogwarts check (when first day or later classes already completed)
  const firstDayCompleted = Boolean(
    params.timelineSnapshot?.firstDayCompleted ||
      memory?.completedActivities?.['milestone_first_day_hogwarts'] ||
      (params.timelineSnapshot?.schoolDayNumber && params.timelineSnapshot.schoolDayNumber > 1) ||
      Object.values(memory?.completedActivities || {}).some((a) => a.category === 'class')
  );

  if (firstDayCompleted) {
    const firstDayClaimMatch = fullText.match(
      /\b(welcome to your first day at hogwarts|today is your first day at hogwarts|since it(?:'s|’s|\s+is) your first day at hogwarts|your very first day at hogwarts|enjoy your first day at hogwarts|excited for your first day at hogwarts)\b/i
    );
    if (firstDayClaimMatch) {
      // Allow explicit retrospective recall ("since your first day" is excluded? Wait - "since it's your first day" IS an error, "remembering your first day" is retrospective)
      const idx = firstDayClaimMatch.index ?? 0;
      const contextWindow = fullText.slice(Math.max(0, idx - 45), idx + 80);
      if (!/\b(remember(?:ing|ed)?|recalled|back on|missed|since\s+before)\b/i.test(contextWindow)) {
        issues.push({
          code: 'repeated_first_day',
          severity: 'error',
          message:
            'Dialogue/narration treats the current scene as the protagonist\'s first day at Hogwarts even though the first day already occurred earlier in the story.',
          excerpt: firstDayClaimMatch[0],
        });
      }
    }
  }

  // 2. Repeated First Class check (e.g. Charms already attended, AI acts like it's first Charms class)
  for (const subj of KNOWN_SUBJECTS) {
    const priorRecord = memory?.completedActivities?.[subj.key];
    const hasPriorClass = Boolean(
      (priorRecord && priorRecord.occurrenceCount >= 1) ||
        (memory?.events || []).some((e) => e.activityKey === subj.key)
    );
    if (!hasPriorClass) continue;

    const firstClassRe = new RegExp(
      `\\b(?:your\\s+(?:very\\s+)?first\\s+${subj.label}\\s+(?:class|lesson)|welcome\\s+to\\s+(?:your\\s+)?first\\s+${subj.label}\\s+(?:class|lesson)|first\\s+time\\s+(?:in|attending)\\s+(?:my\\s+)?${subj.label}\\s+(?:class|lesson)|never\\s+attended\\s+${subj.label}\\s+before)\\b`,
      'i'
    );
    const match = fullText.match(firstClassRe);
    if (match) {
      issues.push({
        code: 'repeated_first_class',
        severity: 'error',
        message: `${subj.label} was already attended earlier in Story Memory; characters must treat this as a subsequent ${subj.label} lesson, not the protagonist's first.`,
        excerpt: match[0],
      });
    }
  }

  // 3. Known NPC treated as stranger (when relationships or prior events already involve that speaker)
  const strangerPhraseRe =
    /\b(i don['’]?t think we['’]?ve met|have we met before|nice to meet you for the first time|who are you again|what['’]?s your name|what is your name|which house are you in|what house are you in)\b/i;
  for (const line of spokenLines) {
    const match = line.text.match(strangerPhraseRe);
    if (!match) continue;
    const spLower = line.speaker.toLowerCase();
    const spFirst = spLower.split(/\s+/)[0];
    const hasPriorHistoryWithSpeaker = Boolean(
      (memory?.relationships || []).some((r) =>
        r.participants.some((p) => {
          const pl = p.toLowerCase();
          return pl === spLower || (spFirst.length >= 3 && pl.includes(spFirst));
        })
      ) ||
        (memory?.events || []).some((e) =>
          [...e.participants, ...e.witnessedBy].some((p) => {
            const pl = p.toLowerCase();
            return pl === spLower || (spFirst.length >= 3 && pl.includes(spFirst));
          })
        )
    );

    if (hasPriorHistoryWithSpeaker) {
      issues.push({
        code: 'stranger_treatment_of_known_npc',
        severity: 'error',
        message: `${line.speaker} already has established history with the protagonist in Story Memory, yet speaks as if meeting for the first time or re-asking settled identity.`,
        excerpt: `${line.speaker}: "${match[0]}"`,
      });
    }
  }

  // 4. Protagonist House Outsider Framing in Dialogue Suggestions (`choices`)
  if (identity.house) {
    const houseLower = identity.house.toLowerCase();
    const housePlural = `${identity.house}s`;
    const outsiderPatterns = [
      // e.g. "Double Potions with the Slytherins", "class with the Slytherins", "join the Slytherins"
      new RegExp(
        `\\b(?:with|alongside|among|near|by|around|ask|tell|warn|join|meet|against|those|the)\\s+the\\s+${housePlural}\\b`,
        'i'
      ),
      new RegExp(
        `\\b(?:double\\s+\\w+|\\w+\\s+class|\\w+\\s+lesson)\\s+with\\s+(?:the\\s+)?${housePlural}\\b`,
        'i'
      ),
      new RegExp(`\\bnot\\s+a\\s+${identity.house}\\b`, 'i'),
    ];

    for (const ch of params.turn.choices || []) {
      const chText = [ch.text, ch.promptHint].filter(Boolean).join(' ');
      if (!chText.toLowerCase().includes(houseLower)) continue;
      for (const rx of outsiderPatterns) {
        const m = chText.match(rx);
        if (m) {
          issues.push({
            code: 'protagonist_house_outsider_framing',
            severity: 'error',
            message: `Dialogue suggestion frames "${identity.house}" as an outside group even though the protagonist (${identity.protagonistName}) IS a member of ${identity.house}.`,
            excerpt: ch.text,
          });
          break;
        }
      }
    }
  }

  // 5. Epistemic Boundary Breach check: absent NPC revealing an explicitly restricted secret phrase
  for (const line of spokenLines) {
    const spLower = line.speaker.toLowerCase();
    const spFirst = spLower.split(/\s+/)[0];
    if (
      identity.protagonistName &&
      spLower === identity.protagonistName.toLowerCase()
    ) {
      continue;
    }

    const ckEntry = Object.values(memory?.characterKnowledge || {}).find((ck) => {
      const nLower = ck.characterName.toLowerCase();
      return nLower === spLower || (spFirst.length >= 4 && nLower.includes(spFirst));
    });

    if (ckEntry && ckEntry.unawareOf.length > 0) {
      for (const secretText of ckEntry.unawareOf) {
        // Extract quoted phrases or distinctive tokens (>5 chars) from secret summary
        const quoted = secretText.match(/"([^"]{8,120})"/);
        const targetText = quoted ? quoted[1] : secretText;
        const stop = new Set([
          'secret',
          'unshared',
          'private',
          'agreement',
          'between',
          'active',
          'proposed',
          'broken',
        ]);
        const tokens = targetText
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 5 && !stop.has(t));
        if (tokens.length >= 3) {
          const lineLower = line.text.toLowerCase();
          const matchedTokens = tokens.filter((t) => lineLower.includes(t));
          if (matchedTokens.length >= Math.min(4, Math.ceil(tokens.length * 0.65))) {
            issues.push({
              code: 'epistemic_boundary_breach',
              severity: 'error',
              message: `${line.speaker} is marked UNAWARE of "${secretText}" in Story Memory, yet appears to reference it without being told in-scene.`,
              excerpt: `${line.speaker}: "${line.text.slice(0, 120)}"`,
            });
          }
        }
      }
    }
  }

  // 6. Temporal Misattribution Check: historical event (occurred strictly before today, and NOT today)
  // falsely claimed in dialogue/narration to have happened "today" / "tonight" / "this morning/evening"
  const currentStoryDate = params.timelineSnapshot?.currentStoryDate;
  if (currentStoryDate && (memory?.events || []).length > 0) {
    const currentYear = params.timelineSnapshot?.currentStoryYear;
    const historicalEvents = (memory?.events || []).filter((ev) => {
      const evDate = ev.occurredAt?.inBookDate || ev.inBookDate;
      if (!evDate) return ev.temporalStatus === 'historical';
      const cmp = compareInBookDates(evDate, currentStoryDate, currentYear);
      return cmp === -1;
    });

    // Identify dates that ALSO occurred today so we don't flag genuine same-day repeats
    const todaySummaries = new Set(
      (memory?.events || [])
        .filter((ev) => {
          const evDate = ev.occurredAt?.inBookDate || ev.inBookDate;
          if (!evDate) return false;
          return compareInBookDates(evDate, currentStoryDate, currentYear) === 0;
        })
        .map((ev) => ev.summary.toLowerCase())
    );

    const presentTimeClaimRe = /\b(tonight|today|this\s+morning|this\s+afternoon|this\s+evening)\b/i;
    const pastAnchorRe = /\b(yesterday|last\s+night|the\s+other\s+(?:night|day)|earlier\s+day|previously|remember(?:ing|ed)?\s+when)\b/i;
    const sentences = fullText
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);

    const stopTokens = new Set([
      'fiona',
      'protagonist',
      'player',
      'draco',
      'malfoy',
      'hermione',
      'granger',
      'harry',
      'potter',
      'professor',
      'hogwarts',
      'yesterday',
      'tonight',
      'today',
      'twice',
      'first',
      'second',
      'class',
      'lesson',
      'event',
      'shared',
      'occurred',
      'together',
      'about',
      'around',
      'after',
      'before',
      'their',
      'there',
    ]);

    for (const ev of historicalEvents) {
      if (ev.category === 'unresolved_task') continue;
      const evSummaryLower = ev.summary.toLowerCase();
      if (todaySummaries.has(evSummaryLower)) continue;

      const evTokens = evSummaryLower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 4 && !stopTokens.has(t));
      if (evTokens.length < 2) continue;

      for (const s of sentences) {
        if (!presentTimeClaimRe.test(s) || pastAnchorRe.test(s)) continue;
        // Skip sentences explicitly talking about remembering/discussing right now without attributing the action to tonight
        if (/\b(?:we(?:'re| are)\s+(?:talking|discussing|recalling)|reminded\s+(?:you|me)\s+(?:of|about)\s+that)\b/i.test(s)) {
          continue;
        }
        const sLower = s.toLowerCase();
        const overlap = evTokens.filter((t) => sLower.includes(t));
        if (overlap.length >= Math.min(3, Math.max(2, Math.ceil(evTokens.length * 0.5)))) {
          const evDateLabel = ev.occurredAt?.inBookDate || ev.inBookDate || 'an earlier date';
          issues.push({
            code: 'temporal_misattribution',
            severity: 'error',
            message: `Text claims historical event ("${ev.summary}", which occurred on ${evDateLabel}) happened today/tonight (${currentStoryDate}). Keep its original historical date (${evDateLabel}) instead of attributing it to today/tonight.`,
            excerpt: s.slice(0, 160),
          });
          break;
        }
      }
      if (issues.some((i) => i.code === 'temporal_misattribution')) break;
    }
  }

  // 7. Schedule Contradiction Check: claiming an already-attended/cancelled lesson today is still upcoming,
  // or claiming another house's exclusive lesson belongs to the protagonist's schedule today.
  if (params.scheduleContext) {
    const sc = params.scheduleContext;
    const remainingSubjectSet = new Set(
      sc.todaysRemainingLessons.map((r) => r.subject.trim().toLowerCase())
    );
    const protagonistSubjectTodaySet = new Set(
      sc.todaysLessons.map((r) => r.subject.trim().toLowerCase())
    );

    const attendedItems: Array<{ subject: string; status: string }> = [
      ...sc.todaysLessons
        .filter((l) => l.alreadyAttendedToday)
        .map((l) => ({ subject: l.subject, status: 'attended' })),
      ...(params.eventLedger || [])
        .filter(
          (ev) =>
            ev.status === 'attended' &&
            (!sc.currentDateIso || !ev.occurrenceDate || ev.occurrenceDate === sc.currentDateIso)
        )
        .map((ev) => ({ subject: ev.subjectOrActivity, status: ev.status })),
    ];

    const seenAttended = new Set<string>();
    for (const attended of attendedItems) {
      const subj = attended.subject.trim();
      const subjLower = subj.toLowerCase();
      if (!subj || seenAttended.has(subjLower)) continue;
      seenAttended.add(subjLower);
      if (remainingSubjectSet.has(subjLower)) continue;
      const subjEsc = subj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const upcomingClaimRe = new RegExp(
        `\\b(?:still\\s+have|haven['’]?t\\s+had|before|heading\\s+to|next\\s+(?:class|lesson)\\s+(?:is|will\\s+be)|upcoming)\\s+(?:our\\s+|your\\s+|my\\s+)?${subjEsc}(?:\\s+(?:class|lesson))?\\s+(?:later\\s+today|today|this\\s+(?:afternoon|evening)|next)\\b`,
        'i'
      );
      const m = fullText.match(upcomingClaimRe);
      if (m) {
        issues.push({
          code: 'schedule_contradiction',
          severity: 'error',
          message: `Text treats ${subj} as still upcoming today, but the Event Ledger already records ${subj} as ${attended.status} earlier today.`,
          excerpt: m[0],
        });
      }
    }

    const cancelledSubjects: string[] = Array.from(
      new Set([
        ...sc.todaysLessons.filter((l) => l.isCancelled).map((l) => l.subject.trim()),
        ...sc.activeExceptionsToday
          .filter((ex) => ex.type === 'cancelled' && ex.subject)
          .map((ex) => ex.subject!.trim()),
      ])
    ).filter(Boolean);

    for (const subj of cancelledSubjects) {
      const subjEsc = subj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const runningClaimRe = new RegExp(
        `\\b(?:sitting\\s+in|attended|started|teaching|heading\\s+into)\\s+(?:the\\s+)?${subjEsc}\\s+(?:class|lesson)\\b`,
        'i'
      );
      const m = fullText.match(runningClaimRe);
      if (m && !/\b(?:cancelled|canceled|instead|empty)\b/i.test(fullText)) {
        issues.push({
          code: 'schedule_contradiction',
          severity: 'error',
          message: `${subj} is marked cancelled on today's schedule, yet the scene treats it as actively running.`,
          excerpt: m[0],
        });
      }
    }

    for (const other of sc.otherHouseLessonsToday || []) {
      const subj = other.subject.trim();
      if (!subj || protagonistSubjectTodaySet.has(subj.toLowerCase())) continue;
      const subjEsc = subj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const claimAsOwnRe = new RegExp(
        `\\b(?:we\\s+have|our\\s+next\\s+(?:class|lesson)\\s+is|on\\s+our\\s+(?:schedule|timetable).*?)\\s+${subjEsc}\\b`,
        'i'
      );
      const m = fullText.match(claimAsOwnRe);
      if (m) {
        issues.push({
          code: 'schedule_contradiction',
          severity: 'error',
          message: `${subj} today is scheduled only for ${other.houses.join('/')} (not ${sc.protagonistHouse || 'the protagonist\'s house'}).`,
          excerpt: m[0],
        });
      }
    }
  }

  // 8. Off-Topic Story Memory Hijack Check:
  // Detect when a character ignores the player's latest statement / active conversational topic
  // and abruptly pivots to an unrelated older Story Memory event or unresolved conflict.
  const presentNamesForContinuity = Array.from(
    new Set(
      [
        ...(params.turn.characters || []).map((c) => c.characterName || c.characterId),
        ...spokenLines.map((l) => l.speaker),
        ...(identity.protagonistName ? [identity.protagonistName] : []),
      ]
        .map((n) => (n || '').trim())
        .filter(Boolean)
    )
  );
  const allKnownNamesForContinuity = Array.from(
    new Set(
      [
        ...(params.characters || []).map((c) => c.name),
        ...presentNamesForContinuity,
        ...(memory?.relationships || []).flatMap((r) => r.participants || []),
        ...(memory?.events || []).flatMap((e) => e.participants || []),
      ]
        .map((n) => (n || '').trim())
        .filter(Boolean)
    )
  );

  const extraCorrectionBlocks: string[] = [];
  if (memory && (params.playerAction || (params.recentHistory && params.recentHistory.length > 0))) {
    const hijackCheck = detectOffTopicMemoryHijack({
      turn: params.turn,
      storyMemory: memory,
      playerAction: params.playerAction,
      recentHistory: params.recentHistory,
      presentCharacterNames: presentNamesForContinuity,
      allKnownCharacterNames: allKnownNamesForContinuity,
      protagonistName: identity.protagonistName,
    });
    if (hijackCheck.detected && hijackCheck.reason) {
      issues.push({
        code: 'off_topic_memory_hijack',
        severity: 'error',
        message: hijackCheck.reason,
        excerpt: hijackCheck.hijackedMemorySummary?.slice(0, 140),
      });
      if (hijackCheck.correctionFeedback) {
        extraCorrectionBlocks.push(hijackCheck.correctionFeedback);
      }
    }
  }

  // 9. Superseded Relationship Dilemma Regression Check:
  // Detect when dialogue treats an already-superseded romantic choice/dilemma as still open
  // despite a later chronological relationship decision/established relationship.
  if (memory) {
    const relRegressionCheck = detectSupersededRelationshipRegression({
      turn: params.turn,
      storyMemory: memory,
      knownCharacterNames: allKnownNamesForContinuity,
    });
    if (relRegressionCheck.detected && relRegressionCheck.reason) {
      issues.push({
        code: 'superseded_relationship_regression',
        severity: 'error',
        message: relRegressionCheck.reason,
        excerpt: relRegressionCheck.supersededSummary?.slice(0, 140),
      });
      if (relRegressionCheck.correctionFeedback) {
        extraCorrectionBlocks.push(relRegressionCheck.correctionFeedback);
      }
    }
  }

  // 10. Player-Character Fact Authority & Agency Check:
  // Detect fabricated unestablished personal/family history attributed to the protagonist
  // and unprompted AI-manufactured spoken dialogue for the player character.
  const playerAuthorityViolations = detectFabricatedProtagonistHistoryAndAgencyViolation({
    turn: params.turn,
    playerCharacterProfile: params.playerCharacterProfile,
    activeBook: params.activeBook,
    storyBibleText: params.storyBibleText,
    storyMemory: memory,
    playerAction: params.playerAction,
    recentHistory: params.recentHistory,
    characters: params.characters,
    protagonistName: identity.protagonistName,
  });
  for (const violation of playerAuthorityViolations) {
    issues.push({
      code: violation.code,
      severity: 'error',
      message: violation.message,
      excerpt: violation.excerpt,
    });
    if (violation.correctionFeedback) {
      extraCorrectionBlocks.push(violation.correctionFeedback);
    }
  }

  const correctionFeedback =
    issues.length > 0
      ? [
          '=== CONTINUITY & PERSPECTIVE CORRECTION REQUIRED (REGENERATE CLEANLY) ===',
          'Your previous draft had the following continuity/perspective errors that MUST be fixed:',
          ...issues.map(
            (iss, idx) =>
              `${idx + 1}. [${iss.code}] ${iss.message}${iss.excerpt ? ` (Excerpt: "${iss.excerpt}")` : ''}`
          ),
          ...(extraCorrectionBlocks.length > 0 ? ['\n' + extraCorrectionBlocks.join('\n\n')] : []),
          'Rewrite the entire JSON response correcting these exact issues while advancing the scene naturally.',
        ].join('\n')
      : '';

  return {
    passed: issues.length === 0,
    issues,
    correctionFeedback,
  };
}
