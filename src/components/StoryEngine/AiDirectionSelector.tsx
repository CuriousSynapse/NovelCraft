import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  RotateCcw,
  X,
} from 'lucide-react';
import { AiDirectionConfig, AiDirectionScope } from '../../types/vn';
import {
  AI_DIRECTION_PRESETS,
  MAX_CUSTOM_AI_DIRECTION_CHARS,
  countActiveAiDirectionItems,
  createEmptyAiDirection,
  hasActiveAiDirection,
} from '../../services/aiDirectionService';

interface AiDirectionSelectorProps {
  value: AiDirectionConfig;
  onChange: (next: AiDirectionConfig) => void;
  disabled?: boolean;
  tabIndex?: number;
  isFocusMode?: boolean;
}

export const AiDirectionSelector: React.FC<AiDirectionSelectorProps> = ({
  value,
  onChange,
  disabled = false,
  tabIndex,
  isFocusMode = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeCount = countActiveAiDirectionItems(value);
  const isActive = hasActiveAiDirection(value);

  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
    }
  }, [disabled, isOpen]);

  const togglePreset = (presetId: string) => {
    const exists = value.selectedPresetIds.includes(presetId);
    const nextPresets = exists
      ? value.selectedPresetIds.filter((id) => id !== presetId)
      : [...value.selectedPresetIds, presetId];

    onChange({
      ...value,
      selectedPresetIds: nextPresets,
      updatedAt: Date.now(),
    });
  };

  const handleScopeChange = (scope: AiDirectionScope) => {
    if (value.scope === scope) return;
    onChange({
      ...value,
      scope,
      updatedAt: Date.now(),
    });
  };

  const handleCustomChange = (text: string) => {
    onChange({
      ...value,
      customInstruction: text.slice(0, MAX_CUSTOM_AI_DIRECTION_CHARS),
      updatedAt: Date.now(),
    });
  };

  const handleClear = () => {
    onChange(createEmptyAiDirection('this_turn'));
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-testid="ai-direction-trigger"
        disabled={disabled}
        tabIndex={tabIndex}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((prev) => !prev)}
        title={
          isActive
            ? `AI Direction active (${activeCount} ${
                value.scope === 'until_disabled' ? '· Until disabled' : '· This turn only'
              })`
            : 'Add optional AI Direction (style, pacing, or character guidance)'
        }
        className={`w-full sm:w-auto px-3 py-2.5 rounded-xl border text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
          isActive
            ? 'bg-amber-500/15 border-amber-400/70 text-amber-200 hover:bg-amber-500/20 shadow-sm'
            : isOpen
            ? 'bg-slate-800 border-amber-400/60 text-slate-100'
            : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500 hover:text-slate-100'
        }`}
      >
        <Compass className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-amber-300' : 'text-slate-400'}`} />
        <span className="whitespace-nowrap">AI Direction</span>
        {isActive && (
          <span
            data-testid="ai-direction-badge"
            className="px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/40 text-[10px] font-mono text-amber-200 whitespace-nowrap"
          >
            {activeCount} · {value.scope === 'until_disabled' ? 'On' : '1x'}
          </span>
        )}
        {isOpen ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="AI Direction"
          data-testid="ai-direction-panel"
          className={`absolute bottom-full right-0 mb-2 w-[min(92vw,420px)] rounded-xl bg-slate-900 border border-slate-700/90 shadow-2xl z-[70] flex flex-col overflow-hidden ${
            isFocusMode ? 'max-h-[70vh]' : 'max-h-[72vh]'
          }`}
        >
          {/* Header */}
          <div className="px-3.5 py-2.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs font-semibold text-slate-100 truncate">
                AI Direction
              </span>
              {isActive && (
                <span className="text-[10px] font-mono text-amber-300">
                  ({activeCount} selected)
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isActive && (
                <button
                  type="button"
                  data-testid="ai-direction-clear"
                  onClick={handleClear}
                  className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  Clear
                </button>
              )}
              <button
                type="button"
                aria-label="Close AI Direction"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Scope Toggle */}
          <div className="px-3.5 py-2.5 border-b border-slate-800/80 bg-slate-900/95 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Duration
              </span>
              <span className="text-[10px] text-slate-400">
                {value.scope === 'until_disabled'
                  ? 'Saved for this book until disabled'
                  : 'Clears automatically after next turn'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
              <button
                type="button"
                data-testid="ai-direction-scope-turn"
                onClick={() => handleScopeChange('this_turn')}
                className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                  value.scope === 'this_turn'
                    ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-slate-900'
                }`}
              >
                This turn only
              </button>
              <button
                type="button"
                data-testid="ai-direction-scope-ongoing"
                onClick={() => handleScopeChange('until_disabled')}
                className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                  value.scope === 'until_disabled'
                    ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-slate-900'
                }`}
              >
                Until disabled
              </button>
            </div>
          </div>

          {/* Scrollable Presets + Custom Instruction */}
          <div className="p-3.5 overflow-y-auto space-y-3">
            <div className="space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
                Presets (Select one or more)
              </span>
              {AI_DIRECTION_PRESETS.map((preset) => {
                const checked = value.selectedPresetIds.includes(preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    data-testid={`ai-direction-preset-${preset.id}`}
                    onClick={() => togglePreset(preset.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border text-[11px] transition-all flex items-start gap-2 cursor-pointer ${
                      checked
                        ? 'bg-amber-500/12 border-amber-400/60 text-slate-100'
                        : 'bg-slate-950/60 border-slate-800/90 text-slate-300 hover:border-slate-700 hover:bg-slate-950'
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border transition-colors ${
                        checked
                          ? 'bg-amber-400 border-amber-400 text-slate-950'
                          : 'bg-slate-900 border-slate-600'
                      }`}
                    >
                      {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                    </span>
                    <span className="leading-snug">{preset.instruction}</span>
                  </button>
                );
              })}
            </div>

            {/* Custom Instruction */}
            <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="ai-direction-custom-input"
                  className="text-[10px] font-semibold uppercase tracking-wider text-slate-400"
                >
                  Custom instruction
                </label>
                <span className="text-[10px] font-mono text-slate-500">
                  {value.customInstruction.length}/{MAX_CUSTOM_AI_DIRECTION_CHARS}
                </span>
              </div>
              <textarea
                id="ai-direction-custom-input"
                data-testid="ai-direction-custom-input"
                rows={2}
                value={value.customInstruction}
                onChange={(e) => handleCustomChange(e.target.value)}
                placeholder="e.g., Keep Draco guarded and consistent with his established personality. Do not make him friendly without believable development."
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400 resize-y leading-relaxed"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="px-3.5 py-2 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400 leading-tight">
              Supplements style &amp; pacing only — preserves Game Bible &amp; Story Bible canon.
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-100 shrink-0 cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
