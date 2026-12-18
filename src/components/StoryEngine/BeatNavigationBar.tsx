import React from 'react';
import { CornerDownRight, History } from 'lucide-react';
import {
  BeatNavigationStateResult,
  formatBeatDotTooltip,
} from '../../services/beatNavigationService';

export interface BeatNavigationBarProps {
  navState: BeatNavigationStateResult;
  onSelectBeat: (beatId: string) => void;
  onReturnToLatest: () => void;
  /** Slightly lighter framing when rendered over the frameless narration overlay */
  variant?: 'dialogue' | 'narration';
}

/**
 * Clickable beat progress indicators & read-only history return bar for Story Mode.
 *
 * Visually distinguishes:
 *  - Currently viewed beat (amber pill when live, sky pill when inspecting history)
 *  - Authoritative latest beat (always highlighted with an amber marker when viewing history)
 *  - Prior visited beats (clickable dots with comfortable hit area and hover state)
 */
export const BeatNavigationBar: React.FC<BeatNavigationBarProps> = ({
  navState,
  onSelectBeat,
  onReturnToLatest,
  variant = 'dialogue',
}) => {
  const {
    beats,
    authoritativeBeatId,
    activeBeat,
    viewedIndex,
    authoritativeIndex,
    isViewingHistoricalBeat,
  } = navState;

  if (beats.length <= 1) return null;

  return (
    <div
      data-testid="beat-navigation-bar"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 w-full ${
        variant === 'narration' ? 'max-w-full' : ''
      }`}
    >
      {/* Scrollable clickable beat dots row */}
      <div
        role="tablist"
        aria-label="Story beat navigation"
        className="flex items-center gap-0.5 overflow-x-auto max-w-full py-0.5 novelcraft-dialogue-scroll"
      >
        {beats.map((beat, idx) => {
          const isViewed = activeBeat ? beat.id === activeBeat.id : idx === viewedIndex;
          const isAuth = authoritativeBeatId
            ? beat.id === authoritativeBeatId
            : idx === authoritativeIndex;
          const isBeforeAuth = idx < authoritativeIndex;
          const tooltip = formatBeatDotTooltip(beat, isAuth, isViewed);

          let dotClass = 'w-2 h-1.5 bg-slate-600/80 group-hover:bg-slate-300 group-hover:scale-125';
          if (isViewed && !isViewingHistoricalBeat) {
            // Active live beat
            dotClass = 'w-6 h-1.5 bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.5)]';
          } else if (isViewed && isViewingHistoricalBeat) {
            // Currently inspected historical beat (distinct from authoritative latest beat)
            dotClass =
              'w-6 h-1.5 bg-sky-400 ring-1 ring-sky-300/60 shadow-[0_0_8px_rgba(56,189,248,0.5)]';
          } else if (isAuth && isViewingHistoricalBeat) {
            // Authoritative latest beat marker while reviewing an earlier beat
            dotClass =
              'w-2.5 h-2.5 bg-amber-400 ring-2 ring-amber-400/35 group-hover:scale-125';
          } else if (isBeforeAuth) {
            // Prior completed beat available for review
            dotClass = 'w-2 h-1.5 bg-slate-400/80 group-hover:bg-amber-300 group-hover:scale-125';
          } else {
            // Upcoming segment within current turn
            dotClass = 'w-2 h-1.5 bg-slate-700 group-hover:bg-slate-400 group-hover:scale-125';
          }

          return (
            <button
              key={beat.id}
              type="button"
              role="tab"
              aria-selected={isViewed}
              aria-current={isViewed ? 'step' : undefined}
              aria-label={tooltip}
              title={tooltip}
              data-testid={`beat-dot-${beat.beatNumber}`}
              data-beat-id={beat.id}
              data-beat-viewed={isViewed ? 'true' : 'false'}
              data-beat-latest={beat.isLatest ? 'true' : 'false'}
              onClick={(e) => {
                e.stopPropagation();
                if (e.detail > 0) {
                  e.currentTarget.blur();
                }
                onSelectBeat(beat.id);
              }}
              className="group p-1 min-w-[18px] min-h-[20px] flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-1 focus-visible:ring-amber-400 cursor-pointer shrink-0 transition-transform"
            >
              <span className={`block rounded-full transition-all duration-150 ${dotClass}`} />
            </button>
          );
        })}
      </div>

      {/* Read-only history indicator + Return to Latest Beat action */}
      {isViewingHistoricalBeat && activeBeat && (
        <div
          data-testid="historical-beat-indicator"
          className="inline-flex items-center gap-2 shrink-0 ml-auto"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 whitespace-nowrap">
            <History className="w-3 h-3 shrink-0" />
            <span>
              Viewing Beat {activeBeat.beatNumber} of {beats.length}
            </span>
          </span>
          <button
            type="button"
            data-testid="return-to-latest-beat-button"
            onClick={(e) => {
              e.stopPropagation();
              if (e.detail > 0) {
                e.currentTarget.blur();
              }
              onReturnToLatest();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <CornerDownRight className="w-3 h-3 shrink-0" />
            <span>Return to Latest Beat</span>
          </button>
        </div>
      )}
    </div>
  );
};
