import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  Check,
  Clock,
  Edit3,
  History,
  ListChecks,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import {
  BookRecord,
  BookWeekday,
  ImportedStoryRecord,
  ScheduleExceptionRecord,
  ScheduleExceptionType,
  TimetableRecurrence,
  WeeklyTimetableEntry,
} from '../../types/vn';
import {
  advanceBookDays,
  advanceBookTimeByMinutes,
  deriveWeekdayFromDate,
  ensureBookTimeEngineInitialized,
  formatDisplayDateFromIso,
  normalizeToIsoDate,
  setExplicitClockState,
  syncStoryTimelineWithTimeEngine,
} from '../../services/timeEngineService';
import {
  deleteScheduleException,
  deleteTimetableLesson,
  ensureBookScheduleInitialized,
  formatMinutesAsDuration,
  getWeekdaysToDisplay,
  resolveProtagonistHouseAndYear,
  resolveScheduleContext,
  upsertScheduleException,
  upsertTimetableLesson,
} from '../../services/scheduleEngineService';
import { buildEventLedgerStats } from '../../services/eventLedgerService';
import { InBookTimeOfDay } from '../../services/diaryTimelineService';
import {
  getNextUpcomingPlannedEvent,
  getPlannedEventsForBook,
} from '../../services/plannedEventsService';
import { PlannedEventsPanel } from './PlannedEventsPanel';

export type TimelineWorkspaceTab =
  | 'clock'
  | 'timetable'
  | 'planned'
  | 'ledger'
  | 'history'
  | 'settings';

interface TimelineScheduleWorkspaceProps {
  activeBook: BookRecord | null;
  activeStory: ImportedStoryRecord | null;
  onUpdateBook: (updatedBook: BookRecord) => Promise<void> | void;
  onUpdateBookAndStory?: (
    updatedBook: BookRecord,
    updatedStory: ImportedStoryRecord
  ) => Promise<void> | void;
  suggestedLocations?: string[];
  initialTab?: TimelineWorkspaceTab;
  initialTabNonce?: number;
  onNavigateToBooks: () => void;
  onNavigateToPlay: () => void;
  onLocateOnMap?: (locationId: string) => void;
}

type WorkspaceTab = TimelineWorkspaceTab;

const YEAR_CHOICES = [1, 2, 3, 4, 5, 6, 7];

export const TimelineScheduleWorkspace: React.FC<TimelineScheduleWorkspaceProps> = ({
  activeBook,
  activeStory,
  onUpdateBook,
  onUpdateBookAndStory,
  suggestedLocations = [],
  initialTab = 'clock',
  initialTabNonce = 0,
  onNavigateToBooks,
  onNavigateToPlay,
  onLocateOnMap,
}) => {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialTab);

  React.useEffect(() => {
    if (initialTabNonce > 0 && initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, initialTabNonce]);

  // Ensure consistent read views even before explicit edits
  const ensuredBook = useMemo(() => {
    if (!activeBook) return null;
    const t = ensureBookTimeEngineInitialized({ book: activeBook, story: activeStory });
    const s = ensureBookScheduleInitialized({ book: t.book, story: activeStory });
    return s.book;
  }, [activeBook, activeStory]);

  const timeState = ensuredBook?.timeEngine || null;
  const scheduleConfig = ensuredBook?.scheduleConfig || null;
  const eventLedger = activeStory?.storyMemory?.eventLedger || [];

  const { house: inferredHouse, year: inferredYear } = useMemo(
    () =>
      resolveProtagonistHouseAndYear({
        book: ensuredBook,
        story: activeStory,
      }),
    [ensuredBook, activeStory]
  );

  const scheduleResolution = useMemo(
    () =>
      resolveScheduleContext({
        timeState,
        scheduleConfig,
        eventLedger,
        protagonistHouse: inferredHouse,
        protagonistYear: inferredYear,
      }),
    [timeState, scheduleConfig, eventLedger, inferredHouse, inferredYear]
  );

  const ledgerStats = useMemo(() => buildEventLedgerStats(eventLedger), [eventLedger]);
  const plannedEvents = useMemo(() => getPlannedEventsForBook(ensuredBook), [ensuredBook]);
  const upcomingPlannedCount = useMemo(
    () => plannedEvents.filter((e) => e.status === 'planned').length,
    [plannedEvents]
  );
  const nextUpcomingPlannedEvent = useMemo(
    () => getNextUpcomingPlannedEvent(plannedEvents, timeState),
    [plannedEvents, timeState]
  );

  // Manual Clock Editor State
  const [editDate, setEditDate] = useState(timeState?.currentDate || '1995-09-01');
  const [editTime, setEditTime] = useState(timeState?.currentTime || '09:00');
  const [editPeriod, setEditPeriod] = useState<InBookTimeOfDay>(
    timeState?.timeOfDay || 'morning'
  );
  const [editYearLabel, setEditYearLabel] = useState(
    ensuredBook?.storyTimeline?.currentYearLabel || activeBook?.storyTimeline?.currentYearLabel || ''
  );
  const [editLocation, setEditLocation] = useState(timeState?.currentLocation || '');
  const [clockFeedback, setClockFeedback] = useState<string | null>(null);

  // Sync local clock fields when switching active books
  React.useEffect(() => {
    if (timeState) {
      setEditDate(timeState.currentDate || '1995-09-01');
      setEditTime(timeState.currentTime || '09:00');
      setEditPeriod(timeState.timeOfDay || 'morning');
      setEditYearLabel(ensuredBook?.storyTimeline?.currentYearLabel || '');
      setEditLocation(timeState.currentLocation || '');
    }
  }, [
    activeBook?.id,
    timeState?.currentDate,
    timeState?.currentTime,
    timeState?.timeOfDay,
    timeState?.currentLocation,
    ensuredBook?.storyTimeline?.currentYearLabel,
  ]);

  // Timetable Add/Edit Modal/Inline Form State
  const [isLessonFormOpen, setIsLessonFormOpen] = useState(false);
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [lessonSubject, setLessonSubject] = useState('');
  const [lessonWeekday, setLessonWeekday] = useState<BookWeekday>('Monday');
  const [lessonStartTime, setLessonStartTime] = useState('09:00');
  const [lessonEndTime, setLessonEndTime] = useState('10:30');
  const [lessonClassroom, setLessonClassroom] = useState('');
  const [lessonLocation, setLessonLocation] = useState('');
  const [lessonTeacher, setLessonTeacher] = useState('');
  const [lessonHouses, setLessonHouses] = useState<string[]>([]);
  const [lessonYears, setLessonYears] = useState<number[]>([]);
  const [lessonRecurrence, setLessonRecurrence] = useState<TimetableRecurrence>('weekly');
  const [lessonNotes, setLessonNotes] = useState('');
  const [lessonActive, setLessonActive] = useState(true);
  const [confirmDeleteLessonId, setConfirmDeleteLessonId] = useState<string | null>(null);

  // Exception Form State
  const [isExceptionFormOpen, setIsExceptionFormOpen] = useState(false);
  const [excDate, setExcDate] = useState(timeState?.currentDate || '1995-09-01');
  const [excType, setExcType] = useState<ScheduleExceptionType>('cancelled');
  const [excLessonId, setExcLessonId] = useState('');
  const [excSubject, setExcSubject] = useState('');
  const [excReplStart, setExcReplStart] = useState('');
  const [excReplEnd, setExcReplEnd] = useState('');
  const [excReplLoc, setExcReplLoc] = useState('');
  const [excReason, setExcReason] = useState('');

  // Ledger filter
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState<string>('all');

  if (!activeBook || !ensuredBook || !timeState || !scheduleConfig) {
    return (
      <div className="max-w-3xl mx-auto py-16 px-4 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-amber-400">
          <CalendarClock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-100">
          Timeline &amp; Schedule Requires an Active Book
        </h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Each book maintains an isolated fictional clock, weekly timetable, and factual Event
          Ledger. Select or create a book in My Library first.
        </p>
        <button
          type="button"
          onClick={onNavigateToBooks}
          className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
        >
          <BookOpen className="w-4 h-4" />
          <span>Go to My Library</span>
        </button>
      </div>
    );
  }

  const commitTimeState = async (
    nextState: typeof timeState,
    statusMsg: string,
    yearLabelOverride?: string
  ) => {
    const syncedTimeline = syncStoryTimelineWithTimeEngine(ensuredBook, nextState);
    if (yearLabelOverride !== undefined) {
      syncedTimeline.currentYearLabel = yearLabelOverride.trim() || undefined;
    }
    const updated: BookRecord = {
      ...ensuredBook,
      timeEngine: nextState,
      storyTimeline: syncedTimeline,
      updatedAt: Date.now(),
    };
    await onUpdateBook(updated);
    setClockFeedback(statusMsg);
    setTimeout(() => setClockFeedback(null), 3500);
  };

  const handleQuickAdvanceMinutes = async (mins: number) => {
    const nextState = advanceBookTimeByMinutes(timeState, mins, {
      source: 'user',
      reason: `Manual quick advance +${mins} minutes`,
    });
    await commitTimeState(nextState, `Clock updated to ${nextState.currentTime || '--:--'}`);
  };

  const handleQuickAdvanceDays = async (days: number) => {
    const nextState = advanceBookDays(timeState, days, {
      source: 'user',
      reason: `Manual quick advance +${days} day(s)`,
    });
    await commitTimeState(
      nextState,
      `Date updated to ${formatDisplayDateFromIso(nextState.currentDate) || nextState.currentDate || 'Updated'}`
    );
  };

  const handleApplyManualClock = async (e: React.FormEvent) => {
    e.preventDefault();
    const validIso = normalizeToIsoDate(editDate);
    if (!validIso) {
      setClockFeedback('Invalid date format. Use YYYY-MM-DD.');
      return;
    }
    const nextState = setExplicitClockState(timeState, {
      currentDate: validIso,
      currentTime: editTime,
      timeOfDay: editPeriod,
      currentLocation: editLocation.trim() || undefined,
      source: 'user',
      reason: 'User edited authoritative clock in Timeline & Schedule',
    });
    await commitTimeState(
      nextState,
      'Authoritative clock saved & confirmed.',
      editYearLabel
    );
  };

  const handleConfirmUncertainClock = async () => {
    const nextState = setExplicitClockState(timeState, {
      currentDate: timeState.currentDate,
      currentTime: timeState.currentTime,
      timeOfDay: timeState.timeOfDay,
      source: 'user',
      reason: 'User confirmed previously uncertain clock state',
    });
    await commitTimeState(nextState, 'Clock marked confirmed.');
  };

  const openNewLessonForm = (weekday: BookWeekday = 'Monday') => {
    setEditingLessonId(null);
    setLessonSubject('');
    setLessonWeekday(weekday);
    setLessonStartTime('09:00');
    setLessonEndTime('10:30');
    setLessonClassroom('');
    setLessonLocation('');
    setLessonTeacher('');
    setLessonHouses(inferredHouse ? [inferredHouse] : []);
    setLessonYears(inferredYear ? [inferredYear] : []);
    setLessonRecurrence('weekly');
    setLessonNotes('');
    setLessonActive(true);
    setIsLessonFormOpen(true);
  };

  const openEditLessonForm = (lesson: WeeklyTimetableEntry) => {
    setEditingLessonId(lesson.id);
    setLessonSubject(lesson.subject);
    setLessonWeekday(lesson.weekday);
    setLessonStartTime(lesson.startTime);
    setLessonEndTime(lesson.endTime);
    setLessonClassroom(lesson.classroom || '');
    setLessonLocation(lesson.buildingOrLocation || '');
    setLessonTeacher(lesson.teacher || '');
    setLessonHouses(lesson.houses || []);
    setLessonYears(lesson.yearGroups || []);
    setLessonRecurrence(lesson.recurrence || 'weekly');
    setLessonNotes(lesson.description || '');
    setLessonActive(lesson.isActive !== false);
    setIsLessonFormOpen(true);
  };

  const handleSaveLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lessonSubject.trim()) return;
    const lessonId =
      editingLessonId || `lesson_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nextSched = upsertTimetableLesson(scheduleConfig, {
      id: lessonId,
      weekday: lessonWeekday,
      startTime: lessonStartTime,
      endTime: lessonEndTime,
      subject: lessonSubject.trim(),
      classroom: lessonClassroom.trim() || undefined,
      buildingOrLocation: lessonLocation.trim() || undefined,
      teacher: lessonTeacher.trim() || undefined,
      houses: lessonHouses,
      yearGroups: lessonYears,
      recurrence: lessonRecurrence,
      description: lessonNotes.trim() || undefined,
      isActive: lessonActive,
      source: 'manual',
    });
    await onUpdateBook({
      ...ensuredBook,
      scheduleConfig: nextSched,
      updatedAt: Date.now(),
    });
    setIsLessonFormOpen(false);
    setEditingLessonId(null);
  };

  const handleToggleLessonActive = async (lesson: WeeklyTimetableEntry) => {
    const nextSched = upsertTimetableLesson(scheduleConfig, {
      ...lesson,
      isActive: !lesson.isActive,
    });
    await onUpdateBook({
      ...ensuredBook,
      scheduleConfig: nextSched,
      updatedAt: Date.now(),
    });
  };

  const handleDeleteLesson = async (lessonId: string) => {
    const nextSched = deleteTimetableLesson(scheduleConfig, lessonId);
    await onUpdateBook({
      ...ensuredBook,
      scheduleConfig: nextSched,
      updatedAt: Date.now(),
    });
    setConfirmDeleteLessonId(null);
  };

  const handleSaveException = async (e: React.FormEvent) => {
    e.preventDefault();
    const matchedLesson = scheduleConfig.lessons.find((l) => l.id === excLessonId);
    const nextSched = upsertScheduleException(scheduleConfig, {
      id: `exc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: excDate,
      type: excType,
      lessonId: excLessonId || undefined,
      subject: excSubject.trim() || matchedLesson?.subject || undefined,
      newStartTime: excReplStart || undefined,
      newEndTime: excReplEnd || undefined,
      newLocation: excReplLoc.trim() || undefined,
      reason: excReason.trim() || undefined,
      createdAt: Date.now(),
    });
    await onUpdateBook({
      ...ensuredBook,
      scheduleConfig: nextSched,
      updatedAt: Date.now(),
    });
    setIsExceptionFormOpen(false);
    setExcReason('');
  };

  const handleDeleteException = async (exceptionId: string) => {
    const nextSched = deleteScheduleException(scheduleConfig, exceptionId);
    await onUpdateBook({
      ...ensuredBook,
      scheduleConfig: nextSched,
      updatedAt: Date.now(),
    });
  };

  const handleUpdateScheduleSettings = async (patch: {
    protagonistHouse?: string;
    protagonistYear?: number;
    includeSunday?: boolean;
  }) => {
    const nextSched = {
      ...scheduleConfig,
      ...patch,
      updatedAt: Date.now(),
    };
    await onUpdateBook({
      ...ensuredBook,
      scheduleConfig: nextSched,
      updatedAt: Date.now(),
    });
  };

  const weekdaysToShow = getWeekdaysToDisplay(scheduleConfig.includeSunday);
  const filteredLedger =
    ledgerStatusFilter === 'all'
      ? eventLedger
      : eventLedger.filter((ev) => ev.status === ledgerStatusFilter);

  const toggleHouseSelection = (h: string) => {
    setLessonHouses((prev) =>
      prev.includes(h) ? prev.filter((item) => item !== h) : [...prev, h]
    );
  };

  const toggleYearSelection = (y: number) => {
    setLessonYears((prev) =>
      prev.includes(y) ? prev.filter((item) => item !== y) : [...prev, y].sort((a, b) => a - b)
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="rounded-xl bg-[#0f172a] border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-bold text-slate-100 truncate">
                Timeline &amp; Schedule Engine
              </h1>
              <span className="text-xs font-medium text-amber-300 truncate max-w-[220px]">
                · {ensuredBook.title}
              </span>
              {timeState.timelineStatus === 'uncertain' && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-semibold inline-flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  Uncertain Time
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 tabular-nums">
              {formatDisplayDateFromIso(timeState.currentDate) || 'Date Unset'} ·{' '}
              {timeState.currentWeekday || 'Weekday Unset'} · {timeState.currentTime || '--:--'} (
              {timeState.timeOfDay || 'unset'}) · {inferredHouse || 'House Unset'}
              {inferredYear ? ` · Year ${inferredYear}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onNavigateToPlay}
            className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
            <span>Back to Story</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 overflow-x-auto">
        {(
          [
            { id: 'clock', label: 'Clock & Resolver', icon: Clock },
            {
              id: 'timetable',
              label: `Weekly Timetable (${scheduleConfig.lessons.length})`,
              icon: Calendar,
            },
            {
              id: 'planned',
              label: `Planned Events (${upcomingPlannedCount})`,
              icon: CalendarCheck2,
            },
            {
              id: 'ledger',
              label: `Event Ledger (${eventLedger.length})`,
              icon: ListChecks,
            },
            {
              id: 'history',
              label: `Timeline Changes (${timeState.timelineHistory.length})`,
              icon: History,
            },
            { id: 'settings', label: 'Schedule Settings', icon: Settings },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                active
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Clock & Live Schedule Resolver */}
      {activeTab === 'clock' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Authoritative Fictional Clock */}
          <div className="lg:col-span-6 rounded-xl bg-[#0f172a] border border-slate-800 p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                <span>Authoritative Fictional Clock</span>
              </h2>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                  timeState.timelineStatus === 'confirmed'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : timeState.timelineStatus === 'uncertain'
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                    : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300'
                }`}
              >
                {timeState.timelineStatus}
              </span>
            </div>

            <div className="rounded-lg bg-slate-950 border border-slate-800 p-3.5 space-y-1.5">
              <div className="text-xl font-bold text-slate-100 tabular-nums">
                {formatDisplayDateFromIso(timeState.currentDate) || 'No Calendar Date Set'}
              </div>
              <div className="text-xs text-amber-300 font-medium tabular-nums">
                {timeState.currentWeekday || 'Weekday unset'} · {timeState.currentTime || '--:--'} (
                {timeState.timeOfDay || 'unset'})
                {ensuredBook.storyTimeline?.currentYearLabel
                  ? ` · ${ensuredBook.storyTimeline.currentYearLabel}`
                  : ''}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums pt-1 flex flex-wrap gap-x-4 gap-y-1">
                <span>Last Updated By: {timeState.lastUpdatedBy}</span>
                {timeState.lastConfirmedUpdate?.currentDate && (
                  <span>
                    Last Confirmed Anchor: {timeState.lastConfirmedUpdate.currentDate}{' '}
                    {timeState.lastConfirmedUpdate.currentTime || ''}
                  </span>
                )}
              </div>
              {timeState.timelineStatus === 'uncertain' && (
                <div className="mt-2 pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-amber-300">
                    Previous transition had vague timing. Confirm or adjust exact clock below.
                  </span>
                  <button
                    type="button"
                    onClick={handleConfirmUncertainClock}
                    className="h-7 px-2.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    Confirm Current
                  </button>
                </div>
              )}
            </div>

            {/* Quick Time Step Buttons */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-slate-400 block">
                Quick Clock Advance
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => handleQuickAdvanceMinutes(15)}
                  className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 tabular-nums cursor-pointer"
                >
                  +15m
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickAdvanceMinutes(30)}
                  className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 tabular-nums cursor-pointer"
                >
                  +30m
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickAdvanceMinutes(60)}
                  className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 tabular-nums cursor-pointer"
                >
                  +1h
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickAdvanceMinutes(180)}
                  className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 tabular-nums cursor-pointer"
                >
                  +3h
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickAdvanceDays(1)}
                  className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-cyan-300 tabular-nums cursor-pointer"
                >
                  +1 Day
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickAdvanceDays(7)}
                  className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-cyan-300 tabular-nums cursor-pointer"
                >
                  +1 Week
                </button>
              </div>
            </div>

            {/* Explicit Clock Edit Form */}
            <form onSubmit={handleApplyManualClock} className="space-y-3 pt-2 border-t border-slate-800">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Date (YYYY-MM-DD)</span>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Time (24h)</span>
                  <input
                    type="time"
                    value={editTime}
                    onChange={(e) => setEditTime(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Period</span>
                  <select
                    value={editPeriod}
                    onChange={(e) => setEditPeriod(e.target.value as InBookTimeOfDay)}
                    className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value="morning">morning</option>
                    <option value="afternoon">afternoon</option>
                    <option value="evening">evening</option>
                    <option value="night">night</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Story Year Label</span>
                  <input
                    type="text"
                    value={editYearLabel}
                    onChange={(e) => setEditYearLabel(e.target.value)}
                    placeholder="e.g. Fifth Year"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Location Anchor</span>
                  <input
                    type="text"
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    placeholder="Optional current room"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="submit"
                  className="h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Set Authoritative Clock</span>
                </button>
                {clockFeedback && (
                  <span className="text-[11px] text-emerald-300">{clockFeedback}</span>
                )}
              </div>
            </form>
          </div>

          {/* Live Schedule Resolver */}
          <div className="lg:col-span-6 rounded-xl bg-[#0f172a] border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                <span>Schedule Resolver (House &amp; Year Filtered)</span>
              </h2>
              <span className="text-[11px] text-slate-400">
                {scheduleResolution.protagonistHouse || 'All Houses'}
                {scheduleResolution.protagonistYear ? ` · Year ${scheduleResolution.protagonistYear}` : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                  Current Lesson Now
                </span>
                {scheduleResolution.currentLesson ? (
                  <>
                    <div className="text-sm font-semibold text-emerald-300">
                      {scheduleResolution.currentLesson.subject}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {scheduleResolution.currentLesson.startTime}–
                      {scheduleResolution.currentLesson.endTime}
                      {scheduleResolution.currentLesson.classroom
                        ? ` · ${scheduleResolution.currentLesson.classroom}`
                        : ''}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-400">Free period / outside class hours</div>
                )}
              </div>

              <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                  Next Scheduled Lesson
                </span>
                {scheduleResolution.nextLessonToday ? (
                  <>
                    <div className="text-sm font-semibold text-cyan-300">
                      {scheduleResolution.nextLessonToday.subject}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      Today {scheduleResolution.nextLessonToday.startTime}
                      {typeof scheduleResolution.minutesUntilNextLesson === 'number'
                        ? ` (in ${formatMinutesAsDuration(scheduleResolution.minutesUntilNextLesson)})`
                        : ''}
                    </div>
                  </>
                ) : scheduleResolution.nextChronologicalLesson ? (
                  <>
                    <div className="text-sm font-semibold text-cyan-300">
                      {scheduleResolution.nextChronologicalLesson.subject}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {scheduleResolution.nextChronologicalLesson.weekday} ·{' '}
                      {scheduleResolution.nextChronologicalLesson.dateIso} ·{' '}
                      {scheduleResolution.nextChronologicalLesson.startTime}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-400">No upcoming lessons in timetable</div>
                )}
              </div>
            </div>

            {/* Today's Remaining / Attended / Cancelled */}
            <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 space-y-2">
              <div className="text-[11px] font-semibold text-slate-300">
                Today ({scheduleResolution.currentWeekday || timeState.currentWeekday || 'Unset'})
              </div>
              {scheduleResolution.todaysLessons.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No protagonist classes scheduled for{' '}
                  {scheduleResolution.currentWeekday || timeState.currentWeekday || 'today'}.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {scheduleResolution.todaysLessons.map((item) => {
                    const isInProgress = Boolean(
                      scheduleResolution.currentLesson &&
                        scheduleResolution.currentLesson.lessonId === item.lessonId &&
                        scheduleResolution.currentLesson.startTime === item.startTime
                    );
                    return (
                      <div
                        key={`${item.lessonId}_${item.startTime}`}
                        className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-amber-300 tabular-nums mr-2">
                            {item.startTime}–{item.endTime}
                          </span>
                          <span className="font-medium text-slate-100">{item.subject}</span>
                          {item.classroom && (
                            <span className="text-slate-400 ml-1.5">· {item.classroom}</span>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                            item.isCancelled
                              ? 'bg-rose-500/15 text-rose-300'
                              : item.alreadyAttendedToday
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : isInProgress
                              ? 'bg-cyan-500/15 text-cyan-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {item.isCancelled
                            ? 'cancelled'
                            : item.alreadyAttendedToday
                            ? 'attended'
                            : isInProgress
                            ? 'in progress'
                            : 'upcoming'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {scheduleResolution.otherHouseLessonsToday.length > 0 && (
                <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-400">
                  Isolated other-house classes today (excluded from protagonist schedule):{' '}
                  {scheduleResolution.otherHouseLessonsToday
                    .map((r) => `${r.subject} (${r.houses.join('/')})`)
                    .join(', ')}
                </div>
              )}
            </div>

            {/* Next Planned Event Summary */}
            <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Next Planned Event
                </div>
                {nextUpcomingPlannedEvent ? (
                  <div className="text-slate-100 font-medium truncate">
                    {nextUpcomingPlannedEvent.event.title}{' '}
                    <span className="text-amber-300 font-mono text-[11px] tabular-nums">
                      · {nextUpcomingPlannedEvent.info.relativeLabel}
                      {nextUpcomingPlannedEvent.event.startTime
                        ? ` (${nextUpcomingPlannedEvent.event.startTime})`
                        : ''}
                    </span>
                    {nextUpcomingPlannedEvent.event.location && (
                      <span className="text-slate-400 text-[11px]">
                        {' '}
                        · {nextUpcomingPlannedEvent.event.location}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="text-slate-400 text-[11px]">No upcoming planned events</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('planned')}
                className="h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-amber-300 font-medium cursor-pointer shrink-0"
              >
                Open Planner ({upcomingPlannedCount})
              </button>
            </div>

            {/* Event Ledger Quick Summary */}
            <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
              <span>Event Ledger: {ledgerStats.totalEntries} records</span>
              <span>
                Attended: <strong className="text-emerald-300">{ledgerStats.attendedCount}</strong> · Missed:{' '}
                <strong className="text-amber-300">{ledgerStats.missedCount}</strong> · Cancelled:{' '}
                <strong className="text-rose-300">{ledgerStats.cancelledCount}</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2B: Planned Events */}
      {activeTab === 'planned' && (
        <PlannedEventsPanel
          book={ensuredBook}
          story={activeStory}
          timeState={timeState}
          suggestedLocations={suggestedLocations}
          onUpdateBook={onUpdateBook}
          onUpdateBookAndStory={onUpdateBookAndStory}
          onOpenEventLedger={() => setActiveTab('ledger')}
          onLocateOnMap={onLocateOnMap}
        />
      )}

      {/* TAB 2: Weekly Timetable */}
      {activeTab === 'timetable' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">
              Empty by default until you define your book&apos;s timetable. Lessons filter
              automatically by protagonist house &amp; year.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsExceptionFormOpen((prev) => !prev)}
                className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Add Exception</span>
              </button>
              <button
                type="button"
                onClick={() => openNewLessonForm(timeState.currentWeekday || 'Monday')}
                className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Class</span>
              </button>
            </div>
          </div>

          {/* Add / Edit Lesson Form */}
          {isLessonFormOpen && (
            <form
              onSubmit={handleSaveLesson}
              className="rounded-xl bg-[#0f172a] border border-amber-500/40 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                  {editingLessonId ? 'Edit Timetable Lesson' : 'New Timetable Lesson'}
                </h3>
                <button
                  type="button"
                  onClick={() => setIsLessonFormOpen(false)}
                  className="p-1 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Subject *</span>
                  <input
                    type="text"
                    required
                    value={lessonSubject}
                    onChange={(e) => setLessonSubject(e.target.value)}
                    placeholder="e.g. Charms, Potions..."
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Weekday</span>
                  <select
                    value={lessonWeekday}
                    onChange={(e) => setLessonWeekday(e.target.value as BookWeekday)}
                    className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    {(
                      [
                        'Monday',
                        'Tuesday',
                        'Wednesday',
                        'Thursday',
                        'Friday',
                        'Saturday',
                        'Sunday',
                      ] as BookWeekday[]
                    ).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Start Time</span>
                  <input
                    type="time"
                    value={lessonStartTime}
                    onChange={(e) => setLessonStartTime(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums focus:outline-none focus:border-amber-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">End Time</span>
                  <input
                    type="time"
                    value={lessonEndTime}
                    onChange={(e) => setLessonEndTime(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums focus:outline-none focus:border-amber-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Classroom</span>
                  <input
                    type="text"
                    value={lessonClassroom}
                    onChange={(e) => setLessonClassroom(e.target.value)}
                    placeholder="e.g. Classroom 2E, Dungeon 5"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Location / Wing</span>
                  <input
                    type="text"
                    value={lessonLocation}
                    onChange={(e) => setLessonLocation(e.target.value)}
                    placeholder="e.g. Charms Corridor, Greenhouses"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Teacher / Professor</span>
                  <input
                    type="text"
                    value={lessonTeacher}
                    onChange={(e) => setLessonTeacher(e.target.value)}
                    placeholder="e.g. Professor Flitwick"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Recurrence</span>
                  <select
                    value={lessonRecurrence}
                    onChange={(e) => setLessonRecurrence(e.target.value as TimetableRecurrence)}
                    className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Biweekly</option>
                    <option value="one_off">One-off</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">
                    Groups / Houses (comma-separated, empty = All)
                  </span>
                  <input
                    type="text"
                    value={lessonHouses.join(', ')}
                    onChange={(e) =>
                      setLessonHouses(
                        e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                      )
                    }
                    placeholder="e.g. North Wing, Cohort A"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                  {(() => {
                    const existingGroups = Array.from(
                      new Set([
                        ...(scheduleConfig.protagonistHouse ? [scheduleConfig.protagonistHouse] : []),
                        ...(inferredHouse ? [inferredHouse] : []),
                        ...scheduleConfig.lessons.flatMap((l) => l.houses || []),
                      ])
                    );
                    if (existingGroups.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {existingGroups.map((h) => {
                          const selected = lessonHouses.includes(h);
                          return (
                            <button
                              key={h}
                              type="button"
                              onClick={() => toggleHouseSelection(h)}
                              className={`h-6 px-2 rounded-md text-[11px] border cursor-pointer ${
                                selected
                                  ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-semibold'
                                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {h}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">
                    Year Groups (empty = All Years)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {YEAR_CHOICES.map((y) => {
                      const selected = lessonYears.includes(y);
                      return (
                        <button
                          key={y}
                          type="button"
                          onClick={() => toggleYearSelection(y)}
                          className={`h-7 px-2.5 rounded-lg text-xs border tabular-nums cursor-pointer ${
                            selected
                              ? 'bg-cyan-500/20 border-cyan-500 text-cyan-200 font-semibold'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Y{y}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lessonActive}
                    onChange={(e) => setLessonActive(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-950 text-amber-500"
                  />
                  <span>Lesson Active</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsLessonFormOpen(false)}
                    className="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="h-8 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer"
                  >
                    {editingLessonId ? 'Save Changes' : 'Add to Timetable'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Add Exception Form */}
          {isExceptionFormOpen && (
            <form
              onSubmit={handleSaveException}
              className="rounded-xl bg-[#0f172a] border border-cyan-500/40 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-cyan-300 uppercase tracking-wider">
                  Schedule Exception / Holiday / Reschedule
                </h3>
                <button
                  type="button"
                  onClick={() => setIsExceptionFormOpen(false)}
                  className="p-1 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Date (YYYY-MM-DD)</span>
                  <input
                    type="date"
                    required
                    value={excDate}
                    onChange={(e) => setExcDate(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Exception Type</span>
                  <select
                    value={excType}
                    onChange={(e) => setExcType(e.target.value as ScheduleExceptionType)}
                    className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value="cancelled">Cancelled</option>
                    <option value="rescheduled">Rescheduled</option>
                    <option value="special_event">Special Event</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Target Lesson (Optional)</span>
                  <select
                    value={excLessonId}
                    onChange={(e) => setExcLessonId(e.target.value)}
                    className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value="">Match by subject / whole day</option>
                    {scheduleConfig.lessons.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.weekday} {l.startTime} · {l.subject}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Subject Override</span>
                  <input
                    type="text"
                    value={excSubject}
                    onChange={(e) => setExcSubject(e.target.value)}
                    placeholder="e.g. Potions"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </label>
                {excType === 'rescheduled' && (
                  <>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">New Start Time</span>
                      <input
                        type="time"
                        value={excReplStart}
                        onChange={(e) => setExcReplStart(e.target.value)}
                        className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">New End Time</span>
                      <input
                        type="time"
                        value={excReplEnd}
                        onChange={(e) => setExcReplEnd(e.target.value)}
                        className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">New Location</span>
                      <input
                        type="text"
                        value={excReplLoc}
                        onChange={(e) => setExcReplLoc(e.target.value)}
                        placeholder="Optional room"
                        className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                      />
                    </label>
                  </>
                )}
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[11px] text-slate-400 block">Reason</span>
                  <input
                    type="text"
                    value={excReason}
                    onChange={(e) => setExcReason(e.target.value)}
                    placeholder="e.g. Halloween Feast, Professor unavailable"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  className="h-8 px-3.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Save Exception
                </button>
              </div>
            </form>
          )}

          {/* Weekly Timetable Grid (Monday-Saturday + optional Sunday) */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {weekdaysToShow.map((weekday) => {
              const lessonsForDay = scheduleConfig.lessons
                .filter((l) => l.weekday === weekday)
                .sort((a, b) => a.startTime.localeCompare(b.startTime));
              const isToday = weekday === timeState.currentWeekday;
              return (
                <div
                  key={weekday}
                  className={`rounded-xl bg-[#0f172a] border p-3.5 space-y-2.5 ${
                    isToday ? 'border-amber-500/45' : 'border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                        {weekday}
                      </h3>
                      {isToday && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                          Today
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openNewLessonForm(weekday)}
                      className="h-7 px-2 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                  </div>

                  {lessonsForDay.length === 0 ? (
                    <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-lg">
                      No classes scheduled
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {lessonsForDay.map((lesson) => {
                        const isDeleting = confirmDeleteLessonId === lesson.id;
                        return (
                          <div
                            key={lesson.id}
                            className={`rounded-lg bg-slate-950 border p-2.5 space-y-1.5 ${
                              lesson.isActive ? 'border-slate-800' : 'border-slate-800/50 opacity-55'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-100 truncate">
                                  {lesson.subject}
                                </div>
                                <div className="text-[11px] font-mono text-amber-300 tabular-nums">
                                  {lesson.startTime}–{lesson.endTime}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleToggleLessonActive(lesson)}
                                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] text-slate-300 cursor-pointer"
                                  title={lesson.isActive ? 'Disable lesson' : 'Enable lesson'}
                                >
                                  {lesson.isActive ? 'On' : 'Off'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditLessonForm(lesson)}
                                  className="p-1 rounded text-slate-400 hover:text-amber-300 cursor-pointer"
                                  title="Edit class"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDeleteLessonId(isDeleting ? null : lesson.id)
                                  }
                                  className="p-1 rounded text-slate-400 hover:text-rose-300 cursor-pointer"
                                  title="Delete class"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-2 gap-y-0.5">
                              {lesson.classroom && <span>{lesson.classroom}</span>}
                              {lesson.teacher && <span>· {lesson.teacher}</span>}
                              <span>
                                ·{' '}
                                {lesson.houses.length > 0 ? lesson.houses.join(' + ') : 'All Houses'}
                              </span>
                              <span>
                                ·{' '}
                                {lesson.yearGroups.length > 0
                                  ? `Y${lesson.yearGroups.join(', Y')}`
                                  : 'All Years'}
                              </span>
                            </div>

                            {isDeleting && (
                              <div className="pt-1.5 border-t border-slate-800 flex items-center justify-between gap-2">
                                <span className="text-[11px] text-rose-300">Remove lesson?</span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteLesson(lesson.id)}
                                    className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteLessonId(null)}
                                    className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Configured Exceptions */}
          {scheduleConfig.exceptions.length > 0 && (
            <div className="rounded-xl bg-[#0f172a] border border-slate-800 p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Schedule Exceptions ({scheduleConfig.exceptions.length})
              </h3>
              <div className="space-y-1.5">
                {scheduleConfig.exceptions.map((ex: ScheduleExceptionRecord) => (
                  <div
                    key={ex.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-amber-300 mr-2 tabular-nums">{ex.date}</span>
                      <span className="uppercase text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 mr-2">
                        {ex.type}
                      </span>
                      {ex.subject && <span className="font-semibold text-slate-100 mr-2">{ex.subject}</span>}
                      {ex.reason && <span className="text-slate-400">{ex.reason}</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteException(ex.id)}
                      className="p-1 rounded text-slate-400 hover:text-rose-300 cursor-pointer"
                      title="Delete exception"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Event Ledger */}
      {activeTab === 'ledger' && (
        <div className="rounded-xl bg-[#0f172a] border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Factual Event Ledger ({filteredLedger.length})
            </h2>
            <select
              value={ledgerStatusFilter}
              onChange={(e) => setLedgerStatusFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
            >
              <option value="all">All Statuses</option>
              <option value="attended">Attended</option>
              <option value="missed">Missed</option>
              <option value="cancelled">Cancelled</option>
              <option value="rescheduled">Rescheduled</option>
              <option value="in_progress">In Progress</option>
              <option value="scheduled">Scheduled</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>

          {filteredLedger.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No Event Ledger entries match the current filter.
            </p>
          ) : (
            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {[...filteredLedger].reverse().map((ev) => {
                const evWd = ev.occurrenceDate ? deriveWeekdayFromDate(ev.occurrenceDate) : undefined;
                return (
                  <div
                    key={ev.id}
                    className="rounded-lg bg-slate-950 border border-slate-800 p-3 space-y-1 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[10px] uppercase">
                          {ev.status}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">
                          {ev.eventType}
                        </span>
                        <span className="font-semibold text-slate-100">{ev.subjectOrActivity}</span>
                      </div>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {ev.occurrenceDate || 'Date unknown'}
                        {evWd ? ` (${evWd})` : ''}
                        {ev.startTime ? ` · ${ev.startTime}` : ''}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-3">
                      {ev.location && <span>Location: {ev.location}</span>}
                      {ev.participants.length > 0 && (
                        <span>Participants: {ev.participants.join(', ')}</span>
                      )}
                      {ev.sourceTurnIds.length > 0 && (
                        <span className="font-mono">Turns: {ev.sourceTurnIds.join(', ')}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Timeline Transition History */}
      {activeTab === 'history' && (
        <div className="rounded-xl bg-[#0f172a] border border-slate-800 p-4 space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Timeline Transition Audit Log ({timeState.timelineHistory.length})
          </h2>
          {timeState.timelineHistory.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No timeline transitions recorded yet.
            </p>
          ) : (
            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {[...timeState.timelineHistory].reverse().map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-lg bg-slate-950 border border-slate-800 p-3 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] uppercase ${
                          rec.status === 'accepted'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : rec.status === 'uncertain'
                            ? 'bg-amber-500/15 text-amber-300'
                            : rec.status === 'no_op'
                            ? 'bg-slate-800 text-slate-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {rec.status}
                      </span>
                      <span className="font-mono text-[10px] text-cyan-300">{rec.source}</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {rec.previousDate || '—'} {rec.previousTime || '—'} → {rec.newDate || '—'}{' '}
                        {rec.newTime || '—'}
                      </span>
                    </div>
                    {rec.sourceTurnId && (
                      <span className="text-[11px] font-mono text-slate-500">{rec.sourceTurnId}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {rec.reason}
                    {rec.note ? ` — ${rec.note}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: Schedule Settings */}
      {activeTab === 'settings' && (
        <div className="rounded-xl bg-[#0f172a] border border-slate-800 p-4 space-y-4 max-w-2xl">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Book Schedule &amp; Protagonist Resolver Settings
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 block">
                Protagonist Group / House Filter (leave blank for Auto-detect: {inferredHouse || 'None'})
              </span>
              <input
                type="text"
                list="schedule-group-choices"
                value={scheduleConfig.protagonistHouse || ''}
                onChange={(e) =>
                  handleUpdateScheduleSettings({
                    protagonistHouse: e.target.value.trim() || undefined,
                  })
                }
                placeholder={`Auto-detect (${inferredHouse || 'None'})`}
                className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
              <datalist id="schedule-group-choices">
                {Array.from(
                  new Set([
                    ...(inferredHouse ? [inferredHouse] : []),
                    ...scheduleConfig.lessons.flatMap((l) => l.houses || []),
                  ])
                ).map((h) => (
                  <option key={h} value={h} />
                ))}
              </datalist>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 block">Protagonist Year Group</span>
              <select
                value={scheduleConfig.protagonistYear ?? ''}
                onChange={(e) =>
                  handleUpdateScheduleSettings({
                    protagonistYear: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="">
                  Auto-detect ({inferredYear ? `Year ${inferredYear}` : 'None'})
                </option>
                {YEAR_CHOICES.map((y) => (
                  <option key={y} value={y}>
                    Year {y}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(scheduleConfig.includeSunday)}
              onChange={(e) =>
                handleUpdateScheduleSettings({ includeSunday: e.target.checked })
              }
              className="rounded border-slate-700 bg-slate-950 text-amber-500"
            />
            <span>Include Sunday column in Weekly Timetable (optional)</span>
          </label>
        </div>
      )}
    </div>
  );
};
