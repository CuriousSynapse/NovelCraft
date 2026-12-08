import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Pin,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  PersistentAiDirectionState,
  TemporaryAiDirectionState,
} from '../../types/vn';
import {
  AI_DIRECTION_PRESETS,
  MAX_CUSTOM_AI_DIRECTION_CHARS,
  countActivePersistentAiDirectionItems,
  countActiveTemporaryAiDirectionItems,
  createEmptyPersistentAiDirection,
  createEmptyTemporaryAiDirection,
  hasActivePersistentAiDirection,
  hasActiveTemporaryAiDirection,
  hasPersistentAiDirectionContent,
} from '../../services/aiDirectionService';

interface AiDirectionSelectorProps {
  persistent: PersistentAiDirectionState;
  temporary: TemporaryAiDirectionState;
  onChangePersistent: (next: PersistentAiDirectionState) => void;
  onChangeTemporary: (next: TemporaryAiDirectionState) => void;
  disabled?: boolean;
  tabIndex?: number;
  isFocusMode?: boolean;
}

export const AiDirectionSelector: React.FC<AiDirectionSelectorProps> = ({
  persistent,
  temporary,
  onChangePersistent,
  onChangeTemporary,
  disabled = false,
  tabIndex,
  isFocusMode = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [showTemporaryPresets, setShowTemporaryPresets] = useState(false);
  const [showPersistentPresets, setShowPersistentPresets] = useState(true);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const persistentActiveCount = countActivePersistentAiDirectionItems(persistent);
  const temporaryActiveCount = countActiveTemporaryAiDirectionItems(temporary);
  const isPersistentActive = hasActivePersistentAiDirection(persistent);
  const isTemporaryActive = hasActiveTemporaryAiDirection(temporary);
  const persistentHasContent = hasPersistentAiDirectionContent(persistent);
  const isAnyActive = isPersistentActive || isTemporaryActive;
  const totalActiveCount = persistentActiveCount + temporaryActiveCount;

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

  // --- Temporary ("This turn only") independent handlers ---
  const toggleTemporaryPreset = (presetId: string) => {
    const exists = temporary.selectedPresetIds.includes(presetId);
    const nextPresets = exists
      ? temporary.selectedPresetIds.filter((id) => id !== presetId)
      : [...temporary.selectedPresetIds, presetId];

    onChangeTemporary({
      ...temporary,
      selectedPresetIds: nextPresets,
      updatedAt: Date.now(),
    });
  };

  const handleTemporaryCustomChange = (text: string) => {
    onChangeTemporary({
      ...temporary,
      customInstruction: text.slice(0, MAX_CUSTOM_AI_DIRECTION_CHARS),
      updatedAt: Date.now(),
    });
  };

  const handleClearTemporary = () => {
    onChangeTemporary(createEmptyTemporaryAiDirection());
  };

  // --- Persistent ("Until disabled") independent handlers ---
  const handleTogglePersistentEnabled = () => {
    onChangePersistent({
      ...persistent,
      enabled: !persistent.enabled,
      updatedAt: Date.now(),
    });
  };

  const togglePersistentPreset = (presetId: string) => {
    const exists = persistent.selectedPresetIds.includes(presetId);
    const nextPresets = exists
      ? persistent.selectedPresetIds.filter((id) => id !== presetId)
      : [...persistent.selectedPresetIds, presetId];
    const willHaveContent =
      nextPresets.length > 0 || persistent.customInstruction.trim().length > 0;
    const wasEmpty = !persistentHasContent;

    onChangePersistent({
      ...persistent,
      enabled: willHaveContent ? (wasEmpty ? true : persistent.enabled) : false,
      selectedPresetIds: nextPresets,
      updatedAt: Date.now(),
    });
  };

  const handlePersistentCustomChange = (text: string) => {
    const clamped = text.slice(0, MAX_CUSTOM_AI_DIRECTION_CHARS);
    const willHaveContent =
      persistent.selectedPresetIds.length > 0 || clamped.trim().length > 0;
    const wasEmpty = !persistentHasContent;

    onChangePersistent({
      ...persistent,
      enabled: willHaveContent ? (wasEmpty ? true : persistent.enabled) : false,
      customInstruction: clamped,
      updatedAt: Date.now(),
    });
  };

  const handleClearPersistent = () => {
    onChangePersistent(createEmptyPersistentAiDirection());
  };

  const badgeLabel =
    isPersistentActive && isTemporaryActive
      ? `On (${persistentActiveCount}) + 1x (${temporaryActiveCount})`
      : isPersistentActive
      ? `${persistentActiveCount} · On`
      : isTemporaryActive
      ? `${temporaryActiveCount} · 1x`
      : '';

  const tooltipTitle = isAnyActive
    ? `AI Direction active (${[
        isPersistentActive ? `Until disabled: ${persistentActiveCount}` : null,
        isTemporaryActive ? `This turn only: ${temporaryActiveCount}` : null,
      ]
        .filter(Boolean)
        .join(' · ')})`
    : 'Add optional AI Direction (independent This turn only and Until disabled settings)';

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
        title={tooltipTitle}
        className={`w-full sm:w-auto px-3 py-2.5 rounded-xl border text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
          isAnyActive
            ? 'bg-amber-500/15 border-amber-400/70 text-amber-200 hover:bg-amber-500/20 shadow-sm'
            : isOpen
            ? 'bg-slate-800 border-amber-400/60 text-slate-100'
            : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500 hover:text-slate-100'
        }`}
      >
        <Compass
          className={`w-3.5 h-3.5 shrink-0 ${
            isAnyActive ? 'text-amber-300' : 'text-slate-400'
          }`}
        />
        <span className="whitespace-nowrap">AI Direction</span>
        {isAnyActive && (
          <span
            data-testid="ai-direction-badge"
            className="px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/40 text-[10px] font-mono text-amber-200 whitespace-nowrap"
          >
            {badgeLabel}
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
          className={`absolute bottom-full right-0 mb-2 w-[min(94vw,460px)] rounded-xl bg-slate-900 border border-slate-700/90 shadow-2xl z-[70] flex flex-col overflow-hidden ${
            isFocusMode ? 'max-h-[74vh]' : 'max-h-[76vh]'
          }`}
        >
          {/* Header */}
          <div className="px-3.5 py-2.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs font-semibold text-slate-100 truncate">
                AI Direction
              </span>
              {isAnyActive && (
                <span className="text-[10px] font-mono text-amber-300">
                  ({totalActiveCount} active)
                </span>
              )}
            </div>
            <button
              type="button"
              aria-label="Close AI Direction"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Scrollable Independent Dual-Mode Body */}
          <div className="p-3.5 overflow-y-auto space-y-4">
            {/* ===============================================================
                MODE 1: THIS TURN ONLY (Independent Temporary State)
                =============================================================== */}
            <section
              data-testid="ai-direction-temporary-section"
              className="rounded-xl border border-amber-500/30 bg-slate-950/70 p-3 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="text-xs font-semibold text-amber-200">
                      This turn only
                    </span>
                    {isTemporaryActive && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-mono text-amber-200">
                        {temporaryActiveCount} active
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                    Applies only to the next successful generation, then clears automatically.
                  </p>
                </div>
                {isTemporaryActive && (
                  <button
                    type="button"
                    data-testid="ai-direction-temporary-clear"
                    onClick={handleClearTemporary}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 hover:text-white flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    Clear
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="ai-direction-temporary-input"
                    className="text-[10px] font-semibold uppercase tracking-wider text-slate-400"
                  >
                    Temporary instruction
                  </label>
                  <span className="text-[10px] font-mono text-slate-500">
                    {temporary.customInstruction.length}/{MAX_CUSTOM_AI_DIRECTION_CHARS}
                  </span>
                </div>
                <textarea
                  id="ai-direction-temporary-input"
                  data-testid="ai-direction-temporary-input"
                  rows={2}
                  value={temporary.customInstruction}
                  onChange={(e) => handleTemporaryCustomChange(e.target.value)}
                  placeholder="One-turn guidance for the next reply only (never overwrites Until disabled)..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400 resize-y leading-relaxed"
                />
              </div>

              <div>
                <button
                  type="button"
                  data-testid="ai-direction-temporary-presets-toggle"
                  onClick={() => setShowTemporaryPresets((prev) => !prev)}
                  className="text-[10px] font-medium text-slate-400 hover:text-amber-200 flex items-center gap-1 cursor-pointer"
                >
                  {showTemporaryPresets ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronUp className="w-3 h-3" />
                  )}
                  <span>
                    One-turn presets
                    {temporary.selectedPresetIds.length > 0
                      ? ` (${temporary.selectedPresetIds.length} selected)`
                      : ''}
                  </span>
                </button>
                {showTemporaryPresets && (
                  <div className="mt-2 space-y-1">
                    {AI_DIRECTION_PRESETS.map((preset) => {
                      const checked = temporary.selectedPresetIds.includes(preset.id);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          data-testid={`ai-direction-temporary-preset-${preset.id}`}
                          onClick={() => toggleTemporaryPreset(preset.id)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-[11px] transition-all flex items-start gap-2 cursor-pointer ${
                            checked
                              ? 'bg-amber-500/15 border-amber-400/60 text-slate-100'
                              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-900'
                          }`}
                        >
                          <span
                            className={`mt-0.5 w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border transition-colors ${
                              checked
                                ? 'bg-amber-400 border-amber-400 text-slate-950'
                                : 'bg-slate-950 border-slate-600'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <span className="leading-snug">{preset.instruction}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* ===============================================================
                MODE 2: UNTIL DISABLED (Independent Persistent State)
                =============================================================== */}
            <section
              data-testid="ai-direction-persistent-section"
              className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                isPersistentActive
                  ? 'border-emerald-500/45 bg-emerald-950/20'
                  : 'border-slate-700/80 bg-slate-950/70'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Pin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="text-xs font-semibold text-emerald-200">
                      Until disabled
                    </span>
                    {isPersistentActive ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[10px] font-mono text-emerald-200">
                        Active · {persistentActiveCount}
                      </span>
                    ) : persistentHasContent ? (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-400">
                        Paused
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                    Saved for this book and applied on every turn until you disable or clear it.
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={persistent.enabled}
                    data-testid="ai-direction-persistent-toggle"
                    onClick={handleTogglePersistentEnabled}
                    className={`px-2 py-1 rounded-md border text-[10px] font-semibold transition-colors cursor-pointer ${
                      persistent.enabled
                        ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200 hover:bg-emerald-500/35'
                        : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {persistent.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                  {persistentHasContent && (
                    <button
                      type="button"
                      data-testid="ai-direction-persistent-clear"
                      onClick={handleClearPersistent}
                      className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {persistentHasContent && !persistent.enabled && (
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-700/80 text-[10px] text-slate-300">
                  Persistent direction is currently disabled. Toggle <span className="font-semibold text-emerald-300">Enabled</span> to include it in generations again.
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="ai-direction-persistent-input"
                    className="text-[10px] font-semibold uppercase tracking-wider text-slate-400"
                  >
                    Persistent instruction
                  </label>
                  <span className="text-[10px] font-mono text-slate-500">
                    {persistent.customInstruction.length}/{MAX_CUSTOM_AI_DIRECTION_CHARS}
                  </span>
                </div>
                <textarea
                  id="ai-direction-persistent-input"
                  data-testid="ai-direction-persistent-input"
                  rows={2}
                  value={persistent.customInstruction}
                  onChange={(e) => handlePersistentCustomChange(e.target.value)}
                  placeholder="Ongoing guidance kept across turns, scenes, and navigation..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 resize-y leading-relaxed"
                />
              </div>

              <div>
                <button
                  type="button"
                  data-testid="ai-direction-persistent-presets-toggle"
                  onClick={() => setShowPersistentPresets((prev) => !prev)}
                  className="text-[10px] font-medium text-slate-400 hover:text-emerald-200 flex items-center gap-1 cursor-pointer"
                >
                  {showPersistentPresets ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronUp className="w-3 h-3" />
                  )}
                  <span>
                    Persistent presets
                    {persistent.selectedPresetIds.length > 0
                      ? ` (${persistent.selectedPresetIds.length} selected)`
                      : ''}
                  </span>
                </button>
                {showPersistentPresets && (
                  <div className="mt-2 space-y-1">
                    {AI_DIRECTION_PRESETS.map((preset) => {
                      const checked = persistent.selectedPresetIds.includes(preset.id);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          data-testid={`ai-direction-persistent-preset-${preset.id}`}
                          onClick={() => togglePersistentPreset(preset.id)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-[11px] transition-all flex items-start gap-2 cursor-pointer ${
                            checked
                              ? 'bg-emerald-500/15 border-emerald-400/60 text-slate-100'
                              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-900'
                          }`}
                        >
                          <span
                            className={`mt-0.5 w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border transition-colors ${
                              checked
                                ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                                : 'bg-slate-950 border-slate-600'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <span className="leading-snug">{preset.instruction}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Footer */}
          <div className="px-3.5 py-2 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400 leading-tight">
              Both modes combine automatically when active without modifying each other.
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
