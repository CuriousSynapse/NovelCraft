import React, { useState } from 'react';
import { BookRecord, CharacterAsset } from '../../types/vn';
import {
  advanceTimelineForBook,
  getBookCharacterAgeState,
  parseNumericAge,
} from '../../services/characterAgeService';
import { assetRepository } from '../../services/storage/assetRepository';
import { Calendar, Clock, FastForward, Users, Check, AlertCircle } from 'lucide-react';

interface TimelineProgressionModalProps {
  book: BookRecord;
  characters: CharacterAsset[];
  onApplied: (updatedBook: BookRecord, updatedCharacters: CharacterAsset[]) => Promise<void> | void;
  onClose: () => void;
}

export const TimelineProgressionModal: React.FC<TimelineProgressionModalProps> = ({
  book,
  characters,
  onApplied,
  onClose,
}) => {
  const existingTimeline = book.storyTimeline;
  const [unitLabel, setUnitLabel] = useState(existingTimeline?.unitLabel || 'Year');
  const [eventLabel, setEventLabel] = useState(
    existingTimeline?.currentYearLabel
      ? `Advance ${existingTimeline.unitLabel || 'Year'}`
      : 'Next Story Year'
  );
  const [yearsDelta, setYearsDelta] = useState<number>(1);
  const [storyYear, setStoryYear] = useState<string>(
    existingTimeline?.currentStoryYear !== undefined
      ? String(existingTimeline.currentStoryYear + 1)
      : ''
  );
  const [storyDate, setStoryDate] = useState<string>(
    existingTimeline?.currentStoryDate || ''
  );

  // Selected characters that have a numeric age or birthYear (pre-selected by default)
  const [selectedCharIds, setSelectedCharIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const c of characters) {
      const bookState = getBookCharacterAgeState(book, c);
      const hasKnownAge =
        bookState.currentAge !== undefined ||
        parseNumericAge(c.age) !== undefined ||
        c.birthYear !== undefined;
      init[c.id] = hasKnownAge;
    }
    return init;
  });

  // Optional custom explicit ages per character
  const [customAges, setCustomAges] = useState<Record<string, string>>({});
  const [isApplying, setIsApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleToggleChar = (charId: string) => {
    setSelectedCharIds((prev) => ({ ...prev, [charId]: !prev[charId] }));
  };

  const handleApplyTimeline = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetIds = Object.entries(selectedCharIds)
      .filter(([, checked]) => checked)
      .map(([id]) => id);

    if (targetIds.length === 0) {
      setErrorMsg('Select at least one character to advance in the story timeline.');
      return;
    }

    const explicitCharacterAges: Record<string, number> = {};
    for (const id of targetIds) {
      const customVal = customAges[id];
      if (customVal !== undefined && customVal.trim() !== '') {
        const parsed = parseInt(customVal.trim(), 10);
        if (Number.isFinite(parsed) && parsed >= 0) {
          explicitCharacterAges[id] = parsed;
        }
      }
    }

    const parsedYear =
      storyYear.trim() !== '' && Number.isFinite(Number(storyYear.trim()))
        ? Math.floor(Number(storyYear.trim()))
        : undefined;

    setIsApplying(true);
    setErrorMsg(null);
    try {
      const eventId = `timeline_${book.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const result = await advanceTimelineForBook(
        book.id,
        {
          eventId,
          label: eventLabel.trim() || `${unitLabel} +${yearsDelta}`,
          yearsDelta: Number.isFinite(yearsDelta) ? yearsDelta : 1,
          targetStoryYear: parsedYear,
          targetStoryDate: storyDate.trim() || undefined,
          unitLabel: unitLabel.trim() || 'Year',
          characterIds: targetIds,
          explicitCharacterAges:
            Object.keys(explicitCharacterAges).length > 0
              ? explicitCharacterAges
              : undefined,
        },
        assetRepository
      );
      await onApplied(result.book, result.updatedCharacters);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to apply timeline progression.');
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-8">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-amber-400" />
              Story Timeline &amp; Character Aging
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Book: <strong className="text-amber-300">{book.title}</strong> · Ages advance only when you trigger a timeline event (never automatically on page load).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-xl leading-none p-1 cursor-pointer"
          >
            &times;
          </button>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-800 text-red-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleApplyTimeline} className="space-y-4 text-xs">
          {/* Timeline Event Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Timeline Unit</label>
              <input
                type="text"
                value={unitLabel}
                onChange={(e) => setUnitLabel(e.target.value)}
                placeholder="Year / School Year"
                className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Event / Era Label</label>
              <input
                type="text"
                value={eventLabel}
                onChange={(e) => setEventLabel(e.target.value)}
                placeholder="e.g. Year 2, Time Skip"
                className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Years to Advance</label>
              <input
                type="number"
                min={0}
                max={100}
                value={yearsDelta}
                onChange={(e) => setYearsDelta(parseInt(e.target.value, 10) || 0)}
                className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-amber-300 font-bold font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Story Year (Optional)
              </label>
              <input
                type="number"
                value={storyYear}
                onChange={(e) => setStoryYear(e.target.value)}
                placeholder="e.g. 1992"
                className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
              />
            </div>
            <div className="sm:col-span-4 flex flex-wrap items-center gap-3 pt-1">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[11px] text-slate-400 mb-1">
                  Story Date (Optional YYYY-MM-DD for Birthday Calculation)
                </label>
                <input
                  type="text"
                  value={storyDate}
                  onChange={(e) => setStoryDate(e.target.value)}
                  placeholder="e.g. 1992-09-01"
                  className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                />
              </div>
              {existingTimeline && existingTimeline.appliedEvents.length > 0 && (
                <div className="text-[11px] text-slate-400">
                  Last event:{' '}
                  <span className="text-emerald-300 font-medium">
                    {existingTimeline.appliedEvents[existingTimeline.appliedEvents.length - 1].label}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Participating Characters List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-amber-400" />
                Characters to Age ({characters.length})
              </span>
              <span className="text-[11px] text-slate-400">
                Existing sprites remain archived; policy applies per character.
              </span>
            </div>

            {characters.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-center text-slate-400">
                No characters registered for this book yet.
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                {characters.map((char) => {
                  const bookState = getBookCharacterAgeState(book, char);
                  const currentNumAge =
                    bookState.currentAge !== undefined
                      ? bookState.currentAge
                      : parseNumericAge(char.age);
                  const projectedAge =
                    customAges[char.id]?.trim()
                      ? parseInt(customAges[char.id].trim(), 10)
                      : currentNumAge !== undefined
                      ? currentNumAge + (yearsDelta || 0)
                      : undefined;
                  const checked = Boolean(selectedCharIds[char.id]);
                  const hasTargetSprite =
                    projectedAge !== undefined &&
                    Boolean(char.ageAppearances?.[String(projectedAge)]);

                  return (
                    <div
                      key={char.id}
                      className={`p-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        checked
                          ? 'bg-slate-950 border-amber-500/40'
                          : 'bg-slate-950/50 border-slate-800 opacity-75'
                      }`}
                    >
                      <label className="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleChar(char.id)}
                          className="accent-amber-500 rounded"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-slate-100 truncate">
                              {char.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">
                              Policy: {bookState.ageProgressionPolicy || 'require_new'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400">
                            Current Age ({book.title}):{' '}
                            <strong className="text-slate-200">
                              {currentNumAge !== undefined ? currentNumAge : 'Unknown'}
                            </strong>
                            {' · '}Appearance Age:{' '}
                            <strong className="text-indigo-300">
                              {bookState.currentAppearanceAge !== undefined
                                ? bookState.currentAppearanceAge
                                : currentNumAge ?? 'Base'}
                            </strong>
                            {projectedAge !== undefined && checked && (
                              <span className="text-amber-300 font-semibold">
                                {' → '}New Age: {projectedAge}{' '}
                                {hasTargetSprite ? '(Sprite ready ✓)' : '(Needs appearance)'}
                              </span>
                            )}
                          </p>
                        </div>
                      </label>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-slate-400">Set age:</span>
                        <input
                          type="number"
                          min={0}
                          max={999}
                          value={customAges[char.id] ?? ''}
                          onChange={(e) =>
                            setCustomAges((prev) => ({
                              ...prev,
                              [char.id]: e.target.value,
                            }))
                          }
                          placeholder={
                            projectedAge !== undefined ? String(projectedAge) : 'Age'
                          }
                          className="w-16 px-2 py-1 bg-slate-800 border border-slate-700 rounded text-xs text-slate-100 font-mono"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              Past sprites &amp; story canon stay intact.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isApplying}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50"
              >
                <FastForward className="w-3.5 h-3.5" />
                {isApplying ? 'Applying...' : 'Advance Timeline & Age Characters'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
