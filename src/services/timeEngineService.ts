import {
  BookRecord,
  BookTimeEngineState,
  BookWeekday,
  ImportedStoryRecord,
  StoryTimelineConfig,
  StoryTurn,
  TimeEngineStatus,
  TimelineTransitionDecision,
  TimelineTransitionRecord,
  TimelineTransitionSource,
  TurnTimeProposal,
} from '../types/vn';
import {
  computeGregorianWeekday,
  formatDiaryMonthDayYear,
  InBookTimeOfDay,
  parseFictionalCalendarDate,
  resolveCurrentInBookTimeline,
} from './diaryTimelineService';

export const BOOK_WEEKDAYS: BookWeekday[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const TIME_OF_DAY_ORDER: Record<InBookTimeOfDay, number> = {
  morning: 0,
  afternoon: 1,
  evening: 2,
  night: 3,
};

export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function normalizeToIsoDate(
  input?: string | null,
  fallbackYear?: number
): string | undefined {
  if (!input || typeof input !== 'string') return undefined;
  const parsed = parseFictionalCalendarDate(input, fallbackYear);
  if (!parsed) return undefined;
  return formatIsoDate(parsed.year, parsed.month, parsed.day);
}

export function formatDisplayDateFromIso(
  dateInput?: string | null,
  fallbackYear?: number
): string | undefined {
  if (!dateInput) return undefined;
  const parsed = parseFictionalCalendarDate(dateInput, fallbackYear);
  if (!parsed) return dateInput.trim() || undefined;
  return formatDiaryMonthDayYear(parsed.year, parsed.month, parsed.day);
}

export function deriveWeekdayFromDate(
  dateInput?: string | null,
  fallbackYear?: number
): BookWeekday | undefined {
  if (!dateInput) return undefined;
  const parsed = parseFictionalCalendarDate(dateInput, fallbackYear);
  if (!parsed) return undefined;
  const wd = computeGregorianWeekday(parsed.year, parsed.month, parsed.day);
  return BOOK_WEEKDAYS.includes(wd as BookWeekday) ? (wd as BookWeekday) : undefined;
}

export function shiftIsoDateByDays(
  dateInput: string | undefined | null,
  deltaDays: number,
  fallbackYear?: number
): string | undefined {
  const parsed = parseFictionalCalendarDate(dateInput, fallbackYear);
  if (!parsed) return undefined;
  // Re-construct properly for year boundaries when parsed.year < 100 or normal 4-digit years
  const utcBase = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
  const shifted = new Date(utcBase + deltaDays * 86_400_000);
  if (parsed.year < 100) {
    shifted.setUTCFullYear(parsed.year);
  }
  return formatIsoDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate()
  );
}

export function parseTimeToMinutes(timeStr?: string | null): number | null {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const trimmed = timeStr.trim();
  // Match 24h HH:mm or 12h h:mm AM/PM
  const amPmMatch = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (amPmMatch) {
    let h = parseInt(amPmMatch[1], 10);
    const m = parseInt(amPmMatch[2], 10);
    const mer = amPmMatch[3].toUpperCase();
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (mer === 'AM') {
      if (h === 12) h = 0;
    } else {
      if (h !== 12) h += 12;
    }
    return h * 60 + m;
  }

  const m24 = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!m24) return null;
  const h = parseInt(m24[1], 10);
  const m = parseInt(m24[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function minutesToTime24(totalMinutes: number): string {
  const norm = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function normalizeTime24(timeStr?: string | null): string | undefined {
  const mins = parseTimeToMinutes(timeStr);
  return mins !== null ? minutesToTime24(mins) : undefined;
}

export function deriveTimeOfDayFromTime(timeStr?: string | null): InBookTimeOfDay | undefined {
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return undefined;
  if (mins >= 5 * 60 && mins < 12 * 60) return 'morning';
  if (mins >= 12 * 60 && mins < 17 * 60) return 'afternoon';
  if (mins >= 17 * 60 && mins < 21 * 60) return 'evening';
  return 'night';
}

export function defaultTimeForTimeOfDay(period: InBookTimeOfDay): string {
  switch (period) {
    case 'morning':
      return '09:00';
    case 'afternoon':
      return '13:30';
    case 'evening':
      return '18:30';
    case 'night':
      return '21:30';
  }
}

function makeTransitionRecord(params: {
  prev: BookTimeEngineState;
  nextDate?: string;
  nextTime?: string;
  nextTimeOfDay?: InBookTimeOfDay;
  reason: string;
  source: TimelineTransitionSource;
  status: TimelineTransitionDecision;
  sourceTurnId?: string;
  note?: string;
  timestamp?: number;
}): TimelineTransitionRecord {
  const ts = params.timestamp ?? Date.now();
  return {
    id: `tlog_${ts}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: ts,
    ...(params.prev.currentDate ? { previousDate: params.prev.currentDate } : {}),
    ...(params.prev.currentTime ? { previousTime: params.prev.currentTime } : {}),
    ...(params.prev.timeOfDay ? { previousTimeOfDay: params.prev.timeOfDay } : {}),
    ...(params.nextDate ? { newDate: params.nextDate } : {}),
    ...(params.nextTime ? { newTime: params.nextTime } : {}),
    ...(params.nextTimeOfDay ? { newTimeOfDay: params.nextTimeOfDay } : {}),
    reason: params.reason,
    source: params.source,
    status: params.status,
    ...(params.sourceTurnId ? { sourceTurnId: params.sourceTurnId } : {}),
    ...(params.note ? { note: params.note } : {}),
  };
}

function appendHistory(
  history: TimelineTransitionRecord[] | undefined,
  entry: TimelineTransitionRecord
): TimelineTransitionRecord[] {
  return [...(history || []), entry].slice(-100);
}

export function createInitialTimeEngineState(params: {
  bookId: string;
  currentDate?: string;
  currentTime?: string;
  timeOfDay?: InBookTimeOfDay;
  currentLocation?: string;
  timelineStatus?: TimeEngineStatus;
  source?: TimelineTransitionSource;
  sourceTurnId?: string;
  fallbackYear?: number;
}): BookTimeEngineState {
  const now = Date.now();
  const isoDate = normalizeToIsoDate(params.currentDate, params.fallbackYear);
  const weekday = isoDate ? deriveWeekdayFromDate(isoDate) : undefined;
  const normTime = normalizeTime24(params.currentTime);
  const period = params.timeOfDay || (normTime ? deriveTimeOfDayFromTime(normTime) : undefined);
  const status: TimeEngineStatus = params.timelineStatus || (isoDate ? 'confirmed' : 'uncertain');
  const source: TimelineTransitionSource = params.source || 'application';

  return {
    bookId: params.bookId,
    ...(isoDate ? { currentDate: isoDate } : {}),
    ...(weekday ? { currentWeekday: weekday } : {}),
    ...(normTime ? { currentTime: normTime } : {}),
    ...(period ? { timeOfDay: period } : {}),
    ...(params.currentLocation ? { currentLocation: params.currentLocation } : {}),
    timelineStatus: status,
    ...(isoDate || normTime || period
      ? {
          lastConfirmedUpdate: {
            ...(isoDate ? { currentDate: isoDate } : {}),
            ...(normTime ? { currentTime: normTime } : {}),
            ...(period ? { timeOfDay: period } : {}),
            timestamp: now,
            ...(params.sourceTurnId ? { sourceTurnId: params.sourceTurnId } : {}),
          },
        }
      : {}),
    lastUpdatedBy: source,
    ...(params.sourceTurnId ? { sourceTurnId: params.sourceTurnId } : {}),
    timelineHistory: [],
    migrationVersion: 1,
  };
}

/**
 * Deterministically advances the authoritative clock by `deltaMinutes`,
 * rolling cleanly across midnight (23:59 -> 00:00) and multi-day calendar boundaries.
 */
export function advanceBookTimeByMinutes(
  state: BookTimeEngineState,
  deltaMinutes: number,
  options: {
    reason: string;
    source?: TimelineTransitionSource;
    sourceTurnId?: string;
    timestamp?: number;
  }
): BookTimeEngineState {
  const ts = options.timestamp ?? Date.now();
  const source = options.source || 'application';
  if (!Number.isFinite(deltaMinutes) || deltaMinutes <= 0) {
    const rec = makeTransitionRecord({
      prev: state,
      nextDate: state.currentDate,
      nextTime: state.currentTime,
      nextTimeOfDay: state.timeOfDay,
      reason: options.reason || 'Zero or invalid minute delta ignored',
      source,
      status: 'rejected',
      sourceTurnId: options.sourceTurnId,
      timestamp: ts,
    });
    return { ...state, timelineHistory: appendHistory(state.timelineHistory, rec) };
  }

  const baseMins =
    parseTimeToMinutes(state.currentTime) ??
    parseTimeToMinutes(defaultTimeForTimeOfDay(state.timeOfDay || 'morning')) ??
    9 * 60;
  const total = baseMins + Math.round(deltaMinutes);
  const dayDelta = Math.floor(total / 1440);
  const nextTime = minutesToTime24(total);
  const nextTimeOfDay = deriveTimeOfDayFromTime(nextTime) || state.timeOfDay;
  const nextDate =
    dayDelta > 0 && state.currentDate
      ? shiftIsoDateByDays(state.currentDate, dayDelta) || state.currentDate
      : state.currentDate;
  const nextWeekday = nextDate ? deriveWeekdayFromDate(nextDate) : state.currentWeekday;
  const nextStatus: TimeEngineStatus = source === 'user' || source === 'application' ? 'confirmed' : 'confirmed';

  const rec = makeTransitionRecord({
    prev: state,
    nextDate,
    nextTime,
    nextTimeOfDay,
    reason: options.reason,
    source,
    status: 'accepted',
    sourceTurnId: options.sourceTurnId,
    timestamp: ts,
  });

  return {
    ...state,
    ...(nextDate ? { currentDate: nextDate } : {}),
    ...(nextWeekday ? { currentWeekday: nextWeekday } : {}),
    currentTime: nextTime,
    ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
    timelineStatus: nextStatus,
    lastConfirmedUpdate: {
      ...(nextDate ? { currentDate: nextDate } : {}),
      currentTime: nextTime,
      ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
      timestamp: ts,
      ...(options.sourceTurnId ? { sourceTurnId: options.sourceTurnId } : {}),
    },
    lastUpdatedBy: source,
    ...(options.sourceTurnId ? { sourceTurnId: options.sourceTurnId } : {}),
    timelineHistory: appendHistory(state.timelineHistory, rec),
  };
}

/**
 * Deterministically advances the authoritative calendar by `deltaDays`,
 * honoring month lengths, leap years, and year rollovers.
 */
export function advanceBookDays(
  state: BookTimeEngineState,
  deltaDays: number,
  options: {
    targetTime?: string;
    targetTimeOfDay?: InBookTimeOfDay;
    reason: string;
    source?: TimelineTransitionSource;
    sourceTurnId?: string;
    timestamp?: number;
  }
): BookTimeEngineState {
  const ts = options.timestamp ?? Date.now();
  const source = options.source || 'application';

  if (!Number.isFinite(deltaDays) || deltaDays < 0 || !state.currentDate) {
    const rec = makeTransitionRecord({
      prev: state,
      nextDate: state.currentDate,
      nextTime: state.currentTime,
      nextTimeOfDay: state.timeOfDay,
      reason: !state.currentDate
        ? `Cannot advance days (${deltaDays}) without an established calendar date`
        : options.reason,
      source,
      status: 'rejected',
      sourceTurnId: options.sourceTurnId,
      timestamp: ts,
    });
    return { ...state, timelineHistory: appendHistory(state.timelineHistory, rec) };
  }

  const nextDate = shiftIsoDateByDays(state.currentDate, Math.round(deltaDays));
  if (!nextDate) {
    return state;
  }
  const nextWeekday = deriveWeekdayFromDate(nextDate);
  const explicitTargetTime = normalizeTime24(options.targetTime);
  const nextTimeOfDay =
    options.targetTimeOfDay ||
    (explicitTargetTime ? deriveTimeOfDayFromTime(explicitTargetTime) : undefined) ||
    (deltaDays > 0 ? 'morning' : state.timeOfDay);
  const nextTime =
    explicitTargetTime ||
    (options.targetTimeOfDay ? defaultTimeForTimeOfDay(options.targetTimeOfDay) : undefined) ||
    (deltaDays > 0 ? defaultTimeForTimeOfDay(nextTimeOfDay || 'morning') : state.currentTime);

  const rec = makeTransitionRecord({
    prev: state,
    nextDate,
    nextTime,
    nextTimeOfDay,
    reason: options.reason,
    source,
    status: 'accepted',
    sourceTurnId: options.sourceTurnId,
    timestamp: ts,
  });

  return {
    ...state,
    currentDate: nextDate,
    ...(nextWeekday ? { currentWeekday: nextWeekday } : {}),
    ...(nextTime ? { currentTime: nextTime } : {}),
    ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
    timelineStatus: 'confirmed',
    lastConfirmedUpdate: {
      currentDate: nextDate,
      ...(nextTime ? { currentTime: nextTime } : {}),
      ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
      timestamp: ts,
      ...(options.sourceTurnId ? { sourceTurnId: options.sourceTurnId } : {}),
    },
    lastUpdatedBy: source,
    ...(options.sourceTurnId ? { sourceTurnId: options.sourceTurnId } : {}),
    timelineHistory: appendHistory(state.timelineHistory, rec),
  };
}

/**
 * Updates time of day on the SAME calendar date unless `rollDayIfEarlier` is explicitly true.
 */
export function setSameDayTimeOrPeriod(
  state: BookTimeEngineState,
  update: {
    targetTime?: string;
    targetTimeOfDay?: InBookTimeOfDay;
    currentLocation?: string;
    reason: string;
    source?: TimelineTransitionSource;
    sourceTurnId?: string;
    timestamp?: number;
  }
): BookTimeEngineState {
  const ts = update.timestamp ?? Date.now();
  const source = update.source || 'application';
  const normTime = normalizeTime24(update.targetTime);
  const nextTimeOfDay =
    update.targetTimeOfDay ||
    (normTime ? deriveTimeOfDayFromTime(normTime) : undefined) ||
    state.timeOfDay;
  const nextTime =
    normTime ||
    (update.targetTimeOfDay && update.targetTimeOfDay !== state.timeOfDay
      ? defaultTimeForTimeOfDay(update.targetTimeOfDay)
      : state.currentTime);

  const rec = makeTransitionRecord({
    prev: state,
    nextDate: state.currentDate,
    nextTime,
    nextTimeOfDay,
    reason: update.reason,
    source,
    status: 'accepted',
    sourceTurnId: update.sourceTurnId,
    timestamp: ts,
  });

  return {
    ...state,
    ...(nextTime ? { currentTime: nextTime } : {}),
    ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
    ...(update.currentLocation ? { currentLocation: update.currentLocation } : {}),
    timelineStatus: state.currentDate ? 'confirmed' : state.timelineStatus,
    lastConfirmedUpdate: {
      ...(state.currentDate ? { currentDate: state.currentDate } : {}),
      ...(nextTime ? { currentTime: nextTime } : {}),
      ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
      timestamp: ts,
      ...(update.sourceTurnId ? { sourceTurnId: update.sourceTurnId } : {}),
    },
    lastUpdatedBy: source,
    ...(update.sourceTurnId ? { sourceTurnId: update.sourceTurnId } : {}),
    timelineHistory: appendHistory(state.timelineHistory, rec),
  };
}

/**
 * Sets an explicit calendar date & optional time/location (e.g. from user edit in Timeline & Schedule UI).
 */
export function setExplicitClockState(
  state: BookTimeEngineState,
  update: {
    currentDate?: string;
    currentTime?: string;
    timeOfDay?: InBookTimeOfDay;
    currentLocation?: string;
    reason?: string;
    source?: TimelineTransitionSource;
    sourceTurnId?: string;
    fallbackYear?: number;
  }
): BookTimeEngineState {
  const ts = Date.now();
  const source = update.source || 'user';
  const nextDate =
    update.currentDate !== undefined
      ? normalizeToIsoDate(update.currentDate, update.fallbackYear) || state.currentDate
      : state.currentDate;
  const nextWeekday = nextDate ? deriveWeekdayFromDate(nextDate) : state.currentWeekday;
  const nextTime =
    update.currentTime !== undefined
      ? normalizeTime24(update.currentTime) ?? state.currentTime
      : state.currentTime;
  const nextTimeOfDay =
    update.timeOfDay ||
    (update.currentTime !== undefined && nextTime ? deriveTimeOfDayFromTime(nextTime) : undefined) ||
    state.timeOfDay;

  const rec = makeTransitionRecord({
    prev: state,
    nextDate,
    nextTime,
    nextTimeOfDay,
    reason: update.reason || 'Manual authoritative clock update',
    source,
    status: 'accepted',
    sourceTurnId: update.sourceTurnId,
    timestamp: ts,
  });

  return {
    ...state,
    ...(nextDate ? { currentDate: nextDate } : {}),
    ...(nextWeekday ? { currentWeekday: nextWeekday } : {}),
    ...(nextTime ? { currentTime: nextTime } : {}),
    ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
    ...(update.currentLocation !== undefined ? { currentLocation: update.currentLocation } : {}),
    timelineStatus: nextDate ? 'confirmed' : 'uncertain',
    lastConfirmedUpdate: {
      ...(nextDate ? { currentDate: nextDate } : {}),
      ...(nextTime ? { currentTime: nextTime } : {}),
      ...(nextTimeOfDay ? { timeOfDay: nextTimeOfDay } : {}),
      timestamp: ts,
      ...(update.sourceTurnId ? { sourceTurnId: update.sourceTurnId } : {}),
    },
    lastUpdatedBy: source,
    ...(update.sourceTurnId ? { sourceTurnId: update.sourceTurnId } : {}),
    timelineHistory: appendHistory(state.timelineHistory, rec),
  };
}

export interface NarrativeTimeCueResult {
  kind:
    | 'none'
    | 'advance_minutes'
    | 'advance_days'
    | 'set_time_of_day'
    | 'explicit_date'
    | 'ambiguous';
  minutesDelta?: number;
  daysDelta?: number;
  targetTime?: string;
  targetTimeOfDay?: InBookTimeOfDay;
  targetDateIso?: string;
  reason: string;
}

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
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
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  'forty-five': 45,
  fifty: 50,
};

function parseCountToken(raw: string): number | null {
  const clean = raw.trim().toLowerCase();
  if (/^\d+$/.test(clean)) return parseInt(clean, 10);
  return WORD_NUMBERS[clean] ?? null;
}

/**
 * Conservatively analyzes narrative/player text for EXPLICIT passage of time.
 * - Rejects vague transitions like `"later"` or `"after a while"` as `'ambiguous'` without shifting dates.
 * - Ignores purely conversational mentions of past or future dates (e.g. `"yesterday"`, `"tomorrow's class"`).
 */
export function parseNarrativeTimeTransition(params: {
  text?: string;
  playerAction?: string;
  currentState: BookTimeEngineState;
  fallbackYear?: number;
}): NarrativeTimeCueResult {
  const combined = [params.playerAction, params.text].filter(Boolean).join('\n').trim();
  if (!combined) {
    return { kind: 'none', reason: 'No text to analyze' };
  }

  // Strip quoted dialogue when checking for narrative time skips so "remember tomorrow's Charms" or "meet me later" in speech doesn't falsely warp the clock
  const nonDialogueText = combined
    .replace(/"[^"\n]{0,400}"/g, ' ')
    .replace(/“[^”\n]{0,400}”/g, ' ')
    .trim();
  const scanTarget = nonDialogueText || combined;

  // 1. Multi-day explicit narrative skips (non-recall)
  const multiDayMatch = scanTarget.match(
    /\b(\d+|one|two|three|four|five|six|seven|a\s+couple\s+of|a\s+few)\s+days?\s+(?:later|passed|afterward|afterwards)\b/i
  );
  if (multiDayMatch && !/\b(?:remember(?:ed|ing)?|ago|earlier)\b/i.test(scanTarget)) {
    const rawNum = multiDayMatch[1].toLowerCase();
    const days = rawNum.includes('couple') ? 2 : rawNum.includes('few') ? 3 : parseCountToken(rawNum) ?? 1;
    if (days >= 1 && days <= 365) {
      return {
        kind: 'advance_days',
        daysDelta: days,
        targetTimeOfDay: 'morning',
        reason: `Explicit multi-day narrative transition ("${multiDayMatch[0]}")`,
      };
    }
  }

  if (/\b(?:a\s+week|one\s+week)\s+later\b/i.test(scanTarget)) {
    return {
      kind: 'advance_days',
      daysDelta: 7,
      targetTimeOfDay: 'morning',
      reason: 'Explicit one-week narrative time skip',
    };
  }

  // 2. Explicit next-day / overnight narrative transitions (excluding recall/anticipation)
  const nextDayMatch = scanTarget.match(
    /\b(?:the\s+next\s+(morning|afternoon|evening|day)|next\s+(morning|afternoon|evening)|the\s+following\s+(morning|afternoon|evening|day)|dawn\s+of\s+the\s+next\s+day|woke\s+(?:up\s+)?the\s+next\s+(?:morning|day))\b/i
  );
  if (
    nextDayMatch &&
    !/\b(?:until\s+the\s+next|see\s+you\s+next|before\s+the\s+next|planning\s+for\s+the\s+next|remember(?:ed|ing)?)\b/i.test(
      scanTarget
    )
  ) {
    const periodRaw = (nextDayMatch[1] || nextDayMatch[2] || nextDayMatch[3] || 'morning').toLowerCase();
    const targetPeriod: InBookTimeOfDay =
      periodRaw === 'afternoon' || periodRaw === 'evening' ? periodRaw : 'morning';
    return {
      kind: 'advance_days',
      daysDelta: 1,
      targetTimeOfDay: targetPeriod,
      reason: `Explicit overnight / next-day transition ("${nextDayMatch[0]}")`,
    };
  }

  // 3. Explicit minute/hour increments
  if (/\bhalf\s+an\s+hour\s+later\b/i.test(scanTarget)) {
    return {
      kind: 'advance_minutes',
      minutesDelta: 30,
      reason: 'Explicit "half an hour later" transition',
    };
  }

  const hourMatch = scanTarget.match(
    /\b(\d+|a|an|one|two|three|four|five|six)\s+hours?\s+(?:later|passed|afterward|afterwards)\b/i
  );
  if (hourMatch) {
    const hrs = parseCountToken(hourMatch[1]) ?? 1;
    if (hrs >= 1 && hrs <= 24) {
      return {
        kind: 'advance_minutes',
        minutesDelta: hrs * 60,
        reason: `Explicit hour transition ("${hourMatch[0]}")`,
      };
    }
  }

  const minMatch = scanTarget.match(
    /\b(\d+|five|ten|fifteen|twenty|thirty|forty|forty-five|fifty)\s+minutes?\s+(?:later|passed|afterward|afterwards)\b/i
  );
  if (minMatch) {
    const mins = parseCountToken(minMatch[1]) ?? 10;
    if (mins >= 1 && mins <= 360) {
      return {
        kind: 'advance_minutes',
        minutesDelta: mins,
        reason: `Explicit minute transition ("${minMatch[0]}")`,
      };
    }
  }

  // 4. Explicit clock time stated in narration (e.g. "at 14:30", "by 9:15 AM")
  const explicitClockMatch = scanTarget.match(/\b(?:at|by|around)\s+(\d{1,2}:\d{2}(?:\s*(?:AM|PM))?)\b/i);
  if (explicitClockMatch) {
    const norm = normalizeTime24(explicitClockMatch[1]);
    if (norm) {
      const targetMins = parseTimeToMinutes(norm)!;
      const curMins = parseTimeToMinutes(params.currentState.currentTime);
      if (curMins === null || targetMins >= curMins) {
        return {
          kind: 'set_time_of_day',
          targetTime: norm,
          targetTimeOfDay: deriveTimeOfDayFromTime(norm),
          reason: `Explicit clock time in narration ("${explicitClockMatch[0]}")`,
        };
      }
    }
  }

  // 5. Same-day period-of-day transitions (strictly forward within the SAME day)
  const sameDayPeriodCues: Array<{ re: RegExp; period: InBookTimeOfDay }> = [
    { re: /\b(?:later\s+that\s+afternoon|by\s+midday|at\s+lunchtime|that\s+afternoon)\b/i, period: 'afternoon' },
    { re: /\b(?:later\s+that\s+evening|by\s+sunset|by\s+dusk|at\s+dinner\s+that\s+evening|that\s+evening)\b/i, period: 'evening' },
    { re: /\b(?:later\s+that\s+night|by\s+nightfall|after\s+curfew\s+that\s+night|midnight\s+fell|that\s+night)\b/i, period: 'night' },
  ];
  const curPeriod = params.currentState.timeOfDay;
  for (const cue of sameDayPeriodCues) {
    if (cue.re.test(scanTarget)) {
      if (!curPeriod || TIME_OF_DAY_ORDER[cue.period] > TIME_OF_DAY_ORDER[curPeriod]) {
        return {
          kind: 'set_time_of_day',
          targetTimeOfDay: cue.period,
          reason: `Explicit same-day time-of-day progression to ${cue.period}`,
        };
      }
    }
  }

  // 6. Vague / ambiguous time markers ("later", "some time passed", "eventually", "after a while")
  // MUST NOT alter currentDate — flag uncertain while preserving lastConfirmedUpdate!
  const ambiguousMatch = scanTarget.match(
    /\b(?:some\s+time\s+later|much\s+later|after\s+a\s+while|some\s+time\s+passed|eventually,\s+later|hours\s+or\s+days\s+later)\b/i
  );
  if (ambiguousMatch) {
    return {
      kind: 'ambiguous',
      reason: `Ambiguous time cue ("${ambiguousMatch[0]}") — preserved last confirmed date/time`,
    };
  }

  return { kind: 'none', reason: 'No explicit timeline progression in beat' };
}

/**
 * Validates and commits (or rejects / marks uncertain) any AI-proposed or narrative time change.
 * Core invariant: AI may propose changes, ONLY the application validates and commits them.
 * - Chapter/scene transitions NEVER auto-advance the date.
 * - Ambiguous cues ("later") NEVER advance the date; they preserve lastConfirmedUpdate & mark 'uncertain'.
 * - Backward/implausible jumps from AI proposals are rejected and logged.
 */
export function applyValidatedTurnTimeTransition(params: {
  state: BookTimeEngineState;
  turn: StoryTurn;
  playerAction?: string;
  turnId: string;
  timestamp?: number;
  fallbackYear?: number;
}): { nextState: BookTimeEngineState; transitionRecord: TimelineTransitionRecord } {
  const { state, turn, playerAction, turnId } = params;
  const ts = params.timestamp ?? Date.now();
  const proposal: TurnTimeProposal | undefined = turn.timeProposal;
  const fullProse = [
    turn.narration,
    turn.dialogue,
    ...(turn.segments || []).flatMap((s) => [s.narration, s.text]),
  ]
    .filter(Boolean)
    .join('\n');

  const cue = parseNarrativeTimeTransition({
    text: fullProse,
    playerAction,
    currentState: state,
    fallbackYear: params.fallbackYear,
  });

  const nextLoc = turn.locationName?.trim() || state.currentLocation;

  // 1. Reject suspicious AI proposal if cue is 'none' and proposal tries to skip days just on a scene/chapter change
  if (proposal && proposal.action && proposal.action !== 'none') {
    if (
      proposal.action === 'ambiguous' ||
      proposal.action === 'uncertain' ||
      proposal.confidence === 'uncertain' ||
      proposal.confidence === 'vague'
    ) {
      const rec = makeTransitionRecord({
        prev: state,
        nextDate: state.currentDate,
        nextTime: state.currentTime,
        nextTimeOfDay: state.timeOfDay,
        reason: proposal.narrativeCue || 'AI reported ambiguous passage of time',
        source: 'ai_proposal_validated',
        status: 'uncertain',
        sourceTurnId: turnId,
        note: 'Preserved last confirmed date/time without advancing calendar.',
        timestamp: ts,
      });
      return {
        nextState: {
          ...state,
          ...(nextLoc ? { currentLocation: nextLoc } : {}),
          timelineStatus: 'uncertain',
          timelineHistory: appendHistory(state.timelineHistory, rec),
        },
        transitionRecord: rec,
      };
    }

    if (proposal.action === 'advance_minutes' || proposal.action === 'advance_hours') {
      const mins =
        (proposal.minutesDelta || 0) + (proposal.hoursDelta ? proposal.hoursDelta * 60 : 0);
      if (mins > 0 && mins <= 24 * 60) {
        const nextState = advanceBookTimeByMinutes(
          { ...state, ...(nextLoc ? { currentLocation: nextLoc } : {}) },
          mins,
          {
            reason: proposal.narrativeCue || `AI-proposed +${mins} min validated`,
            source: 'ai_proposal_validated',
            sourceTurnId: turnId,
            timestamp: ts,
          }
        );
        return {
          nextState,
          transitionRecord: nextState.timelineHistory[nextState.timelineHistory.length - 1],
        };
      }
      const rej = makeTransitionRecord({
        prev: state,
        nextDate: state.currentDate,
        nextTime: state.currentTime,
        nextTimeOfDay: state.timeOfDay,
        reason: `Rejected invalid AI minute/hour proposal (${mins} min)`,
        source: 'ai_proposal_validated',
        status: 'rejected',
        sourceTurnId: turnId,
        timestamp: ts,
      });
      return {
        nextState: {
          ...state,
          ...(nextLoc ? { currentLocation: nextLoc } : {}),
          timelineHistory: appendHistory(state.timelineHistory, rej),
        },
        transitionRecord: rej,
      };
    }

    if (proposal.action === 'advance_days') {
      const days = proposal.daysDelta ?? 0;
      const hasExplicitDaySkipSupport =
        cue.kind === 'advance_days' ||
        /\b(?:next\s+(?:morning|day)|following\s+(?:morning|day)|\d+\s+days?\s+later|tomorrow\s+arrived|week\s+later)\b/i.test(
          `${playerAction || ''}\n${fullProse}`
        );

      if (days >= 1 && days <= 365 && hasExplicitDaySkipSupport) {
        const nextState = advanceBookDays(
          { ...state, ...(nextLoc ? { currentLocation: nextLoc } : {}) },
          days,
          {
            targetTime: proposal.targetTime,
            targetTimeOfDay: proposal.targetTimeOfDay || cue.targetTimeOfDay,
            reason: proposal.narrativeCue || `Validated +${days} day(s) narrative skip`,
            source: 'ai_proposal_validated',
            sourceTurnId: turnId,
            timestamp: ts,
          }
        );
        return {
          nextState,
          transitionRecord: nextState.timelineHistory[nextState.timelineHistory.length - 1],
        };
      }

      // Reject unsupported day jumps (e.g., AI trying to jump a day on a scene/chapter transition or vague "later")
      const rej = makeTransitionRecord({
        prev: state,
        nextDate: state.currentDate,
        nextTime: state.currentTime,
        nextTimeOfDay: state.timeOfDay,
        reason: `Rejected unsupported AI day skip (+${days}d) lacking explicit narrative transition`,
        source: 'ai_proposal_validated',
        status: 'rejected',
        sourceTurnId: turnId,
        timestamp: ts,
      });
      return {
        nextState: {
          ...state,
          ...(nextLoc ? { currentLocation: nextLoc } : {}),
          timelineHistory: appendHistory(state.timelineHistory, rej),
        },
        transitionRecord: rej,
      };
    }

    if (
      proposal.action === 'set_time_of_day' ||
      proposal.action === 'set_time' ||
      proposal.action === 'set_period'
    ) {
      const targetPeriod = proposal.targetTimeOfDay;
      const targetTime = normalizeTime24(proposal.targetTime);
      const curOrder = state.timeOfDay ? TIME_OF_DAY_ORDER[state.timeOfDay] : -1;
      const tgtOrder = targetPeriod ? TIME_OF_DAY_ORDER[targetPeriod] : -1;
      const curMins = parseTimeToMinutes(state.currentTime);
      const tgtMins = parseTimeToMinutes(targetTime);

      const isBackward =
        (tgtOrder >= 0 && curOrder >= 0 && tgtOrder < curOrder) ||
        (tgtMins !== null && curMins !== null && tgtMins < curMins);

      if (!isBackward && (targetPeriod || targetTime)) {
        const nextState = setSameDayTimeOrPeriod(state, {
          targetTime,
          targetTimeOfDay: targetPeriod,
          currentLocation: nextLoc,
          reason: proposal.narrativeCue || `Validated same-day progression to ${targetTime || targetPeriod}`,
          source: 'ai_proposal_validated',
          sourceTurnId: turnId,
          timestamp: ts,
        });
        return {
          nextState,
          transitionRecord: nextState.timelineHistory[nextState.timelineHistory.length - 1],
        };
      }
      const rej = makeTransitionRecord({
        prev: state,
        nextDate: state.currentDate,
        nextTime: state.currentTime,
        nextTimeOfDay: state.timeOfDay,
        reason: 'Rejected backward same-day time proposal',
        source: 'ai_proposal_validated',
        status: 'rejected',
        sourceTurnId: turnId,
        timestamp: ts,
      });
      return {
        nextState: {
          ...state,
          ...(nextLoc ? { currentLocation: nextLoc } : {}),
          timelineHistory: appendHistory(state.timelineHistory, rej),
        },
        transitionRecord: rej,
      };
    }
  }

  // 2. Fallback to deterministic narrative cue detection (when AI didn't emit a structured proposal)
  if (cue.kind === 'advance_minutes' && cue.minutesDelta) {
    const nextState = advanceBookTimeByMinutes(
      { ...state, ...(nextLoc ? { currentLocation: nextLoc } : {}) },
      cue.minutesDelta,
      {
        reason: cue.reason,
        source: 'application',
        sourceTurnId: turnId,
        timestamp: ts,
      }
    );
    return {
      nextState,
      transitionRecord: nextState.timelineHistory[nextState.timelineHistory.length - 1],
    };
  }

  if (cue.kind === 'advance_days' && cue.daysDelta) {
    const nextState = advanceBookDays(
      { ...state, ...(nextLoc ? { currentLocation: nextLoc } : {}) },
      cue.daysDelta,
      {
        targetTimeOfDay: cue.targetTimeOfDay,
        reason: cue.reason,
        source: 'application',
        sourceTurnId: turnId,
        timestamp: ts,
      }
    );
    return {
      nextState,
      transitionRecord: nextState.timelineHistory[nextState.timelineHistory.length - 1],
    };
  }

  if (cue.kind === 'set_time_of_day') {
    const nextState = setSameDayTimeOrPeriod(state, {
      targetTime: cue.targetTime,
      targetTimeOfDay: cue.targetTimeOfDay,
      currentLocation: nextLoc,
      reason: cue.reason,
      source: 'application',
      sourceTurnId: turnId,
      timestamp: ts,
    });
    return {
      nextState,
      transitionRecord: nextState.timelineHistory[nextState.timelineHistory.length - 1],
    };
  }

  if (cue.kind === 'ambiguous') {
    const rec = makeTransitionRecord({
      prev: state,
      nextDate: state.currentDate,
      nextTime: state.currentTime,
      nextTimeOfDay: state.timeOfDay,
      reason: cue.reason,
      source: 'application',
      status: 'uncertain',
      sourceTurnId: turnId,
      note: 'Ambiguous transition; kept last confirmed date/time.',
      timestamp: ts,
    });
    return {
      nextState: {
        ...state,
        ...(nextLoc ? { currentLocation: nextLoc } : {}),
        timelineStatus: 'uncertain',
        timelineHistory: appendHistory(state.timelineHistory, rec),
      },
      transitionRecord: rec,
    };
  }

  // 3. Default: NO auto-advance on ordinary AI turn or scene/chapter change
  const noOpRec = makeTransitionRecord({
    prev: state,
    nextDate: state.currentDate,
    nextTime: state.currentTime,
    nextTimeOfDay: state.timeOfDay,
    reason: 'Scene beat without explicit time skip — clock preserved',
    source: 'application',
    status: 'no_op',
    sourceTurnId: turnId,
    timestamp: ts,
  });

  const nextState: BookTimeEngineState = {
    ...state,
    ...(nextLoc && nextLoc !== state.currentLocation ? { currentLocation: nextLoc } : {}),
    timelineHistory: appendHistory(state.timelineHistory, noOpRec),
  };
  return { nextState, transitionRecord: noOpRec };
}

/**
 * Synchronizes legacy `BookRecord.storyTimeline` cleanly with `BookTimeEngineState`
 * so birthday / age progression / Diary / StoryMemory always see consistent date & timeOfDay.
 */
export function syncStoryTimelineWithTimeEngine(
  book: BookRecord,
  timeEngine: BookTimeEngineState
): StoryTimelineConfig {
  const existing: StoryTimelineConfig = book.storyTimeline || {
    enabled: true,
    appliedEvents: [],
  };
  const displayDate = timeEngine.currentDate
    ? formatDisplayDateFromIso(timeEngine.currentDate)
    : existing.currentStoryDate;
  const parsed = timeEngine.currentDate
    ? parseFictionalCalendarDate(timeEngine.currentDate)
    : null;

  return {
    ...existing,
    enabled: existing.enabled ?? true,
    ...(parsed ? { currentStoryYear: parsed.year } : {}),
    ...(displayDate ? { currentStoryDate: displayDate } : {}),
    ...(timeEngine.timeOfDay ? { currentTimeOfDay: timeEngine.timeOfDay } : {}),
  };
}

/**
 * Non-destructive, idempotent initialization & migration of `BookRecord.timeEngine`.
 * Preserves `preMigrationTimelineBackup` and never overwrites an already-migrated clock.
 */
export function ensureBookTimeEngineInitialized(params: {
  book: BookRecord;
  story?: ImportedStoryRecord | null;
}): { book: BookRecord; timeEngine: BookTimeEngineState; changed: boolean } {
  const { book, story } = params;
  if (book.timeEngine && (book.timeEngine.migrationVersion || 0) >= 1) {
    // Recompute weekday cleanly in case date was edited manually
    const derivedWd = book.timeEngine.currentDate
      ? deriveWeekdayFromDate(book.timeEngine.currentDate, book.storyTimeline?.currentStoryYear)
      : book.timeEngine.currentWeekday;
    const derivedPeriod =
      book.timeEngine.timeOfDay ||
      (book.timeEngine.currentTime ? deriveTimeOfDayFromTime(book.timeEngine.currentTime) : undefined);

    if (
      derivedWd !== book.timeEngine.currentWeekday ||
      derivedPeriod !== book.timeEngine.timeOfDay
    ) {
      const repaired: BookTimeEngineState = {
        ...book.timeEngine,
        ...(derivedWd ? { currentWeekday: derivedWd } : {}),
        ...(derivedPeriod ? { timeOfDay: derivedPeriod } : {}),
      };
      return {
        book: {
          ...book,
          timeEngine: repaired,
          storyTimeline: syncStoryTimelineWithTimeEngine(book, repaired),
        },
        timeEngine: repaired,
        changed: true,
      };
    }
    return { book, timeEngine: book.timeEngine, changed: false };
  }

  const fallbackYear = book.storyTimeline?.currentStoryYear;
  const timeline = resolveCurrentInBookTimeline(book, story);
  const recoveredIsoDate =
    (book.storyTimeline?.currentStoryDate
      ? normalizeToIsoDate(book.storyTimeline.currentStoryDate, fallbackYear)
      : undefined) ||
    (timeline.hasExactDate && timeline.year && timeline.month && timeline.day
      ? formatIsoDate(timeline.year, timeline.month, timeline.day)
      : undefined) ||
    (story?.storyMemory?.timelineSnapshot?.currentStoryDate
      ? normalizeToIsoDate(story.storyMemory.timelineSnapshot.currentStoryDate, fallbackYear)
      : undefined);

  const recoveredPeriod =
    book.storyTimeline?.currentTimeOfDay ||
    timeline.timeOfDay ||
    story?.storyMemory?.timelineSnapshot?.currentTimeOfDay;

  const recoveredLocation =
    story?.continuationPoint?.locationName ||
    story?.storyMemory?.currentLocation ||
    undefined;

  const status: TimeEngineStatus = recoveredIsoDate
    ? book.storyTimeline?.currentStoryDate || timeline.source === 'story_timeline'
      ? 'confirmed'
      : 'inferred'
    : 'uncertain';

  const now = Date.now();
  const initial = createInitialTimeEngineState({
    bookId: book.id,
    currentDate: recoveredIsoDate,
    timeOfDay: recoveredPeriod || undefined,
    currentLocation: recoveredLocation,
    timelineStatus: status,
    source: 'migration',
    fallbackYear,
  });

  const timeEngine: BookTimeEngineState = {
    ...initial,
    preMigrationTimelineBackup: {
      capturedAt: now,
      ...(book.storyTimeline
        ? { storyTimeline: JSON.parse(JSON.stringify(book.storyTimeline)) }
        : {}),
    },
    timelineHistory: [
      {
        id: `tlog_init_${now}`,
        timestamp: now,
        ...(recoveredIsoDate ? { newDate: recoveredIsoDate } : {}),
        ...(initial.currentTime ? { newTime: initial.currentTime } : {}),
        ...(recoveredPeriod ? { newTimeOfDay: recoveredPeriod } : {}),
        reason: recoveredIsoDate
          ? `Non-destructive migration recovered date from ${timeline.source}`
          : 'Initialized Time Engine with no confirmed calendar date yet',
        source: 'migration',
        status: recoveredIsoDate ? 'accepted' : 'uncertain',
      },
    ],
  };

  const updatedBook: BookRecord = {
    ...book,
    timeEngine,
    storyTimeline: syncStoryTimelineWithTimeEngine(book, timeEngine),
  };
  return { book: updatedBook, timeEngine, changed: true };
}
