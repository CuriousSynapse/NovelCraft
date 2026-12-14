import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import {
  createTextboxAnchor,
  DictationTextboxAnchor,
  DictationTextboxComposition,
} from '../../services/voiceDictationService';

export interface PlayerActionInputBarHandle {
  getValue: () => string;
  setValue: (next: string) => void;
  clear: () => void;
  focus: () => void;
  captureAnchor: () => DictationTextboxAnchor;
  applyDictationComposition: (composition: DictationTextboxComposition) => void;
}

interface PlayerActionInputBarProps {
  isFocusMode: boolean;
  isGenerating: boolean;
  isNarrativeStage: boolean;
  isNarrativeFadingOut: boolean;
  isDictationListening: boolean;
  onInterruptDictationIfActive: () => void;
  onSyncValueRef: (nextValue: string) => void;
  onSubmitAction: (trimmedText: string) => void;
  voiceDictationSlot: React.ReactNode;
  middleControlsSlot: React.ReactNode;
}

/**
 * Isolated player dialogue textbox + Take Action button.
 * Keeps keystroke state strictly local so typing NEVER re-renders the 8,700+ line StoryEngine,
 * Visual Novel stage, character sprites, or Canon Facts / AI Direction prompt builders.
 */
export const PlayerActionInputBar = React.memo(
  forwardRef<PlayerActionInputBarHandle, PlayerActionInputBarProps>(
    function PlayerActionInputBar(
      {
        isFocusMode,
        isGenerating,
        isNarrativeStage,
        isNarrativeFadingOut,
        isDictationListening,
        onInterruptDictationIfActive,
        onSyncValueRef,
        onSubmitAction,
        voiceDictationSlot,
        middleControlsSlot,
      },
      ref
    ) {
      const [draft, setDraft] = useState('');
      const inputRef = useRef<HTMLInputElement | null>(null);
      const draftRef = useRef<string>('');
      const selectionRef = useRef<{ start: number; end: number } | null>(null);

      draftRef.current = draft;

      useImperativeHandle(
        ref,
        () => ({
          getValue: () => draftRef.current,
          setValue: (next: string) => {
            draftRef.current = next;
            onSyncValueRef(next);
            setDraft(next);
          },
          clear: () => {
            draftRef.current = '';
            selectionRef.current = { start: 0, end: 0 };
            onSyncValueRef('');
            setDraft('');
          },
          focus: () => {
            inputRef.current?.focus();
          },
          captureAnchor: () => {
            const el = inputRef.current;
            const currentText = draftRef.current;
            const start =
              el && typeof el.selectionStart === 'number'
                ? el.selectionStart
                : selectionRef.current?.start ?? currentText.length;
            const end =
              el && typeof el.selectionEnd === 'number'
                ? el.selectionEnd
                : selectionRef.current?.end ?? start;
            return createTextboxAnchor(currentText, start, end);
          },
          applyDictationComposition: (composition: DictationTextboxComposition) => {
            draftRef.current = composition.value;
            selectionRef.current = {
              start: composition.caretPosition,
              end: composition.caretPosition,
            };
            onSyncValueRef(composition.value);
            setDraft(composition.value);
            if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
              window.requestAnimationFrame(() => {
                const el = inputRef.current;
                if (el && document.activeElement === el) {
                  try {
                    el.setSelectionRange(composition.caretPosition, composition.caretPosition);
                  } catch {
                    // Ignore selection errors on unsupported input states
                  }
                }
              });
            }
          },
        }),
        [onSyncValueRef]
      );

      const isDisabled = isGenerating || isNarrativeStage || isNarrativeFadingOut;
      const trimmedDraft = draft.trim();

      const handleSubmit = () => {
        if (!trimmedDraft || isDisabled) return;
        onSubmitAction(trimmedDraft);
      };

      return (
        <div
          className={
            isFocusMode
              ? 'flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5'
              : 'flex flex-col sm:flex-row items-stretch sm:items-center gap-3'
          }
        >
          <div
            className={`flex-1 flex items-center gap-1.5 px-2 bg-slate-950 border rounded-xl transition-colors ${
              isDictationListening
                ? 'border-red-400/75 ring-1 ring-red-500/20'
                : 'border-slate-700 focus-within:border-amber-400'
            }`}
          >
            <input
              ref={inputRef}
              type="text"
              data-testid="player-dialogue-input"
              value={draft}
              disabled={isDisabled}
              tabIndex={isNarrativeStage || isNarrativeFadingOut ? -1 : undefined}
              onChange={(e) => {
                onInterruptDictationIfActive();
                const nextVal = e.target.value;
                draftRef.current = nextVal;
                selectionRef.current = {
                  start: e.target.selectionStart ?? nextVal.length,
                  end: e.target.selectionEnd ?? nextVal.length,
                };
                onSyncValueRef(nextVal);
                setDraft(nextVal);
              }}
              onSelect={(e) => {
                const el = e.currentTarget;
                selectionRef.current = {
                  start: el.selectionStart ?? el.value.length,
                  end: el.selectionEnd ?? el.value.length,
                };
              }}
              onClick={(e) => {
                const el = e.currentTarget;
                selectionRef.current = {
                  start: el.selectionStart ?? el.value.length,
                  end: el.selectionEnd ?? el.value.length,
                };
              }}
              onKeyUp={(e) => {
                const el = e.currentTarget;
                selectionRef.current = {
                  start: el.selectionStart ?? el.value.length,
                  end: el.selectionEnd ?? el.value.length,
                };
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && trimmedDraft && !isDisabled) {
                  handleSubmit();
                }
              }}
              placeholder={
                isGenerating
                  ? 'Advancing scene... controls will unlock as soon as the response finishes.'
                  : isNarrativeStage
                  ? 'Click anywhere on the scene to dismiss narration first...'
                  : isDictationListening
                  ? 'Listening... speak naturally; review and edit before submitting.'
                  : "Type or dictate your action or dialogue (e.g., 'I pull up a chair and sit quietly with him')..."
              }
              className="flex-1 min-w-0 px-2 py-2.5 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
            />
            {voiceDictationSlot}
          </div>
          {middleControlsSlot}
          <button
            type="button"
            tabIndex={isNarrativeStage || isNarrativeFadingOut ? -1 : undefined}
            onClick={handleSubmit}
            disabled={!trimmedDraft || isDisabled}
            className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Send className="w-4 h-4 shrink-0" />
            <span>Take Action</span>
          </button>
        </div>
      );
    }
  )
);

interface CustomTtsToneInputProps {
  messageId: string;
  initialValue: string;
  onSyncRef: (messageId: string, value: string) => void;
  onCommit: (messageId: string, value: string) => void;
  onSubmitEnter: (trimmedOrAuto: string) => void;
}

/**
 * Isolated custom TTS delivery tone textbox.
 * Updates local state immediately on every keystroke and syncs to a ref without
 * re-rendering StoryEngine, committing to parent state on blur or Enter.
 */
export const CustomTtsToneInput = React.memo(function CustomTtsToneInput({
  messageId,
  initialValue,
  onSyncRef,
  onCommit,
  onSubmitEnter,
}: CustomTtsToneInputProps) {
  const [draft, setDraft] = useState(initialValue);

  React.useEffect(() => {
    setDraft(initialValue);
  }, [messageId, initialValue]);

  return (
    <input
      type="text"
      value={draft}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const val = e.target.value;
        setDraft(val);
        onSyncRef(messageId, val);
      }}
      onBlur={() => {
        onCommit(messageId, draft);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          onCommit(messageId, draft);
          onSubmitEnter(draft.trim() || 'auto');
        }
      }}
      placeholder="e.g. coldly amused"
      aria-label="Custom TTS tone direction"
      className="h-6 w-28 sm:w-36 px-2 rounded border border-slate-700 bg-slate-950 text-[11px] text-amber-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-400 shrink-0"
    />
  );
});
