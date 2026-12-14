import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  Edit3,
  Eye,
  Pin,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AiDirectionAssemblyReport,
  AiDirectionCategory,
  AiDirectionInstruction,
  AiDirectionInstructionScope,
  AiDirectionPriority,
  CharacterAsset,
  PersistentAiDirectionState,
  TemporaryAiDirectionState,
} from '../../types/vn';
import {
  AI_DIRECTION_CATEGORIES,
  AI_DIRECTION_PRESETS,
  countActivePersistentAiDirectionItems,
  countActiveTemporaryAiDirectionItems,
  createAiDirectionInstruction,
  createEmptyPersistentAiDirection,
  createEmptyTemporaryAiDirection,
  deletePersistentInstruction,
  deleteTemporaryInstruction,
  duplicatePersistentInstruction,
  duplicateTemporaryInstruction,
  estimateTokenCount,
  getActiveInstructionCountsByCategory,
  hasActivePersistentAiDirection,
  hasActiveTemporaryAiDirection,
  hasPersistentAiDirectionContent,
  reorderPersistentInstruction,
  reorderTemporaryInstruction,
  sanitizePersistentAiDirection,
  sanitizeTemporaryAiDirection,
  togglePersistentInstruction,
  toggleTemporaryInstruction,
  upsertPersistentInstruction,
  upsertTemporaryInstruction,
} from '../../services/aiDirectionService';

interface AiDirectionSelectorProps {
  persistent: PersistentAiDirectionState;
  temporary: TemporaryAiDirectionState;
  onChangePersistent: (next: PersistentAiDirectionState) => void;
  onChangeTemporary: (next: TemporaryAiDirectionState) => void;
  characters?: CharacterAsset[];
  liveReport?: AiDirectionAssemblyReport;
  onOpenPromptInspector?: () => void;
  onOpenStateChange?: (isOpen: boolean) => void;
  disabled?: boolean;
  tabIndex?: number;
  isFocusMode?: boolean;
}

interface InstructionDraft {
  id?: string;
  isTemporary: boolean;
  title: string;
  content: string;
  category: AiDirectionCategory;
  priority: AiDirectionPriority;
  scope: AiDirectionInstructionScope;
  enabled: boolean;
  characterIds: string[];
  extraCharacterNames: string;
  contextKeywordsText: string;
  turnLimit: number;
  expirationMinutes: number; // 0 = no time expiration
  existingExpiresAt?: number | null;
}

const PRIORITY_META: Record<
  AiDirectionPriority,
  { label: string; textClass: string }
> = {
  critical: { label: 'Critical', textClass: 'text-rose-300' },
  important: { label: 'Important', textClass: 'text-amber-300' },
  normal: { label: 'Normal', textClass: 'text-slate-400' },
};

function formatRemainingExpiry(expiresAt?: number | null, now: number = Date.now()): string | null {
  if (!expiresAt || expiresAt <= 0) return null;
  const diffMs = expiresAt - now;
  if (diffMs <= 0) return 'Expired';
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return `${mins}m left`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m left` : `${hrs}h left`;
}

function parseCommaList(input: string): string[] {
  return input
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const AiDirectionSelector: React.FC<AiDirectionSelectorProps> = React.memo(({
  persistent: rawPersistent,
  temporary: rawTemporary,
  onChangePersistent,
  onChangeTemporary,
  characters = [],
  liveReport,
  onOpenPromptInspector,
  onOpenStateChange,
  disabled = false,
  tabIndex,
}) => {
  const persistent = useMemo(
    () => sanitizePersistentAiDirection(rawPersistent),
    [rawPersistent]
  );
  const temporary = useMemo(
    () => sanitizeTemporaryAiDirection(rawTemporary),
    [rawTemporary]
  );

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  useEffect(() => {
    onOpenStateChange?.(isOpen);
  }, [isOpen, onOpenStateChange]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | AiDirectionInstructionScope>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | AiDirectionPriority>('all');
  const [showPresetsDrawer, setShowPresetsDrawer] = useState(false);
  const [presetModeTab, setPresetModeTab] = useState<'persistent' | 'temporary'>('persistent');
  const [expandedCategories, setExpandedCategories] = useState<
    Record<AiDirectionCategory, boolean>
  >({
    temporary_directions: true,
    story_narrative: true,
    character_behavior: true,
    world_continuity: true,
    writing_preferences: true,
    custom_instructions: true,
  });
  const [draft, setDraft] = useState<InstructionDraft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);

  const persistentActiveCount = countActivePersistentAiDirectionItems(persistent);
  const temporaryActiveCount = countActiveTemporaryAiDirectionItems(temporary);
  const isPersistentActive = hasActivePersistentAiDirection(persistent);
  const isTemporaryActive = hasActiveTemporaryAiDirection(temporary);
  const persistentHasContent = hasPersistentAiDirectionContent(persistent);
  const isAnyActive = isPersistentActive || isTemporaryActive;

  const categoryCounts = useMemo(
    () => getActiveInstructionCountsByCategory(persistent, temporary),
    [persistent, temporary]
  );

  const characterNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of characters) {
      map.set(c.id, c.name);
    }
    return map;
  }, [characters]);

  // Map live inclusion / exclusion status by instruction ID for instant transparency in the list
  const liveStatusById = useMemo(() => {
    const map = new Map<
      string,
      { status: 'included'; layer: 'core' | 'contextual' | 'temporary'; detail?: string } |
      { status: 'excluded'; reason: string }
    >();
    if (!liveReport) return map;
    for (const item of liveReport.included) {
      map.set(item.id, {
        status: 'included',
        layer: item.layer,
        detail: item.reason,
      });
    }
    for (const item of liveReport.excluded) {
      map.set(item.id, {
        status: 'excluded',
        reason: item.reason,
      });
    }
    return map;
  }, [liveReport]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (draft) {
          setDraft(null);
          setDraftError(null);
        } else {
          setIsOpen(false);
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, draft]);

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
    }
  }, [disabled, isOpen]);

  const openCreateDraft = (category: AiDirectionCategory = 'story_narrative') => {
    const isTemp = category === 'temporary_directions';
    const catMeta = AI_DIRECTION_CATEGORIES.find((c) => c.id === category);
    setDraftError(null);
    setDraft({
      isTemporary: isTemp,
      title: '',
      content: '',
      category,
      priority: isTemp ? 'important' : 'normal',
      scope: isTemp ? 'temporary' : catMeta?.defaultScope || 'book_global',
      enabled: true,
      characterIds: [],
      extraCharacterNames: '',
      contextKeywordsText: '',
      turnLimit: 1,
      expirationMinutes: 0,
      existingExpiresAt: null,
    });
    setExpandedCategories((prev) => ({ ...prev, [category]: true }));
  };

  const openEditDraft = (inst: AiDirectionInstruction, isTemporary: boolean) => {
    const registeredIds = new Set(characters.map((c) => c.id));
    const matchedIds = (inst.characterIds || []).filter((id) => registeredIds.has(id));
    const matchedNames = new Set(
      matchedIds.map((id) => (characterNameById.get(id) || '').toLowerCase())
    );
    const extraNames = (inst.characterNames || []).filter(
      (n) => !matchedNames.has(n.toLowerCase())
    );

    setDraftError(null);
    setDraft({
      id: inst.id,
      isTemporary,
      title: inst.title,
      content: inst.content,
      category: isTemporary ? 'temporary_directions' : inst.category,
      priority: inst.priority,
      scope: isTemporary ? 'temporary' : inst.scope,
      enabled: inst.enabled,
      characterIds: matchedIds,
      extraCharacterNames: extraNames.join(', '),
      contextKeywordsText: (inst.contextKeywords || []).join(', '),
      turnLimit: inst.turnLimit ?? inst.remainingTurns ?? 1,
      expirationMinutes: 0,
      existingExpiresAt: inst.expiresAt ?? null,
    });
  };

  const handleSaveDraft = () => {
    if (!draft) return;
    if (!draft.content.trim()) {
      setDraftError('Instruction content cannot be empty.');
      return;
    }

    const isTemp = draft.isTemporary || draft.category === 'temporary_directions';
    const selectedCharNames = draft.characterIds
      .map((id) => characterNameById.get(id))
      .filter((n): n is string => Boolean(n));
    const extraCharNames = parseCommaList(draft.extraCharacterNames);
    const allCharNames = Array.from(new Set([...selectedCharNames, ...extraCharNames]));
    const contextKeywords = parseCommaList(draft.contextKeywordsText);

    const expiresAt =
      isTemp && draft.expirationMinutes > 0
        ? Date.now() + draft.expirationMinutes * 60_000
        : isTemp && draft.existingExpiresAt
        ? draft.existingExpiresAt
        : null;

    const built = createAiDirectionInstruction({
      id: draft.id,
      title: draft.title.trim(),
      content: draft.content,
      category: isTemp ? 'temporary_directions' : draft.category,
      priority: draft.priority,
      scope: isTemp ? 'temporary' : draft.scope,
      enabled: draft.enabled,
      isTemporary: isTemp,
      characterIds: !isTemp && draft.scope === 'characters' ? draft.characterIds : undefined,
      characterNames: !isTemp && draft.scope === 'characters' ? allCharNames : undefined,
      contextKeywords: !isTemp && contextKeywords.length > 0 ? contextKeywords : undefined,
      turnLimit: isTemp ? Math.max(1, Math.floor(draft.turnLimit || 1)) : null,
      remainingTurns: isTemp ? Math.max(1, Math.floor(draft.turnLimit || 1)) : null,
      expiresAt,
    });

    if (isTemp) {
      onChangeTemporary(upsertTemporaryInstruction(temporary, built));
    } else {
      onChangePersistent(upsertPersistentInstruction(persistent, built));
    }

    setExpandedCategories((prev) => ({
      ...prev,
      [isTemp ? 'temporary_directions' : built.category]: true,
    }));
    setDraft(null);
    setDraftError(null);
  };

  const handleTogglePersistentMaster = () => {
    onChangePersistent({
      ...persistent,
      enabled: !persistent.enabled,
      updatedAt: Date.now(),
    });
  };

  const handleTogglePersistentPreset = (presetId: string) => {
    const exists = persistent.selectedPresetIds.includes(presetId);
    const nextPresets = exists
      ? persistent.selectedPresetIds.filter((id) => id !== presetId)
      : [...persistent.selectedPresetIds, presetId];
    const hasRemaining =
      nextPresets.length > 0 || (persistent.instructions || []).length > 0;
    const wasEmpty = !persistentHasContent;
    onChangePersistent({
      ...persistent,
      enabled: hasRemaining ? (wasEmpty ? true : persistent.enabled) : false,
      selectedPresetIds: nextPresets,
      updatedAt: Date.now(),
    });
  };

  const handleToggleTemporaryPreset = (presetId: string) => {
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

  const matchesFilters = (inst: AiDirectionInstruction, isTemp: boolean): boolean => {
    const isEffectivelyActive = isTemp
      ? inst.enabled
      : persistent.enabled && inst.enabled;
    if (statusFilter === 'active' && !isEffectivelyActive) return false;
    if (statusFilter === 'disabled' && isEffectivelyActive) return false;
    if (scopeFilter !== 'all' && inst.scope !== scopeFilter) return false;
    if (priorityFilter !== 'all' && inst.priority !== priorityFilter) return false;

    const q = deferredSearchQuery.trim().toLowerCase();
    if (q) {
      const hay = [
        inst.title,
        inst.content,
        ...(inst.characterNames || []),
        ...(inst.contextKeywords || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  const toggleAllCategories = (open: boolean) => {
    setExpandedCategories({
      temporary_directions: open,
      story_narrative: open,
      character_behavior: open,
      world_continuity: open,
      writing_preferences: open,
      custom_instructions: open,
    });
  };

  const orderedCategories = useMemo(() => {
    // Place Temporary Directions first for immediate visibility, followed by the 5 persistent categories
    const temp = AI_DIRECTION_CATEGORIES.filter((c) => c.isTemporary);
    const pers = AI_DIRECTION_CATEGORIES.filter((c) => !c.isTemporary);
    return [...temp, ...pers];
  }, []);

  const badgeLabel =
    isPersistentActive && isTemporaryActive
      ? `${persistentActiveCount} Pers · ${temporaryActiveCount} Temp`
      : isPersistentActive
      ? `${persistentActiveCount} Active`
      : isTemporaryActive
      ? `${temporaryActiveCount} Temp`
      : '';

  const activeTokens = liveReport?.estimatedTokens.activeTotal ?? 0;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        data-testid="ai-direction-trigger"
        disabled={disabled}
        tabIndex={tabIndex}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen(true)}
        title={
          isAnyActive
            ? `AI Direction Manager (${persistentActiveCount} persistent, ${temporaryActiveCount} temporary${
                activeTokens > 0 ? `, ~${activeTokens} est. tokens` : ''
              })`
            : 'Open AI Direction Manager'
        }
        className={`w-full sm:w-auto px-3 py-2.5 rounded-xl border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
          isAnyActive
            ? 'bg-amber-500/15 border-amber-400/60 text-amber-100 hover:bg-amber-500/20'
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
            className="text-[10px] font-mono tabular-nums text-amber-200 whitespace-nowrap"
          >
            · {badgeLabel}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-[85] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-5"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setIsOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="AI Direction Manager"
            data-testid="ai-direction-panel"
            className="w-full max-w-4xl max-h-[88vh] rounded-xl bg-slate-900 border border-slate-800 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-4 sm:px-5 py-3.5 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Compass className="w-4 h-4 text-amber-400 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-100 tracking-tight">
                    AI Direction Manager
                  </h2>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 font-mono tabular-nums">
                  {persistentActiveCount} persistent active · {temporaryActiveCount} temporary active
                  {liveReport
                    ? ` · ${liveReport.included.length} injected next turn (~${liveReport.estimatedTokens.activeTotal} tok)`
                    : ''}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onOpenPromptInspector && (
                  <button
                    type="button"
                    data-testid="prompt-inspector-trigger"
                    onClick={() => {
                      setIsOpen(false);
                      onOpenPromptInspector();
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Inspect Prompt</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="ai-direction-add-button"
                  onClick={() => openCreateDraft('story_narrative')}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Direction</span>
                </button>
                <button
                  type="button"
                  aria-label="Close AI Direction Manager"
                  onClick={() => setIsOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Utility Bar: Search, Filters, Master Toggle */}
            <div className="px-4 sm:px-5 py-2.5 bg-slate-900/95 border-b border-slate-800 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  data-testid="ai-direction-search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search directions, characters, keywords..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-slate-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'all' | 'active' | 'disabled')
                  }
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 focus:outline-none focus:border-slate-600"
                >
                  <option value="all">Status: All</option>
                  <option value="active">Active only</option>
                  <option value="disabled">Disabled only</option>
                </select>

                <select
                  aria-label="Filter by scope"
                  value={scopeFilter}
                  onChange={(e) =>
                    setScopeFilter(e.target.value as 'all' | AiDirectionInstructionScope)
                  }
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 focus:outline-none focus:border-slate-600"
                >
                  <option value="all">Scope: All</option>
                  <option value="book_global">Book Global</option>
                  <option value="characters">Character-Scoped</option>
                  <option value="temporary">Temporary</option>
                </select>

                <select
                  aria-label="Filter by priority"
                  value={priorityFilter}
                  onChange={(e) =>
                    setPriorityFilter(e.target.value as 'all' | AiDirectionPriority)
                  }
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 focus:outline-none focus:border-slate-600"
                >
                  <option value="all">Priority: All</option>
                  <option value="critical">Critical</option>
                  <option value="important">Important</option>
                  <option value="normal">Normal</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowPresetsDrawer((prev) => !prev)}
                  data-testid="ai-direction-presets-drawer-toggle"
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    showPresetsDrawer
                      ? 'bg-slate-800 border-slate-600 text-slate-100'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3 text-slate-400" />
                  <span>
                    Quick Presets ({persistent.selectedPresetIds.length + temporary.selectedPresetIds.length})
                  </span>
                </button>
              </div>
            </div>

            {/* Persistent Master Switch + Expand/Collapse Strip */}
            <div className="px-4 sm:px-5 py-2 bg-slate-950/60 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2.5">
                <Pin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="text-slate-300 font-medium">Persistent Book Rules:</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={persistent.enabled}
                  data-testid="ai-direction-persistent-toggle"
                  onClick={handleTogglePersistentMaster}
                  className={`px-2 py-0.5 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                    persistent.enabled
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {persistent.enabled ? 'Enabled' : 'Paused'}
                </button>
                {persistentHasContent && (
                  <button
                    type="button"
                    data-testid="ai-direction-persistent-clear"
                    onClick={() => onChangePersistent(createEmptyPersistentAiDirection())}
                    className="text-slate-500 hover:text-rose-300 transition-colors cursor-pointer"
                  >
                    Clear persistent
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3 text-slate-400">
                <button
                  type="button"
                  onClick={() => toggleAllCategories(true)}
                  className="hover:text-slate-200 transition-colors cursor-pointer"
                >
                  Expand all
                </button>
                <span className="text-slate-700">·</span>
                <button
                  type="button"
                  onClick={() => toggleAllCategories(false)}
                  className="hover:text-slate-200 transition-colors cursor-pointer"
                >
                  Collapse all
                </button>
              </div>
            </div>

            {/* Main Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Collapsible Quick-Control Presets Drawer */}
              {showPresetsDrawer && (
                <section className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-slate-100">
                        Quick-Control Presets
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Toggle reusable baseline rules for either Persistent (Layer A Core) or Temporary (Layer C) guidance.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setPresetModeTab('persistent')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                          presetModeTab === 'persistent'
                            ? 'bg-emerald-500/20 text-emerald-200'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Persistent ({persistent.selectedPresetIds.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPresetModeTab('temporary')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                          presetModeTab === 'temporary'
                            ? 'bg-amber-500/20 text-amber-200'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Temporary 1-Turn ({temporary.selectedPresetIds.length})
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {AI_DIRECTION_PRESETS.map((preset) => {
                      const isPersTab = presetModeTab === 'persistent';
                      const checked = isPersTab
                        ? persistent.selectedPresetIds.includes(preset.id)
                        : temporary.selectedPresetIds.includes(preset.id);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          data-testid={`ai-direction-${presetModeTab}-preset-${preset.id}`}
                          onClick={() =>
                            isPersTab
                              ? handleTogglePersistentPreset(preset.id)
                              : handleToggleTemporaryPreset(preset.id)
                          }
                          title={preset.instruction}
                          className={`text-left px-2.5 py-2 rounded-lg border text-[11px] transition-colors flex items-start gap-2 cursor-pointer ${
                            checked
                              ? isPersTab
                                ? 'bg-emerald-500/10 border-emerald-500/40 text-slate-100'
                                : 'bg-amber-500/10 border-amber-500/40 text-slate-100'
                              : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <span
                            className={`mt-0.5 w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? isPersTab
                                  ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                                  : 'bg-amber-400 border-amber-400 text-slate-950'
                                : 'bg-slate-950 border-slate-600'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <span className="leading-snug">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Inline Create / Edit Editor */}
              {draft && (
                <section
                  data-testid="ai-direction-editor"
                  className={`rounded-xl border p-4 space-y-3 ${
                    draft.isTemporary
                      ? 'border-amber-500/40 bg-amber-950/15'
                      : 'border-slate-700 bg-slate-950/90'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-100">
                      {draft.id ? 'Edit Direction' : 'New Direction'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(null);
                        setDraftError(null);
                      }}
                      className="text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Title
                      </label>
                      <input
                        type="text"
                        data-testid="ai-direction-draft-title"
                        value={draft.title}
                        onChange={(e) =>
                          setDraft({ ...draft, title: e.target.value })
                        }
                        placeholder="Short recognizable title (e.g., Keep Maya skeptical of strangers)"
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Category
                      </label>
                      <select
                        data-testid="ai-direction-draft-category"
                        value={draft.category}
                        onChange={(e) => {
                          const nextCat = e.target.value as AiDirectionCategory;
                          const isTemp = nextCat === 'temporary_directions';
                          const meta = AI_DIRECTION_CATEGORIES.find((c) => c.id === nextCat);
                          setDraft({
                            ...draft,
                            category: nextCat,
                            isTemporary: isTemp,
                            scope: isTemp
                              ? 'temporary'
                              : draft.scope === 'temporary'
                              ? meta?.defaultScope || 'book_global'
                              : draft.scope,
                          });
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                      >
                        {AI_DIRECTION_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Priority
                      </label>
                      <select
                        data-testid="ai-direction-draft-priority"
                        value={draft.priority}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            priority: e.target.value as AiDirectionPriority,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                      >
                        <option value="normal">Normal</option>
                        <option value="important">Important</option>
                        <option value="critical">Critical</option>
                      </select>
                    </div>

                    {!draft.isTemporary ? (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Scope & Assembly Layer
                        </label>
                        <select
                          data-testid="ai-direction-draft-scope"
                          value={draft.scope}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              scope: e.target.value as AiDirectionInstructionScope,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                        >
                          <option value="book_global">Book Global (Layer A Core)</option>
                          <option value="characters">Specific Character(s) (Layer B Contextual)</option>
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Turn Limit
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          data-testid="ai-direction-draft-turn-limit"
                          value={draft.turnLimit}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              turnLimit: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    )}

                    {draft.isTemporary ? (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Optional Expiration
                        </label>
                        <select
                          value={draft.expirationMinutes}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              expirationMinutes: Number(e.target.value) || 0,
                              existingExpiresAt: null,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                        >
                          <option value={0}>
                            {draft.existingExpiresAt
                              ? `Keep existing (${formatRemainingExpiry(draft.existingExpiresAt)})`
                              : 'Turn limit only'}
                          </option>
                          <option value={15}>Expire in 15 minutes</option>
                          <option value={60}>Expire in 1 hour</option>
                          <option value={240}>Expire in 4 hours</option>
                          <option value={1440}>Expire in 24 hours</option>
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Context Keywords (optional)
                        </label>
                        <input
                          type="text"
                          value={draft.contextKeywordsText}
                          onChange={(e) =>
                            setDraft({ ...draft, contextKeywordsText: e.target.value })
                          }
                          placeholder="e.g., tavern, combat, interrogation"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    )}
                  </div>

                  {/* Character Target Selector when scope === 'characters' */}
                  {!draft.isTemporary && draft.scope === 'characters' && (
                    <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-3 space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                        <Users className="w-3.5 h-3.5 text-sky-400" />
                        <span>Target Characters (injected only when present or referenced)</span>
                      </div>
                      {characters.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {characters.map((ch) => {
                            const selected = draft.characterIds.includes(ch.id);
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                onClick={() => {
                                  const next = selected
                                    ? draft.characterIds.filter((id) => id !== ch.id)
                                    : [...draft.characterIds, ch.id];
                                  setDraft({ ...draft, characterIds: next });
                                }}
                                className={`px-2 py-1 rounded-md border text-[11px] transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                {ch.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <input
                        type="text"
                        value={draft.extraCharacterNames}
                        onChange={(e) =>
                          setDraft({ ...draft, extraCharacterNames: e.target.value })
                        }
                        placeholder="Additional character names (comma-separated, for minor or off-stage cast)"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                      />
                    </div>
                  )}

                  {/* Full Content Textarea (NO 1,500-char limit) */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-medium text-slate-400">
                        Instruction Content
                      </label>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {draft.content.length.toLocaleString()} chars · ~
                        {estimateTokenCount(draft.content)} tok
                      </span>
                    </div>
                    <textarea
                      data-testid="ai-direction-draft-content"
                      rows={4}
                      value={draft.content}
                      onChange={(e) => {
                        setDraft({ ...draft, content: e.target.value });
                        if (draftError) setDraftError(null);
                      }}
                      placeholder="Write detailed guidance with no 1,500-character limit. Specific, well-scoped instructions save tokens by loading only when relevant..."
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400 resize-y leading-relaxed"
                    />
                    {draftError && (
                      <p className="text-[11px] text-rose-400 mt-1">{draftError}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.enabled}
                        onChange={(e) =>
                          setDraft({ ...draft, enabled: e.target.checked })
                        }
                        className="rounded border-slate-600 bg-slate-900 text-amber-400 focus:ring-0"
                      />
                      <span>Enabled immediately</span>
                    </label>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDraft(null);
                          setDraftError(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-testid="ai-direction-draft-save"
                        onClick={handleSaveDraft}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer"
                      >
                        {draft.id ? 'Save Changes' : 'Add Direction'}
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Categorized Instruction Sections */}
              <div className="space-y-2.5">
                {orderedCategories.map((cat) => {
                  const isTempCat = cat.isTemporary;
                  const allInCategory = isTempCat
                    ? temporary.instructions || []
                    : (persistent.instructions || []).filter((i) => i.category === cat.id);
                  const visibleItems = allInCategory.filter((i) =>
                    matchesFilters(i, isTempCat)
                  );
                  const activePresetsInCat = isTempCat
                    ? temporary.selectedPresetIds
                        .map((id) => AI_DIRECTION_PRESETS.find((p) => p.id === id))
                        .filter((p): p is NonNullable<typeof p> => Boolean(p))
                    : persistent.selectedPresetIds
                        .map((id) => AI_DIRECTION_PRESETS.find((p) => p.id === id))
                        .filter(
                          (p): p is NonNullable<typeof p> =>
                            p !== undefined && (p.category || 'custom_instructions') === cat.id
                        );
                  const isExpanded = expandedCategories[cat.id];
                  const counts = categoryCounts[cat.id] || { active: 0, total: 0 };

                  return (
                    <section
                      key={cat.id}
                      data-testid={`ai-direction-category-${cat.id}`}
                      className={`rounded-xl border overflow-hidden ${
                        isTempCat
                          ? 'border-amber-500/35 bg-amber-950/10'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      {/* Category Header */}
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-900/40 transition-colors">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCategories((prev) => ({
                              ...prev,
                              [cat.id]: !prev[cat.id],
                            }))
                          }
                          className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          {isTempCat && (
                            <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                          <span
                            className={`text-xs font-semibold truncate ${
                              isTempCat ? 'text-amber-200' : 'text-slate-100'
                            }`}
                          >
                            {cat.label}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                            {counts.active}/{counts.total} active
                          </span>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {isTempCat && isTemporaryActive && (
                            <button
                              type="button"
                              data-testid="ai-direction-temporary-clear"
                              onClick={() =>
                                onChangeTemporary(createEmptyTemporaryAiDirection())
                              }
                              className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] text-slate-300 flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              <span>Clear temp</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openCreateDraft(cat.id)}
                            className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 hover:text-slate-100 flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add</span>
                          </button>
                        </div>
                      </div>

                      {/* Category Body */}
                      {isExpanded && (
                        <div className="border-t border-slate-800/80 divide-y divide-slate-800/70">
                          {visibleItems.length === 0 && activePresetsInCat.length === 0 ? (
                            <div className="px-4 py-3 text-[11px] text-slate-500 flex items-center justify-between gap-2">
                              <span>
                                {allInCategory.length > 0
                                  ? 'No directions match current filters.'
                                  : cat.description}
                              </span>
                            </div>
                          ) : (
                            <>
                              {visibleItems.map((inst, idx) => {
                                const priorityMeta = PRIORITY_META[inst.priority];
                                const liveStatus = liveStatusById.get(inst.id);
                                const targetNames = Array.from(
                                  new Set([
                                    ...(inst.characterIds || [])
                                      .map((id) => characterNameById.get(id))
                                      .filter((n): n is string => Boolean(n)),
                                    ...(inst.characterNames || []),
                                  ])
                                );
                                const expiryText = formatRemainingExpiry(inst.expiresAt);
                                const estTok = estimateTokenCount(inst.content);
                                const isMuted =
                                  !inst.enabled || (!isTempCat && !persistent.enabled);

                                return (
                                  <div
                                    key={inst.id}
                                    data-testid={`ai-direction-item-${inst.id}`}
                                    className={`px-3.5 py-2.5 flex items-start gap-3 transition-colors ${
                                      isMuted ? 'opacity-60' : ''
                                    }`}
                                  >
                                    {/* Enable / Disable toggle */}
                                    <button
                                      type="button"
                                      role="checkbox"
                                      aria-checked={inst.enabled}
                                      aria-label={`Toggle ${inst.title}`}
                                      onClick={() =>
                                        isTempCat
                                          ? onChangeTemporary(
                                              toggleTemporaryInstruction(temporary, inst.id)
                                            )
                                          : onChangePersistent(
                                              togglePersistentInstruction(persistent, inst.id)
                                            )
                                      }
                                      className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors cursor-pointer ${
                                        inst.enabled
                                          ? isTempCat
                                            ? 'bg-amber-400 border-amber-400 text-slate-950'
                                            : 'bg-emerald-400 border-emerald-400 text-slate-950'
                                          : 'bg-slate-950 border-slate-600'
                                      }`}
                                    >
                                      {inst.enabled && (
                                        <Check className="w-3 h-3 stroke-[3]" />
                                      )}
                                    </button>

                                    {/* Content & Metadata */}
                                    <div className="flex-1 min-w-0 space-y-1">
                                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                        <span className="text-xs font-medium text-slate-100">
                                          {inst.title}
                                        </span>
                                        <span
                                          className={`text-[10px] font-medium ${priorityMeta.textClass}`}
                                        >
                                          {priorityMeta.label}
                                        </span>
                                        <span className="text-[10px] text-slate-500">·</span>
                                        <span className="text-[10px] text-slate-400">
                                          {isTempCat
                                            ? `Temporary (${inst.remainingTurns ?? inst.turnLimit ?? 1} turn${
                                                (inst.remainingTurns ?? inst.turnLimit ?? 1) === 1
                                                  ? ''
                                                  : 's'
                                              } left${expiryText ? `, ${expiryText}` : ''})`
                                            : inst.scope === 'characters'
                                            ? `Characters: ${
                                                targetNames.length > 0
                                                  ? targetNames.join(', ')
                                                  : 'Unspecified'
                                              }`
                                            : inst.contextKeywords &&
                                              inst.contextKeywords.length > 0
                                            ? `Contextual (${inst.contextKeywords.join(', ')})`
                                            : 'Book Global'}
                                        </span>
                                        <span className="text-[10px] text-slate-500">·</span>
                                        <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                          ~{estTok} tok
                                        </span>
                                        {liveStatus && (
                                          <>
                                            <span className="text-[10px] text-slate-600">·</span>
                                            <span
                                              className={`text-[10px] ${
                                                liveStatus.status === 'included'
                                                  ? liveStatus.layer === 'core'
                                                    ? 'text-emerald-400'
                                                    : liveStatus.layer === 'contextual'
                                                    ? 'text-sky-400'
                                                    : 'text-amber-300'
                                                  : 'text-slate-500'
                                              }`}
                                            >
                                              {liveStatus.status === 'included'
                                                ? liveStatus.layer === 'core'
                                                  ? 'Core (System)'
                                                  : liveStatus.layer === 'contextual'
                                                  ? 'Matched (User)'
                                                  : 'Active Temp (User)'
                                                : `Excluded: ${liveStatus.reason}`}
                                            </span>
                                          </>
                                        )}
                                      </div>

                                      <p className="text-[11px] text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                                        {inst.content}
                                      </p>
                                    </div>

                                    {/* Row Controls */}
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      <button
                                        type="button"
                                        title="Move up"
                                        disabled={idx === 0}
                                        onClick={() =>
                                          isTempCat
                                            ? onChangeTemporary(
                                                reorderTemporaryInstruction(
                                                  temporary,
                                                  inst.id,
                                                  'up'
                                                )
                                              )
                                            : onChangePersistent(
                                                reorderPersistentInstruction(
                                                  persistent,
                                                  inst.id,
                                                  'up',
                                                  cat.id
                                                )
                                              )
                                        }
                                        className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                                      >
                                        <ArrowUp className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Move down"
                                        disabled={idx === visibleItems.length - 1}
                                        onClick={() =>
                                          isTempCat
                                            ? onChangeTemporary(
                                                reorderTemporaryInstruction(
                                                  temporary,
                                                  inst.id,
                                                  'down'
                                                )
                                              )
                                            : onChangePersistent(
                                                reorderPersistentInstruction(
                                                  persistent,
                                                  inst.id,
                                                  'down',
                                                  cat.id
                                                )
                                              )
                                        }
                                        className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                                      >
                                        <ArrowDown className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Edit"
                                        onClick={() => openEditDraft(inst, isTempCat)}
                                        className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Duplicate"
                                        onClick={() =>
                                          isTempCat
                                            ? onChangeTemporary(
                                                duplicateTemporaryInstruction(
                                                  temporary,
                                                  inst.id
                                                )
                                              )
                                            : onChangePersistent(
                                                duplicatePersistentInstruction(
                                                  persistent,
                                                  inst.id
                                                )
                                              )
                                        }
                                        className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                                      >
                                        <Copy className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Delete"
                                        onClick={() =>
                                          isTempCat
                                            ? onChangeTemporary(
                                                deleteTemporaryInstruction(
                                                  temporary,
                                                  inst.id
                                                )
                                              )
                                            : onChangePersistent(
                                                deletePersistentInstruction(
                                                  persistent,
                                                  inst.id
                                                )
                                              )
                                        }
                                        className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}

                              {/* Active Quick Presets assigned to this category */}
                              {activePresetsInCat.map((preset) => (
                                <div
                                  key={`preset_${preset.id}`}
                                  className={`px-3.5 py-2 flex items-center justify-between gap-3 bg-slate-900/30 ${
                                    !isTempCat && !persistent.enabled ? 'opacity-60' : ''
                                  }`}
                                >
                                  <div className="min-w-0 flex items-center gap-2 text-[11px]">
                                    <Check
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        isTempCat ? 'text-amber-400' : 'text-emerald-400'
                                      }`}
                                    />
                                    <span className="text-slate-200 truncate">
                                      {preset.label}
                                    </span>
                                    <span className="text-[10px] text-slate-500 shrink-0">
                                      · Quick Preset · ~{estimateTokenCount(preset.instruction)} tok
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isTempCat
                                        ? handleToggleTemporaryPreset(preset.id)
                                        : handleTogglePersistentPreset(preset.id)
                                    }
                                    className="text-[10px] text-slate-400 hover:text-rose-300 cursor-pointer shrink-0"
                                  >
                                    Remove
                                  </button>
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="px-4 sm:px-5 py-2.5 bg-slate-950/90 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400">
                Core book rules load once in the system prompt; character & temporary rules load dynamically in the turn prompt.
              </span>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
