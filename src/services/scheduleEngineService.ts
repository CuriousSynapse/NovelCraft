import {
  BookRecord,
  BookScheduleConfig,
  BookTimeEngineState,
  BookWeekday,
  EventLedgerEntry,
  ImportedStoryRecord,
  PlayerCharacterProfile,
  ScheduleExceptionRecord,
  WeeklyTimetableEntry,
} from '../types/vn';
import { extractPlayerIdentityContext } from './storyContinuityEngine';
import {
  BOOK_WEEKDAYS,
  defaultTimeForTimeOfDay,
  deriveWeekdayFromDate,
  formatDisplayDateFromIso,
  normalizeTime24,
  normalizeToIsoDate,
  parseTimeToMinutes,
  shiftIsoDateByDays,
} from './timeEngineService';

export interface ResolvedScheduledLesson {
  lessonId: string;
  subject: string;
  weekday: BookWeekday;
  dateIso: string;
  displayDate?: string;
  startTime: string;
  endTime: string;
  classroom?: string;
  buildingOrLocation?: string;
  teacher?: string;
  houses: string[];
  yearGroups: number[];
  recurrence: WeeklyTimetableEntry['recurrence'];
  description?: string;
  isCancelled: boolean;
  isRescheduled: boolean;
  isSpecialEvent: boolean;
  exceptionReason?: string;
  appliesToProtagonist: boolean;
  alreadyAttendedToday: boolean;
  needsConfirmation?: boolean;
}

export interface ScheduleResolutionResult {
  protagonistHouse?: string;
  protagonistYear?: number;
  currentDateIso?: string;
  currentWeekday?: BookWeekday;
  currentTime?: string;
  currentLesson: ResolvedScheduledLesson | null;
  nextLessonToday: ResolvedScheduledLesson | null;
  nextChronologicalLesson: ResolvedScheduledLesson | null;
  nextProtagonistLesson: ResolvedScheduledLesson | null;
  nextLessonBySubject: ResolvedScheduledLesson | null;
  minutesUntilNextLesson?: number;
  todaysLessons: ResolvedScheduledLesson[];
  todaysRemainingLessons: ResolvedScheduledLesson[];
  tomorrowsLessons: ResolvedScheduledLesson[];
  weeklyUpcomingLessons: Array<{
    dateIso: string;
    displayDate?: string;
    weekday: BookWeekday;
    lessons: ResolvedScheduledLesson[];
  }>;
  activeExceptionsToday: ScheduleExceptionRecord[];
  otherHouseLessonsToday: ResolvedScheduledLesson[];
  otherCharacterScheduleNotice?: string;
  hasConfiguredTimetable: boolean;
}

export function normalizeHouseName(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower.includes('slytherin')) return 'Slytherin';
  if (lower.includes('gryffindor')) return 'Gryffindor';
  if (lower.includes('ravenclaw')) return 'Ravenclaw';
  if (lower.includes('hufflepuff')) return 'Hufflepuff';
  if (lower === 'all' || lower === 'all houses' || lower === 'everyone') return 'All';
  return trimmed;
}

export function extractNumericYear(raw?: string | number | null): number | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 12) {
    return raw;
  }
  if (!raw || typeof raw !== 'string') return undefined;
  const digitMatch = raw.match(/\b(\d+)\b/);
  if (digitMatch) {
    const num = parseInt(digitMatch[1], 10);
    if (num >= 1 && num <= 12) return num;
  }
  const wordMap: Record<string, number> = {
    first: 1,
    second: 2,
    third: 3,
    fourth: 4,
    fifth: 5,
    sixth: 6,
    seventh: 7,
  };
  const lower = raw.toLowerCase();
  for (const [w, num] of Object.entries(wordMap)) {
    if (lower.includes(w)) return num;
  }
  return undefined;
}

export function resolveProtagonistHouseAndYear(params: {
  book?: BookRecord | null;
  story?: ImportedStoryRecord | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
}): { house?: string; year?: number } {
  const fromConfigHouse = normalizeHouseName(params.book?.scheduleConfig?.protagonistHouse);
  const fromConfigYear = extractNumericYear(params.book?.scheduleConfig?.protagonistYear);
  const profile =
    params.playerCharacterProfile ||
    params.book?.playerCharacterProfile ||
    params.story?.playerCharacterProfile;
  const identity = extractPlayerIdentityContext(profile, params.book);

  const house = fromConfigHouse || normalizeHouseName(identity.house);
  const year =
    fromConfigYear ||
    extractNumericYear(identity.yearLabel) ||
    extractNumericYear(params.book?.storyTimeline?.currentYearLabel) ||
    extractNumericYear(params.book?.storyTimeline?.currentStoryYear);

  return {
    ...(house ? { house } : {}),
    ...(year !== undefined ? { year } : {}),
  };
}

export function createEmptyScheduleConfig(options?: {
  protagonistHouse?: string;
  protagonistYear?: number;
}): BookScheduleConfig {
  return {
    ...(options?.protagonistHouse ? { protagonistHouse: normalizeHouseName(options.protagonistHouse) } : {}),
    ...(options?.protagonistYear ? { protagonistYear: options.protagonistYear } : {}),
    includeSunday: false,
    lessons: [],
    exceptions: [],
    updatedAt: Date.now(),
  };
}

export function doesLessonApplyToStudent(
  lesson: Pick<WeeklyTimetableEntry, 'houses' | 'yearGroups' | 'isActive'>,
  studentHouse?: string,
  studentYear?: number
): boolean {
  if (!lesson.isActive) return false;

  const normStudentHouse = normalizeHouseName(studentHouse);
  if (normStudentHouse && Array.isArray(lesson.houses) && lesson.houses.length > 0) {
    const normalizedLessonHouses = lesson.houses
      .map((h) => normalizeHouseName(h))
      .filter((h): h is string => Boolean(h));
    const matchesAll = normalizedLessonHouses.includes('All');
    if (!matchesAll && !normalizedLessonHouses.includes(normStudentHouse)) {
      return false;
    }
  }

  if (studentYear !== undefined && Array.isArray(lesson.yearGroups) && lesson.yearGroups.length > 0) {
    if (!lesson.yearGroups.includes(studentYear)) {
      return false;
    }
  }

  return true;
}

function doesExceptionMatchLesson(
  ex: ScheduleExceptionRecord,
  lesson: WeeklyTimetableEntry,
  dateIso: string
): boolean {
  if (normalizeToIsoDate(ex.date) !== dateIso) return false;
  if (ex.lessonId && ex.lessonId === lesson.id) return true;
  if (ex.subject && ex.subject.trim().toLowerCase() === lesson.subject.trim().toLowerCase()) {
    if (
      ex.affectedHouses &&
      ex.affectedHouses.length > 0 &&
      lesson.houses.length > 0 &&
      !lesson.houses.some((lh) =>
        ex.affectedHouses!.some((eh) => normalizeHouseName(eh) === normalizeHouseName(lh))
      )
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function isLessonAttendedOnDate(
  lesson: ResolvedScheduledLesson,
  dateIso: string,
  eventLedger?: EventLedgerEntry[]
): boolean {
  if (!eventLedger || eventLedger.length === 0) return false;
  const subjLower = lesson.subject.trim().toLowerCase();
  return eventLedger.some((ev) => {
    if (ev.status !== 'attended') return false;
    const evDateIso = normalizeToIsoDate(ev.occurrenceDate);
    if (evDateIso !== dateIso) return false;
    if (ev.timetableLessonId && ev.timetableLessonId === lesson.lessonId) return true;
    const evSubj = ev.subjectOrActivity.trim().toLowerCase();
    const subjectMatches = evSubj === subjLower || evSubj.includes(subjLower) || subjLower.includes(evSubj);
    if (!subjectMatches) return false;
    // If startTime is recorded on both, check session match so two Charms sessions on one day stay distinct
    if (ev.startTime && lesson.startTime && ev.startTime !== lesson.startTime) {
      return false;
    }
    return true;
  });
}

export function getEffectiveScheduleForDate(params: {
  scheduleConfig?: BookScheduleConfig | null;
  dateIso: string;
  protagonistHouse?: string;
  protagonistYear?: number;
  eventLedger?: EventLedgerEntry[];
  includeAllHouses?: boolean;
}): ResolvedScheduledLesson[] {
  const { scheduleConfig, dateIso, protagonistHouse, protagonistYear, eventLedger, includeAllHouses } =
    params;
  if (!scheduleConfig) return [];
  const weekday = deriveWeekdayFromDate(dateIso);
  if (!weekday) return [];

  const dateExceptions = (scheduleConfig.exceptions || []).filter(
    (ex) => normalizeToIsoDate(ex.date) === dateIso
  );

  const results: ResolvedScheduledLesson[] = [];

  for (const lesson of scheduleConfig.lessons || []) {
    if (!lesson.isActive) continue;
    if (lesson.recurrence === 'one_off') {
      if (normalizeToIsoDate(lesson.specificDate) !== dateIso) continue;
    } else {
      if (lesson.weekday !== weekday) continue;
    }

    const appliesToProt = doesLessonApplyToStudent(lesson, protagonistHouse, protagonistYear);
    if (!includeAllHouses && !appliesToProt) continue;

    const matchingEx = dateExceptions.find((ex) => doesExceptionMatchLesson(ex, lesson, dateIso));
    const isCancelled = matchingEx?.type === 'cancelled';
    const isRescheduled = matchingEx?.type === 'rescheduled';

    const effectiveStart = (isRescheduled && matchingEx?.newStartTime) || lesson.startTime;
    const effectiveEnd = (isRescheduled && matchingEx?.newEndTime) || lesson.endTime;
    const effectiveRoom = (isRescheduled && matchingEx?.newClassroom) || lesson.classroom;
    const effectiveLoc = (isRescheduled && matchingEx?.newLocation) || lesson.buildingOrLocation;
    const effectiveTeacher = (isRescheduled && matchingEx?.newTeacher) || lesson.teacher;

    const item: ResolvedScheduledLesson = {
      lessonId: lesson.id,
      subject: lesson.subject,
      weekday,
      dateIso,
      displayDate: formatDisplayDateFromIso(dateIso),
      startTime: normalizeTime24(effectiveStart) || lesson.startTime,
      endTime: normalizeTime24(effectiveEnd) || lesson.endTime,
      ...(effectiveRoom ? { classroom: effectiveRoom } : {}),
      ...(effectiveLoc ? { buildingOrLocation: effectiveLoc } : {}),
      ...(effectiveTeacher ? { teacher: effectiveTeacher } : {}),
      houses: [...lesson.houses],
      yearGroups: [...lesson.yearGroups],
      recurrence: lesson.recurrence,
      ...(lesson.description ? { description: lesson.description } : {}),
      isCancelled,
      isRescheduled,
      isSpecialEvent: lesson.recurrence === 'one_off',
      ...(matchingEx?.reason ? { exceptionReason: matchingEx.reason } : {}),
      appliesToProtagonist: appliesToProt,
      alreadyAttendedToday: false,
      ...(lesson.needsConfirmation ? { needsConfirmation: true } : {}),
    };
    item.alreadyAttendedToday = isLessonAttendedOnDate(item, dateIso, eventLedger);
    results.push(item);
  }

  // Inject standalone special_event exceptions not tied to an existing lesson
  for (const ex of dateExceptions) {
    if (ex.type !== 'special_event') continue;
    const houses = ex.affectedHouses && ex.affectedHouses.length > 0 ? ex.affectedHouses : ['All'];
    const yearGroups = ex.affectedYears && ex.affectedYears.length > 0 ? ex.affectedYears : [];
    const applies = doesLessonApplyToStudent(
      { isActive: true, houses, yearGroups },
      protagonistHouse,
      protagonistYear
    );
    if (!includeAllHouses && !applies) continue;
    const item: ResolvedScheduledLesson = {
      lessonId: ex.id,
      subject: ex.subject || 'Special Event',
      weekday,
      dateIso,
      displayDate: formatDisplayDateFromIso(dateIso),
      startTime: normalizeTime24(ex.newStartTime) || '19:00',
      endTime: normalizeTime24(ex.newEndTime) || '21:00',
      ...(ex.newClassroom ? { classroom: ex.newClassroom } : {}),
      ...(ex.newLocation ? { buildingOrLocation: ex.newLocation } : {}),
      ...(ex.newTeacher ? { teacher: ex.newTeacher } : {}),
      houses,
      yearGroups,
      recurrence: 'one_off',
      ...(ex.reason ? { description: ex.reason } : {}),
      isCancelled: false,
      isRescheduled: false,
      isSpecialEvent: true,
      ...(ex.reason ? { exceptionReason: ex.reason } : {}),
      appliesToProtagonist: applies,
      alreadyAttendedToday: false,
    };
    item.alreadyAttendedToday = isLessonAttendedOnDate(item, dateIso, eventLedger);
    results.push(item);
  }

  return results.sort(
    (a, b) => (parseTimeToMinutes(a.startTime) ?? 0) - (parseTimeToMinutes(b.startTime) ?? 0)
  );
}

/**
 * Deterministic Schedule Resolver:
 * Computes current lesson, next lesson today, next chronological lesson (across days/weekends),
 * next lesson for a specific subject, remaining minutes, today's remaining, tomorrow's lessons,
 * and house/year isolation checks.
 */
export function resolveScheduleContext(params: {
  timeState?: BookTimeEngineState | null;
  scheduleConfig?: BookScheduleConfig | null;
  eventLedger?: EventLedgerEntry[];
  protagonistHouse?: string;
  protagonistYear?: number;
  subjectFilter?: string;
  targetCharacterHouse?: string;
  targetCharacterName?: string;
}): ScheduleResolutionResult {
  const { timeState, scheduleConfig, eventLedger } = params;
  const house = normalizeHouseName(params.protagonistHouse || scheduleConfig?.protagonistHouse);
  const year = extractNumericYear(params.protagonistYear ?? scheduleConfig?.protagonistYear);

  const dateIso = timeState?.currentDate;
  const weekday = dateIso ? deriveWeekdayFromDate(dateIso) : timeState?.currentWeekday;
  const effectiveTime =
    normalizeTime24(timeState?.currentTime) ||
    (timeState?.timeOfDay ? defaultTimeForTimeOfDay(timeState.timeOfDay) : undefined);
  const nowMinutes = parseTimeToMinutes(effectiveTime);

  const hasConfiguredTimetable = Boolean(
    scheduleConfig && ((scheduleConfig.lessons || []).length > 0 || (scheduleConfig.exceptions || []).length > 0)
  );

  if (!scheduleConfig || !dateIso) {
    return {
      ...(house ? { protagonistHouse: house } : {}),
      ...(year !== undefined ? { protagonistYear: year } : {}),
      ...(dateIso ? { currentDateIso: dateIso } : {}),
      ...(weekday ? { currentWeekday: weekday } : {}),
      ...(effectiveTime ? { currentTime: effectiveTime } : {}),
      currentLesson: null,
      nextLessonToday: null,
      nextChronologicalLesson: null,
      nextProtagonistLesson: null,
      nextLessonBySubject: null,
      todaysLessons: [],
      todaysRemainingLessons: [],
      tomorrowsLessons: [],
      weeklyUpcomingLessons: [],
      activeExceptionsToday: [],
      otherHouseLessonsToday: [],
      hasConfiguredTimetable,
    };
  }

  const todaysLessons = getEffectiveScheduleForDate({
    scheduleConfig,
    dateIso,
    protagonistHouse: house,
    protagonistYear: year,
    eventLedger,
  });

  const activeExceptionsToday = (scheduleConfig.exceptions || []).filter(
    (ex) => normalizeToIsoDate(ex.date) === dateIso
  );

  let currentLesson: ResolvedScheduledLesson | null = null;
  if (nowMinutes !== null) {
    currentLesson =
      todaysLessons.find((l) => {
        if (l.isCancelled) return false;
        const start = parseTimeToMinutes(l.startTime);
        const end = parseTimeToMinutes(l.endTime);
        if (start === null || end === null) return false;
        return nowMinutes >= start && nowMinutes < end;
      }) || null;
  }

  const todaysRemainingLessons = todaysLessons.filter((l) => {
    if (l.isCancelled) return false;
    if (l.alreadyAttendedToday) return false;
    if (currentLesson && l.lessonId === currentLesson.lessonId && l.startTime === currentLesson.startTime) {
      return false;
    }
    if (nowMinutes !== null) {
      const start = parseTimeToMinutes(l.startTime);
      return start !== null && start > nowMinutes;
    }
    return true;
  });

  const nextLessonToday = todaysRemainingLessons[0] || null;
  const minutesUntilNextLesson =
    nextLessonToday && nowMinutes !== null
      ? Math.max(0, (parseTimeToMinutes(nextLessonToday.startTime) ?? 0) - nowMinutes)
      : undefined;

  const tomorrowIso = shiftIsoDateByDays(dateIso, 1);
  const tomorrowsLessons = tomorrowIso
    ? getEffectiveScheduleForDate({
        scheduleConfig,
        dateIso: tomorrowIso,
        protagonistHouse: house,
        protagonistYear: year,
        eventLedger,
      })
    : [];

  const weeklyUpcomingLessons: ScheduleResolutionResult['weeklyUpcomingLessons'] = [];
  let nextChronologicalLesson: ResolvedScheduledLesson | null = nextLessonToday;
  let nextLessonBySubject: ResolvedScheduledLesson | null = null;

  const subjectNeedle = params.subjectFilter?.trim().toLowerCase();
  if (subjectNeedle) {
    nextLessonBySubject =
      todaysRemainingLessons.find((l) => l.subject.toLowerCase().includes(subjectNeedle)) || null;
  }

  for (let offset = 1; offset <= 14; offset++) {
    const scanDate = shiftIsoDateByDays(dateIso, offset);
    if (!scanDate) break;
    const scanWeekday = deriveWeekdayFromDate(scanDate);
    if (!scanWeekday) continue;
    const dayLessons = getEffectiveScheduleForDate({
      scheduleConfig,
      dateIso: scanDate,
      protagonistHouse: house,
      protagonistYear: year,
      eventLedger,
    });
    if (offset <= 7) {
      weeklyUpcomingLessons.push({
        dateIso: scanDate,
        displayDate: formatDisplayDateFromIso(scanDate),
        weekday: scanWeekday,
        lessons: dayLessons,
      });
    }
    if (!nextChronologicalLesson) {
      nextChronologicalLesson = dayLessons.find((l) => !l.isCancelled) || null;
    }
    if (subjectNeedle && !nextLessonBySubject) {
      nextLessonBySubject =
        dayLessons.find((l) => !l.isCancelled && l.subject.toLowerCase().includes(subjectNeedle)) ||
        null;
    }
  }

  const otherHouseLessonsToday =
    house
      ? getEffectiveScheduleForDate({
          scheduleConfig,
          dateIso,
          protagonistHouse: house,
          protagonistYear: year,
          eventLedger,
          includeAllHouses: true,
        }).filter((l) => !l.isCancelled && !l.appliesToProtagonist)
      : [];

  // Detect other-house schedule isolation note if another character's house differs OR another house has class now
  let otherCharacterScheduleNotice: string | undefined;
  const targetHouse = normalizeHouseName(params.targetCharacterHouse);
  if (targetHouse && house && targetHouse !== house && targetHouse !== 'All') {
    const otherHouseLessons = getEffectiveScheduleForDate({
      scheduleConfig,
      dateIso,
      protagonistHouse: house,
      protagonistYear: year,
      eventLedger,
      includeAllHouses: true,
    }).filter(
      (l) =>
        !l.isCancelled &&
        !l.appliesToProtagonist &&
        doesLessonApplyToStudent(
          { houses: l.houses, yearGroups: l.yearGroups, isActive: true },
          targetHouse,
          year
        )
    );
    if (otherHouseLessons.length > 0) {
      const sample = otherHouseLessons[0];
      otherCharacterScheduleNotice = `${
        params.targetCharacterName || targetHouse
      } has ${sample.subject} (${sample.houses.join(' + ')}, ${sample.startTime}–${
        sample.endTime
      }), which does NOT apply to protagonist (${house}).`;
    }
  } else if (house && nowMinutes !== null) {
    const allNowLessons = otherHouseLessonsToday.filter((l) => {
      const start = parseTimeToMinutes(l.startTime);
      const end = parseTimeToMinutes(l.endTime);
      return start !== null && end !== null && nowMinutes >= start && nowMinutes < end;
    });
    if (allNowLessons.length > 0) {
      const other = allNowLessons[0];
      otherCharacterScheduleNotice = `${other.subject} is currently running for ${other.houses.join(
        ' + '
      )} (${other.startTime}–${other.endTime}), NOT for ${house}.`;
    }
  }

  return {
    ...(house ? { protagonistHouse: house } : {}),
    ...(year !== undefined ? { protagonistYear: year } : {}),
    currentDateIso: dateIso,
    ...(weekday ? { currentWeekday: weekday } : {}),
    ...(effectiveTime ? { currentTime: effectiveTime } : {}),
    currentLesson,
    nextLessonToday,
    nextChronologicalLesson,
    nextProtagonistLesson: nextChronologicalLesson,
    nextLessonBySubject,
    ...(minutesUntilNextLesson !== undefined ? { minutesUntilNextLesson } : {}),
    todaysLessons,
    todaysRemainingLessons,
    tomorrowsLessons,
    weeklyUpcomingLessons,
    activeExceptionsToday,
    otherHouseLessonsToday,
    ...(otherCharacterScheduleNotice ? { otherCharacterScheduleNotice } : {}),
    hasConfiguredTimetable,
  };
}

export function upsertTimetableLesson(
  config: BookScheduleConfig | undefined | null,
  lesson: WeeklyTimetableEntry
): BookScheduleConfig {
  const base = config || createEmptyScheduleConfig();
  const now = Date.now();
  const normalized: WeeklyTimetableEntry = {
    ...lesson,
    startTime: normalizeTime24(lesson.startTime) || lesson.startTime,
    endTime: normalizeTime24(lesson.endTime) || lesson.endTime,
    houses: lesson.houses.map((h) => normalizeHouseName(h) || h).filter(Boolean),
    updatedAt: now,
    createdAt: lesson.createdAt ?? now,
  };
  const exists = base.lessons.some((l) => l.id === normalized.id);
  const nextLessons = exists
    ? base.lessons.map((l) => (l.id === normalized.id ? normalized : l))
    : [...base.lessons, normalized];

  return {
    ...base,
    lessons: nextLessons,
    updatedAt: now,
  };
}

export function deleteTimetableLesson(
  config: BookScheduleConfig | undefined | null,
  lessonId: string
): BookScheduleConfig {
  const base = config || createEmptyScheduleConfig();
  return {
    ...base,
    lessons: base.lessons.filter((l) => l.id !== lessonId),
    exceptions: base.exceptions.filter((ex) => ex.lessonId !== lessonId),
    updatedAt: Date.now(),
  };
}

export function upsertScheduleException(
  config: BookScheduleConfig | undefined | null,
  exception: ScheduleExceptionRecord
): BookScheduleConfig {
  const base = config || createEmptyScheduleConfig();
  const normalizedDate = normalizeToIsoDate(exception.date) || exception.date;
  const normalized: ScheduleExceptionRecord = {
    ...exception,
    date: normalizedDate,
    ...(exception.newStartTime ? { newStartTime: normalizeTime24(exception.newStartTime) || exception.newStartTime } : {}),
    ...(exception.newEndTime ? { newEndTime: normalizeTime24(exception.newEndTime) || exception.newEndTime } : {}),
  };
  const exists = base.exceptions.some((e) => e.id === normalized.id);
  const nextExceptions = exists
    ? base.exceptions.map((e) => (e.id === normalized.id ? normalized : e))
    : [...base.exceptions, normalized];

  return {
    ...base,
    exceptions: nextExceptions,
    updatedAt: Date.now(),
  };
}

export function deleteScheduleException(
  config: BookScheduleConfig | undefined | null,
  exceptionId: string
): BookScheduleConfig {
  const base = config || createEmptyScheduleConfig();
  return {
    ...base,
    exceptions: base.exceptions.filter((e) => e.id !== exceptionId),
    updatedAt: Date.now(),
  };
}

/**
 * Non-destructive idempotent initialization of BookScheduleConfig:
 * Recovers protagonist House & Year from PlayerCharacterProfile if unset,
 * and NEVER fabricates unverified timetable lessons automatically.
 */
export function ensureBookScheduleInitialized(params: {
  book: BookRecord;
  story?: ImportedStoryRecord | null;
}): { book: BookRecord; scheduleConfig: BookScheduleConfig; changed: boolean } {
  const { book, story } = params;
  const detected = resolveProtagonistHouseAndYear({ book, story });

  if (book.scheduleConfig) {
    const needsHouseSync = Boolean(!book.scheduleConfig.protagonistHouse && detected.house);
    const needsYearSync = Boolean(
      book.scheduleConfig.protagonistYear === undefined && detected.year !== undefined
    );
    if (!needsHouseSync && !needsYearSync) {
      return { book, scheduleConfig: book.scheduleConfig, changed: false };
    }
    const updatedCfg: BookScheduleConfig = {
      ...book.scheduleConfig,
      ...(needsHouseSync ? { protagonistHouse: detected.house } : {}),
      ...(needsYearSync ? { protagonistYear: detected.year } : {}),
      updatedAt: Date.now(),
    };
    return {
      book: { ...book, scheduleConfig: updatedCfg },
      scheduleConfig: updatedCfg,
      changed: true,
    };
  }

  const initialCfg = createEmptyScheduleConfig({
    protagonistHouse: detected.house,
    protagonistYear: detected.year,
  });
  return {
    book: { ...book, scheduleConfig: initialCfg },
    scheduleConfig: initialCfg,
    changed: true,
  };
}

export function formatMinutesAsDuration(minutes?: number): string {
  if (minutes === undefined || !Number.isFinite(minutes)) return '';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hrs = Math.floor(minutes / 60);
  const rem = Math.round(minutes % 60);
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export function getWeekdaysToDisplay(includeSunday?: boolean): BookWeekday[] {
  return includeSunday ? BOOK_WEEKDAYS : BOOK_WEEKDAYS.slice(0, 6);
}
