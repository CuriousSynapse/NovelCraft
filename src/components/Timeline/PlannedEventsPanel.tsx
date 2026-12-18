import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookMarked,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  Check,
  Clock,
  Edit3,
  Flag,
  Map as MapIcon,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  BookRecord,
  BookTimeEngineState,
  ImportedStoryRecord,
  MapLocationRecord,
  PlannedEventImportance,
  PlannedEventRecord,
  PlannedEventReminder,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { listMapLocationsForBook } from '../../services/worldMapService';
import { resolvePlannedEventMapLocation } from '../../services/worldMapGameplayService';
import {
  classifyPlannedEventRelation,
  deletePlannedEventOnBook,
  filterPlannedEvents,
  getFictionalQuickDateIso,
  getPlannedEventsForBook,
  normalizeParticipantsList,
  PlannedEventsViewFilter,
  recordCompletedPlannedEventInLedger,
  setPlannedEventStatusOnBook,
  upsertPlannedEventOnBook,
} from '../../services/plannedEventsService';
import {
  deriveWeekdayFromDate,
  formatDisplayDateFromIso,
} from '../../services/timeEngineService';

interface PlannedEventsPanelProps {
  book: BookRecord;
  story: ImportedStoryRecord | null;
  timeState: BookTimeEngineState;
  suggestedLocations?: string[];
  onUpdateBook: (updatedBook: BookRecord) => Promise<void> | void;
  onUpdateBookAndStory?: (
    updatedBook: BookRecord,
    updatedStory: ImportedStoryRecord
  ) => Promise<void> | void;
  onOpenEventLedger?: () => void;
  onLocateOnMap?: (locationId: string) => void;
}

const IMPORTANCE_OPTIONS: Array<{
  value: PlannedEventImportance;
  label: string;
  badgeClass: string;
}> = [
  {
    value: 'low',
    label: 'Low',
    badgeClass: 'bg-slate-800 border-slate-700 text-slate-300',
  },
  {
    value: 'normal',
    label: 'Normal',
    badgeClass: 'bg-slate-800/80 border-slate-700 text-slate-300',
  },
  {
    value: 'high',
    label: 'High',
    badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  },
  {
    value: 'critical',
    label: 'Critical',
    badgeClass: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
  },
];

const REMINDER_OPTIONS: Array<{ value: PlannedEventReminder; label: string }> = [
  { value: 'none', label: 'No reminder highlight' },
  { value: 'same_day', label: 'Same day' },
  { value: 'day_before', label: 'Day before' },
  { value: 'one_hour_before', label: '1 hour before' },
];

export const PlannedEventsPanel: React.FC<PlannedEventsPanelProps> = ({
  book,
  story,
  timeState,
  suggestedLocations = [],
  onUpdateBook,
  onUpdateBookAndStory,
  onOpenEventLedger,
  onLocateOnMap,
}) => {
  const [viewFilter, setViewFilter] = useState<PlannedEventsViewFilter>('upcoming');
  const [searchQuery, setSearchQuery] = useState('');
  const [importanceFilter, setImportanceFilter] = useState<PlannedEventImportance | 'all'>('all');
  const [bookMapLocations, setBookMapLocations] = useState<MapLocationRecord[]>([]);

  // Form state (create / edit)
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(timeState.currentDate || '1995-09-01');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [location, setLocation] = useState('');
  const [mapLocationId, setMapLocationId] = useState('');
  const [participantsText, setParticipantsText] = useState('');
  const [description, setDescription] = useState('');
  const [importance, setImportance] = useState<PlannedEventImportance>('normal');
  const [reminderPreference, setReminderPreference] =
    useState<PlannedEventReminder>('same_day');
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const allEvents = useMemo(() => getPlannedEventsForBook(book), [book]);

  // Load book-scoped map locations so Planned Events can bind to stable MapLocationRecord IDs
  React.useEffect(() => {
    let cancelled = false;
    listMapLocationsForBook(book.id, assetRepository)
      .then((locs) => {
        if (!cancelled) {
          setBookMapLocations(
            [...locs].sort((a, b) => a.name.localeCompare(b.name))
          );
        }
      })
      .catch(() => {
        if (!cancelled) setBookMapLocations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [book.id]);

  // Reset form when switching books
  React.useEffect(() => {
    setIsFormOpen(false);
    setEditingId(null);
    setConfirmDeleteId(null);
    setFormError(null);
  }, [book.id]);

  const showTransientFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  const viewCounts = useMemo(() => {
    const views: PlannedEventsViewFilter[] = [
      'upcoming',
      'today',
      'this_week',
      'past',
      'completed_cancelled',
      'all',
    ];
    const counts: Record<PlannedEventsViewFilter, number> = {
      upcoming: 0,
      today: 0,
      this_week: 0,
      past: 0,
      completed_cancelled: 0,
      all: allEvents.length,
    };
    for (const v of views) {
      if (v === 'all') continue;
      counts[v] = filterPlannedEvents(allEvents, timeState, { view: v }).length;
    }
    return counts;
  }, [allEvents, timeState]);

  const visibleItems = useMemo(
    () =>
      filterPlannedEvents(allEvents, timeState, {
        view: viewFilter,
        searchQuery,
        importanceFilter,
      }),
    [allEvents, timeState, viewFilter, searchQuery, importanceFilter]
  );

  const uniqueLocationSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const loc of suggestedLocations) {
      const clean = loc.trim();
      if (clean) set.add(clean);
    }
    for (const ev of allEvents) {
      if (ev.location?.trim()) set.add(ev.location.trim());
    }
    if (timeState.currentLocation?.trim()) set.add(timeState.currentLocation.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [suggestedLocations, allEvents, timeState.currentLocation]);

  const openCreateForm = () => {
    setEditingId(null);
    setTitle('');
    setDate(timeState.currentDate || '1995-09-01');
    setStartTime('');
    setEndTime('');
    setLocation('');
    setMapLocationId('');
    setParticipantsText('');
    setDescription('');
    setImportance('normal');
    setReminderPreference('same_day');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (event: PlannedEventRecord) => {
    setEditingId(event.id);
    setTitle(event.title);
    setDate(event.date);
    setStartTime(event.startTime || '');
    setEndTime(event.endTime || '');
    setLocation(event.location || '');
    setMapLocationId(event.mapLocationId || '');
    setParticipantsText((event.participants || []).join(', '));
    setDescription(event.description || '');
    setImportance(event.importance || 'normal');
    setReminderPreference(event.reminderPreference || 'same_day');
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim()) {
      setFormError('Please enter an event title.');
      return;
    }
    if (!date.trim()) {
      setFormError('Please choose a fictional calendar date.');
      return;
    }

    const linkedMapLoc = mapLocationId
      ? bookMapLocations.find((l) => l.id === mapLocationId) || null
      : null;

    try {
      const { nextBook, event } = upsertPlannedEventOnBook(book, {
        id: editingId || undefined,
        bookId: book.id,
        title: title.trim(),
        date: date.trim(),
        startTime: startTime.trim() || undefined,
        endTime: endTime.trim() || undefined,
        location: location.trim() || linkedMapLoc?.name || undefined,
        mapLocationId: linkedMapLoc?.id || undefined,
        participants: normalizeParticipantsList(participantsText),
        description: description.trim() || undefined,
        importance,
        reminderPreference,
      });
      await onUpdateBook(nextBook);
      setIsFormOpen(false);
      setEditingId(null);
      showTransientFeedback(
        editingId
          ? `Updated "${event.title}" (fictional clock unchanged).`
          : `Added "${event.title}" to Planned Events (fictional clock unchanged).`
      );
    } catch (err: any) {
      setFormError(err?.message || 'Unable to save planned event.');
    }
  };

  const handleDeleteEvent = async (eventId: string, eventTitle: string) => {
    const nextBook = deletePlannedEventOnBook(book, eventId);
    await onUpdateBook(nextBook);
    setConfirmDeleteId(null);
    showTransientFeedback(`Deleted "${eventTitle}".`);
  };

  const handleSetStatus = async (
    event: PlannedEventRecord,
    nextStatus: 'planned' | 'completed' | 'cancelled'
  ) => {
    const { nextBook } = setPlannedEventStatusOnBook(book, event.id, nextStatus);
    await onUpdateBook(nextBook);
    if (nextStatus === 'completed') {
      showTransientFeedback(`Marked "${event.title}" completed. You can now record it in the Event Ledger.`);
    } else if (nextStatus === 'cancelled') {
      showTransientFeedback(`Marked "${event.title}" cancelled.`);
    } else {
      showTransientFeedback(`Restored "${event.title}" to Planned.`);
    }
  };

  const handleRecordInLedger = async (event: PlannedEventRecord) => {
    if (!story) {
      showTransientFeedback('No active story found to attach an Event Ledger entry.');
      return;
    }
    try {
      const result = recordCompletedPlannedEventInLedger({
        book,
        story,
        eventId: event.id,
      });
      if (result.alreadyRecorded) {
        showTransientFeedback(`"${event.title}" is already recorded in the Event Ledger.`);
        return;
      }
      if (onUpdateBookAndStory) {
        await onUpdateBookAndStory(result.nextBook, result.nextStory);
      } else {
        await onUpdateBook(result.nextBook);
      }
      showTransientFeedback(
        `Recorded "${event.title}" in the Event Ledger under ${event.date}${
          event.startTime ? ` ${event.startTime}` : ''
        }.`
      );
    } catch (err: any) {
      showTransientFeedback(err?.message || 'Could not record event in Event Ledger.');
    }
  };

  const formDatePreview = useMemo(() => {
    if (!date) return null;
    const weekday = deriveWeekdayFromDate(date);
    const display = formatDisplayDateFromIso(date) || date;
    const rel = classifyPlannedEventRelation(
      {
        id: 'preview',
        bookId: book.id,
        title: title || 'Event',
        date,
        startTime: startTime || undefined,
        endTime: endTime || undefined,
        status: 'planned',
        createdAt: 0,
        updatedAt: 0,
      },
      timeState
    );
    return `${weekday ? `${weekday}, ` : ''}${display} · ${rel.relativeLabel}`;
  }, [date, startTime, endTime, book.id, title, timeState]);

  return (
    <div className="space-y-4">
      {/* Header & Add Event CTA */}
      <div className="rounded-xl bg-[#0f172a] border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <CalendarCheck2 className="w-4 h-4 text-amber-400" />
              <span>Planned Events</span>
            </h2>
            <span className="text-[11px] text-slate-400 tabular-nums">
              Anchored to fictional clock:{' '}
              <strong className="text-slate-200">
                {formatDisplayDateFromIso(timeState.currentDate) || timeState.currentDate}
              </strong>
              {timeState.currentWeekday ? ` (${timeState.currentWeekday})` : ''} ·{' '}
              {timeState.currentTime || '--:--'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Manually track upcoming appointments, performances, meetings, and deadlines for this
            book. Shared with both Gemini and DeepSeek so characters stay aware without the AI ever
            editing your plans.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          data-testid="add-planned-event-btn"
          className="h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Event</span>
        </button>
      </div>

      {/* Transient Feedback */}
      {feedback && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-400 hover:text-emerald-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Create / Edit Event Form */}
      {isFormOpen && (
        <form
          onSubmit={handleSaveEvent}
          data-testid="planned-event-form"
          className="rounded-xl bg-[#0f172a] border border-amber-500/40 p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                {editingId ? 'Edit Planned Event' : 'Add Planned Event'}
              </h3>
              <p className="text-[11px] text-slate-400">
                Only Title and Date are required. Creating or editing an event never moves the
                fictional clock.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsFormOpen(false);
                setEditingId(null);
              }}
              className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Title */}
            <label className="md:col-span-6 space-y-1 text-xs">
              <span className="text-slate-300 font-medium">
                Event Title <span className="text-amber-400">*</span>
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Evening Recital, Meeting at Harbor Square"
                required
                className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs"
              />
            </label>

            {/* Fictional Date */}
            <label className="md:col-span-3 space-y-1 text-xs">
              <span className="text-slate-300 font-medium">
                Date (Fictional Calendar) <span className="text-amber-400">*</span>
              </span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs tabular-nums"
              />
            </label>

            {/* Start / End Time */}
            <label className="md:col-span-3 space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Start / End Time (optional)</span>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  aria-label="Start time"
                  className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs tabular-nums"
                />
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  aria-label="End time"
                  className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs tabular-nums"
                />
              </div>
            </label>
          </div>

          {/* Fictional Quick-Date Helper Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Quick set from fictional clock:</span>
              {[
                { label: 'Today', offset: 0 },
                { label: 'Tomorrow', offset: 1 },
                { label: '+2 Days', offset: 2 },
                { label: '+3 Days', offset: 3 },
                { label: '+1 Week', offset: 7 },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => setDate(getFictionalQuickDateIso(timeState, btn.offset))}
                  className="h-6 px-2 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 cursor-pointer"
                >
                  {btn.label}
                </button>
              ))}
            </div>
            {formDatePreview && (
              <span className="text-[11px] text-amber-300 tabular-nums">{formDatePreview}</span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Location (Map Location Link + Free-Text Display) */}
            <div className="md:col-span-4 space-y-1 text-xs">
              <span className="text-slate-300 font-medium block">Physical Location</span>
              {bookMapLocations.length > 0 && (
                <select
                  value={mapLocationId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setMapLocationId(nextId);
                    const found = bookMapLocations.find((l) => l.id === nextId);
                    if (found) {
                      setLocation(found.name);
                    }
                  }}
                  aria-label="Link to World Map location"
                  className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs"
                >
                  <option value="">-- Link to World Map location (optional) --</option>
                  {bookMapLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                list="planned-event-location-suggestions"
                value={location}
                onChange={(e) => {
                  setLocation(e.target.value);
                  if (mapLocationId) {
                    const linked = bookMapLocations.find((l) => l.id === mapLocationId);
                    if (linked && linked.name.toLowerCase() !== e.target.value.trim().toLowerCase()) {
                      setMapLocationId('');
                    }
                  }
                }}
                placeholder="e.g., Grand Hall, Lantern Inn"
                className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs"
              />
              <datalist id="planned-event-location-suggestions">
                {uniqueLocationSuggestions.map((loc) => (
                  <option key={loc} value={loc} />
                ))}
              </datalist>
            </div>

            {/* Participants */}
            <label className="md:col-span-4 space-y-1 text-xs">
              <span className="text-slate-300 font-medium">
                Participants (comma-separated)
              </span>
              <input
                type="text"
                value={participantsText}
                onChange={(e) => setParticipantsText(e.target.value)}
                placeholder="e.g., Elena Vance, Julian Hale"
                className="w-full h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs"
              />
            </label>

            {/* Importance */}
            <label className="md:col-span-2 space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Priority</span>
              <select
                value={importance}
                onChange={(e) => setImportance(e.target.value as PlannedEventImportance)}
                className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs"
              >
                {IMPORTANCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Reminder */}
            <label className="md:col-span-2 space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Reminder</span>
              <select
                value={reminderPreference}
                onChange={(e) => setReminderPreference(e.target.value as PlannedEventReminder)}
                className="w-full h-8 px-2 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs"
              >
                {REMINDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Description / Notes */}
          <label className="block space-y-1 text-xs">
            <span className="text-slate-300 font-medium">Description / Notes</span>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional context, preparation notes, or details characters should remember..."
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-slate-100 text-xs resize-y"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setIsFormOpen(false);
                setEditingId(null);
              }}
              className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{editingId ? 'Save Changes' : 'Create Event'}</span>
            </button>
          </div>
        </form>
      )}

      {/* View Filter Tabs + Search + Priority Filter */}
      <div className="rounded-xl bg-[#0f172a] border border-slate-800 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'upcoming', label: 'Upcoming' },
                { id: 'today', label: 'Today' },
                { id: 'this_week', label: 'This Week' },
                { id: 'past', label: 'Past' },
                { id: 'completed_cancelled', label: 'Completed / Cancelled' },
                { id: 'all', label: 'All' },
              ] as Array<{ id: PlannedEventsViewFilter; label: string }>
            ).map((tab) => {
              const active = viewFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewFilter(tab.id)}
                  className={`h-7 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                      : 'bg-slate-900/70 text-slate-400 border border-slate-800 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="text-[10px] font-mono tabular-nums opacity-80">
                    {viewCounts[tab.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, place, person..."
                className="h-7 pl-7 pr-6 rounded-lg bg-slate-950 border border-slate-700 focus:border-amber-500/60 focus:outline-none text-xs text-slate-200 w-52"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <select
              value={importanceFilter}
              onChange={(e) =>
                setImportanceFilter(e.target.value as PlannedEventImportance | 'all')
              }
              aria-label="Filter by priority"
              className="h-7 px-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-300 focus:outline-none"
            >
              <option value="all">All Priorities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </div>
        </div>

        {/* Event List */}
        {visibleItems.length === 0 ? (
          <div className="rounded-lg bg-slate-950/70 border border-slate-800/80 p-8 text-center space-y-2">
            <CalendarClock className="w-7 h-7 text-slate-600 mx-auto" />
            <p className="text-xs font-medium text-slate-300">
              {allEvents.length === 0
                ? 'No planned events yet for this book.'
                : 'No planned events match the current view or filter.'}
            </p>
            <p className="text-[11px] text-slate-500 max-w-md mx-auto">
              {allEvents.length === 0
                ? 'Schedule future meetings, performances, meals, or deadlines using Add Event. Both Gemini and DeepSeek will keep upcoming events in mind naturally.'
                : 'Try switching view tabs or clearing your search filter.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {visibleItems.map(({ event, info }) => {
              const impMeta = IMPORTANCE_OPTIONS.find(
                (o) => o.value === (event.importance || 'normal')
              );
              const isPastUnconfirmed = event.status === 'planned' && info.hasClockPassed;
              const isCancelled = event.status === 'cancelled';
              const isCompleted = event.status === 'completed';
              const isDeleting = confirmDeleteId === event.id;

              return (
                <div
                  key={event.id}
                  data-testid={`planned-event-card-${event.id}`}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    isCancelled
                      ? 'bg-slate-950/50 border-slate-800/80 opacity-80'
                      : isCompleted
                      ? 'bg-slate-950/80 border-emerald-500/25'
                      : info.isWithinReminderWindow
                      ? 'bg-slate-950 border-amber-500/45'
                      : isPastUnconfirmed
                      ? 'bg-slate-950 border-amber-500/30'
                      : 'bg-slate-950 border-slate-800'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    {/* Left: Date/Time + Core Info */}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* Date + Weekday */}
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-amber-300 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded">
                          <Calendar className="w-3 h-3" />
                          {info.weekday ? `${info.weekday.slice(0, 3)}, ` : ''}
                          {info.displayDate}
                        </span>

                        {/* Time */}
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-200 bg-slate-900 border border-slate-700 px-2 py-0.5 rounded">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {event.startTime
                            ? `${event.startTime}${event.endTime ? `–${event.endTime}` : ''}`
                            : 'Time flexible'}
                        </span>

                        {/* Relative timing badge */}
                        {event.status === 'planned' && (
                          <span
                            className={`text-[10px] font-medium px-2 py-0.5 rounded border tabular-nums ${
                              isPastUnconfirmed
                                ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                : info.relation === 'today'
                                ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-200'
                                : 'bg-slate-900 border-slate-700 text-slate-300'
                            }`}
                          >
                            {isPastUnconfirmed
                              ? `${info.relativeLabel} · Unconfirmed`
                              : info.relativeLabel}
                          </span>
                        )}

                        {/* Status Badge */}
                        <span
                          className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded border ${
                            isCompleted
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : isCancelled
                              ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                              : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                          }`}
                        >
                          {event.status}
                        </span>

                        {/* Importance Badge (only when non-normal) */}
                        {event.importance && event.importance !== 'normal' && impMeta && (
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border ${impMeta.badgeClass}`}
                          >
                            <Flag className="w-2.5 h-2.5" />
                            {impMeta.label}
                          </span>
                        )}

                        {/* Reminder active badge */}
                        {info.isWithinReminderWindow && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200">
                            <Bell className="w-2.5 h-2.5" />
                            Reminder
                          </span>
                        )}

                        {/* Recorded in Event Ledger badge */}
                        {event.recordedLedgerEntryId && (
                          <button
                            type="button"
                            onClick={() => onOpenEventLedger?.()}
                            className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                          >
                            <BookMarked className="w-2.5 h-2.5" />
                            <span>In Event Ledger</span>
                          </button>
                        )}
                      </div>

                      {/* Event Title */}
                      <div
                        className={`text-sm font-semibold ${
                          isCancelled
                            ? 'line-through text-slate-400'
                            : isCompleted
                            ? 'text-slate-200'
                            : 'text-slate-100'
                        }`}
                      >
                        {event.title}
                      </div>

                      {/* Metadata row: Location & Participants */}
                      {(event.location || event.mapLocationId || (event.participants && event.participants.length > 0)) && (() => {
                        const resolvedMapLoc = resolvePlannedEventMapLocation(event, bookMapLocations);
                        const displayLocName = event.location || resolvedMapLoc?.name;
                        return (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                            {displayLocName && (
                              <span className="inline-flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                                <span>{displayLocName}</span>
                                {resolvedMapLoc && onLocateOnMap && (
                                  <button
                                    type="button"
                                    onClick={() => onLocateOnMap(resolvedMapLoc.id)}
                                    data-testid={`locate-event-on-map-${event.id}`}
                                    className="inline-flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer ml-1"
                                    title={`Locate "${resolvedMapLoc.name}" on the World Map`}
                                  >
                                    <MapIcon className="w-3 h-3" />
                                    <span>Locate on Map</span>
                                  </button>
                                )}
                              </span>
                            )}
                            {event.participants && event.participants.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Users className="w-3.5 h-3.5 text-cyan-400/80 shrink-0" />
                                <span>{event.participants.join(', ')}</span>
                              </span>
                            )}
                          </div>
                        );
                      })()}

                      {/* Notes / Description */}
                      {event.description && (
                        <p className="text-xs text-slate-400 leading-relaxed whitespace-pre-wrap">
                          {event.description}
                        </p>
                      )}

                      {/* Past unconfirmed callout */}
                      {isPastUnconfirmed && (
                        <div className="text-[11px] text-amber-300/90 flex items-center gap-1.5 pt-0.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            The fictional clock has passed this scheduled time. Confirm whether it
                            was completed or cancelled.
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Right: Actions */}
                    <div className="flex flex-wrap sm:flex-col items-end gap-1.5 shrink-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {event.status === 'planned' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSetStatus(event, 'completed')}
                              className="h-7 px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>Complete</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetStatus(event, 'cancelled')}
                              className="h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-slate-300 hover:text-rose-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Cancel</span>
                            </button>
                          </>
                        )}

                        {isCompleted && !event.recordedLedgerEntryId && story && (
                          <button
                            type="button"
                            onClick={() => handleRecordInLedger(event)}
                            className="h-7 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <BookMarked className="w-3 h-3" />
                            <span>Record in Event Ledger</span>
                          </button>
                        )}

                        {(isCompleted || isCancelled) && (
                          <button
                            type="button"
                            onClick={() => handleSetStatus(event, 'planned')}
                            className="h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reopen</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditForm(event)}
                          title="Edit event"
                          className="h-7 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-slate-100 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>

                        {isDeleting ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteEvent(event.id, event.title)}
                              className="h-7 px-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-7 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
                            >
                              Keep
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(event.id)}
                            title="Delete event"
                            className="h-7 px-2 rounded-lg bg-slate-900 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 text-[11px] inline-flex items-center cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
