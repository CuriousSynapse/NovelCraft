import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  Globe,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import {
  getDictationLanguageOption,
  VOICE_DICTATION_LANGUAGES,
  VoiceDictationSnapshot,
} from '../../services/voiceDictationService';

interface VoiceDictationControlProps {
  snapshot: VoiceDictationSnapshot;
  disabled?: boolean;
  tabIndex?: number;
  isFocusMode?: boolean;
  onStartOrToggle: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onChangeLanguage: (languageCode: string) => void;
  onChangePreferLocal: (preferLocal: boolean) => void;
  onDismissMessage: () => void;
}

export const VoiceDictationControl: React.FC<VoiceDictationControlProps> = ({
  snapshot,
  disabled = false,
  tabIndex,
  isFocusMode = false,
  onStartOrToggle,
  onPause,
  onResume,
  onStop,
  onChangeLanguage,
  onChangePreferLocal,
  onDismissMessage,
}) => {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isListening = snapshot.state === 'listening';
  const isCheckingOrProcessing =
    snapshot.state === 'checking_local' || snapshot.state === 'processing';
  const isPaused = snapshot.state === 'paused';
  const isUnsupported = snapshot.state === 'unsupported';
  const isPermissionDenied = snapshot.state === 'permission_denied';
  const isError = snapshot.state === 'error';
  const isActive = isListening || isCheckingOrProcessing;

  const langOpt = getDictationLanguageOption(snapshot.language);

  useEffect(() => {
    if (!isSettingsOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsSettingsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsSettingsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isSettingsOpen]);

  const micTitle = isUnsupported
    ? snapshot.errorMessage || 'Voice dictation is not supported in this browser'
    : isListening
    ? `Listening (${langOpt.label}) — Click to stop dictation`
    : isCheckingOrProcessing
    ? snapshot.statusMessage || 'Finalizing dictation...'
    : isPaused
    ? `Dictation paused (${langOpt.label}) — Click to resume at cursor`
    : isPermissionDenied
    ? 'Microphone permission denied — Click for details or retry'
    : `Dictate into textbox (${langOpt.label}, ${
        snapshot.recognitionMode === 'on_device' ? 'On-device' : 'Browser speech API'
      })`;

  return (
    <div
      ref={containerRef}
      data-testid="voice-dictation-control"
      data-state={snapshot.state}
      data-mode={snapshot.recognitionMode}
      className="relative flex items-center gap-1 shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Active Pause / Resume button (only shown while listening or paused) */}
      {(isListening || isPaused) && (
        <button
          type="button"
          data-testid="voice-dictation-pause-button"
          tabIndex={tabIndex}
          disabled={disabled}
          onMouseDown={(e) => {
            // Preserve textbox focus & exact cursor position
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (isListening) {
              onPause();
            } else {
              onResume();
            }
          }}
          aria-label={isListening ? 'Pause dictation' : 'Resume dictation'}
          title={isListening ? 'Pause dictation' : 'Resume dictation at cursor'}
          className="h-7 px-1.5 rounded-lg border border-slate-700/90 bg-slate-900/95 text-slate-300 hover:text-amber-200 hover:border-amber-500/50 transition-colors inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
        >
          {isListening ? (
            <Pause className="w-3 h-3" />
          ) : (
            <Play className="w-3 h-3 text-amber-300 fill-current" />
          )}
        </button>
      )}

      {/* Explicit Stop button while active or paused */}
      {(isActive || isPaused) && (
        <button
          type="button"
          data-testid="voice-dictation-stop-button"
          tabIndex={tabIndex}
          disabled={disabled}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            onStop();
          }}
          aria-label="Stop dictation"
          title="Stop recording and keep recognized text"
          className="h-7 px-1.5 rounded-lg border border-red-500/50 bg-red-500/15 text-red-200 hover:bg-red-500/25 transition-colors inline-flex items-center gap-1 text-[10px] font-medium cursor-pointer disabled:opacity-50"
        >
          <Square className="w-2.5 h-2.5 fill-current" />
          <span className="hidden sm:inline">Stop</span>
        </button>
      )}

      {/* Primary Microphone Button */}
      <button
        type="button"
        data-testid="voice-dictation-mic-button"
        tabIndex={tabIndex}
        disabled={disabled}
        onMouseDown={(e) => {
          // Keep textbox focused & preserve exact cursor/selection range when clicking mic
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (isUnsupported) {
            setIsSettingsOpen((prev) => !prev);
            return;
          }
          onStartOrToggle();
        }}
        aria-label={
          isListening
            ? 'Stop voice dictation'
            : isPaused
            ? 'Resume voice dictation'
            : 'Start voice dictation'
        }
        aria-pressed={isListening}
        title={micTitle}
        className={`relative h-7 w-7 rounded-lg border transition-all inline-flex items-center justify-center cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
          isListening
            ? 'bg-red-500/20 border-red-400/80 text-red-200 shadow-[0_0_12px_rgba(248,113,113,0.35)]'
            : isCheckingOrProcessing
            ? 'bg-amber-500/15 border-amber-400/70 text-amber-300'
            : isPaused
            ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
            : isPermissionDenied || isError
            ? 'bg-amber-950/60 border-amber-500/60 text-amber-300 hover:border-amber-400'
            : isUnsupported
            ? 'bg-slate-900/70 border-slate-700/70 text-slate-500 hover:text-slate-300'
            : 'bg-slate-900/90 border-slate-700/80 text-slate-300 hover:text-amber-300 hover:border-amber-500/60'
        }`}
      >
        {isListening && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 flex h-2 w-2"
          >
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
          </span>
        )}
        {isCheckingOrProcessing ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : isUnsupported || isPermissionDenied ? (
          <MicOff className="w-3.5 h-3.5" />
        ) : (
          <Mic className="w-3.5 h-3.5" />
        )}
      </button>

      {/* Compact Language & Privacy Settings Trigger */}
      <button
        type="button"
        data-testid="voice-dictation-lang-button"
        tabIndex={tabIndex}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={isSettingsOpen}
        aria-label={`Dictation language and privacy (${langOpt.label})`}
        title={`Dictation language: ${langOpt.label} · Click for language & privacy settings`}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          setIsSettingsOpen((prev) => !prev);
        }}
        className={`h-7 px-1.5 rounded-lg border text-[10px] font-mono font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 ${
          isSettingsOpen
            ? 'bg-slate-800 border-amber-400/70 text-amber-200'
            : 'bg-slate-900/90 border-slate-700/80 text-slate-400 hover:text-slate-200 hover:border-slate-600'
        }`}
      >
        <span>{langOpt.shortLabel}</span>
        {snapshot.recognitionMode === 'on_device' && (
          <Cpu className="w-2.5 h-2.5 text-emerald-400" />
        )}
      </button>

      {/* Compact Upward Settings & Privacy Popover (Never a large modal) */}
      {isSettingsOpen && (
        <div
          role="dialog"
          aria-label="Voice dictation settings"
          data-testid="voice-dictation-settings-popover"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className={`absolute right-0 bottom-full mb-2 w-72 sm:w-80 rounded-xl bg-slate-950/98 backdrop-blur-md border border-slate-700/90 shadow-2xl p-3 space-y-2.5 text-left ${
            isFocusMode ? 'z-[70]' : 'z-[60]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <Mic className="w-3.5 h-3.5 text-amber-400" />
              <span>Voice Dictation</span>
            </div>
            <button
              type="button"
              onClick={() => setIsSettingsOpen(false)}
              aria-label="Close dictation settings"
              className="p-0.5 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Language Selector */}
          <div className="space-y-1.5">
            <label
              htmlFor="voice-dictation-language-select"
              className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400"
            >
              <Globe className="w-3 h-3 text-slate-400" />
              <span>Spoken Language</span>
            </label>
            <select
              id="voice-dictation-language-select"
              data-testid="voice-dictation-language-select"
              value={snapshot.language}
              onChange={(e) => onChangeLanguage(e.target.value)}
              className="w-full h-8 px-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              {VOICE_DICTATION_LANGUAGES.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label} ({opt.code})
                </option>
              ))}
            </select>
            <p className="text-[10px] text-slate-400 leading-snug">
              Transcribes the language you speak directly without translating or changing your story&apos;s language.
            </p>
          </div>

          {/* On-Device / Browser Mode & Privacy */}
          <div className="p-2 rounded-lg bg-slate-900/90 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-emerald-400" />
                <span>Recognition Mode</span>
              </span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                  snapshot.recognitionMode === 'on_device'
                    ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                    : snapshot.recognitionMode === 'browser_standard'
                    ? 'bg-slate-800 border-slate-700 text-slate-300'
                    : 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                }`}
              >
                {snapshot.recognitionMode === 'on_device'
                  ? 'On-device'
                  : snapshot.recognitionMode === 'browser_standard'
                  ? 'Browser API'
                  : 'Unavailable'}
              </span>
            </div>

            {snapshot.capabilities.supported && (
              <label className="flex items-start gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="voice-dictation-local-toggle"
                  checked={snapshot.preferLocalRecognition}
                  onChange={(e) => onChangePreferLocal(e.target.checked)}
                  className="mt-0.5 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-400"
                />
                <span className="text-[11px] text-slate-200 leading-snug">
                  Require on-device recognition (<code className="text-[10px] text-amber-300">processLocally</code>)
                  <span className="block text-[10px] text-slate-400 mt-0.5">
                    {snapshot.capabilities.supportsProcessLocally
                      ? 'Supported by this browser. Never silently falls back to cloud processing.'
                      : 'Not exposed by this browser. Keeping this checked blocks external browser speech processing.'}
                  </span>
                </span>
              </label>
            )}

            <p className="text-[10px] text-slate-400 leading-relaxed border-t border-slate-800 pt-1.5">
              {snapshot.privacyExplanation}
            </p>

            {snapshot.canOfferStandardFallback && snapshot.capabilities.supported && (
              <button
                type="button"
                data-testid="voice-dictation-use-standard-button"
                onClick={() => onChangePreferLocal(false)}
                className="w-full py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-medium text-amber-200 transition-colors cursor-pointer"
              >
                Switch to Standard Browser Speech API
              </button>
            )}
          </div>

          <div className="flex items-center justify-between text-[10px] text-slate-500">
            <span>API: {snapshot.capabilities.apiName}</span>
            <span className="inline-flex items-center gap-1 text-emerald-400/90">
              <Check className="w-2.5 h-2.5" />
              0 AI tokens · No LLM calls
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

interface VoiceDictationStatusStripProps {
  snapshot: VoiceDictationSnapshot;
  onDismiss: () => void;
  onUseStandardFallback: () => void;
}

/**
 * Subtle, compact inline status or warning strip displayed directly under/above the dialogue textbox
 * only while listening, processing, paused, or reporting an error/permission/unsupported state.
 */
export const VoiceDictationStatusStrip: React.FC<VoiceDictationStatusStripProps> = ({
  snapshot,
  onDismiss,
  onUseStandardFallback,
}) => {
  const showActive =
    snapshot.state === 'listening' ||
    snapshot.state === 'checking_local' ||
    snapshot.state === 'processing' ||
    snapshot.state === 'paused';
  const showWarning =
    Boolean(snapshot.errorMessage) &&
    (snapshot.state === 'permission_denied' ||
      snapshot.state === 'error' ||
      snapshot.state === 'unsupported');
  const showNotice =
    snapshot.state === 'stopped' &&
    Boolean(snapshot.statusMessage) &&
    snapshot.statusMessage.toLowerCase().includes('no speech');

  if (!showActive && !showWarning && !showNotice) {
    return null;
  }

  const langOpt = getDictationLanguageOption(snapshot.language);

  if (showActive) {
    return (
      <div
        data-testid="voice-dictation-status-strip"
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-slate-950/90 border border-slate-800 text-[11px]"
      >
        <div className="flex items-center gap-2 min-w-0">
          {snapshot.state === 'listening' ? (
            <span className="inline-flex items-center gap-1.5 text-red-300 font-medium shrink-0">
              <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
              <span>Listening ({langOpt.shortLabel})</span>
            </span>
          ) : snapshot.state === 'paused' ? (
            <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium shrink-0">
              <Pause className="w-3 h-3" />
              <span>Paused ({langOpt.shortLabel})</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium shrink-0">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{snapshot.statusMessage || 'Processing...'}</span>
            </span>
          )}
          <span className="text-slate-400 truncate">
            {snapshot.interimTranscript
              ? `Hearing: "${snapshot.interimTranscript}"`
              : snapshot.recognitionMode === 'on_device'
              ? 'On-device · Speak naturally, then review before submitting.'
              : 'Browser speech API · Speak naturally, then review before submitting.'}
          </span>
        </div>
        <span className="text-[10px] font-mono text-slate-500 shrink-0">
          {snapshot.recognitionMode === 'on_device' ? 'Local' : 'Browser API'}
        </span>
      </div>
    );
  }

  return (
    <div
      data-testid="voice-dictation-error-strip"
      role="status"
      aria-live="polite"
      className={`flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] ${
        showWarning
          ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
          : 'bg-slate-900/90 border-slate-700/80 text-slate-300'
      }`}
    >
      <div className="flex items-start gap-1.5 min-w-0">
        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1 min-w-0">
          <p className="leading-snug">{snapshot.errorMessage || snapshot.statusMessage}</p>
          {snapshot.canOfferStandardFallback && snapshot.capabilities.supported && (
            <button
              type="button"
              onClick={onUseStandardFallback}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-medium text-amber-200 cursor-pointer"
            >
              Use Standard Browser Speech API instead
            </button>
          )}
        </div>
      </div>
      {snapshot.state !== 'unsupported' && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss dictation notice"
          className="p-0.5 rounded text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
