import React from 'react';
import { X, Volume2, CheckCircle2, AlertTriangle, Layers, Cpu } from 'lucide-react';
import type { Drama3PerformanceDiagnosticRecord } from '../../services/drama3PerformancePlanner';
import { formatUsdEstimate, formatUtf8Bytes } from '../../services/ttsUsageService';

interface Drama3PerformanceInspectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: Drama3PerformanceDiagnosticRecord | null;
  recentRecords: Drama3PerformanceDiagnosticRecord[];
  onSelectRecord: (messageId: string) => void;
}

export const Drama3PerformanceInspectorModal: React.FC<
  Drama3PerformanceInspectorModalProps
> = ({ isOpen, onClose, record, recentRecords, onSelectRecord }) => {
  if (!isOpen) return null;

  const active = record || recentRecords[0] || null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drama3-performance-inspector-title"
      data-testid="drama3-performance-inspector-modal"
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-slate-950 border border-slate-700/90 rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-900/90">
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2
                id="drama3-performance-inspector-title"
                className="text-sm font-bold text-slate-100 truncate"
              >
                Drama 3 Sequential Performance Diagnostics
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Inspect segment boundaries, independent emotion/intention/delivery, voice routing, caching, and API usage
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Drama 3 Performance Inspector"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 novelcraft-dialogue-scroll">
          {recentRecords.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="text-[11px] text-slate-400 shrink-0">Recent lines:</span>
              {recentRecords.slice(0, 8).map((rec) => {
                const isSelected = active?.messageId === rec.messageId;
                return (
                  <button
                    key={rec.messageId}
                    type="button"
                    onClick={() => onSelectRecord(rec.messageId)}
                    className={`px-2 py-1 rounded-md text-[11px] border shrink-0 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 font-semibold'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {rec.speaker} ({rec.segments.length} seg{rec.segments.length === 1 ? '' : 's'})
                  </button>
                );
              })}
            </div>
          )}

          {!active ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No Drama 3 performance diagnostics recorded yet. Play a dialogue line from a character assigned Fish Audio Drama 3 to inspect its performance plan.
            </div>
          ) : (
            <>
              {/* High-level Routing, Caching, & Cost Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Speaker / Model</div>
                  <div className="text-xs font-semibold text-amber-200 mt-0.5 truncate">
                    {active.speaker} · {active.selectedModel}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5" title={active.selectedVoiceId}>
                    Voice: {active.selectedVoiceId}
                  </div>
                </div>

                <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Segments & Order</div>
                  <div className="text-xs font-semibold text-slate-100 mt-0.5 tabular-nums">
                    {active.segments.length} segment{active.segments.length === 1 ? '' : 's'}
                    {active.wasSegmented ? ' (Sequential)' : ' (Unified)'}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                    Played:{' '}
                    {active.playbackOrder.length > 0
                      ? active.playbackOrder.map((i) => `#${i + 1}`).join(' → ')
                      : 'Not yet played'}
                  </div>
                </div>

                <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Fish Audio API & Cache</div>
                  <div className="text-xs font-semibold text-slate-100 mt-0.5 tabular-nums">
                    {active.apiRequests} req · {active.cacheHits} hit / {active.cacheMisses} miss
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">
                    {formatUtf8Bytes(active.totalUtf8BytesSent)} · Est. {formatUsdEstimate(active.estimatedFishAudioCostUsd)}
                  </div>
                </div>

                <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Extra LLM Cost</div>
                  <div className="text-xs font-semibold text-emerald-300 mt-0.5 flex items-center gap-1">
                    <Cpu className="w-3 h-3" />
                    <span>{active.extraLlmCalls} extra LLM calls</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Reused story metadata & context
                  </div>
                </div>
              </div>

              {/* Original Dialogue + Why Split Summary */}
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Original Dialogue (Verbatim)
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border ${
                      active.textPreservationVerified
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    {active.textPreservationVerified
                      ? 'Text preservation verified'
                      : 'Preservation mismatch'}
                  </span>
                </div>
                <p className="text-xs text-slate-100 leading-relaxed whitespace-pre-wrap">
                  {active.originalDialogue}
                </p>
                <div className="text-[11px] text-amber-200/90 pt-1 border-t border-slate-800/80">
                  <span className="font-semibold text-slate-300">Segmentation decision: </span>
                  {active.segmentationSummary}
                </div>
              </div>

              {/* Synthesis Failures (if any) */}
              {active.synthesisFailures.length > 0 && (
                <div className="rounded-xl bg-rose-950/40 border border-rose-700/60 p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-200">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                    <span>Synthesis Failures ({active.synthesisFailures.length})</span>
                  </div>
                  {active.synthesisFailures.map((fail, idx) => (
                    <div key={`${fail.segmentIndex}_${idx}`} className="text-[11px] text-rose-200/90">
                      Segment #{fail.segmentIndex + 1}
                      {fail.status ? ` (HTTP ${fail.status})` : ''}: {fail.message}
                    </div>
                  ))}
                </div>
              )}

              {/* Per-Segment Structured Performance Breakdown */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Performance Segments
                </div>
                {active.segments.map((seg) => (
                  <div
                    key={seg.index}
                    className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-amber-300 font-mono">
                          Segment {seg.index + 1}
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200">
                          Emotion: <strong>{seg.emotion}</strong>
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-cyan-200">
                          Intention: <strong>{seg.intention}</strong>
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-indigo-200">
                          Delivery: <strong>{seg.delivery}</strong>
                        </span>
                      </div>
                      <span
                        className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                          seg.cacheStatus === 'hit'
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : seg.cacheStatus === 'failed'
                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                            : seg.cacheStatus === 'miss'
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                            : 'bg-slate-800 border-slate-700 text-slate-400'
                        }`}
                      >
                        {seg.cacheStatus === 'hit'
                          ? 'Cache Hit'
                          : seg.cacheStatus === 'miss'
                          ? 'API Generated'
                          : seg.cacheStatus === 'failed'
                          ? 'Failed'
                          : 'Pending'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-100 leading-relaxed bg-slate-950/70 border border-slate-800/80 rounded-lg px-3 py-2">
                      “{seg.text}”
                    </p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-300">
                      <div>
                        <span className="text-slate-500">Intensity:</span> {seg.intensity}
                      </div>
                      <div>
                        <span className="text-slate-500">Pacing:</span> {seg.pacing}
                      </div>
                      <div>
                        <span className="text-slate-500">Pause after:</span>{' '}
                        {seg.pauseAfterMs > 0 ? `${seg.pauseAfterMs}ms` : 'None'}
                      </div>
                      <div className="font-mono tabular-nums">
                        <span className="text-slate-500 font-sans">Size:</span>{' '}
                        {formatUtf8Bytes(seg.utf8Bytes)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                      <div>
                        <span className="text-slate-500">Boundary:</span> {seg.boundaryReason}
                      </div>
                      {seg.emphasis.length > 0 && (
                        <div>
                          <span className="text-slate-500">Emphasis:</span>{' '}
                          <span className="text-amber-200">{seg.emphasis.join(', ')}</span>
                        </div>
                      )}
                      {seg.vocalEvents.length > 0 && (
                        <div>
                          <span className="text-slate-500">Vocal events:</span>{' '}
                          <span className="text-cyan-200">{seg.vocalEvents.join(', ')}</span>
                        </div>
                      )}
                    </div>

                    <div className="text-[11px] font-mono text-slate-400 bg-slate-950/60 border border-slate-800/70 rounded px-2.5 py-1.5 flex items-start gap-1.5">
                      <Volume2 className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span className="break-words">
                        {seg.fishAudioInstructionTag ? (
                          <span className="text-amber-300">{seg.fishAudioInstructionTag} </span>
                        ) : null}
                        {seg.text}
                      </span>
                    </div>

                    {seg.errorMessage && (
                      <div className="text-[11px] text-rose-300">Error: {seg.errorMessage}</div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
