import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Filter,
  Layers,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  AiDirectionAssemblyReport,
  AiRequestDiagnostics,
  AssembledPromptSnapshot,
  CanonFactsAssemblyReport,
  CanonFactSourceKind,
  ProviderUsageMetrics,
} from '../../types/vn';
import { AI_DIRECTION_CATEGORIES } from '../../services/aiDirectionService';
import { CANON_AUTHORITY_TIERS_SUMMARY } from '../../services/canonFactsAuthority';

interface PromptInspectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeProvider: 'gemini' | 'deepseek';
  activeModel: string;
  liveReport: AiDirectionAssemblyReport;
  liveCanonFactsReport?: CanonFactsAssemblyReport | null;
  lastDiagnostics?: AiRequestDiagnostics | null;
}

const CATEGORY_LABEL_MAP = new Map(
  AI_DIRECTION_CATEGORIES.map((c) => [c.id, c.label])
);

const LAYER_LABELS: Record<'core' | 'contextual' | 'temporary', { title: string; subtitle: string; accent: string }> = {
  core: {
    title: 'Layer A · Core Directions',
    subtitle: 'Placed once in the stable System Prompt prefix for provider caching',
    accent: 'text-emerald-300',
  },
  contextual: {
    title: 'Layer B · Contextual Directions',
    subtitle: 'Matched deterministically to characters/context present in this turn (User Prompt only)',
    accent: 'text-sky-300',
  },
  temporary: {
    title: 'Layer C · Temporary Directions',
    subtitle: 'Active turn-limited or time-limited guidance (User Prompt only)',
    accent: 'text-amber-300',
  },
};

const SOURCE_KIND_LABELS: Record<CanonFactSourceKind, string> = {
  book_canon_rule: 'Book Canon Rule',
  book_au_override: 'Book AU Override',
  universe_canon_entry: 'Universe Canon',
  story_bible_extracted: 'Story Bible',
  codex_character: 'Codex Character',
  codex_relationship: 'Codex Relationship',
  codex_world_lore: 'Codex World & Lore',
  codex_timeline_event: 'Codex Timeline',
  codex_general_fact: 'Codex Canon Fact',
};

export const PromptInspectorModal: React.FC<PromptInspectorModalProps> = React.memo(({
  isOpen,
  onClose,
  activeProvider,
  activeModel,
  liveReport,
  liveCanonFactsReport,
  lastDiagnostics,
}) => {
  const hasLastRequest = Boolean(
    lastDiagnostics?.aiDirectionReport ||
      lastDiagnostics?.assembledPromptSnapshot ||
      lastDiagnostics?.canonFactsReport
  );
  const [viewMode, setViewMode] = useState<'last_sent' | 'live_next'>(
    hasLastRequest ? 'last_sent' : 'live_next'
  );
  const [inspectorSection, setInspectorSection] = useState<'directions' | 'canon_facts'>(
    'directions'
  );
  const [showRawBlocks, setShowRawBlocks] = useState(false);
  const [showRawCanonBlock, setShowRawCanonBlock] = useState(false);
  const [showExcludedCanon, setShowExcludedCanon] = useState(false);

  const activeReport: AiDirectionAssemblyReport = useMemo(() => {
    if (viewMode === 'last_sent' && lastDiagnostics?.aiDirectionReport) {
      return lastDiagnostics.aiDirectionReport;
    }
    return liveReport;
  }, [viewMode, lastDiagnostics, liveReport]);

  const activeCanonReport: CanonFactsAssemblyReport | null = useMemo(() => {
    if (viewMode === 'last_sent' && lastDiagnostics?.canonFactsReport) {
      return lastDiagnostics.canonFactsReport;
    }
    return liveCanonFactsReport || null;
  }, [viewMode, lastDiagnostics, liveCanonFactsReport]);

  const activeSnapshot: AssembledPromptSnapshot | undefined =
    viewMode === 'last_sent' ? lastDiagnostics?.assembledPromptSnapshot : undefined;
  const activeUsage: ProviderUsageMetrics | undefined =
    viewMode === 'last_sent' ? lastDiagnostics?.providerUsage : undefined;

  const displayProvider: 'gemini' | 'deepseek' =
    viewMode === 'last_sent' && lastDiagnostics?.provider
      ? lastDiagnostics.provider === 'gemini'
        ? 'gemini'
        : 'deepseek'
      : activeProvider;

  const displayModel =
    viewMode === 'last_sent' && lastDiagnostics?.model ? lastDiagnostics.model : activeModel;

  const groupedIncluded = useMemo(() => {
    return {
      core: activeReport.included.filter((i) => i.layer === 'core'),
      contextual: activeReport.included.filter((i) => i.layer === 'contextual'),
      temporary: activeReport.included.filter((i) => i.layer === 'temporary'),
    };
  }, [activeReport]);

  const groupedCanonIncluded = useMemo(() => {
    if (!activeCanonReport) {
      return { bookAuthoritative: [], universeReference: [] };
    }
    return {
      bookAuthoritative: activeCanonReport.included.filter((i) => i.authorityTier <= 2),
      universeReference: activeCanonReport.included.filter((i) => i.authorityTier > 2),
    };
  }, [activeCanonReport]);

  if (!isOpen) return null;

  const totalEstimatedPromptTokens =
    activeUsage?.promptTokens ??
    activeSnapshot?.totalPromptTokensEst ??
    lastDiagnostics?.promptBreakdown?.estimatedTotalPromptTokens ??
    (lastDiagnostics?.promptBreakdown?.totalPromptChars
      ? Math.ceil(lastDiagnostics.promptBreakdown.totalPromptChars / 3.85)
      : undefined);

  const directionTokens = activeReport.estimatedTokens.activeTotal;
  const fullSetTokens = activeReport.estimatedTokens.fullSetTotal;
  const legacyDuplicatedTokens = activeReport.estimatedTokens.legacyDuplicatedTotal;
  const savedVsFull = activeReport.estimatedTokens.tokensSavedVsFull;
  const savedPctVsFull = activeReport.estimatedTokens.percentSavedVsFull;
  const savedVsLegacy = activeReport.estimatedTokens.tokensSavedVsLegacy;
  const savedPctVsLegacy = activeReport.estimatedTokens.percentSavedVsLegacy;

  const maxCompareTokens = Math.max(1, fullSetTokens, legacyDuplicatedTokens, directionTokens);
  const canonConflictCount = activeCanonReport?.conflicts.length || 0;

  return (
    <div
      className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Prompt Inspector"
      data-testid="prompt-inspector-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[88vh] rounded-xl bg-slate-900 border border-slate-700/90 shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Eye className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-100 truncate">
                Prompt Inspector
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Exact outgoing AI Directions, Canon Facts audit, conflicts, token footprint, and provider parity
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800">
              <button
                type="button"
                data-testid="prompt-inspector-tab-last"
                disabled={!hasLastRequest}
                onClick={() => setViewMode('last_sent')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  viewMode === 'last_sent' && hasLastRequest
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Last Sent Request
              </button>
              <button
                type="button"
                data-testid="prompt-inspector-tab-live"
                onClick={() => setViewMode('live_next')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'live_next' || !hasLastRequest
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Next Turn Preview
              </button>
            </div>

            <button
              type="button"
              aria-label="Close Prompt Inspector"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Section Switcher: AI Directions vs Canon Facts Audit */}
        <div className="px-5 py-2.5 bg-slate-950/60 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="prompt-inspector-section-directions"
              onClick={() => setInspectorSection('directions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                inspectorSection === 'directions'
                  ? 'bg-slate-800 text-slate-100 border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>AI Directions &amp; Request ({activeReport.included.length})</span>
            </button>
            <button
              type="button"
              data-testid="prompt-inspector-section-canon"
              onClick={() => setInspectorSection('canon_facts')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                inspectorSection === 'canon_facts'
                  ? 'bg-slate-800 text-slate-100 border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>
                Canon Facts Audit ({activeCanonReport ? activeCanonReport.includedCount : 0})
              </span>
              {canonConflictCount > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-amber-300">
                  · {canonConflictCount} conflict{canonConflictCount === 1 ? '' : 's'}
                </span>
              )}
            </button>
          </div>
          <div className="text-[11px] text-slate-400 font-mono truncate hidden sm:block">
            {displayProvider === 'gemini' ? 'Gemini' : 'DeepSeek'} · {displayModel}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {inspectorSection === 'directions' ? (
            <>
              {/* 4-Column Summary Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-[11px] text-slate-400">Provider &amp; Model</div>
                  <div className="mt-1 text-sm font-semibold text-slate-100 capitalize">
                    {displayProvider === 'gemini' ? 'Gemini' : 'DeepSeek'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                    {displayModel}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-[11px] text-slate-400">AI Direction Tokens</div>
                  <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-amber-300">
                    ~{directionTokens.toLocaleString()} tok
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                    {activeReport.included.length} sent · {activeReport.excluded.length} excluded
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-[11px] text-slate-400">
                    {activeUsage?.measuredByProvider
                      ? 'Measured Input Tokens'
                      : 'Est. Total Prompt Tokens'}
                  </div>
                  <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-100">
                    {typeof totalEstimatedPromptTokens === 'number'
                      ? `${activeUsage?.measuredByProvider ? '' : '~'}${totalEstimatedPromptTokens.toLocaleString()} tok`
                      : 'Send a turn to measure'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                    {typeof totalEstimatedPromptTokens === 'number' && totalEstimatedPromptTokens > 0
                      ? `Directions: ${Math.min(
                          100,
                          Math.round((directionTokens / totalEstimatedPromptTokens) * 100)
                        )}% of prompt`
                      : `${activeReport.chars.activeTotal.toLocaleString()} direction chars`}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-[11px] text-slate-400">Provider Prompt Caching</div>
                  <div
                    className={`mt-1 text-sm font-semibold ${
                      activeUsage?.cacheHit ? 'text-emerald-300' : 'text-slate-200'
                    }`}
                  >
                    {activeUsage?.cacheHit
                      ? `Hit (${(activeUsage.cachedPromptTokens || 0).toLocaleString()} tok)`
                      : activeUsage?.measuredByProvider
                      ? '0 cached tokens'
                      : 'Prefix Cache Ready'}
                  </div>
                  <div
                    className="text-[11px] text-slate-400 truncate mt-0.5"
                    title={activeUsage?.cacheStatusLabel}
                  >
                    {activeUsage
                      ? activeUsage.cacheStatusLabel
                      : displayProvider === 'deepseek'
                      ? 'Stable system prefix for DeepSeek KV cache'
                      : 'Stable systemInstruction for Gemini implicit cache'}
                  </div>
                </div>
              </div>

              {/* Full Set vs Filtered Set Token Comparison */}
              <section
                data-testid="prompt-inspector-comparison"
                className="p-4 rounded-lg bg-slate-950/70 border border-slate-800 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Filter className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <h3 className="text-xs font-semibold text-slate-100">
                      Full Instruction Set vs. Filtered Active Set
                    </h3>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-300">
                    {savedVsFull > 0 ? (
                      <span className="text-emerald-300">
                        Saved ~{savedVsFull.toLocaleString()} tok ({savedPctVsFull}%) via filtering
                      </span>
                    ) : (
                      <span className="text-slate-400">
                        All configured instructions active for this turn
                      </span>
                    )}
                    {savedVsLegacy > 0 && (
                      <span className="text-slate-400">
                        {' '}
                        · ~{savedVsLegacy.toLocaleString()} tok ({savedPctVsLegacy}%) less than
                        legacy duplicated prompts
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="text-slate-300">
                        Filtered Active Set (Actually Sent — Single Copy)
                      </span>
                      <span className="font-mono tabular-nums text-amber-300">
                        ~{directionTokens.toLocaleString()} tok (Core{' '}
                        {activeReport.estimatedTokens.core} · Contextual{' '}
                        {activeReport.estimatedTokens.contextual} · Temp{' '}
                        {activeReport.estimatedTokens.temporary})
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-amber-400 rounded-full"
                        style={{
                          width: `${Math.min(100, Math.round((directionTokens / maxCompareTokens) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="text-slate-400">
                        Full Unfiltered Instruction Set (All Configured Items)
                      </span>
                      <span className="font-mono tabular-nums text-slate-300">
                        ~{fullSetTokens.toLocaleString()} tok
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-slate-500 rounded-full"
                        style={{
                          width: `${Math.min(100, Math.round((fullSetTokens / maxCompareTokens) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>

                  {legacyDuplicatedTokens > 0 && (
                    <div>
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-500">
                          Previous System + User Duplicated Format (Enabled Items)
                        </span>
                        <span className="font-mono tabular-nums text-slate-400">
                          ~{legacyDuplicatedTokens.toLocaleString()} tok
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-slate-600/80 rounded-full"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round((legacyDuplicatedTokens / maxCompareTokens) * 100)
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    Zero prompt duplication (Layer A in System · Layer B/C in User)
                  </span>
                  {activeReport.sceneContextUsed.locationName && (
                    <span>Scene: {activeReport.sceneContextUsed.locationName}</span>
                  )}
                  {activeReport.sceneContextUsed.presentCharacters.length > 0 && (
                    <span>
                      Present: {activeReport.sceneContextUsed.presentCharacters.join(', ')}
                    </span>
                  )}
                </div>
              </section>

              {/* Active Directions by Layer */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    Active AI Directions Included ({activeReport.included.length})
                  </h3>
                </div>

                {activeReport.included.length === 0 ? (
                  <div className="p-4 rounded-lg bg-slate-950/50 border border-slate-800 text-xs text-slate-400">
                    No AI Directions are active for this turn. The prompt carries zero AI Direction
                    token overhead.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {(['core', 'contextual', 'temporary'] as const).map((layerKey) => {
                      const items = groupedIncluded[layerKey];
                      if (items.length === 0) return null;
                      const meta = LAYER_LABELS[layerKey];
                      return (
                        <div
                          key={layerKey}
                          className="rounded-lg bg-slate-950/60 border border-slate-800 overflow-hidden"
                        >
                          <div className="px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2">
                            <div>
                              <span className={`text-xs font-semibold ${meta.accent}`}>
                                {meta.title}
                              </span>
                              <span className="text-[11px] text-slate-500 ml-2">
                                {meta.subtitle}
                              </span>
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                              {items.length} item{items.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="divide-y divide-slate-800/70">
                            {items.map((item) => (
                              <div
                                key={item.id}
                                className="px-3.5 py-2.5 flex items-start justify-between gap-3"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                    <span className="text-xs font-medium text-slate-100">
                                      {item.title}
                                    </span>
                                    <span className="text-[11px] text-slate-400">
                                      {CATEGORY_LABEL_MAP.get(item.category) || item.category} ·{' '}
                                      <span className="capitalize">{item.priority}</span>
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-300 leading-relaxed pl-5">
                                    {item.content}
                                  </p>
                                  <div className="text-[11px] text-slate-500 pl-5 flex items-center gap-2 flex-wrap">
                                    <span>Included: {item.reason}</span>
                                    {typeof item.remainingTurns === 'number' && (
                                      <span className="inline-flex items-center gap-1 text-amber-300/90">
                                        <Clock className="w-3 h-3" />
                                        {item.remainingTurns} turn
                                        {item.remainingTurns === 1 ? '' : 's'} left
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                  ~{item.estimatedTokens} tok
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Excluded Directions */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-2">
                  <XCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  Excluded AI Directions ({activeReport.excluded.length})
                </h3>

                {activeReport.excluded.length === 0 ? (
                  <div className="p-3 rounded-lg bg-slate-950/40 border border-slate-800/80 text-xs text-slate-500">
                    No instructions were excluded on this turn.
                  </div>
                ) : (
                  <div className="rounded-lg bg-slate-950/60 border border-slate-800 divide-y divide-slate-800/70">
                    {activeReport.excluded.map((item) => (
                      <div
                        key={item.id}
                        data-testid={`prompt-inspector-excluded-${item.id}`}
                        className="px-3.5 py-2.5 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-medium text-slate-300">
                              {item.title}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {CATEGORY_LABEL_MAP.get(item.category) || item.category} ·{' '}
                              <span className="capitalize">{item.priority}</span>
                            </span>
                          </div>
                          <div className="text-[11px] text-amber-300/85">
                            Excluded: {item.reason}
                          </div>
                          {item.contentPreview && (
                            <p className="text-[11px] text-slate-500 truncate">
                              {item.contentPreview}
                            </p>
                          )}
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-emerald-400/90 shrink-0">
                          -{item.estimatedTokens} tok
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Assembled Request Sections Table (when Last Sent Request available) */}
              {activeSnapshot && activeSnapshot.sections.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-100">
                    Actual Assembled Request Breakdown (
                    {activeSnapshot.totalPromptChars.toLocaleString()} chars · ~
                    {activeSnapshot.totalPromptTokensEst.toLocaleString()} est. tok)
                  </h3>
                  <div className="rounded-lg bg-slate-950/60 border border-slate-800 overflow-hidden">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-950 border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="py-2 px-3 font-medium">Section</th>
                          <th className="py-2 px-3 font-medium">Placement</th>
                          <th className="py-2 px-3 font-medium text-right">Chars</th>
                          <th className="py-2 px-3 font-medium text-right">Est. Tokens</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {activeSnapshot.sections.map((sec) => (
                          <tr key={sec.key} className="hover:bg-slate-900/50">
                            <td className="py-2 px-3 text-slate-200">{sec.label}</td>
                            <td className="py-2 px-3 text-slate-400 capitalize">{sec.placement}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                              {sec.chars.toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                              ~{sec.estimatedTokens.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Raw Assembled Direction Payload */}
              <section className="border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setShowRawBlocks((prev) => !prev)}
                  className="text-xs font-medium text-slate-300 hover:text-amber-300 flex items-center gap-1.5 cursor-pointer"
                >
                  {showRawBlocks ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <span>Inspect exact assembled AI Direction text sent to model</span>
                </button>

                {showRawBlocks && (
                  <div className="mt-3 space-y-3">
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-emerald-300">
                        System Prompt Injection (Layer A Core —{' '}
                        {activeReport.chars.core.toLocaleString()} chars)
                      </div>
                      <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                        {activeReport.coreBlock || '(None — no Layer A core directions active)'}
                      </pre>
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-amber-300">
                        User Prompt Injection (Layer B Contextual + Layer C Temporary —{' '}
                        {activeReport.chars.dynamic.toLocaleString()} chars)
                      </div>
                      <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                        {activeReport.dynamicBlock ||
                          '(None — no Layer B contextual or Layer C temporary directions active)'}
                      </pre>
                    </div>
                  </div>
                )}
              </section>
            </>
          ) : (
            /* Canon Facts Audit Tab */
            <div data-testid="prompt-inspector-canon-audit" className="space-y-6">
              {!activeCanonReport ? (
                <div className="p-5 rounded-lg bg-slate-950/60 border border-slate-800 text-xs text-slate-400">
                  No Canon Facts audit data is available yet. Send a turn or open a book with Canon
                  Facts configured.
                </div>
              ) : (
                <>
                  {/* 4-Column Canon Audit Summary Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-[11px] text-slate-400">Loaded Canon Facts</div>
                      <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-100">
                        {activeCanonReport.totalLoadedCount} total
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                        {activeCanonReport.loadedCounts.bookCanonRules} rules ·{' '}
                        {activeCanonReport.loadedCounts.bookAuOverrides} AU ·{' '}
                        {activeCanonReport.loadedCounts.universeEntries} ref
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-[11px] text-slate-400">Included in Request</div>
                      <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-emerald-300">
                        {activeCanonReport.includedCount} sent
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                        {activeCanonReport.excludedCount} excluded · ~
                        {activeCanonReport.estimatedTokens.toLocaleString()} tok
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-[11px] text-slate-400">Truncation / Summarization</div>
                      <div
                        className={`mt-1 text-sm font-semibold ${
                          activeCanonReport.anyTruncated || activeCanonReport.anySummarized
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                        }`}
                      >
                        {activeCanonReport.anyTruncated
                          ? `Trimmed (${activeCanonReport.truncationNotes.length})`
                          : activeCanonReport.anySummarized
                          ? 'Summarized'
                          : 'None (Verbatim)'}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                        {activeCanonReport.promptSectionChars.toLocaleString()} chars sent
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-[11px] text-slate-400">Conflicts &amp; Provider Parity</div>
                      <div
                        className={`mt-1 text-sm font-semibold ${
                          activeCanonReport.conflicts.length > 0
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                        }`}
                      >
                        {activeCanonReport.conflicts.length === 0
                          ? '0 conflicts'
                          : `${activeCanonReport.conflicts.length} conflict${
                              activeCanonReport.conflicts.length === 1 ? '' : 's'
                            } flagged`}
                      </div>
                      <div
                        className="text-[11px] font-mono text-slate-400 truncate mt-0.5"
                        title={`Shared parity signature across Gemini & DeepSeek: ${activeCanonReport.providerParitySignature}`}
                      >
                        Gemini = DeepSeek · {activeCanonReport.providerParitySignature}
                      </div>
                    </div>
                  </div>

                  {/* Source-of-Truth Authority Hierarchy */}
                  <section className="p-3.5 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        Active Source-of-Truth Hierarchy (Identical on Gemini &amp; DeepSeek)
                      </h3>
                      <span className="text-[11px] text-slate-400">
                        {activeCanonReport.collectionName || 'Book-Scoped Rules'} ·{' '}
                        {activeCanonReport.adherenceMode.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <ol className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-300">
                      {CANON_AUTHORITY_TIERS_SUMMARY.map((tierLabel) => (
                        <li key={tierLabel} className="leading-snug">
                          {tierLabel}
                        </li>
                      ))}
                    </ol>
                  </section>

                  {/* Truncation Notes (if any) */}
                  {activeCanonReport.truncationNotes.length > 0 && (
                    <section className="p-3.5 rounded-lg bg-amber-950/25 border border-amber-800/50 space-y-1.5">
                      <h3 className="text-xs font-semibold text-amber-200 flex items-center gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        Trimmed Entries ({activeCanonReport.truncationNotes.length})
                      </h3>
                      <ul className="space-y-1 text-[11px] text-amber-200/90">
                        {activeCanonReport.truncationNotes.map((note, idx) => (
                          <li key={idx}>• {note}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Detected Conflicts Across Memory Systems */}
                  <section className="space-y-2.5" data-testid="prompt-inspector-canon-conflicts">
                    <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-2">
                      <AlertTriangle
                        className={`w-3.5 h-3.5 shrink-0 ${
                          activeCanonReport.conflicts.length > 0
                            ? 'text-amber-400'
                            : 'text-slate-400'
                        }`}
                      />
                      Cross-Memory Conflict Check ({activeCanonReport.conflicts.length})
                    </h3>

                    {activeCanonReport.conflicts.length === 0 ? (
                      <div className="p-3 rounded-lg bg-slate-950/50 border border-slate-800 text-xs text-slate-400">
                        No conflicts detected between Tier 1–2 Canon Facts and Story Memory,
                        Conversation History, Character Profiles, or Story Summaries.
                      </div>
                    ) : (
                      <div className="rounded-lg bg-slate-950/70 border border-amber-800/50 divide-y divide-slate-800/80">
                        {activeCanonReport.conflicts.map((conflict) => (
                          <div key={conflict.id} className="p-3.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-amber-300">
                                {conflict.conflictSourceLabel} vs. {conflict.canonFactLabel}
                              </span>
                              <span className="text-slate-400">
                                Non-destructive · Tier 1–2 Precedence Active
                              </span>
                            </div>
                            <p className="text-xs text-slate-200">
                              <span className="text-slate-400">Authoritative Canon Fact: </span>
                              {conflict.canonFactText}
                            </p>
                            <p className="text-[11px] text-amber-200/90 font-mono">
                              Conflicting excerpt: &ldquo;{conflict.conflictExcerpt}&rdquo;
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {conflict.resolutionDirective}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Included Canon Facts */}
                  <section className="space-y-3" data-testid="prompt-inspector-canon-included">
                    <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      Canon Facts Included in Outgoing Request ({activeCanonReport.includedCount})
                    </h3>

                    {activeCanonReport.included.length === 0 ? (
                      <div className="p-3.5 rounded-lg bg-slate-950/50 border border-slate-800 text-xs text-slate-400">
                        No Canon Facts were matched or configured for this turn.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {groupedCanonIncluded.bookAuthoritative.length > 0 && (
                          <div className="rounded-lg bg-slate-950/60 border border-slate-800 overflow-hidden">
                            <div className="px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2">
                              <div>
                                <span className="text-xs font-semibold text-emerald-300">
                                  Tier 1–2 · Book-Specific Canon Facts &amp; Overrides
                                </span>
                                <span className="text-[11px] text-slate-500 ml-2">
                                  Highest authority — always prioritized before reference canon
                                </span>
                              </div>
                              <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                {groupedCanonIncluded.bookAuthoritative.length} item
                                {groupedCanonIncluded.bookAuthoritative.length === 1 ? '' : 's'}
                              </span>
                            </div>
                            <div className="divide-y divide-slate-800/70">
                              {groupedCanonIncluded.bookAuthoritative.map((item) => (
                                <div key={item.id} className="px-3.5 py-2.5 space-y-0.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                      <span className="text-xs font-medium text-slate-100">
                                        {item.label}
                                      </span>
                                      <span className="text-[11px] text-slate-400">
                                        {SOURCE_KIND_LABELS[item.sourceKind]} · Tier{' '}
                                        {item.authorityTier}
                                      </span>
                                    </div>
                                    <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                      {item.truncated ? 'Trimmed' : 'Verbatim'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-200 leading-relaxed pl-5">
                                    {item.factText}
                                  </p>
                                  {item.inclusionReason && (
                                    <div className="text-[11px] text-slate-500 pl-5">
                                      Included: {item.inclusionReason}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {groupedCanonIncluded.universeReference.length > 0 && (
                          <div className="rounded-lg bg-slate-950/60 border border-slate-800 overflow-hidden">
                            <div className="px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2">
                              <div>
                                <span className="text-xs font-semibold text-sky-300">
                                  Tier 5 · Scene-Relevant Universe Reference Canon
                                </span>
                                <span className="text-[11px] text-slate-500 ml-2">
                                  Retrieved by active cast, player action, recent turns, and
                                  cross-entity links
                                </span>
                              </div>
                              <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                {groupedCanonIncluded.universeReference.length} item
                                {groupedCanonIncluded.universeReference.length === 1 ? '' : 's'}
                              </span>
                            </div>
                            <div className="divide-y divide-slate-800/70">
                              {groupedCanonIncluded.universeReference.map((item) => (
                                <div key={item.id} className="px-3.5 py-2.5 space-y-0.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                      <span className="text-xs font-medium text-slate-100">
                                        {item.label}
                                      </span>
                                      <span className="text-[11px] text-slate-400">
                                        {SOURCE_KIND_LABELS[item.sourceKind]} · Tier{' '}
                                        {item.authorityTier}
                                      </span>
                                    </div>
                                    <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                      {item.truncated ? 'Desc trimmed' : 'Full'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-300 leading-relaxed pl-5">
                                    {item.factText}
                                  </p>
                                  {item.inclusionReason && (
                                    <div className="text-[11px] text-slate-500 pl-5">
                                      Included: {item.inclusionReason}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {/* Excluded Canon Facts (Collapsible to keep modal scannable) */}
                  <section className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowExcludedCanon((prev) => !prev)}
                      className="text-xs font-semibold text-slate-200 hover:text-amber-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      {showExcludedCanon ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>Excluded Canon Facts ({activeCanonReport.excludedCount})</span>
                    </button>

                    {showExcludedCanon && (
                      <div className="rounded-lg bg-slate-950/60 border border-slate-800 divide-y divide-slate-800/70 max-h-64 overflow-y-auto">
                        {activeCanonReport.excluded.length === 0 ? (
                          <div className="p-3 text-xs text-slate-500">
                            No Canon Facts were excluded.
                          </div>
                        ) : (
                          activeCanonReport.excluded.map((item) => (
                            <div key={item.id} className="px-3.5 py-2 space-y-0.5">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-slate-300">{item.label}</span>
                                <span className="text-[11px] text-slate-500">
                                  {SOURCE_KIND_LABELS[item.sourceKind]}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-400">
                                Excluded: {item.exclusionReason || 'Not matched to current turn'}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </section>

                  {/* Raw Outgoing Canon Facts Prompt Block */}
                  <section className="border-t border-slate-800 pt-3">
                    <button
                      type="button"
                      onClick={() => setShowRawCanonBlock((prev) => !prev)}
                      className="text-xs font-medium text-slate-300 hover:text-amber-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      {showRawCanonBlock ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>
                        Inspect exact outgoing Canon Facts block sent to{' '}
                        {displayProvider === 'gemini' ? 'Gemini' : 'DeepSeek'} (
                        {activeCanonReport.promptSectionChars.toLocaleString()} chars)
                      </span>
                    </button>

                    {showRawCanonBlock && (
                      <pre
                        data-testid="prompt-inspector-canon-raw"
                        className="mt-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-words max-h-64 overflow-y-auto"
                      >
                        {activeCanonReport.promptSectionText ||
                          '(Empty — no Canon Facts section sent on this turn)'}
                      </pre>
                    )}
                  </section>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {viewMode === 'last_sent' && lastDiagnostics?.timestamp
              ? `Measured from actual last request at ${new Date(
                  lastDiagnostics.timestamp
                ).toLocaleTimeString()}`
              : 'Live preview computed by the exact same AI Direction & Canon Facts assemblers used on Send Action.'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
});
