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
  audioControls?: React.ReactNode;
  navigationControls?: React.ReactNode;
  testId?: string;
}

/**
 * Shared Stage 1 Cinematic Narration Overlay used identically in StoryPlay and Scene Editor.
 *
 * Design traits:
 * - Spacious horizontal width (~75–85% of available scene width on desktop, responsive on mobile)
 *   positioned cleanly in the upper-middle scenic zone above character silhouettes.
 * - Completely frameless & borderless: zero rectangular card edges, borders, or inner boxes.
 * - Softly diffused, feathered dark atmospheric shadow mist fading smoothly to transparent
 *   well before container edges so narration integrates organically over bright or dark artwork.
 * - Centered literary serif typography with generous line spacing and strong text contrast.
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
  audioControls,
  navigationControls,
  testId = 'narrative-stage-overlay',
}) => {
  return (
    <div
      data-testid={testId}
      onMouseDown={interactive ? onMouseDown : undefined}
      onClick={interactive ? onClick : undefined}
      className={`absolute inset-0 z-40 flex flex-col items-center justify-center sm:justify-start sm:pt-[6.5%] md:pt-[8.5%] px-2 py-3 sm:px-4 select-none transition-opacity duration-200 motion-reduce:transition-none ${
        interactive ? 'cursor-pointer' : 'pointer-events-none'
      } ${isFadingOut ? 'opacity-0' : 'opacity-100 novelcraft-stage-fade-in'}`}
    >
      {/* Subtle scenic dimming veil so artwork & sprites stay clearly visible while boosting contrast */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-slate-950/12"
      />

      {/* Wide, completely frameless narration zone (~80-84% of scene width on desktop) */}
      <div
        data-testid="narrative-stage-band"
        className="relative w-[92%] sm:w-[86%] md:w-[82%] lg:w-[80%] max-w-6xl max-h-[78%] sm:max-h-[50%] flex flex-col items-center px-3 py-4 sm:px-8 sm:py-6"
      >
        {/* Ultra-feathered diffused atmospheric shadow & soft blur (no borders, no rectangular edges) */}
        <div
          aria-hidden="true"
          data-testid="narrative-stage-feather"
          className="pointer-events-none absolute -inset-x-8 -inset-y-8 sm:-inset-x-14 sm:-inset-y-10 backdrop-blur-md"
          style={{
            background:
              'radial-gradient(ellipse 52% 50% at 50% 50%, rgba(2, 6, 23, 0.72) 0%, rgba(2, 6, 23, 0.56) 38%, rgba(2, 6, 23, 0.28) 64%, rgba(2, 6, 23, 0.08) 82%, rgba(2, 6, 23, 0) 100%)',
            maskImage:
              'radial-gradient(ellipse 52% 50% at 50% 50%, rgba(0,0,0,1) 0%, rgba(0,0,0,0.82) 44%, rgba(0,0,0,0.28) 74%, rgba(0,0,0,0) 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 52% 50% at 50% 50%, rgba(0,0,0,1) 0%, rgba(0,0,0,0.82) 44%, rgba(0,0,0,0.28) 74%, rgba(0,0,0,0) 100%)',
          }}
        />

        {/* Wide centered scrollable narration prose */}
        <div className="relative z-10 w-full flex-1 min-h-0 flex flex-col items-center">
          <div
            ref={narrativeScrollRef}
            onScroll={onNarrativeScroll}
            onWheel={onNarrativeWheel}
            data-testid="narrative-stage-scroll"
            className={`w-full flex-1 min-h-0 overflow-y-auto px-2 sm:px-4 novelcraft-dialogue-scroll ${
              interactive ? 'select-text cursor-auto' : ''
            }`}
          >
            <p
              data-testid="narrative-stage-text"
              className="font-serif text-center text-white/95 text-[15px] sm:text-[17.5px] md:text-[19px] leading-[1.75] sm:leading-[1.86] tracking-[0.012em] whitespace-pre-line break-words w-full max-w-[78ch] mx-auto [text-shadow:0_1px_14px_rgba(2,6,23,0.96),0_2px_28px_rgba(2,6,23,0.84)]"
            >
              {narrationText}
            </p>
          </div>

          {canScroll && !isAtBottom && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 left-8 right-8 h-7 bg-gradient-to-t from-slate-950/60 via-slate-950/20 to-transparent"
            />
          )}
        </div>

        {audioControls && (
          <div className="relative z-10 shrink-0 pt-2 flex items-center justify-center">
            {audioControls}
          </div>
        )}

        {navigationControls && (
          <div className="relative z-10 shrink-0 pt-2 flex items-center justify-center max-w-full">
            {navigationControls}
          </div>
        )}

        {/* Quiet unboxed typographic cue */}
        <div className="relative z-10 shrink-0 pt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] text-slate-200/85 [text-shadow:0_1px_8px_rgba(2,6,23,0.95)]">
          {beatLabel && (
            <>
              <span className="font-medium text-slate-200/90 tabular-nums">{beatLabel}</span>
              <span aria-hidden="true" className="text-slate-400/70">
                ·
              </span>
            </>
          )}
          {canScroll && !isAtBottom && (
            <>
              <span className="text-amber-300/95 inline-flex items-center gap-0.5 font-medium">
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
