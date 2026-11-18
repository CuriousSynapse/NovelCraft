import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/**
 * Shared speaker nameplate styling used across StoryPlay and Scene Editor.
 */
export function getSpeakerBadgeStyle(speaker: string): string {
  const s = (speaker || '').toLowerCase();
  if (s.includes('draco') || s.includes('slytherin')) {
    return 'bg-emerald-950/90 text-emerald-300 border-emerald-500/50';
  }
  if (s.includes('hermione') || s.includes('gryffindor')) {
    return 'bg-red-950/90 text-red-300 border-red-500/50';
  }
  if (s.includes('ron')) {
    return 'bg-amber-950/90 text-amber-300 border-amber-500/50';
  }
  return 'bg-slate-900/90 text-slate-200 border-slate-600/50';
}

export interface StageDialogueChoiceItem {
  id: string;
  text: string;
  onSelect?: () => void;
}

export interface StageDialogueChoicesAreaProps {
  choices: StageDialogueChoiceItem[];
  hasSpokenDialogue?: boolean;
  interactive?: boolean;
}

/**
 * Shared choice-button strip layout used in StoryPlay and optionally previewed in Scene Editor.
 * Scrolls independently when many choices are present so the dialogue box height stays compact.
 */
export const StageDialogueChoicesArea: React.FC<StageDialogueChoicesAreaProps> = ({
  choices,
  hasSpokenDialogue = true,
  interactive = true,
}) => {
  if (!choices || choices.length === 0) return null;

  return (
    <div
      data-testid="stage-dialogue-choices"
      className={`${
        hasSpokenDialogue ? 'pt-1.5 border-t border-slate-800/75' : ''
      } flex flex-wrap gap-1.5 max-h-[44px] sm:max-h-[48px] overflow-y-auto novelcraft-dialogue-scroll pr-1`}
    >
      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          tabIndex={interactive ? undefined : -1}
          onClick={
            interactive && choice.onSelect
              ? (e) => {
                  e.stopPropagation();
                  choice.onSelect?.();
                }
              : undefined
          }
          className={`px-3 py-1 rounded-lg bg-slate-900/90 border border-slate-700/90 text-xs font-medium text-slate-200 transition-colors flex items-center gap-1.5 shadow-sm text-left ${
            interactive
              ? 'hover:bg-amber-500/15 hover:border-amber-400/60 hover:text-amber-300 cursor-pointer'
              : 'pointer-events-none'
          }`}
        >
          <ChevronRight className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>{choice.text}</span>
        </button>
      ))}
    </div>
  );
};

export interface StageDialogueBoxProps {
  speaker?: string;
  dialogueText?: string;
  hasSpokenDialogue?: boolean;
  isTyping?: boolean;
  speakerControls?: React.ReactNode;
  beatBadge?: React.ReactNode;
  headerRight?: React.ReactNode;
  nonSpokenHeader?: React.ReactNode;
  footer?: React.ReactNode;
  dialogueScrollRef?: React.RefObject<HTMLDivElement | null>;
  onDialogueScroll?: () => void;
  onDialogueWheel?: (e: React.WheelEvent<HTMLDivElement>) => void;
  canScroll?: boolean;
  isAtBottom?: boolean;
  interactive?: boolean;
  onMouseDown?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  testId?: string;
  className?: string;
}

/**
 * Single shared Dialogue Box component rendered identically in both StoryPlay and Scene Editor.
 * Wide horizontal visual-novel dock along the bottom of the stage with compact vertical height,
 * compact speaker/voice header, comfortably readable scrollable dialogue text, and an
 * independently scrollable choice strip beneath.
 */
export const StageDialogueBox: React.FC<StageDialogueBoxProps> = ({
  speaker,
  dialogueText = '',
  hasSpokenDialogue = true,
  isTyping = false,
  speakerControls,
  beatBadge,
  headerRight,
  nonSpokenHeader,
  footer,
  dialogueScrollRef,
  onDialogueScroll,
  onDialogueWheel,
  canScroll = false,
  isAtBottom = true,
  interactive = true,
  onMouseDown,
  onClick,
  testId = 'dialogue-stage-box',
  className = '',
}) => {
  return (
    <div
      data-testid={testId}
      onMouseDown={interactive ? onMouseDown : undefined}
      onClick={interactive ? onClick : undefined}
      className={`relative sm:absolute sm:bottom-2.5 sm:left-3 sm:right-3 md:bottom-3 md:left-4 md:right-4 z-50 ${
        interactive ? 'cursor-pointer' : 'pointer-events-none'
      } ${
        hasSpokenDialogue
          ? 'h-[156px] sm:h-[138px] md:h-[146px] lg:h-[156px] xl:h-[164px] sm:max-h-[29vh]'
          : 'h-auto max-h-[120px]'
      } ${className}`.trim()}
    >
      <div
        data-testid="stage-dialogue-card"
        className="w-full h-full px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-none sm:rounded-xl bg-slate-950/90 backdrop-blur-md border-t sm:border border-slate-700/80 shadow-2xl flex flex-col gap-1.5 overflow-hidden"
      >
        {hasSpokenDialogue && (
          <>
            {/* Compact Speaker Nameplate, Voice Control & Beat Info Row */}
            <div className="shrink-0 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {speaker && (
                  <div
                    data-testid="stage-dialogue-speaker"
                    className={`px-2.5 py-0.5 rounded border font-serif font-bold text-[11px] uppercase tracking-wider shadow-sm whitespace-nowrap shrink-0 ${getSpeakerBadgeStyle(
                      speaker
                    )}`}
                  >
                    {speaker}
                  </div>
                )}
                {speakerControls}
                {beatBadge}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {canScroll && !isAtBottom && (
                  <span className="text-[10px] font-medium text-amber-300/85 inline-flex items-center gap-0.5 whitespace-nowrap">
                    Scroll
                    <ChevronDown className="w-3 h-3" />
                  </span>
                )}
                {headerRight}
              </div>
            </div>

            {/* Internally Scrollable Spoken Dialogue Text Area */}
            <div className="relative flex-1 min-h-0 flex flex-col">
              <div
                ref={dialogueScrollRef}
                onScroll={onDialogueScroll}
                onWheel={onDialogueWheel}
                data-testid="stage-dialogue-text-area"
                className={`flex-1 min-h-0 overflow-y-auto pr-2 novelcraft-dialogue-scroll ${
                  interactive ? 'select-text cursor-auto' : ''
                }`}
              >
                <p className="text-[13px] sm:text-[14.5px] lg:text-[15.5px] text-slate-100 font-sans leading-[1.5] whitespace-pre-line break-words pb-0.5">
                  {dialogueText}
                  {isTyping && (
                    <span className="inline-block w-1.5 h-3.5 bg-amber-400 ml-1 align-middle animate-pulse" />
                  )}
                </p>
              </div>
              {canScroll && !isAtBottom && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 left-0 right-2 h-5 bg-gradient-to-t from-slate-950/95 via-slate-950/60 to-transparent"
                />
              )}
            </div>
          </>
        )}

        {!hasSpokenDialogue && nonSpokenHeader}

        {footer}
      </div>
    </div>
  );
};
