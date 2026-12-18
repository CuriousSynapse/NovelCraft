import {
  BookRecord,
  BookTimeEngineState,
  BookWeekday,
  EventLedgerEntry,
  ImportedStoryRecord,
  PlannedEventImportance,
  PlannedEventRecord,
  PlannedEventReminder,
  PlannedEventStatus,
} from '../types/vn';
import {
  deriveTimeOfDayFromTime,
  deriveWeekdayFromDate,
  formatDisplayDateFromIso,
  normalizeTime24,
  normalizeToIsoDate,
  parseTimeToMinutes,
  shiftIsoDateByDays,
} from './timeEngineService';
import { recordEventInLedger } from './eventLedgerService';

export type PlannedEventsViewFilter =
  | 'upcoming'
  | 'today'
  | 'this_week'
  | 'past'
  | 'completed_cancelled'
  | 'all';

export type PlannedEventTimeRelation = 'today' | 'upcoming' | 'past' | 'unscheduled';

export interface PlannedEventRelationInfo {
  relation: PlannedEventTimeRelation;
  /** Signed calendar-day delta (event.date - currentDate). Positive = future, 0 = today, negative = past. */
  daysDelta: number | null;
  /** Signed minutes delta when on the same day and both times are known. */
  minutesDeltaSameDay: number | null;
  /** True when the fictional clock has strictly moved past the event's scheduled date/time, while status is still 'planned'. */
  hasClockPassed: boolean;
  /** True when the event is occurring today or within the active reminder window. */
  isWithinReminderWindow: boolean;
  /** Human-readable relative label anchored strictly to fictional BookTimeEngineState. */
  relativeLabel: string;
  /** Derived weekday of event.date on the fictional calendar. */
  weekday?: BookWeekday;
  /** Human-readable display date (e.g. "Thursday, September 8, 1994"). */
  displayDate: string;
}

export interface UpsertPlannedEventInput {
  id?: string;
  bookId: string;
  title: string;
  date: string;
  startTime?: string;
  endTime?: string;
  location?: string;
  mapLocationId?: string;
  participants?: string[];
  description?: string;
  importance?: PlannedEventImportance;
  reminderPreference?: PlannedEventReminder;
  status?: PlannedEventStatus;
}

function generatePlannedEventId(): string {
  return `pevt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function parseIsoDateToUtcMs(isoDate?: string): number | null {
  if (!isoDate) return null;
  const m = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isFinite(y) || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

/**
 * Computes exact signed fictional calendar days between two canonical YYYY-MM-DD dates:
 * positive if targetIso is after baseIso, 0 if same date, negative if before.
 */
export function computeDaysBetweenIsoDates(
  baseIso?: string,
  targetIso?: string
): number | null {
  const baseMs = parseIsoDateToUtcMs(baseIso);
  const targetMs = parseIsoDateToUtcMs(targetIso);
  if (baseMs === null || targetMs === null) return null;
  return Math.round((targetMs - baseMs) / 86_400_000);
}

/**
 * Parses a comma/newline separated participants input cleanly into deduplicated display names.
 */
export function normalizeParticipantsList(
  participants?: string[] | string
): string[] {
  if (!participants) return [];
  const rawList = Array.isArray(participants)
    ? participants
    : participants.split(/[,;\n]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * Normalizes and validates planned events for a specific book while preserving
 * every event's original `id`, `recordedLedgerEntryId`, and timestamps.
 */
export function normalizePlannedEventsForBook(
  events: PlannedEventRecord[] | undefined | null,
  bookId: string,
  fallbackYear?: number
): PlannedEventRecord[] {
  if (!Array.isArray(events) || events.length === 0) return [];
  const seenIds = new Set<string>();
  const normalized: PlannedEventRecord[] = [];

  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const title = String(raw.title || '').trim();
    const date = normalizeToIsoDate(raw.date, fallbackYear) || String(raw.date || '').trim();
    if (!title || !date) continue;

    const id =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : generatePlannedEventId();
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const status: PlannedEventStatus =
      raw.status === 'completed' || raw.status === 'cancelled' || raw.status === 'planned'
        ? raw.status
        : 'planned';
    const importance: PlannedEventImportance | undefined =
      raw.importance === 'low' ||
      raw.importance === 'normal' ||
      raw.importance === 'high' ||
      raw.importance === 'critical'
        ? raw.importance
        : undefined;
    const reminderPreference: PlannedEventReminder | undefined =
      raw.reminderPreference === 'none' ||
      raw.reminderPreference === 'same_day' ||
      raw.reminderPreference === 'day_before' ||
      raw.reminderPreference === 'one_hour_before'
        ? raw.reminderPreference
        : undefined;

    const startTime = raw.startTime ? normalizeTime24(raw.startTime) : undefined;
    const endTime = raw.endTime ? normalizeTime24(raw.endTime) : undefined;
    const participants = normalizeParticipantsList(raw.participants);

    normalized.push({
      id,
      bookId,
      title,
      date,
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
      ...(raw.location && String(raw.location).trim()
        ? { location: String(raw.location).trim() }
        : {}),
      ...(typeof raw.mapLocationId === 'string' && raw.mapLocationId.trim()
        ? { mapLocationId: raw.mapLocationId.trim() }
        : {}),
      ...(participants.length > 0 ? { participants } : {}),
      ...(raw.description && String(raw.description).trim()
        ? { description: String(raw.description).trim() }
        : {}),
      ...(importance ? { importance } : {}),
      ...(reminderPreference ? { reminderPreference } : {}),
      status,
      ...(typeof raw.completedAt === 'number' ? { completedAt: raw.completedAt } : {}),
      ...(typeof raw.cancelledAt === 'number' ? { cancelledAt: raw.cancelledAt } : {}),
      ...(typeof raw.recordedLedgerEntryId === 'string' && raw.recordedLedgerEntryId.trim()
        ? { recordedLedgerEntryId: raw.recordedLedgerEntryId.trim() }
        : {}),
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    });
  }

  return sortPlannedEventsChronologically(normalized);
}

/**
 * Returns book-scoped planned events cleanly sorted chronologically.
 */
export function getPlannedEventsForBook(
  book?: BookRecord | null
): PlannedEventRecord[] {
  if (!book) return [];
  const raw = Array.isArray(book.plannedEvents) ? book.plannedEvents : [];
  return sortPlannedEventsChronologically(
    raw.filter((ev) => !ev.bookId || ev.bookId === book.id)
  );
}

/**
 * Sorts planned events chronologically by fictional date ascending,
 * then startTime ascending (untimed events placed after timed events on the same day),
 * then createdAt ascending.
 */
export function sortPlannedEventsChronologically(
  events: PlannedEventRecord[]
): PlannedEventRecord[] {
  return [...events].sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;
    const aMin = parseTimeToMinutes(a.startTime);
    const bMin = parseTimeToMinutes(b.startTime);
    if (aMin !== null && bMin !== null && aMin !== bMin) return aMin - bMin;
    if (aMin !== null && bMin === null) return -1;
    if (aMin === null && bMin !== null) return 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

/**
 * Creates or updates a manual planned event on a BookRecord WITHOUT ever touching
 * `book.timeEngine` or advancing the fictional clock.
 */
export function upsertPlannedEventOnBook(
  book: BookRecord,
  input: UpsertPlannedEventInput,
  now: number = Date.now()
): { nextBook: BookRecord; event: PlannedEventRecord } {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Event title is required.');
  }
  const fallbackYear =
    book.timeEngine?.currentDate
      ? Number(book.timeEngine.currentDate.slice(0, 4))
      : book.storyTimeline?.currentStoryYear;
  const canonicalDate = normalizeToIsoDate(input.date, fallbackYear);
  if (!canonicalDate) {
    throw new Error('A valid event date (YYYY-MM-DD) is required.');
  }

  const startTime = input.startTime ? normalizeTime24(input.startTime) : undefined;
  const endTime = input.endTime ? normalizeTime24(input.endTime) : undefined;
  const participants = normalizeParticipantsList(input.participants);
  const existingList = getPlannedEventsForBook(book);
  const existing = input.id ? existingList.find((e) => e.id === input.id) : undefined;

  const status: PlannedEventStatus = input.status || existing?.status || 'planned';
  const nextEvent: PlannedEventRecord = {
    id: existing?.id || input.id || generatePlannedEventId(),
    bookId: book.id,
    title,
    date: canonicalDate,
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
    ...(input.location?.trim() ? { location: input.location.trim() } : {}),
    ...(input.mapLocationId?.trim() ? { mapLocationId: input.mapLocationId.trim() } : {}),
    ...(participants.length > 0 ? { participants } : {}),
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    ...(input.importance ? { importance: input.importance } : {}),
    ...(input.reminderPreference ? { reminderPreference: input.reminderPreference } : {}),
    status,
    ...(status === 'completed'
      ? { completedAt: existing?.completedAt || now }
      : {}),
    ...(status === 'cancelled'
      ? { cancelledAt: existing?.cancelledAt || now }
      : {}),
    ...(existing?.recordedLedgerEntryId
      ? { recordedLedgerEntryId: existing.recordedLedgerEntryId }
      : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const nextList = sortPlannedEventsChronologically(
    existing
      ? existingList.map((e) => (e.id === existing.id ? nextEvent : e))
      : [...existingList, nextEvent]
  );

  // Explicitly NEVER mutate book.timeEngine or storyTimeline
  const nextBook: BookRecord = {
    ...book,
    plannedEvents: nextList,
    updatedAt: now,
  };
  return { nextBook, event: nextEvent };
}

/**
 * Deletes a manual planned event from a BookRecord.
 */
export function deletePlannedEventOnBook(
  book: BookRecord,
  eventId: string,
  now: number = Date.now()
): BookRecord {
  const existingList = getPlannedEventsForBook(book);
  const nextList = existingList.filter((e) => e.id !== eventId);
  return {
    ...book,
    plannedEvents: nextList,
    updatedAt: now,
  };
}

/**
 * Manually sets a planned event's status ('planned' | 'completed' | 'cancelled').
 * Only called by explicit player action — NEVER automatically by clock advancement or AI turns.
 */
export function setPlannedEventStatusOnBook(
  book: BookRecord,
  eventId: string,
  status: PlannedEventStatus,
  now: number = Date.now()
): { nextBook: BookRecord; event: PlannedEventRecord | null } {
  const existingList = getPlannedEventsForBook(book);
  let updatedEvent: PlannedEventRecord | null = null;
  const nextList = existingList.map((ev) => {
    if (ev.id !== eventId) return ev;
    const next: PlannedEventRecord = {
      ...ev,
      status,
      updatedAt: now,
    };
    if (status === 'completed') {
      next.completedAt = ev.completedAt || now;
      delete next.cancelledAt;
    } else if (status === 'cancelled') {
      next.cancelledAt = ev.cancelledAt || now;
      delete next.completedAt;
    } else {
      delete next.completedAt;
      delete next.cancelledAt;
    }
    updatedEvent = next;
    return next;
  });

  return {
    nextBook: {
      ...book,
      plannedEvents: sortPlannedEventsChronologically(nextList),
      updatedAt: now,
    },
    event: updatedEvent,
  };
}

/**
 * Records an explicitly completed planned event into the active story's Event Ledger
 * as a historical occurrence, preserving its original scheduled date, time, location,
 * participants, and notes (never substituting current clock date!).
 */
export function recordCompletedPlannedEventInLedger(params: {
  book: BookRecord;
  story: ImportedStoryRecord;
  eventId: string;
  now?: number;
}): {
  nextBook: BookRecord;
  nextStory: ImportedStoryRecord;
  ledgerEntry: EventLedgerEntry;
  alreadyRecorded: boolean;
} {
  const now = params.now ?? Date.now();
  const events = getPlannedEventsForBook(params.book);
  const target = events.find((e) => e.id === params.eventId);
  if (!target) {
    throw new Error('Planned event not found in this book.');
  }
  if (target.status === 'cancelled') {
    throw new Error('Cancelled events cannot be recorded as completed occurrences in the Event Ledger.');
  }

  const existingMemory = params.story.storyMemory || {
    version: 1,
    updatedAt: now,
    agreements: [],
    facts: [],
    events: [],
    relationships: [],
    characterKnowledge: {},
    eventLedger: [],
  };
  const existingLedger = existingMemory.eventLedger || [];

  // Prevent duplicates if already recorded and still present in the ledger
  if (target.recordedLedgerEntryId) {
    const existingEntry = existingLedger.find(
      (entry) => entry.id === target.recordedLedgerEntryId
    );
    if (existingEntry) {
      return {
        nextBook: params.book,
        nextStory: params.story,
        ledgerEntry: existingEntry,
        alreadyRecorded: true,
      };
    }
  }

  // Ensure the planned event is marked completed
  const completedEvent: PlannedEventRecord = {
    ...target,
    status: 'completed',
    completedAt: target.completedAt || now,
    updatedAt: now,
  };

  const derivedTimeOfDay = completedEvent.startTime
    ? deriveTimeOfDayFromTime(completedEvent.startTime)
    : undefined;

  const { nextLedger: updatedLedger, recorded: entry } = recordEventInLedger({
    ledger: existingLedger,
    entry: {
      bookId: params.book.id,
      eventType: 'special_event',
      subjectOrActivity: completedEvent.title,
      occurrenceDate: completedEvent.date,
      startTime: completedEvent.startTime,
      endTime: completedEvent.endTime,
      timeOfDay: derivedTimeOfDay,
      location: completedEvent.location,
      participants: completedEvent.participants || [],
      witnesses: completedEvent.participants || [],
      sourceTurnIds: [],
      temporalConfidence: 'confirmed',
      status: 'attended',
      notes: completedEvent.description
        ? `[Planned Event] ${completedEvent.description}`
        : 'Recorded from Planned Events planner.',
      manualOverride: true,
    },
    timestamp: now,
  });

  const linkedEvent: PlannedEventRecord = {
    ...completedEvent,
    recordedLedgerEntryId: entry.id,
    updatedAt: now,
  };

  const nextBook: BookRecord = {
    ...params.book,
    plannedEvents: sortPlannedEventsChronologically(
      events.map((e) => (e.id === linkedEvent.id ? linkedEvent : e))
    ),
    updatedAt: now,
  };

  const nextStory: ImportedStoryRecord = {
    ...params.story,
    storyMemory: {
      ...existingMemory,
      eventLedger: updatedLedger,
      updatedAt: now,
    },
  };

  return {
    nextBook,
    nextStory,
    ledgerEntry: entry,
    alreadyRecorded: false,
  };
}

/**
 * Classifies a planned event strictly relative to the active book's authoritative
 * fictional `BookTimeEngineState`. NEVER reads real-world `new Date()`.
 */
export function classifyPlannedEventRelation(
  event: PlannedEventRecord,
  timeState?: BookTimeEngineState | null
): PlannedEventRelationInfo {
  const currentIso = timeState?.currentDate;
  const fallbackYear = currentIso ? Number(currentIso.slice(0, 4)) : undefined;
  const weekday = deriveWeekdayFromDate(event.date, fallbackYear);
  const displayDate = formatDisplayDateFromIso(event.date, fallbackYear) || event.date;

  if (!currentIso) {
    return {
      relation: 'unscheduled',
      daysDelta: null,
      minutesDeltaSameDay: null,
      hasClockPassed: false,
      isWithinReminderWindow: false,
      relativeLabel: displayDate,
      weekday,
      displayDate,
    };
  }

  const daysDelta = computeDaysBetweenIsoDates(currentIso, event.date);
  if (daysDelta === null) {
    return {
      relation: 'unscheduled',
      daysDelta: null,
      minutesDeltaSameDay: null,
      hasClockPassed: false,
      isWithinReminderWindow: false,
      relativeLabel: displayDate,
      weekday,
      displayDate,
    };
  }

  const currentMin = parseTimeToMinutes(timeState?.currentTime);
  const startMin = parseTimeToMinutes(event.startTime);
  const endMin = parseTimeToMinutes(event.endTime);

  let minutesDeltaSameDay: number | null = null;
  let hasClockPassed = false;
  let relation: PlannedEventTimeRelation = 'upcoming';
  let relativeLabel = '';

  if (daysDelta < 0) {
    relation = 'past';
    hasClockPassed = true;
    relativeLabel =
      daysDelta === -1 ? 'Yesterday' : `${Math.abs(daysDelta)} days ago`;
  } else if (daysDelta === 0) {
    relation = 'today';
    if (currentMin !== null && startMin !== null) {
      minutesDeltaSameDay = startMin - currentMin;
      const effectiveEndMin = endMin !== null ? endMin : startMin;
      if (currentMin > effectiveEndMin) {
        hasClockPassed = true;
        const minsAgo = currentMin - startMin;
        if (minsAgo >= 60) {
          const h = Math.floor(minsAgo / 60);
          const m = minsAgo % 60;
          relativeLabel = `Today (${h}h${m > 0 ? ` ${m}m` : ''} past start)`;
        } else {
          relativeLabel = `Today (${minsAgo}m past start)`;
        }
      } else if (minutesDeltaSameDay <= 0) {
        relativeLabel = 'Today · In progress';
      } else if (minutesDeltaSameDay < 60) {
        relativeLabel = `Today · in ${minutesDeltaSameDay}m`;
      } else {
        const h = Math.floor(minutesDeltaSameDay / 60);
        const m = minutesDeltaSameDay % 60;
        relativeLabel = `Today · in ${h}h${m > 0 ? ` ${m}m` : ''}`;
      }
    } else {
      relativeLabel = 'Today';
    }
  } else {
    relation = 'upcoming';
    if (daysDelta === 1) {
      relativeLabel = 'Tomorrow';
    } else if (daysDelta <= 7) {
      relativeLabel = `In ${daysDelta} days`;
    } else {
      const weeks = Math.floor(daysDelta / 7);
      const rem = daysDelta % 7;
      relativeLabel =
        rem === 0
          ? `In ${weeks} week${weeks > 1 ? 's' : ''}`
          : `In ${daysDelta} days`;
    }
  }

  // Reminder window check
  let isWithinReminderWindow = false;
  if (event.status === 'planned' && !hasClockPassed) {
    const pref = event.reminderPreference || 'same_day';
    if (pref === 'same_day' && daysDelta === 0) {
      isWithinReminderWindow = true;
    } else if (pref === 'day_before' && daysDelta >= 0 && daysDelta <= 1) {
      isWithinReminderWindow = true;
    } else if (
      pref === 'one_hour_before' &&
      daysDelta === 0 &&
      minutesDeltaSameDay !== null &&
      minutesDeltaSameDay >= 0 &&
      minutesDeltaSameDay <= 60
    ) {
      isWithinReminderWindow = true;
    }
  }

  return {
    relation,
    daysDelta,
    minutesDeltaSameDay,
    hasClockPassed,
    isWithinReminderWindow,
    relativeLabel,
    weekday,
    displayDate,
  };
}

/**
 * Filters planned events for Schedule Engine views, search queries, and importance filters.
 */
export function filterPlannedEvents(
  events: PlannedEventRecord[],
  timeState: BookTimeEngineState | null | undefined,
  options: {
    view: PlannedEventsViewFilter;
    searchQuery?: string;
    importanceFilter?: PlannedEventImportance | 'all';
  }
): Array<{ event: PlannedEventRecord; info: PlannedEventRelationInfo }> {
  const sorted = sortPlannedEventsChronologically(events);
  const query = (options.searchQuery || '').trim().toLowerCase();
  const importance = options.importanceFilter || 'all';

  const enriched = sorted.map((event) => ({
    event,
    info: classifyPlannedEventRelation(event, timeState),
  }));

  return enriched.filter(({ event, info }) => {
    // 1. View filter
    if (options.view === 'upcoming') {
      if (event.status !== 'planned') return false;
      // Show today & future planned events; also keep today's events even if slightly past start until day rolls over
      if (info.daysDelta !== null && info.daysDelta < 0) return false;
    } else if (options.view === 'today') {
      if (info.relation !== 'today') return false;
    } else if (options.view === 'this_week') {
      if (event.status !== 'planned') return false;
      if (info.daysDelta === null || info.daysDelta < 0 || info.daysDelta > 7) return false;
    } else if (options.view === 'past') {
      if (event.status !== 'planned') return false;
      if (!info.hasClockPassed) return false;
    } else if (options.view === 'completed_cancelled') {
      if (event.status !== 'completed' && event.status !== 'cancelled') return false;
    }

    // 2. Importance filter
    if (importance !== 'all' && (event.importance || 'normal') !== importance) {
      return false;
    }

    // 3. Search query filter
    if (query) {
      const haystack = [
        event.title,
        event.date,
        info.displayDate,
        info.weekday || '',
        event.startTime || '',
        event.endTime || '',
        event.location || '',
        event.description || '',
        ...(event.participants || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

/**
 * Selects the single next relevant upcoming planned event for the subtle Story Play indicator.
 * Only returns actively `'planned'` events that have not yet passed the current fictional clock.
 */
export function getNextUpcomingPlannedEvent(
  events: PlannedEventRecord[] | undefined | null,
  timeState?: BookTimeEngineState | null
): { event: PlannedEventRecord; info: PlannedEventRelationInfo } | null {
  if (!Array.isArray(events) || events.length === 0) return null;
  const plannedOnly = sortPlannedEventsChronologically(
    events.filter((e) => e.status === 'planned')
  );

  for (const event of plannedOnly) {
    const info = classifyPlannedEventRelation(event, timeState);
    if (info.relation === 'past') continue;
    // For same-day timed events that are strictly past their end time (or >30m past start if no endTime), skip to next upcoming event
    if (info.relation === 'today' && info.hasClockPassed) {
      const currentMin = parseTimeToMinutes(timeState?.currentTime);
      const startMin = parseTimeToMinutes(event.startTime);
      const endMin = parseTimeToMinutes(event.endTime);
      const cutoff = endMin !== null ? endMin : startMin !== null ? startMin + 30 : null;
      if (currentMin !== null && cutoff !== null && currentMin > cutoff) {
        continue;
      }
    }
    return { event, info };
  }

  return null;
}

/**
 * Formats a compact, unobtrusive label for the Story Play indicator
 * (e.g., "Upcoming: Choir Performance · Thu 18:00" or "Today: Choir Performance · 18:00").
 */
export function formatCompactUpcomingIndicator(
  next: { event: PlannedEventRecord; info: PlannedEventRelationInfo }
): string {
  const { event, info } = next;
  const prefix =
    info.daysDelta === 0
      ? 'Today'
      : info.daysDelta === 1
      ? 'Tomorrow'
      : 'Upcoming';
  const shortDay =
    info.daysDelta === 0 || info.daysDelta === 1
      ? ''
      : info.weekday
      ? info.weekday.slice(0, 3)
      : info.displayDate;
  const timePart = event.startTime ? event.startTime : '';
  const when = [shortDay, timePart].filter(Boolean).join(' ');
  return when ? `${prefix}: ${event.title} · ${when}` : `${prefix}: ${event.title}`;
}

/**
 * Builds the authoritative structured Planned Events context section injected
 * identically into BOTH Gemini and DeepSeek story-generation prompts.
 *
 * Guarantees:
 * - Includes structured title, exact fictional date + weekday, relative days away,
 *   start/end time, location, participants, notes, importance, and status.
 * - Explicitly distinguishes upcoming planned events from past unconfirmed events
 *   and from completed Event Ledger history.
 * - Strictly forbids the AI from creating, editing, deleting, rescheduling,
 *   cancelling, or auto-completing planned events.
 */
export function buildPlannedEventsPromptSection(params: {
  plannedEvents?: PlannedEventRecord[] | null;
  timeState?: BookTimeEngineState | null;
  maxUpcoming?: number;
  maxPastUnconfirmed?: number;
}): string {
  const events = sortPlannedEventsChronologically(params.plannedEvents || []);
  if (events.length === 0) return '';

  const maxUpcoming = params.maxUpcoming ?? 12;
  const maxPastUnconfirmed = params.maxPastUnconfirmed ?? 4;

  const activePlanned = events.filter((e) => e.status === 'planned');
  const upcomingItems: Array<{ event: PlannedEventRecord; info: PlannedEventRelationInfo }> = [];
  const pastUnconfirmedItems: Array<{ event: PlannedEventRecord; info: PlannedEventRelationInfo }> = [];

  for (const event of activePlanned) {
    const info = classifyPlannedEventRelation(event, params.timeState);
    if (info.hasClockPassed && info.daysDelta !== null && info.daysDelta < 0) {
      pastUnconfirmedItems.push({ event, info });
    } else if (info.hasClockPassed && info.daysDelta === 0) {
      // Same-day event whose start time passed — still keep visible in unconfirmed list
      pastUnconfirmedItems.push({ event, info });
    } else {
      upcomingItems.push({ event, info });
    }
  }

  const cancelledUpcoming = events
    .filter((e) => e.status === 'cancelled')
    .map((event) => ({ event, info: classifyPlannedEventRelation(event, params.timeState) }))
    .filter(({ info }) => info.daysDelta === null || info.daysDelta >= 0)
    .slice(0, 4);

  if (
    upcomingItems.length === 0 &&
    pastUnconfirmedItems.length === 0 &&
    cancelledUpcoming.length === 0
  ) {
    return '';
  }

  const formatEventLine = (
    event: PlannedEventRecord,
    info: PlannedEventRelationInfo,
    tag: string
  ): string => {
    const timeRange = event.startTime
      ? `${event.startTime}${event.endTime ? `–${event.endTime}` : ''}`
      : 'Time unspecified';
    const parts: string[] = [
      `- [${tag}${event.importance && event.importance !== 'normal' ? ` | PRIORITY: ${event.importance.toUpperCase()}` : ''}] ${event.title}`,
      `When: ${info.displayDate} (${event.date}${info.weekday ? `, ${info.weekday}` : ''}) · ${timeRange} [${info.relativeLabel}]`,
    ];
    if (event.location) parts.push(`Location: ${event.location}`);
    if (event.participants && event.participants.length > 0) {
      parts.push(`Participants: ${event.participants.join(', ')}`);
    }
    if (event.description) parts.push(`Notes: ${event.description}`);
    return parts.join(' | ');
  };

  const lines: string[] = [
    'PLANNED FUTURE EVENTS (PLAYER-MANAGED PERSONAL PLANNER — STORY-AWARE CONTEXT):',
  ];

  if (upcomingItems.length > 0) {
    lines.push('Upcoming & Today Planned Commitments:');
    for (const item of upcomingItems.slice(0, maxUpcoming)) {
      lines.push(formatEventLine(item.event, item.info, 'PLANNED'));
    }
  } else {
    lines.push('Upcoming & Today Planned Commitments: None.');
  }

  if (pastUnconfirmedItems.length > 0) {
    lines.push(
      'Scheduled Time Passed (UNCONFIRMED BY PLAYER — Do NOT assume automatically completed or attended unless explicitly depicted/recorded in the Event Ledger):'
    );
    for (const item of pastUnconfirmedItems.slice(-maxPastUnconfirmed)) {
      lines.push(formatEventLine(item.event, item.info, 'PLANNED / UNCONFIRMED'));
    }
  }

  if (cancelledUpcoming.length > 0) {
    lines.push('Cancelled Planned Events (Do NOT treat as active upcoming commitments):');
    for (const item of cancelledUpcoming) {
      lines.push(formatEventLine(item.event, item.info, 'CANCELLED'));
    }
  }

  lines.push(
    'PLANNED EVENTS CONTINUITY & IMMUTABILITY RULES:',
    '- These planned events are established future commitments scheduled by the player on the book\'s fictional calendar.',
    '- Characters who would reasonably know about an event (e.g., listed participants or the protagonist) may naturally mention, prepare for, look forward to, or react to it when contextually relevant — especially as its scheduled date/time approaches.',
    '- Do NOT force mentions of planned events into every scene or unrelated conversation.',
    '- Planned does NOT mean completed: NEVER treat a future or unconfirmed planned event as already completed/attended in the past.',
    '- STRICT AI IMMUTABILITY: Planned Events are 100% player-managed. NEVER independently create, edit, delete, reschedule, cancel, or mark a planned event as completed. If narrative developments create a scheduling conflict, characters may mention it in dialogue so the player can decide whether to adjust the planner.'
  );

  return lines.join('\n');
}

/**
 * Helper for UI quick-date buttons anchored strictly to the fictional clock.
 */
export function getFictionalQuickDateIso(
  timeState: BookTimeEngineState | null | undefined,
  offsetDays: number
): string {
  const base = timeState?.currentDate || '1995-09-01';
  if (offsetDays === 0) return base;
  return shiftIsoDateByDays(base, offsetDays) || base;
}
