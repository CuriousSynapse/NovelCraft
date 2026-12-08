import {
  BookRecord,
  BookScheduleConfig,
  BookTimeEngineState,
  EventLedgerEntry,
  EventLedgerStatus,
  ImportedStoryRecord,
  StoryEventMemory,
  StoryMemoryState,
  TemporalConfidence,
  TurnScheduleProposal,
} from '../types/vn';
import { InBookTimeOfDay } from './diaryTimelineService';
import { normalizeToIsoDate } from './timeEngineService';
import { getEffectiveScheduleForDate, resolveProtagonistHouseAndYear } from './scheduleEngineService';

function normalizeActivitySlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function createEventLedgerEntry(params: {
  bookId: string;
  eventType: EventLedgerEntry['eventType'];
  subjectOrActivity: string;
  activityKey?: string;
  occurrenceDate?: string;
  startTime?: string;
  endTime?: string;
  timeOfDay?: InBookTimeOfDay;
  location?: string;
  participants?: string[];
  witnesses?: string[];
  sourceTurnIds?: string[];
  temporalConfidence?: TemporalConfidence;
  status: EventLedgerStatus;
  timetableLessonId?: string;
  occurrenceNumber?: number;
  notes?: string;
  needsReview?: boolean;
  manualOverride?: boolean;
  timestamp?: number;
}): EventLedgerEntry {
  const now = params.timestamp ?? Date.now();
  const normalizedDate = params.occurrenceDate
    ? normalizeToIsoDate(params.occurrenceDate) || params.occurrenceDate
    : undefined;
  return {
    id: `ledger_${now}_${Math.random().toString(36).slice(2, 7)}`,
    bookId: params.bookId,
    eventType: params.eventType,
    subjectOrActivity: params.subjectOrActivity.trim(),
    ...(params.activityKey ? { activityKey: params.activityKey } : {}),
    ...(normalizedDate ? { occurrenceDate: normalizedDate } : {}),
    ...(params.startTime ? { startTime: params.startTime } : {}),
    ...(params.endTime ? { endTime: params.endTime } : {}),
    ...(params.timeOfDay ? { timeOfDay: params.timeOfDay } : {}),
    ...(params.location ? { location: params.location } : {}),
    participants: Array.from(new Set(params.participants || [])),
    witnesses: Array.from(new Set(params.witnesses || [])),
    sourceTurnIds: Array.from(new Set(params.sourceTurnIds || [])),
    temporalConfidence: params.temporalConfidence || (normalizedDate ? 'confirmed' : 'unknown'),
    status: params.status,
    ...(params.timetableLessonId ? { timetableLessonId: params.timetableLessonId } : {}),
    ...(params.occurrenceNumber !== undefined ? { occurrenceNumber: params.occurrenceNumber } : {}),
    ...(params.notes ? { notes: params.notes } : {}),
    ...(params.needsReview ? { needsReview: true } : {}),
    ...(params.manualOverride ? { manualOverride: true } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Records a factual event occurrence in the Event Ledger.
 * - Never auto-marks scheduled classes as attended without explicit evidence.
 * - Preserves separate records for distinct occurrences on different dates or time slots.
 */
export function recordEventInLedger(params: {
  ledger: EventLedgerEntry[];
  entry: Omit<EventLedgerEntry, 'id' | 'createdAt' | 'updatedAt'>;
  timestamp?: number;
}): { nextLedger: EventLedgerEntry[]; recorded: EventLedgerEntry; wasDuplicate: boolean } {
  const now = params.timestamp ?? Date.now();
  const next = [...params.ledger];
  const normDate = params.entry.occurrenceDate
    ? normalizeToIsoDate(params.entry.occurrenceDate) || params.entry.occurrenceDate
    : undefined;
  const actKey = params.entry.activityKey || normalizeActivitySlug(params.entry.subjectOrActivity);

  const existingIdx = next.findIndex((item) => {
    if (item.eventType !== params.entry.eventType) return false;
    const itemKey = item.activityKey || normalizeActivitySlug(item.subjectOrActivity);
    if (itemKey !== actKey) return false;

    const sameTurn =
      params.entry.sourceTurnIds.length > 0 &&
      params.entry.sourceTurnIds.some((tid) => item.sourceTurnIds.includes(tid));
    if (sameTurn) return true;

    const itemDate = item.occurrenceDate
      ? normalizeToIsoDate(item.occurrenceDate) || item.occurrenceDate
      : undefined;
    if (normDate && itemDate && normDate === itemDate) {
      if (params.entry.startTime && item.startTime && params.entry.startTime !== item.startTime) {
        return false;
      }
      if (item.status === params.entry.status) return true;
    }
    return false;
  });

  if (existingIdx >= 0) {
    const existing = next[existingIdx];
    const updated: EventLedgerEntry = {
      ...existing,
      ...(normDate && !existing.occurrenceDate ? { occurrenceDate: normDate } : {}),
      ...(params.entry.startTime && !existing.startTime ? { startTime: params.entry.startTime } : {}),
      ...(params.entry.endTime && !existing.endTime ? { endTime: params.entry.endTime } : {}),
      ...(params.entry.location && !existing.location ? { location: params.entry.location } : {}),
      participants: Array.from(new Set([...existing.participants, ...params.entry.participants])),
      witnesses: Array.from(new Set([...existing.witnesses, ...params.entry.witnesses])),
      sourceTurnIds: Array.from(new Set([...existing.sourceTurnIds, ...params.entry.sourceTurnIds])),
      status: existing.manualOverride ? existing.status : params.entry.status,
      updatedAt: now,
    };
    next[existingIdx] = updated;
    return { nextLedger: next, recorded: updated, wasDuplicate: true };
  }

  const priorOccurrences = next.filter(
    (item) =>
      (item.activityKey || normalizeActivitySlug(item.subjectOrActivity)) === actKey &&
      item.status === 'attended'
  ).length;

  const created = createEventLedgerEntry({
    ...params.entry,
    activityKey: actKey,
    occurrenceDate: normDate,
    occurrenceNumber:
      params.entry.occurrenceNumber ??
      (params.entry.status === 'attended' ? priorOccurrences + 1 : undefined),
    timestamp: now,
  });
  next.push(created);
  return { nextLedger: next, recorded: created, wasDuplicate: false };
}

/**
 * Applies validated AI/app schedule status updates (attended / missed / cancelled / rescheduled)
 * against the authoritative Time Engine clock & Schedule Config.
 */
export function commitTurnEventsToLedger(params: {
  bookId: string;
  existingLedger: EventLedgerEntry[];
  storyEventsFromTurn: StoryEventMemory[];
  scheduleProposals?: TurnScheduleProposal[];
  timeState?: BookTimeEngineState | null;
  scheduleConfig?: BookScheduleConfig | null;
  turnId: string;
  locationName?: string;
  witnesses?: string[];
  timestamp?: number;
}): EventLedgerEntry[] {
  let ledger = [...params.existingLedger];
  const now = params.timestamp ?? Date.now();
  const currentIsoDate = params.timeState?.currentDate;
  const todaysSchedule =
    currentIsoDate && params.scheduleConfig
      ? getEffectiveScheduleForDate({
          scheduleConfig: params.scheduleConfig,
          dateIso: currentIsoDate,
          protagonistHouse: params.scheduleConfig.protagonistHouse,
          protagonistYear: params.scheduleConfig.protagonistYear,
          eventLedger: ledger,
        })
      : [];

  // 1. Commit newly detected/merged class_attendance and milestone events from this turn
  for (const ev of params.storyEventsFromTurn) {
    const isClass =
      ev.category === 'class_attendance' || ev.chronologicalEventType === 'class_attendance';
    const isMilestone =
      ev.category === 'milestone' ||
      ev.chronologicalEventType === 'first_day' ||
      ev.chronologicalEventType === 'milestone';
    if (!isClass && !isMilestone) continue;

    const matchedLesson = isClass && ev.subjectName
      ? todaysSchedule.find(
          (l) => l.subject.toLowerCase() === ev.subjectName!.toLowerCase() && !l.isCancelled
        )
      : undefined;

    const occDate =
      normalizeToIsoDate(ev.occurredAt?.inBookDate || ev.inBookDate) || currentIsoDate;

    const res = recordEventInLedger({
      ledger,
      timestamp: now,
      entry: {
        bookId: params.bookId,
        eventType: isClass ? 'class_attendance' : 'milestone',
        subjectOrActivity: ev.subjectName || ev.summary,
        activityKey: ev.activityKey,
        ...(occDate ? { occurrenceDate: occDate } : {}),
        ...(matchedLesson ? { startTime: matchedLesson.startTime, endTime: matchedLesson.endTime, timetableLessonId: matchedLesson.lessonId } : {}),
        ...(ev.inBookTimeOfDay || params.timeState?.timeOfDay
          ? { timeOfDay: ev.inBookTimeOfDay || params.timeState?.timeOfDay }
          : {}),
        ...(ev.location || matchedLesson?.classroom || params.locationName
          ? { location: ev.location || matchedLesson?.classroom || params.locationName }
          : {}),
        participants: ev.participants || params.witnesses || [],
        witnesses: ev.witnessedBy || params.witnesses || [],
        sourceTurnIds: ev.sourceTurnIds?.length ? ev.sourceTurnIds : [params.turnId],
        temporalConfidence: ev.temporalConfidence || (occDate ? 'confirmed' : 'unknown'),
        status: 'attended',
        ...(ev.occurrenceNumber ? { occurrenceNumber: ev.occurrenceNumber } : {}),
        notes: ev.summary,
      },
    });
    ledger = res.nextLedger;
  }

  // 2. Commit explicit schedule proposals (e.g. missed / cancelled / rescheduled / attended)
  for (const prop of params.scheduleProposals || []) {
    if (!prop?.subject?.trim()) continue;
    const matchedLesson = todaysSchedule.find(
      (l) => l.subject.toLowerCase() === prop.subject.trim().toLowerCase()
    );
    const propDate = normalizeToIsoDate(prop.date) || currentIsoDate;
    const status: EventLedgerStatus =
      prop.type === 'attended'
        ? 'attended'
        : prop.type === 'missed'
        ? 'missed'
        : prop.type === 'cancelled'
        ? 'cancelled'
        : prop.type === 'rescheduled'
        ? 'rescheduled'
        : 'scheduled';

    const res = recordEventInLedger({
      ledger,
      timestamp: now,
      entry: {
        bookId: params.bookId,
        eventType:
          prop.type === 'cancelled' || prop.type === 'rescheduled'
            ? 'schedule_exception'
            : prop.type === 'special_event'
            ? 'special_event'
            : 'class_attendance',
        subjectOrActivity: prop.subject.trim(),
        activityKey: `class_${normalizeActivitySlug(prop.subject)}`,
        ...(propDate ? { occurrenceDate: propDate } : {}),
        ...(prop.startTime || matchedLesson?.startTime
          ? { startTime: prop.startTime || matchedLesson?.startTime }
          : {}),
        ...(prop.endTime || matchedLesson?.endTime
          ? { endTime: prop.endTime || matchedLesson?.endTime }
          : {}),
        ...(params.timeState?.timeOfDay ? { timeOfDay: params.timeState.timeOfDay } : {}),
        ...(prop.location || matchedLesson?.classroom || params.locationName
          ? { location: prop.location || matchedLesson?.classroom || params.locationName }
          : {}),
        participants: prop.participants || params.witnesses || [],
        witnesses: params.witnesses || [],
        sourceTurnIds: [params.turnId],
        temporalConfidence: propDate ? 'confirmed' : 'unknown',
        status,
        ...(matchedLesson ? { timetableLessonId: matchedLesson.lessonId } : {}),
        ...(prop.reason ? { notes: prop.reason } : {}),
      },
    });
    ledger = res.nextLedger;
  }

  return ledger;
}

/**
 * Non-destructive, idempotent backfill of `StoryMemoryState.eventLedger`
 * from existing Story Memory events/completedActivities WITHOUT overwriting manual overrides
 * or substituting today's date for undated historical events.
 */
export function reconstructEventLedgerFromMemory(params: {
  book?: BookRecord | null;
  story?: ImportedStoryRecord | null;
  memory: StoryMemoryState;
}): { ledger: EventLedgerEntry[]; changed: boolean } {
  const bookId = params.book?.id || params.story?.id || 'active_book';
  const existing = Array.isArray(params.memory.eventLedger) ? [...params.memory.eventLedger] : [];
  let ledger = [...existing];
  let changed = !Array.isArray(params.memory.eventLedger);
  const { house, year } = resolveProtagonistHouseAndYear({
    book: params.book,
    story: params.story,
  });
  void house;
  void year;

  const fallbackYear = params.book?.storyTimeline?.currentStoryYear;

  for (const ev of params.memory.events || []) {
    const isClass =
      ev.category === 'class_attendance' || ev.chronologicalEventType === 'class_attendance';
    const isMilestone =
      ev.category === 'milestone' ||
      ev.chronologicalEventType === 'first_day' ||
      ev.chronologicalEventType === 'milestone';
    if (!isClass && !isMilestone) continue;

    const rawDate = ev.occurredAt?.inBookDate || ev.inBookDate;
    const isoDate = rawDate ? normalizeToIsoDate(rawDate, fallbackYear) || rawDate : undefined;

    const res = recordEventInLedger({
      ledger,
      timestamp: ev.createdAt || Date.now(),
      entry: {
        bookId,
        eventType: isClass ? 'class_attendance' : 'milestone',
        subjectOrActivity: ev.subjectName || ev.summary,
        activityKey: ev.activityKey,
        ...(isoDate ? { occurrenceDate: isoDate } : {}),
        ...(ev.occurredAt?.inBookTimeOfDay || ev.inBookTimeOfDay
          ? { timeOfDay: ev.occurredAt?.inBookTimeOfDay || ev.inBookTimeOfDay }
          : {}),
        ...(ev.location ? { location: ev.location } : {}),
        participants: ev.participants || [],
        witnesses: ev.witnessedBy || [],
        sourceTurnIds: ev.sourceTurnIds || [],
        temporalConfidence: ev.temporalConfidence || (isoDate ? 'confirmed' : 'unknown'),
        status: 'attended',
        ...(ev.occurrenceNumber ? { occurrenceNumber: ev.occurrenceNumber } : {}),
        notes: ev.summary,
        ...(ev.needsReview ? { needsReview: true } : {}),
        ...(ev.manualOverride ? { manualOverride: true } : {}),
      },
    });
    if (!res.wasDuplicate) changed = true;
    ledger = res.nextLedger;
  }

  return { ledger, changed };
}

export function buildEventLedgerStats(ledger: EventLedgerEntry[]) {
  return {
    totalEntries: ledger.length,
    attendedCount: ledger.filter((e) => e.status === 'attended').length,
    missedCount: ledger.filter((e) => e.status === 'missed').length,
    cancelledCount: ledger.filter((e) => e.status === 'cancelled').length,
    recentEntries: [...ledger]
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
      .slice(0, 12)
      .map((e) => ({
        id: e.id,
        subjectOrActivity: e.subjectOrActivity,
        status: e.status,
        ...(e.occurrenceDate ? { occurrenceDate: e.occurrenceDate } : {}),
        ...(e.startTime ? { startTime: e.startTime } : {}),
        temporalConfidence: e.temporalConfidence,
        sourceTurnIds: e.sourceTurnIds,
      })),
  };
}
