import React, { useEffect, useState } from 'react';
import { BarChart3, RotateCcw, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import {
  FISH_AUDIO_PRICING_PER_MILLION_UTF8_BYTES,
  TtsUsageSummary,
  formatUsdEstimate,
  formatUtf8Bytes,
  ttsUsageTracker,
} from '../../services/ttsUsageService';

interface TtsUsageBreakdownPanelProps {
  activeBookId?: string | null;
  activeBookTitle?: string | null;
}

export const TtsUsageBreakdownPanel: React.FC<TtsUsageBreakdownPanelProps> = ({
  activeBookId,
  activeBookTitle,
}) => {
  const [scope, setScope] = useState<'book' | 'all'>(activeBookId ? 'book' : 'all');
  const [summary, setSummary] = useState<TtsUsageSummary>(() =>
    ttsUsageTracker.getSummary(activeBookId ? activeBookId : null)
  );
  const [showCharacters, setShowCharacters] = useState<boolean>(false);

  const effectiveBookFilter = scope === 'book' && activeBookId ? activeBookId : null;

  useEffect(() => {
    const refresh = () => {
      setSummary(ttsUsageTracker.getSummary(effectiveBookFilter));
    };
    refresh();
    return ttsUsageTracker.subscribe(refresh);
  }, [effectiveBookFilter]);

  const handleReset = () => {
    ttsUsageTracker.reset(effectiveBookFilter);
  };

  const totalSavedUsd =
    summary.standard.estimatedSavedCostUsd + summary.drama3.estimatedSavedCostUsd;

  return (
    <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-xs font-semibold text-slate-200">
            TTS Usage &amp; Estimated Cost
          </span>
        </div>

        <div className="flex items-center gap-2">
          {activeBookId && (
            <div className="flex items-center bg-slate-950 border border-slate-800 rounded-md p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setScope('book')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  scope === 'book'
                    ? 'bg-slate-800 text-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title={activeBookTitle ? `Filter to ${activeBookTitle}` : 'Active book only'}
              >
                This Book
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  scope === 'all'
                    ? 'bg-slate-800 text-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All Books
              </button>
            </div>
          )}

          {summary.totalEvents > 0 && (
            <button
              type="button"
              onClick={handleReset}
              className="px-2 py-1 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[10px] text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
              title={
                effectiveBookFilter
                  ? 'Clear tracked TTS usage for this book'
                  : 'Clear all tracked TTS usage'
              }
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* S3 Pro vs Standard vs Drama 3 Cost & Byte Comparison */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {/* S3 Pro Column */}
        <div className="p-2.5 rounded-md bg-slate-950/80 border border-emerald-500/25 space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-emerald-300">S3 Pro</span>
            <span className="text-sm font-mono tabular-nums font-semibold text-emerald-200">
              {formatUsdEstimate(summary.s3Pro.estimatedCostUsd)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
            <span>UTF-8 bytes</span>
            <span className="text-emerald-100">
              {formatUtf8Bytes(summary.s3Pro.billedUtf8Bytes)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono tabular-nums">
            <span>Input chars</span>
            <span>{summary.s3Pro.generatedCharacters.toLocaleString()}</span>
          </div>
          <div className="pt-1 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400 font-mono tabular-nums">
            <span>Gen {summary.s3Pro.generatedRequests}</span>
            <span>Cache {summary.s3Pro.cachedHits}</span>
            <span className={summary.s3Pro.failedRequests > 0 ? 'text-red-400' : ''}>
              Fail {summary.s3Pro.failedRequests}
            </span>
          </div>
        </div>

        {/* Standard TTS Column (s2-pro / free tier) */}
        <div className="p-2.5 rounded-md bg-slate-950/80 border border-slate-800/90 space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-300">Standard TTS</span>
            <span className="text-sm font-mono tabular-nums font-semibold text-slate-100">
              {formatUsdEstimate(
                summary.byModel['s2-pro'].estimatedCostUsd +
                  summary.byModel['s2.1-pro-free'].estimatedCostUsd
              )}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
            <span>UTF-8 bytes</span>
            <span className="text-slate-200">
              {formatUtf8Bytes(
                summary.byModel['s2-pro'].billedUtf8Bytes +
                  summary.byModel['s2.1-pro-free'].billedUtf8Bytes
              )}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono tabular-nums">
            <span>Input chars</span>
            <span>
              {(
                summary.byModel['s2-pro'].generatedCharacters +
                summary.byModel['s2.1-pro-free'].generatedCharacters
              ).toLocaleString()}
            </span>
          </div>
          <div className="pt-1 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400 font-mono tabular-nums">
            <span>
              Gen{' '}
              {summary.byModel['s2-pro'].generatedRequests +
                summary.byModel['s2.1-pro-free'].generatedRequests}
            </span>
            <span>
              Cache{' '}
              {summary.byModel['s2-pro'].cachedHits +
                summary.byModel['s2.1-pro-free'].cachedHits}
            </span>
            <span
              className={
                summary.byModel['s2-pro'].failedRequests +
                  summary.byModel['s2.1-pro-free'].failedRequests >
                0
                  ? 'text-red-400'
                  : ''
              }
            >
              Fail{' '}
              {summary.byModel['s2-pro'].failedRequests +
                summary.byModel['s2.1-pro-free'].failedRequests}
            </span>
          </div>
        </div>

        {/* Drama 3 Column */}
        <div className="p-2.5 rounded-md bg-slate-950/80 border border-amber-500/25 space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-amber-300">Drama 3</span>
            <span className="text-sm font-mono tabular-nums font-semibold text-amber-200">
              {formatUsdEstimate(summary.drama3.estimatedCostUsd)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
            <span>UTF-8 bytes</span>
            <span className="text-amber-100">
              {formatUtf8Bytes(summary.drama3.billedUtf8Bytes)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono tabular-nums">
            <span>Input chars</span>
            <span>{summary.drama3.generatedCharacters.toLocaleString()}</span>
          </div>
          <div className="pt-1 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400 font-mono tabular-nums">
            <span>Gen {summary.drama3.generatedRequests}</span>
            <span>Cache {summary.drama3.cachedHits}</span>
            <span className={summary.drama3.failedRequests > 0 ? 'text-red-400' : ''}>
              Fail {summary.drama3.failedRequests}
              {summary.drama3.retryRequests > 0 ? ` (${summary.drama3.retryRequests} retry)` : ''}
            </span>
          </div>
        </div>
      </div>

      {/* Combined Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-0.5 font-mono tabular-nums">
        <span>
          {summary.total.providerReportedRequests > 0 && summary.total.estimatedByteRequests === 0
            ? 'Provider-reported:'
            : 'Total est:'}{' '}
          <strong className="text-slate-100">
            {formatUsdEstimate(summary.total.estimatedCostUsd)}
          </strong>{' '}
          ({formatUtf8Bytes(summary.total.billedUtf8Bytes)})
        </span>
        {summary.total.cachedHits > 0 && (
          <span className="text-emerald-400">
            Cache saved {formatUtf8Bytes(summary.total.cachedSavedUtf8Bytes)} (~
            {formatUsdEstimate(totalSavedUsd)})
          </span>
        )}
      </div>

      {/* Per-Character Breakdown Toggle */}
      {summary.byCharacter.length > 0 && (
        <div className="border-t border-slate-800/80 pt-2">
          <button
            type="button"
            onClick={() => setShowCharacters((prev) => !prev)}
            className="flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-slate-100 cursor-pointer"
          >
            {showCharacters ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
            )}
            Per-character breakdown ({summary.byCharacter.length})
          </button>

          {showCharacters && (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] text-slate-500">
                    <th className="py-1 pr-2 font-medium">Speaker</th>
                    <th className="py-1 px-2 font-medium text-right">Standard</th>
                    <th className="py-1 px-2 font-medium text-right">Drama 3</th>
                    <th className="py-1 px-2 font-medium text-right">Cache</th>
                    <th className="py-1 pl-2 font-medium text-right">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {summary.byCharacter.map((row) => (
                    <tr key={row.characterId} className="text-slate-300">
                      <td className="py-1.5 pr-2 font-sans text-slate-200 truncate max-w-[140px]">
                        {row.speakerName}
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-400">
                        {row.standard.generatedRequests > 0
                          ? `${formatUtf8Bytes(row.standard.billedUtf8Bytes)}`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-amber-300">
                        {row.drama3.generatedRequests > 0
                          ? `${formatUtf8Bytes(row.drama3.billedUtf8Bytes)}`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-emerald-400/90">
                        {row.totalCachedHits}
                      </td>
                      <td className="py-1.5 pl-2 text-right text-slate-100">
                        {formatUsdEstimate(row.totalEstimatedCostUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Recent Failures (only when present) */}
      {summary.recentFailures.length > 0 && (
        <div className="border-t border-slate-800/80 pt-2 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-red-300">
            <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
            Recent TTS failures ({summary.recentFailures.length})
          </div>
          <div className="max-h-24 overflow-y-auto space-y-1 pr-1">
            {summary.recentFailures.slice(0, 5).map((fail) => (
              <div
                key={fail.id}
                className="text-[10px] text-red-200/90 bg-red-950/30 border border-red-900/50 rounded px-2 py-1 flex items-center justify-between gap-2"
              >
                <span className="truncate">
                  <strong className="font-mono">{fail.model}</strong> · {fail.speakerName}:{' '}
                  {fail.errorMessage || `HTTP ${fail.httpStatus || 'Error'}`}
                </span>
                <span className="font-mono tabular-nums text-red-300/80 shrink-0">
                  {formatUtf8Bytes(fail.inputUtf8Bytes)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="text-[10px] text-slate-500 leading-relaxed">
        Estimated using Fish Audio&apos;s UTF-8 input byte billing rates (s2-pro / s3-pro: $
        {FISH_AUDIO_PRICING_PER_MILLION_UTF8_BYTES['s2-pro']}/1M bytes · s2.1-pro-free: $0 ·
        drama-3: ${FISH_AUDIO_PRICING_PER_MILLION_UTF8_BYTES['drama-3']}/1M bytes). UTF-8 bytes are
        tracked separately from character counts; failed requests estimate $0 unless billed by API.
      </p>
    </div>
  );
};
