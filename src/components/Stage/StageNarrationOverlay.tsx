import React from 'react';
import { ChevronDown } from 'lucide-react';

export interface StageNarrationOverlayProps {
  narrationText: string;
  isFadingOut?: boolean;
  interactive?: boolean;
  beatLabel?: string;
  cueText?: string;
  onMouseDown?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  narrativeScrollRef?: React.RefObject<HTMLDivElement | null>;
  onNarrativeScroll?: () => void;
  onNarrativeWheel?: (e: React.WheelEvent<HTMLDivElement>) => void;
  canScroll?: boolean;
  isAtBottom?: boolean;
  testId?: string;
}

/**
 * Shared Stage 1 Cinematic Narration Overlay used identically in StoryPlay and Scene Editor.
 *
 * Design traits:
 * - Centered horizontally in the upper-middle scenic zone so character sprites and the lower
 *   background remain unobstructed.
 * - Soft-edged, borderless translucent blurred band (radial feathered mask) instead of a solid
 *   rectangular dialogue card.
 * - Centered literary serif prose with generous leading and clean unboxed navigation cues.
 */
export const StageNarrationOverlay: React.FC<StageNarrationOverlayProps> = ({
  narrationText,
  isFadingOut = false,
  interactive = true,
  beatLabel,
  cueText = 'Click anywhere to continue',
  onMouseDown,
  onClick,
  narrativeScrollRef,
  onNarrativeScroll,
  onNarrativeWheel,
  canScroll = false,
  isAtBottom = true,
  testId = 'narrative-stage-overlay',
}) => {
  return (
    <div
      data-testid={testId}
      onMouseDown={interactive ? onMouseDown : undefined}
      onClick={interactive ? onClick : undefined}
      className={`absolute inset-0 z-40 flex flex-col items-center justify-center sm:justify-start sm:pt-[7%] md:pt-[9%] px-3 py-3 sm:px-8 select-none transition-opacity duration-200 motion-reduce:transition-none ${
        interactive ? 'cursor-pointer' : 'pointer-events-none'
      } ${isFadingOut ? 'opacity-0' : 'opacity-100 novelcraft-stage-fade-in'}`}
    >
      {/* Light atmospheric veil keeping the background artwork & character sprites clearly visible */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-slate-950/15"
      />

      {/* Centered, borderless feathered blur band */}
      <div
        data-testid="narrative-stage-band"
        className="relative w-full max-w-3xl max-h-[78%] sm:max-h-[48%] flex flex-col items-center px-5 py-4 sm:px-14 sm:py-7"
      >
        {/* Softly blurred, radially feathered atmospheric mist (no hard box border) */}
        <div
          aria-hidden="true"
          data-testid="narrative-stage-feather"
          className="pointer-events-none absolute -inset-x-4 -inset-y-3 rounded-[48px] bg-slate-950/68 backdrop-blur-md"
          style={{
            maskImage:
              'radial-gradient(ellipse 88% 80% at 50% 50%, rgba(0,0,0,1) 48%, rgba(0,0,0,0.76) 69%, rgba(0,0,0,0.22) 86%, rgba(0,0,0,0) 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 88% 80% at 50% 50%, rgba(0,0,0,1) 48%, rgba(0,0,0,0.76) 69%, rgba(0,0,0,0.22) 86%, rgba(0,0,0,0) 100%)',
          }}
        />

        {/* Centered scrollable narration prose */}
        <div className="relative z-10 w-full flex-1 min-h-0 flex flex-col items-center">
          <div
            ref={narrativeScrollRef}
            onScroll={onNarrativeScroll}
            onWheel={onNarrativeWheel}
            data-testid="narrative-stage-scroll"
            className={`w-full flex-1 min-h-0 overflow-y-auto px-2 novelcraft-dialogue-scroll ${
              interactive ? 'select-text cursor-auto' : ''
            }`}
          >
            <p
              data-testid="narrative-stage-text"
              className="font-serif text-center text-white/95 text-[14px] sm:text-[16.5px] md:text-[17.5px] leading-[1.7] sm:leading-[1.82] tracking-[0.012em] whitespace-pre-line break-words max-w-[56ch] mx-auto [text-shadow:0_1px_12px_rgba(2,6,23,0.92)]"
            >
              {narrationText}
            </p>
          </div>

          {canScroll && !isAtBottom && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 left-6 right-6 h-7 bg-gradient-to-t from-slate-950/75 via-slate-950/35 to-transparent"
            />
          )}
        </div>

        {/* Quiet unboxed typographic cue */}
        <div className="relative z-10 shrink-0 pt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] text-slate-200/80 [text-shadow:0_1px_6px_rgba(2,6,23,0.92)]">
          {beatLabel && (
            <>
              <span className="font-medium text-slate-300/85 tabular-nums">{beatLabel}</span>
              <span aria-hidden="true" className="text-slate-400/70">
                ·
              </span>
            </>
          )}
          {canScroll && !isAtBottom && (
            <>
              <span className="text-amber-300/90 inline-flex items-center gap-0.5 font-medium">
                Scroll
                <ChevronDown className="w-3 h-3" />
              </span>
              <span aria-hidden="true" className="text-slate-400/70">
                ·
              </span>
            </>
          )}
          <span>{cueText}</span>
        </div>
      </div>
    </div>
  );
};
