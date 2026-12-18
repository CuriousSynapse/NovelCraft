import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  FlaskConical,
  Loader2,
  Play,
  Square,
  Volume2,
} from 'lucide-react';
import {
  DRAMA_3_FISH_AUDIO_MODEL,
  FishAudioModel,
  FishAudioStandardModel,
  S3_PRO_FISH_AUDIO_MODEL,
  normalizeSpeakerKey,
  resolveCharacterVoiceId,
} from '../../config/characterVoices';
import {
  CharacterAsset,
  CharacterVoiceModelTier,
  CharacterVoicePerformanceMode,
} from '../../types/vn';
import {
  FishAudioTtsError,
  VoiceComparisonSampleResult,
  fishAudioService,
} from '../../services/fishAudioService';
import {
  formatUsdEstimate,
  formatUtf8Bytes,
  getFishAudioRatePerMillionBytes,
} from '../../services/ttsUsageService';

export interface ComparisonVoiceCandidate {
  rowId: string;
  characterId?: string;
  speaker: string;
  referenceId: string;
  voiceModelTier: CharacterVoiceModelTier;
  performanceMode: CharacterVoicePerformanceMode;
}

interface VoiceComparisonLabProps {
  voiceCandidates: ComparisonVoiceCandidate[];
  characters: CharacterAsset[];
  standardModel: FishAudioStandardModel;
  defaultVoiceId: string;
  narratorVoiceId: string;
  apiKey?: string;
  bookId?: string | null;
  autoToneEnabled: boolean;
  inlineVocalCuesEnabled: boolean;
  onApplyToCharacter?: (params: {
    rowId: string;
    tier: CharacterVoiceModelTier;
    performanceMode: CharacterVoicePerformanceMode;
  }) => void;
}

interface ComparisonSlotConfig {
  id: 'A' | 'B';
  label: string;
  model: FishAudioModel;
  performanceMode: CharacterVoicePerformanceMode;
}

interface ComparisonSlotState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  result?: VoiceComparisonSampleResult;
  error?: string;
}

const SAMPLE_DIALOGUE_PRESETS: Array<{
  id: string;
  label: string;
  text: string;
  aiEmotion?: string;
  aiVocalDelivery?: string;
}> = [
  {
    id: 'serious_conversational',
    label: 'Serious, Calm Conversation',
    text: "Look, I'm not trying to start an argument. We just need to be honest about what happened before tonight gets any more complicated.",
    aiEmotion: 'serious',
    aiVocalDelivery: 'conversational',
  },
  {
    id: 'everyday_natural',
    label: 'Everyday Conversational',
    text: 'Wait here a second while I grab my coat. If we leave before six, we might actually beat the rain.',
    aiEmotion: 'neutral',
  },
  {
    id: 'quiet_emotional',
    label: 'Quiet Vulnerability',
    text: "I didn't think you were going to come back after last night. Honestly, I wasn't sure what I'd say if you did.",
    aiEmotion: 'vulnerable',
    aiVocalDelivery: 'soft',
  },
  {
    id: 'subtle_dry',
    label: 'Understated Dry Remark',
    text: "That's certainly one way to explain it. Though I suspect we both know you're leaving out the interesting half.",
    aiEmotion: 'amused',
    aiVocalDelivery: 'dry',
  },
];

function modelToTier(model: FishAudioModel): CharacterVoiceModelTier {
  if (model === S3_PRO_FISH_AUDIO_MODEL) return 's3_pro';
  if (model === DRAMA_3_FISH_AUDIO_MODEL) return 'drama_3';
  return 'standard';
}

function formatModelLabel(model: FishAudioModel): string {
  if (model === S3_PRO_FISH_AUDIO_MODEL) return 'S3 Pro (s3-pro)';
  if (model === DRAMA_3_FISH_AUDIO_MODEL) return 'Drama 3 (drama-3)';
  return `Standard TTS (${model})`;
}

export const VoiceComparisonLab: React.FC<VoiceComparisonLabProps> = ({
  voiceCandidates,
  characters,
  standardModel,
  defaultVoiceId,
  narratorVoiceId,
  apiKey,
  bookId,
  autoToneEnabled,
  inlineVocalCuesEnabled,
  onApplyToCharacter,
}) => {
  const validCandidates = useMemo(
    () =>
      voiceCandidates.filter(
        (c) => c.speaker.trim() && normalizeSpeakerKey(c.speaker) !== 'narrator'
      ),
    [voiceCandidates]
  );

  const [selectedRowId, setSelectedRowId] = useState<string>(
    () => validCandidates[0]?.rowId || ''
  );
  const [samplePresetId, setSamplePresetId] = useState<string>(SAMPLE_DIALOGUE_PRESETS[0].id);
  const [sampleText, setSampleText] = useState<string>(SAMPLE_DIALOGUE_PRESETS[0].text);

  const [slotA, setSlotA] = useState<ComparisonSlotConfig>({
    id: 'A',
    label: 'Sample A',
    model: S3_PRO_FISH_AUDIO_MODEL,
    performanceMode: 'natural',
  });
  const [slotB, setSlotB] = useState<ComparisonSlotConfig>({
    id: 'B',
    label: 'Sample B',
    model: DRAMA_3_FISH_AUDIO_MODEL,
    performanceMode: 'minimal_direction',
  });

  const [stateA, setStateA] = useState<ComparisonSlotState>({ status: 'idle' });
  const [stateB, setStateB] = useState<ComparisonSlotState>({ status: 'idle' });
  const [playingClipId, setPlayingClipId] = useState<string | null>(null);
  const [appliedSlotId, setAppliedSlotId] = useState<'A' | 'B' | null>(null);

  useEffect(() => {
    if (
      validCandidates.length > 0 &&
      !validCandidates.some((c) => c.rowId === selectedRowId)
    ) {
      setSelectedRowId(validCandidates[0].rowId);
    }
  }, [validCandidates, selectedRowId]);

  useEffect(() => {
    const unsub = fishAudioService.subscribe((ttsState) => {
      if (ttsState.playingMessageId?.startsWith('__voice_lab_')) {
        setPlayingClipId(ttsState.playingMessageId);
      } else {
        setPlayingClipId(null);
      }
    });
    return () => {
      unsub();
      if (fishAudioService.getState().playingMessageId?.startsWith('__voice_lab_')) {
        fishAudioService.stop();
      }
    };
  }, []);

  const selectedCandidate = useMemo(
    () => validCandidates.find((c) => c.rowId === selectedRowId) || validCandidates[0] || null,
    [validCandidates, selectedRowId]
  );

  const draftVoiceMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of voiceCandidates) {
      if (c.speaker.trim() && c.referenceId.trim()) {
        map[c.speaker.trim()] = c.referenceId.trim();
      }
    }
    return map;
  }, [voiceCandidates]);

  const resolvedVoiceId = useMemo(() => {
    if (!selectedCandidate) return defaultVoiceId.trim();
    if (selectedCandidate.referenceId.trim()) return selectedCandidate.referenceId.trim();
    return resolveCharacterVoiceId(
      selectedCandidate.speaker,
      draftVoiceMap,
      defaultVoiceId.trim(),
      narratorVoiceId.trim()
    );
  }, [selectedCandidate, draftVoiceMap, defaultVoiceId, narratorVoiceId]);

  const matchedCharacter = useMemo(() => {
    if (!selectedCandidate) return null;
    return (
      characters.find(
        (ch) =>
          (selectedCandidate.characterId && ch.id === selectedCandidate.characterId) ||
          normalizeSpeakerKey(ch.name) === normalizeSpeakerKey(selectedCandidate.speaker)
      ) || null
    );
  }, [selectedCandidate, characters]);

  const activePreset = useMemo(
    () => SAMPLE_DIALOGUE_PRESETS.find((p) => p.id === samplePresetId) || null,
    [samplePresetId]
  );

  const modelChoices: Array<{ value: FishAudioModel; label: string }> = useMemo(() => {
    const list: Array<{ value: FishAudioModel; label: string }> = [
      { value: S3_PRO_FISH_AUDIO_MODEL, label: 'S3 Pro (s3-pro · $15/1M B)' },
      { value: DRAMA_3_FISH_AUDIO_MODEL, label: 'Drama 3 (drama-3 · $50/1M B)' },
    ];
    if (standardModel !== S3_PRO_FISH_AUDIO_MODEL) {
      const rate = getFishAudioRatePerMillionBytes(standardModel);
      list.push({
        value: standardModel,
        label: `Standard TTS (${standardModel} · ${rate === 0 ? 'Free' : `$${rate}/1M B`})`,
      });
    } else {
      list.push({ value: 's2-pro', label: 'Standard TTS (s2-pro · $15/1M B)' });
    }
    return list;
  }, [standardModel]);

  const runSlot = async (slot: ComparisonSlotConfig) => {
    const setSlotState = slot.id === 'A' ? setStateA : setStateB;
    const trimmedText = sampleText.trim();
    if (!trimmedText) {
      setSlotState({
        status: 'error',
        error: 'Enter sample dialogue text to generate audio.',
      });
      return;
    }
    if (!resolvedVoiceId) {
      setSlotState({
        status: 'error',
        error: 'Selected character has no Fish Audio voice reference_id configured.',
      });
      return;
    }

    setAppliedSlotId(null);
    setSlotState({ status: 'loading' });
    try {
      const result = await fishAudioService.synthesizeComparisonSample({
        voiceId: resolvedVoiceId,
        text: trimmedText,
        model: slot.model,
        performanceMode: slot.performanceMode,
        speaker: selectedCandidate?.speaker || 'Character',
        characterId: selectedCandidate?.characterId || matchedCharacter?.id || null,
        character: matchedCharacter,
        bookId: bookId || null,
        aiEmotion: activePreset?.aiEmotion || null,
        aiVocalDelivery: activePreset?.aiVocalDelivery || null,
        apiKey: apiKey?.trim() || undefined,
        autoToneEnabled,
        inlineVocalCuesEnabled,
      });
      setSlotState({ status: 'ready', result });
    } catch (err: any) {
      const msg =
        err instanceof FishAudioTtsError
          ? err.message
          : err?.message || `Failed to generate audio for ${formatModelLabel(slot.model)}.`;
      setSlotState({ status: 'error', error: msg });
    }
  };

  const handleGenerateBoth = async () => {
    await Promise.all([runSlot(slotA), runSlot(slotB)]);
  };

  const handleTogglePlay = async (slotId: 'A' | 'B', result?: VoiceComparisonSampleResult) => {
    if (!result?.audioBlob) return;
    const clipId = `__voice_lab_${slotId}`;
    await fishAudioService.togglePlayComparisonBlob(clipId, result.audioBlob);
  };

  const handleApplySlot = (slot: ComparisonSlotConfig) => {
    if (!selectedCandidate || !onApplyToCharacter) return;
    onApplyToCharacter({
      rowId: selectedCandidate.rowId,
      tier: modelToTier(slot.model),
      performanceMode: slot.performanceMode,
    });
    setAppliedSlotId(slot.id);
  };

  const renderSlotCard = (
    slot: ComparisonSlotConfig,
    setSlot: React.Dispatch<React.SetStateAction<ComparisonSlotConfig>>,
    slotState: ComparisonSlotState
  ) => {
    const clipId = `__voice_lab_${slot.id}`;
    const isPlaying = playingClipId === clipId;
    const res = slotState.result;

    return (
      <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-200">{slot.label}</span>
          <button
            type="button"
            onClick={() => runSlot(slot)}
            disabled={slotState.status === 'loading'}
            className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-100 flex items-center gap-1 disabled:opacity-50 cursor-pointer"
          >
            {slotState.status === 'loading' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Volume2 className="w-3 h-3 text-amber-300" />
                Generate
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-1.5">
          <select
            aria-label={`${slot.label} Fish Audio model`}
            value={slot.model}
            onChange={(e) => {
              const nextModel = e.target.value as FishAudioModel;
              setSlot((prev) => ({
                ...prev,
                model: nextModel,
                performanceMode:
                  nextModel === S3_PRO_FISH_AUDIO_MODEL ? 'natural' : prev.performanceMode,
              }));
              setAppliedSlotId(null);
            }}
            className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-[11px] text-slate-100 font-mono"
          >
            {modelChoices.map((mc) => (
              <option key={mc.value} value={mc.value}>
                {mc.label}
              </option>
            ))}
          </select>

          <select
            aria-label={`${slot.label} performance mode`}
            value={slot.performanceMode}
            onChange={(e) => {
              setSlot((prev) => ({
                ...prev,
                performanceMode: e.target.value as CharacterVoicePerformanceMode,
              }));
              setAppliedSlotId(null);
            }}
            className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-[11px] text-slate-200"
          >
            <option value="natural">Natural Mode (Clean dialogue, no auto tags)</option>
            <option value="minimal_direction">Minimal Direction (High-confidence cues only)</option>
          </select>
        </div>

        {slotState.status === 'error' && slotState.error && (
          <div className="p-2 rounded bg-red-950/50 border border-red-800/60 text-[10px] text-red-200 flex items-start gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
            <span>{slotState.error}</span>
          </div>
        )}

        {slotState.status === 'ready' && res && (
          <div className="p-2 rounded bg-slate-900/90 border border-slate-800 space-y-1.5 text-[10px]">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleTogglePlay(slot.id, res)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1 border cursor-pointer ${
                  isPlaying
                    ? 'bg-red-500/15 border-red-500/40 text-red-300'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                }`}
              >
                {isPlaying ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    Stop
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 fill-current" />
                    Play Audio
                  </>
                )}
              </button>

              <span className="font-mono text-slate-400">
                {res.fromCache ? 'Cached' : `${res.durationMs}ms`} · {res.model}
              </span>
            </div>

            <div className="text-slate-400 space-y-0.5 font-mono tabular-nums">
              <div className="flex justify-between gap-2">
                <span>Sent UTF-8:</span>
                <span className="text-slate-200">{formatUtf8Bytes(res.inputUtf8Bytes)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>
                  {res.usageSource === 'provider_reported'
                    ? 'Provider billed:'
                    : 'Est. cost (UTF-8):'}
                </span>
                <span className="text-amber-200">
                  {res.usageSource === 'provider_reported' &&
                  typeof res.reportedBilledBytes === 'number'
                    ? `${formatUtf8Bytes(res.reportedBilledBytes)} (~${formatUsdEstimate(res.estimatedCostUsd)})`
                    : `~${formatUsdEstimate(res.estimatedCostUsd)}`}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 break-words pt-0.5 border-t border-slate-800/80">
                <span className="text-slate-500">Sent text: </span>
                <span className="text-slate-300">{res.sentText}</span>
              </div>
            </div>

            {selectedCandidate && onApplyToCharacter && (
              <button
                type="button"
                onClick={() => handleApplySlot(slot)}
                className="w-full py-1 px-2 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-medium text-emerald-300 flex items-center justify-center gap-1 cursor-pointer"
              >
                {appliedSlotId === slot.id ? (
                  <>
                    <Check className="w-3 h-3" />
                    Applied to {selectedCandidate.speaker} (Save Settings to persist)
                  </>
                ) : (
                  <>
                    Apply {res.model} ({slot.performanceMode === 'natural' ? 'Natural' : 'Minimal'}) to{' '}
                    {selectedCandidate.speaker}
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <FlaskConical className="w-3.5 h-3.5 text-emerald-400" />
          <div>
            <span className="text-xs font-semibold text-slate-200 block">
              Voice Comparison Lab
            </span>
            <span className="text-[10px] text-slate-400">
              Compare S3 Pro, Drama 3, and Standard TTS with the exact same character voice ID and dialogue. Never changes saved character configs unless you click Apply.
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleGenerateBoth}
          disabled={stateA.status === 'loading' || stateB.status === 'loading'}
          className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
        >
          {stateA.status === 'loading' || stateB.status === 'loading' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Comparing...
            </>
          ) : (
            <>
              <FlaskConical className="w-3 h-3" />
              Generate Both
            </>
          )}
        </button>
      </div>

      {/* Shared Character Voice & Sample Dialogue Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <label
            htmlFor="voice-lab-character-select"
            className="block text-[10px] text-slate-400 mb-1"
          >
            Character Voice (Existing <code className="font-mono">reference_id</code>)
          </label>
          <select
            id="voice-lab-character-select"
            value={selectedRowId}
            onChange={(e) => {
              setSelectedRowId(e.target.value);
              setAppliedSlotId(null);
            }}
            className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
          >
            {validCandidates.length === 0 ? (
              <option value="">No character voices configured</option>
            ) : (
              validCandidates.map((c) => (
                <option key={c.rowId} value={c.rowId}>
                  {c.speaker} ({c.referenceId.trim() ? c.referenceId.trim().slice(0, 14) + '…' : 'default voice'})
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label
            htmlFor="voice-lab-preset-select"
            className="block text-[10px] text-slate-400 mb-1"
          >
            Sample Dialogue Preset
          </label>
          <select
            id="voice-lab-preset-select"
            value={samplePresetId}
            onChange={(e) => {
              const id = e.target.value;
              setSamplePresetId(id);
              const found = SAMPLE_DIALOGUE_PRESETS.find((p) => p.id === id);
              if (found) setSampleText(found.text);
            }}
            className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
          >
            {SAMPLE_DIALOGUE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="voice-lab-sample-text" className="block text-[10px] text-slate-400 mb-1">
          Shared Dialogue Line (identical text &amp; voice ID sent to both slots)
        </label>
        <textarea
          id="voice-lab-sample-text"
          rows={2}
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          placeholder="Type any dialogue line to test across S3 Pro, Drama 3, and Standard TTS..."
          className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 resize-none"
        />
      </div>

      {/* Side-by-Side Comparison Slots */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {renderSlotCard(slotA, setSlotA, stateA)}
        {renderSlotCard(slotB, setSlotB, stateB)}
      </div>
    </div>
  );
};
