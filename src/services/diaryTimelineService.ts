import { BookRecord, ImportedStoryRecord, LightingMood, TimeEngineStatus } from '../types/vn';
import { deriveTimeOfDayFromTime, deriveWeekdayFromDate } from './timeEngineService';

export const DEFAULT_PARCHMENT_IMAGE_PATH = '/assets/aistudio/parchment_paper_fc39f694.jpg';
export const DEFAULT_PARCHMENT_BLOB_ID = 'diary_default_parchment_v1';

export type InBookTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';

export interface ParsedCalendarDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface ResolvedInBookTimeline {
  hasExactDate: boolean;
  year?: number;
  month?: number;
  day?: number;
  weekday?: string;
  currentTime?: string;
  timeOfDay: InBookTimeOfDay | null;
  timelineStatus?: TimeEngineStatus;
  formattedTimestamp: string;
  source:
    | 'time_engine'
    | 'story_timeline'
    | 'recent_turns'
    | 'story_memory'
    | 'story_bible'
    | 'unavailable';
}

const MONTH_ABBREVIATIONS = [
  'Jan.',
  'Feb.',
  'Mar.',
  'Apr.',
  'May',
  'Jun.',
  'Jul.',
  'Aug.',
  'Sep.',
  'Oct.',
  'Nov.',
  'Dec.',
];

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function isValidGregorianDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1 || year > 9999) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCFullYear(year);
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Calculates the exact Gregorian calendar weekday for a given fictional date.
 */
export function computeGregorianWeekday(year: number, month: number, day: number): string {
  if (!isValidGregorianDate(year, month, day)) {
    return '';
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCFullYear(year);
  return WEEKDAY_NAMES[d.getUTCDay()] || '';
}

export function formatDiaryMonthDayYear(year: number, month: number, day: number): string {
  const abbr = MONTH_ABBREVIATIONS[month - 1] || '';
  if (!abbr) return `${year}-${month}-${day}`;
  return `${abbr} ${day}, ${year}`;
}

/**
 * Parses explicit fictional calendar dates from structured fields or narrative text.
 * Supports:
 * - YYYY-MM-DD / YYYY/MM/DD
 * - Month Day, Year (e.g. "September 1, 1995", "Sep. 1st, 1995")
 * - Day Month Year (e.g. "1 September 1995", "1st of September, 1995")
 * - Month Day / Day Month when `fallbackYear` is explicitly provided
 */
export function parseFictionalCalendarDate(
  input: string | undefined | null,
  fallbackYear?: number
): ParsedCalendarDate | null {
  if (!input || typeof input !== 'string') return null;
  const text = input.trim();
  if (!text) return null;

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    if (isValidGregorianDate(year, month, day)) {
      return { year, month, day };
    }
  }

  const monthPattern =
    '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sept?\\.?|Oct\\.?|Nov\\.?|Dec\\.?)';

  // 2. Month Day, Year (e.g. "September 1, 1995" or "Sep. 1st, 1995")
  const mdyRegex = new RegExp(
    `\\b(${monthPattern})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,|\\s)+(\\d{3,4})\\b`,
    'i'
  );
  const mdyMatch = text.match(mdyRegex);
  if (mdyMatch) {
    const monthKey = mdyMatch[1].replace(/\./g, '').toLowerCase();
    const month = MONTH_NAME_TO_NUMBER[monthKey];
    const day = parseInt(mdyMatch[2], 10);
    const year = parseInt(mdyMatch[3], 10);
    if (month && isValidGregorianDate(year, month, day)) {
      return { year, month, day };
    }
  }

  // 3. Day [of] Month[,] Year (e.g. "1st of September, 1995", "1 September 1995")
  const dmyRegex = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthPattern})(?:,|\\s)+(\\d{3,4})\\b`,
    'i'
  );
  const dmyMatch = text.match(dmyRegex);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const monthKey = dmyMatch[2].replace(/\./g, '').toLowerCase();
    const month = MONTH_NAME_TO_NUMBER[monthKey];
    const year = parseInt(dmyMatch[3], 10);
    if (month && isValidGregorianDate(year, month, day)) {
      return { year, month, day };
    }
  }

  // 4. Month Day or Day Month when explicit fallbackYear is known
  if (fallbackYear && Number.isInteger(fallbackYear) && fallbackYear > 0) {
    const mdNoYearRegex = new RegExp(
      `\\b(${monthPattern})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`,
      'i'
    );
    const mdMatch = text.match(mdNoYearRegex);
    if (mdMatch) {
      const monthKey = mdMatch[1].replace(/\./g, '').toLowerCase();
      const month = MONTH_NAME_TO_NUMBER[monthKey];
      const day = parseInt(mdMatch[2], 10);
      if (month && isValidGregorianDate(fallbackYear, month, day)) {
        return { year: fallbackYear, month, day };
      }
    }

    const dmNoYearRegex = new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthPattern})\\b`,
      'i'
    );
    const dmMatch = text.match(dmNoYearRegex);
    if (dmMatch) {
      const day = parseInt(dmMatch[1], 10);
      const monthKey = dmMatch[2].replace(/\./g, '').toLowerCase();
      const month = MONTH_NAME_TO_NUMBER[monthKey];
      if (month && isValidGregorianDate(fallbackYear, month, day)) {
        return { year: fallbackYear, month, day };
      }
    }
  }

  return null;
}

function detectTimeOfDayFromText(text: string | undefined | null): InBookTimeOfDay | null {
  if (!text || typeof text !== 'string') return null;
  const lower = text.toLowerCase();

  // Check explicit time-of-day phrases; match the last occurrence if multiple appear in a passage
  const cues: Array<{ regex: RegExp; period: InBookTimeOfDay }> = [
    {
      regex: /\b(?:early morning|this morning|morning|dawn|daybreak|sunrise|breakfast)\b/g,
      period: 'morning',
    },
    {
      regex: /\b(?:this afternoon|late afternoon|early afternoon|afternoon|midday|noon|lunchtime)\b/g,
      period: 'afternoon',
    },
    {
      regex: /\b(?:this evening|late evening|early evening|evening|dusk|sunset|twilight|supper|dinner)\b/g,
      period: 'evening',
    },
    {
      regex: /\b(?:tonight|late at night|past midnight|midnight|curfew|moonlight|dead of night|nighttime|night)\b/g,
      period: 'night',
    },
  ];

  let latestIdx = -1;
  let matchedPeriod: InBookTimeOfDay | null = null;
  for (const cue of cues) {
    let m: RegExpExecArray | null;
    while ((m = cue.regex.exec(lower)) !== null) {
      if (m.index >= latestIdx) {
        latestIdx = m.index;
        matchedPeriod = cue.period;
      }
    }
  }
  return matchedPeriod;
}

function mapUnambiguousLightingToTimeOfDay(
  lighting?: LightingMood | null
): InBookTimeOfDay | null {
  if (lighting === 'sunset') return 'evening';
  if (lighting === 'night') return 'night';
  // 'day', 'dim', and 'dungeon' are ambiguous regarding morning vs afternoon or indoor lighting
  return null;
}

/**
 * Infers in-book time of day strictly from explicit book timeline settings,
 * current continuation scene, recent story turns, or unambiguous scene lighting.
 * Never fabricates a time of day when unknown/ambiguous.
 */
export function inferInBookTimeOfDay(
  book?: BookRecord | null,
  story?: ImportedStoryRecord | null
): InBookTimeOfDay | null {
  if (book?.storyTimeline?.currentTimeOfDay) {
    return book.storyTimeline.currentTimeOfDay;
  }

  const cpText = [
    story?.continuationPoint?.narration,
    story?.continuationPoint?.lastDialogue,
  ]
    .filter(Boolean)
    .join(' ');
  const fromCp = detectTimeOfDayFromText(cpText);
  if (fromCp) return fromCp;

  const messages = story?.parsedMessages || [];
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - 4); i--) {
    const msg = messages[i];
    if (!msg || msg.classification === 'system_instruction' || msg.classification === 'story_bible') {
      continue;
    }
    const combined = [msg.narrative, msg.content].filter(Boolean).join(' ');
    const found = detectTimeOfDayFromText(combined);
    if (found) return found;
  }

  const fromLighting = mapUnambiguousLightingToTimeOfDay(story?.continuationPoint?.lighting);
  if (fromLighting) return fromLighting;

  return null;
}

/**
 * Resolves the current fictional in-book date and time of day from book/story state.
 * Never uses the real-world system clock (`new Date()`) for story dates.
 */
export function resolveCurrentInBookTimeline(
  book?: BookRecord | null,
  story?: ImportedStoryRecord | null
): ResolvedInBookTimeline {
  // 0. Authoritative Time Engine (preferred single source of truth when present)
  if (book?.timeEngine?.currentDate) {
    const te = book.timeEngine;
    const fallbackYear = book?.storyTimeline?.currentStoryYear;
    const parsedTe = parseFictionalCalendarDate(te.currentDate, fallbackYear);
    if (parsedTe) {
      const weekday =
        te.currentWeekday ||
        deriveWeekdayFromDate(te.currentDate, fallbackYear) ||
        computeGregorianWeekday(parsedTe.year, parsedTe.month, parsedTe.day);
      const timeOfDay =
        te.timeOfDay ||
        (te.currentTime ? deriveTimeOfDayFromTime(te.currentTime) : null) ||
        book.storyTimeline?.currentTimeOfDay ||
        null;
      const datePart = formatDiaryMonthDayYear(parsedTe.year, parsedTe.month, parsedTe.day);
      const parts = [datePart];
      if (weekday) parts.push(weekday);
      if (te.currentTime) parts.push(te.currentTime);
      if (timeOfDay) parts.push(timeOfDay);
      return {
        hasExactDate: true,
        year: parsedTe.year,
        month: parsedTe.month,
        day: parsedTe.day,
        weekday,
        ...(te.currentTime ? { currentTime: te.currentTime } : {}),
        timeOfDay,
        timelineStatus: te.timelineStatus,
        formattedTimestamp: parts.join(', '),
        source: 'time_engine',
      };
    }
  }

  const timeOfDay = inferInBookTimeOfDay(book, story);
  const explicitYear = book?.storyTimeline?.currentStoryYear;

  let parsedDate: ParsedCalendarDate | null = null;
  let source: ResolvedInBookTimeline['source'] = 'unavailable';

  // 1. Explicit StoryTimelineConfig.currentStoryDate
  if (book?.storyTimeline?.currentStoryDate) {
    parsedDate = parseFictionalCalendarDate(book.storyTimeline.currentStoryDate, explicitYear);
    if (parsedDate) {
      source = 'story_timeline';
    }
  }

  // 2. Continuation point & recent story turns (newest -> oldest)
  if (!parsedDate && story) {
    const cpCombined = [
      story.continuationPoint?.narration,
      story.continuationPoint?.lastDialogue,
    ]
      .filter(Boolean)
      .join(' ');
    parsedDate = parseFictionalCalendarDate(cpCombined, explicitYear);
    if (parsedDate) {
      source = 'recent_turns';
    }
  }

  if (!parsedDate && story?.parsedMessages?.length) {
    for (let i = story.parsedMessages.length - 1; i >= 0; i--) {
      const msg = story.parsedMessages[i];
      if (!msg || msg.classification === 'system_instruction') continue;
      const combined = [msg.narrative, msg.content].filter(Boolean).join(' ');
      parsedDate = parseFictionalCalendarDate(combined, explicitYear);
      if (parsedDate) {
        source = 'recent_turns';
        break;
      }
    }
  }

  // 3. Persistent StoryMemory facts / events / agreements
  if (!parsedDate && story?.storyMemory) {
    const memCandidates: string[] = [];
    for (const ev of story.storyMemory.events || []) {
      if (ev.summary) memCandidates.push(ev.summary);
      if (ev.evidenceQuote) memCandidates.push(ev.evidenceQuote);
    }
    for (const fact of story.storyMemory.facts || []) {
      if (fact.summary) memCandidates.push(fact.summary);
      if (fact.details) memCandidates.push(fact.details);
    }
    for (const agr of story.storyMemory.agreements || []) {
      if (agr.summary) memCandidates.push(agr.summary);
    }
    for (let i = memCandidates.length - 1; i >= 0; i--) {
      parsedDate = parseFictionalCalendarDate(memCandidates[i], explicitYear);
      if (parsedDate) {
        source = 'story_memory';
        break;
      }
    }
  }

  // 4. Story Bible / Book metadata fallback
  if (!parsedDate) {
    const bibleCandidates = [
      story?.editedStoryBibleText,
      story?.originalStoryBibleText,
      story?.editableSummary,
      book?.description,
      book?.currentChapter,
    ];
    for (const candidate of bibleCandidates) {
      parsedDate = parseFictionalCalendarDate(candidate, explicitYear);
      if (parsedDate) {
        source = 'story_bible';
        break;
      }
    }
  }

  if (parsedDate) {
    const weekday = computeGregorianWeekday(parsedDate.year, parsedDate.month, parsedDate.day);
    const datePart = formatDiaryMonthDayYear(parsedDate.year, parsedDate.month, parsedDate.day);
    const parts = [datePart];
    if (weekday) parts.push(weekday);
    if (timeOfDay) parts.push(timeOfDay);

    return {
      hasExactDate: true,
      year: parsedDate.year,
      month: parsedDate.month,
      day: parsedDate.day,
      weekday,
      timeOfDay,
      formattedTimestamp: parts.join(', '),
      source,
    };
  }

  // Clean neutral fallback when exact calendar date is unavailable
  const fallbackParts: string[] = [];
  if (book?.storyTimeline?.currentYearLabel) {
    fallbackParts.push(book.storyTimeline.currentYearLabel);
  } else if (explicitYear) {
    fallbackParts.push(`Year ${explicitYear}`);
  }
  if (timeOfDay) {
    fallbackParts.push(timeOfDay);
  }

  return {
    hasExactDate: false,
    year: explicitYear,
    timeOfDay,
    formattedTimestamp:
      fallbackParts.length > 0 ? fallbackParts.join(', ') : 'Timeline date not set',
    source: fallbackParts.length > 0 ? 'story_timeline' : 'unavailable',
  };
}

export interface AtTimeReplacementResult {
  nextText: string;
  nextSelectionStart: number;
  nextSelectionEnd: number;
  replacedCount: number;
}

/**
 * Replaces all `@time` shortcut tokens (case-insensitive) in `value` with `formattedTimestamp`,
 * adjusting cursor selection offsets cleanly so the caret lands immediately after the inserted text.
 */
export function applyAtTimeShortcutOnTextChange(params: {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  formattedTimestamp: string;
}): AtTimeReplacementResult {
  const { value, selectionStart, selectionEnd, formattedTimestamp } = params;
  const regex = /@time/gi;
  if (!regex.test(value)) {
    return {
      nextText: value,
      nextSelectionStart: selectionStart,
      nextSelectionEnd: selectionEnd,
      replacedCount: 0,
    };
  }

  regex.lastIndex = 0;
  let result = '';
  let lastIndex = 0;
  let nextStart = selectionStart;
  let nextEnd = selectionEnd;
  let replacedCount = 0;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(value)) !== null) {
    const matchStart = match.index;
    const matchLen = match[0].length; // 5
    const matchEnd = matchStart + matchLen;
    const delta = formattedTimestamp.length - matchLen;

    result += value.slice(lastIndex, matchStart) + formattedTimestamp;
    lastIndex = matchEnd;
    replacedCount++;

    // Shift original selection positions relative to the unmodified string
    if (selectionStart >= matchEnd) {
      nextStart += delta;
    } else if (selectionStart > matchStart) {
      nextStart = matchStart + formattedTimestamp.length + (nextStart - selectionStart);
    }

    if (selectionEnd >= matchEnd) {
      nextEnd += delta;
    } else if (selectionEnd > matchStart) {
      nextEnd = matchStart + formattedTimestamp.length + (nextEnd - selectionEnd);
    }
  }

  result += value.slice(lastIndex);

  return {
    nextText: result,
    nextSelectionStart: Math.max(0, Math.min(result.length, nextStart)),
    nextSelectionEnd: Math.max(0, Math.min(result.length, nextEnd)),
    replacedCount,
  };
}

/**
 * Inserts `formattedTimestamp` directly at the current cursor / selection range.
 */
export function insertTimestampAtSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  formattedTimestamp: string
): AtTimeReplacementResult {
  const safeStart = Math.max(0, Math.min(value.length, selectionStart));
  const safeEnd = Math.max(safeStart, Math.min(value.length, selectionEnd));
  const nextText =
    value.slice(0, safeStart) + formattedTimestamp + value.slice(safeEnd);
  const caretPos = safeStart + formattedTimestamp.length;
  return {
    nextText,
    nextSelectionStart: caretPos,
    nextSelectionEnd: caretPos,
    replacedCount: 1,
  };
}
