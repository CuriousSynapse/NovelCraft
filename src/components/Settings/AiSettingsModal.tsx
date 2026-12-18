import React, { useState, useEffect, useMemo } from 'react';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookVoiceRoutingConfig,
  CharacterAsset,
  CharacterVoiceModelTier,
  CharacterVoicePerformanceMode,
  ImportedStoryRecord,
  BookRecord,
  NarrativeMode,
  MinimalDiagnosticResult,
} from '../../types/vn';
import {
  FishAudioTtsError,
  fetchFishAudioEnvStatus,
  fishAudioService,
} from '../../services/fishAudioService';
import { prepareFishAudioDialogue } from '../../services/ttsEmotionService';
import { AiOrchestrator } from '../../services/aiOrchestrator';
import { formatFailureStateLabel } from '../../services/streamReliability';
import {
  CHARACTER_VOICES,
  DEFAULT_FISH_AUDIO_VOICE_ID,
  DEFAULT_S3_PRO_PERFORMANCE_MODE,
  DRAMA_3_FISH_AUDIO_MODEL,
  FishAudioModel,
  FishAudioStandardModel,
  RECOMMENDED_NEW_CHARACTER_VOICE_TIER,
  S3_PRO_FISH_AUDIO_MODEL,
  STANDARD_FISH_AUDIO_MODELS,
  buildCharacterVoiceRoutingKey,
  clearFishAudioSettings,
  getBookVoiceRoutingConfig,
  isValidCharacterVoicePerformanceMode,
  loadFishAudioSettings,
  normalizeSpeakerKey,
  resolveCharacterVoiceId,
  resolveDefaultPerformanceModeForTier,
  resolveNarratorVoiceId,
  resolveStandardFishAudioModel,
  saveFishAudioSettings,
} from '../../config/characterVoices';
import { TtsUsageBreakdownPanel } from './TtsUsageBreakdownPanel';
import { VoiceComparisonLab } from './VoiceComparisonLab';
import {
  Sliders,
  Sparkles,
  Key,
  ShieldCheck,
  Check,
  Copy,
  Terminal,
  Cpu,
  BookOpen,
  FileText,
  CheckCircle2,
  AlertCircle,
  Activity,
  BrainCircuit,
  ScrollText,
  Info,
  Volume2,
  Plus,
  Trash2,
  RotateCcw,
  Play,
  Square,
  Loader2,
  Search,
  User,
} from 'lucide-react';

interface VoicePreviewPreset {
  id: string;
  label: string;
  sampleText: string;
  aiEmotion?: string;
  narration?: string;
}

const VOICE_PREVIEW_PRESETS: VoicePreviewPreset[] = [
  {
    id: 'relieved',
    label: 'Quiet Relief',
    sampleText: "That's the first time it's felt like it's actually mine and not just luck.",
    aiEmotion: 'relieved',
    narration: 'They let out a quiet breath, shoulders relaxing at last.',
  },
  {
    id: 'pause_sigh',
    label: 'Pause + Soft Sigh',
    sampleText: '[soft sigh] Are you okay? [pause] You look exhausted.',
    aiEmotion: 'worried, tender',
  },
  {
    id: 'restrained_anger',
    label: 'Restrained Anger',
    sampleText: "Put the blade down. We're going to talk about this calmly, right now.",
    aiEmotion: 'restrained anger',
    narration: 'Their jaw tightens, voice kept deliberately low and controlled.',
  },
  {
    id: 'sarcastic',
    label: 'Dry Sarcasm',
    sampleText: "Oh, brilliant plan. Because sneaking past the night watch worked out so well last time.",
    aiEmotion: 'sarcastic',
  },
  {
    id: 'sincere',
    label: 'Sincere Apology',
    sampleText: "I'm really sorry I snapped at you earlier. I shouldn't have said that.",
    aiEmotion: 'sincere',
  },
  {
    id: 'affectionate',
    label: 'Warm / Tender',
    sampleText: '[chuckles] I missed you. [pause] I am really glad you came back.',
    aiEmotion: 'affectionate, tender',
  },
  {
    id: 'whispering',
    label: 'Whispering',
    sampleText: '[whispers] Stay quiet—someone is coming down the corridor.',
    aiEmotion: 'anxious',
  },
  {
    id: 'neutral',
    label: 'Natural (Neutral)',
    sampleText: 'We should meet outside the archive right after the afternoon lecture.',
    aiEmotion: 'neutral',
  },
];

interface VoiceMappingRow {
  rowId: string;
  characterId?: string;
  speaker: string;
  referenceId: string;
  voiceModelTier: CharacterVoiceModelTier;
  performanceMode: CharacterVoicePerformanceMode;
  source: 'registered' | 'story' | 'default' | 'custom';
  editableName: boolean;
}

function resolveInitialTierForRow(
  characterId: string | undefined,
  speakerName: string,
  bookRouting: BookVoiceRoutingConfig | null
): CharacterVoiceModelTier {
  const tiers = bookRouting?.characterModelTiers;
  if (!tiers) return 'standard';
  if (characterId && tiers[characterId]) {
    return tiers[characterId];
  }
  const norm = normalizeSpeakerKey(speakerName);
  const speakerKey = norm ? `speaker:${norm}` : '';
  if (speakerKey && tiers[speakerKey]) {
    return tiers[speakerKey];
  }
  if (tiers[speakerName.trim()]) {
    return tiers[speakerName.trim()];
  }
  if (norm) {
    const matched = Object.entries(tiers).find(
      ([k]) => normalizeSpeakerKey(k.replace(/^speaker:/, '')) === norm
    );
    if (matched) return matched[1];
  }
  return 'standard';
}

function resolveInitialPerformanceModeForRow(
  characterId: string | undefined,
  speakerName: string,
  tier: CharacterVoiceModelTier,
  bookRouting: BookVoiceRoutingConfig | null
): CharacterVoicePerformanceMode {
  const modes = bookRouting?.characterPerformanceModes;
  if (modes) {
    if (characterId && isValidCharacterVoicePerformanceMode(modes[characterId])) {
      return modes[characterId];
    }
    const norm = normalizeSpeakerKey(speakerName);
    const speakerKey = norm ? `speaker:${norm}` : '';
    if (speakerKey && isValidCharacterVoicePerformanceMode(modes[speakerKey])) {
      return modes[speakerKey];
    }
    if (isValidCharacterVoicePerformanceMode(modes[speakerName.trim()])) {
      return modes[speakerName.trim()];
    }
    if (norm) {
      const matched = Object.entries(modes).find(
        ([k]) => normalizeSpeakerKey(k.replace(/^speaker:/, '')) === norm
      );
      if (matched && isValidCharacterVoicePerformanceMode(matched[1])) {
        return matched[1];
      }
    }
  }
  return resolveDefaultPerformanceModeForTier(tier);
}

function buildInitialVoiceRows(
  registeredCharacters: CharacterAsset[],
  activeStory: ImportedStoryRecord | null | undefined,
  savedMap: Record<string, string>,
  bookRouting: BookVoiceRoutingConfig | null,
  playerName?: string | null
): VoiceMappingRow[] {
  const rows: VoiceMappingRow[] = [];
  const seenKeys = new Set<string>();
  const normalizedPlayerName = playerName ? normalizeSpeakerKey(playerName) : '';

  const findSavedOverride = (name: string): string => {
    if (savedMap[name]?.trim()) return savedMap[name].trim();
    const norm = normalizeSpeakerKey(name);
    for (const [k, v] of Object.entries(savedMap)) {
      if (normalizeSpeakerKey(k) === norm && v?.trim()) {
        return v.trim();
      }
    }
    return '';
  };

  const addRow = (
    name: string,
    source: VoiceMappingRow['source'],
    editableName: boolean,
    characterId?: string
  ) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const norm = normalizeSpeakerKey(trimmed);
    if (!norm || norm === 'narrator' || seenKeys.has(norm)) return;
    // Player character has its own dedicated row at the top defaulting strictly to No Voice
    if (normalizedPlayerName && norm === normalizedPlayerName && !characterId) return;
    seenKeys.add(norm);
    const resolvedTier = resolveInitialTierForRow(characterId, trimmed, bookRouting);
    rows.push({
      rowId: `voice_row_${rows.length}_${norm.replace(/\W+/g, '_')}`,
      characterId,
      speaker: trimmed,
      referenceId: findSavedOverride(trimmed),
      voiceModelTier: resolvedTier,
      performanceMode: resolveInitialPerformanceModeForRow(
        characterId,
        trimmed,
        resolvedTier,
        bookRouting
      ),
      source,
      editableName,
    });
  };

  // 1. Registered characters from Asset Library / active book
  for (const ch of registeredCharacters) {
    addRow(ch.name, 'registered', false, ch.id);
  }

  // 2. Story characters detected in transcript or Story Bible profiles
  for (const chName of activeStory?.detectedCharacters || []) {
    addRow(chName, 'story', false);
  }
  for (const prof of activeStory?.extractedCharacterProfiles || []) {
    addRow(prof.name, 'story', false);
  }

  // 3. Static defaults defined in CHARACTER_VOICES (Narrator excluded — configured above)
  for (const defaultName of Object.keys(CHARACTER_VOICES)) {
    addRow(defaultName, 'default', false);
  }

  // 4. Custom speaker names saved in localStorage
  for (const savedName of Object.keys(savedMap)) {
    addRow(savedName, 'custom', true);
  }

  return rows;
}

interface AiSettingsModalProps {
  config: AiProviderConfig;
  activeBook?: BookRecord | null;
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  activeStory?: ImportedStoryRecord | null;
  onSave: (
    config: AiProviderConfig,
    bookVoiceRouting?: BookVoiceRoutingConfig
  ) => Promise<void>;
  onClose: () => void;
}

export const AiSettingsModal: React.FC<AiSettingsModalProps> = ({
  config,
  activeBook,
  backgrounds,
  characters,
  activeStory,
  onSave,
  onClose,
}) => {
  const initialFishSettings = useMemo(() => loadFishAudioSettings(), []);
  const initialBookRouting = useMemo(
    () =>
      getBookVoiceRoutingConfig({
        bookId: activeBook?.id,
        explicitBookRouting: activeBook?.voiceRouting,
        settings: initialFishSettings,
      }),
    [activeBook?.id, activeBook?.voiceRouting, initialFishSettings]
  );
  const resolvedPlayerName = useMemo(
    () =>
      activeStory?.playerCharacterProfile?.name?.trim() ||
      (activeStory?.playerCharacterProfile?.characterId
        ? characters.find((c) => c.id === activeStory.playerCharacterProfile?.characterId)?.name?.trim()
        : undefined) ||
      undefined,
    [
      activeStory?.playerCharacterProfile?.name,
      activeStory?.playerCharacterProfile?.characterId,
      characters,
    ]
  );

  const [provider, setProvider] = useState<'gemini' | 'deepseek'>(config.provider || 'deepseek');
  const [deepseekApiKey, setDeepseekApiKey] = useState(config.deepseekApiKey || '');
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState(
    config.deepseekBaseUrl || 'https://api.deepseek.com'
  );
  const [deepseekModel, setDeepseekModel] = useState(config.deepseekModel || 'deepseek-chat');
  const [fishAudioApiKey, setFishAudioApiKey] = useState(config.fishAudioApiKey || '');
  const [fishEnvConfigured, setFishEnvConfigured] = useState<boolean | null>(null);
  const [fishStandardModel, setFishStandardModel] = useState<FishAudioStandardModel>(() =>
    resolveStandardFishAudioModel(initialFishSettings)
  );
  const [allowDrama3Fallback, setAllowDrama3Fallback] = useState<boolean>(() =>
    Boolean(
      initialBookRouting?.allowDrama3FallbackToStandard ??
        initialFishSettings.allowDrama3FallbackToStandard ??
        false
    )
  );
  const [playerVoiceTier, setPlayerVoiceTier] = useState<CharacterVoiceModelTier>(
    () => initialBookRouting?.playerVoiceTier || 'none'
  );
  const [playerPerformanceMode, setPlayerPerformanceMode] =
    useState<CharacterVoicePerformanceMode>(() =>
      initialBookRouting?.playerPerformanceMode &&
      isValidCharacterVoicePerformanceMode(initialBookRouting.playerPerformanceMode)
        ? initialBookRouting.playerPerformanceMode
        : resolveDefaultPerformanceModeForTier(initialBookRouting?.playerVoiceTier || 'none')
    );
  const [voiceSearchQuery, setVoiceSearchQuery] = useState<string>('');
  const [voiceTierFilter, setVoiceTierFilter] = useState<'all' | CharacterVoiceModelTier>('all');
  const [fishDefaultVoiceId, setFishDefaultVoiceId] = useState<string>(
    () => initialFishSettings.defaultVoiceId
  );
  const [fishNarratorVoiceId, setFishNarratorVoiceId] = useState<string>(() => {
    return initialFishSettings.narratorVoiceId || initialFishSettings.characterVoices['Narrator'] || '';
  });
  const [fishNarrativeTtsEnabled, setFishNarrativeTtsEnabled] = useState<boolean>(
    () => initialFishSettings.narrativeTtsEnabled !== false
  );
  const [fishDialogueTtsEnabled, setFishDialogueTtsEnabled] = useState<boolean>(
    () => initialFishSettings.dialogueTtsEnabled !== false
  );
  const [fishAutoPlayNarrative, setFishAutoPlayNarrative] = useState<boolean>(
    () => initialFishSettings.autoPlayNarrative !== false
  );
  const [fishAutoEmotionEnabled, setFishAutoEmotionEnabled] = useState<boolean>(
    () => initialFishSettings.autoEmotionEnabled !== false
  );
  const [fishInlineVocalCuesEnabled, setFishInlineVocalCuesEnabled] = useState<boolean>(
    () => initialFishSettings.inlineVocalCuesEnabled !== false
  );
  const [voiceRows, setVoiceRows] = useState<VoiceMappingRow[]>(() =>
    buildInitialVoiceRows(
      characters,
      activeStory,
      initialFishSettings.characterVoices,
      initialBookRouting,
      resolvedPlayerName
    )
  );
  const [previewSpeaker, setPreviewSpeaker] = useState<string>(() => {
    const initialRows = buildInitialVoiceRows(
      characters,
      activeStory,
      initialFishSettings.characterVoices,
      initialBookRouting,
      resolvedPlayerName
    );
    return initialRows[0]?.speaker || 'Narrator';
  });
  const [previewPresetId, setPreviewPresetId] = useState<string>('relieved');
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [storyPremise, setStoryPremise] = useState(config.storyPremise || '');

  // Narrative Mode & Thinking Mode state
  const [narrativeMode, setNarrativeMode] = useState<NarrativeMode>(
    config.narrativeMode || 'novel_roleplay'
  );
  const [thinkingMode, setThinkingMode] = useState<boolean>(config.thinkingMode ?? false);
  const [reasoningEffort, setReasoningEffort] = useState<'high' | 'max'>(
    config.reasoningEffort || 'high'
  );
  const [maxOutputTokens, setMaxOutputTokens] = useState<number>(config.maxOutputTokens || 4096);
  const [requestTimeoutSeconds, setRequestTimeoutSeconds] = useState<number>(
    config.requestTimeoutSeconds || 180
  );
  const [streamInactivityTimeoutSeconds, setStreamInactivityTimeoutSeconds] = useState<number>(
    config.streamInactivityTimeoutSeconds || 60
  );
  const [geminiModel, setGeminiModel] = useState<'auto' | 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'>(
    config.geminiModel || 'auto'
  );
  const [preferNonStreamingFallback, setPreferNonStreamingFallback] = useState<boolean>(
    Boolean(config.preferNonStreamingFallback)
  );
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResult, setDiagResult] = useState<MinimalDiagnosticResult | null>(null);

  const [activeTab, setActiveTab] = useState<'config' | 'schema' | 'context'>('config');
  const [copied, setCopied] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const PREVIEW_MESSAGE_ID = '__settings_voice_preview__';

  useEffect(() => {
    let mounted = true;
    fetchFishAudioEnvStatus().then(({ envKeyConfigured }) => {
      if (mounted) {
        setFishEnvConfigured(envKeyConfigured);
      }
    });
    const unsubscribeTts = fishAudioService.subscribe((ttsState) => {
      if (!mounted) return;
      if (ttsState.loadingMessageId === PREVIEW_MESSAGE_ID) {
        setPreviewStatus('loading');
      } else if (ttsState.playingMessageId === PREVIEW_MESSAGE_ID) {
        setPreviewStatus('playing');
      } else {
        setPreviewStatus('idle');
      }
    });
    return () => {
      mounted = false;
      unsubscribeTts();
      const state = fishAudioService.getState();
      if (
        state.playingMessageId === PREVIEW_MESSAGE_ID ||
        state.loadingMessageId === PREVIEW_MESSAGE_ID ||
        state.pausedMessageId === PREVIEW_MESSAGE_ID
      ) {
        fishAudioService.stop();
      }
    };
  }, []);

  const handleAddCustomVoiceRow = () => {
    setVoiceRows((prev) => [
      ...prev,
      {
        rowId: `custom_voice_${Date.now()}_${prev.length}`,
        speaker: '',
        referenceId: '',
        voiceModelTier: RECOMMENDED_NEW_CHARACTER_VOICE_TIER,
        performanceMode: DEFAULT_S3_PRO_PERFORMANCE_MODE,
        source: 'custom',
        editableName: true,
      },
    ]);
  };

  const handleUpdateVoiceRow = (
    rowId: string,
    field: 'speaker' | 'referenceId' | 'voiceModelTier' | 'performanceMode',
    value: string
  ) => {
    setVoiceRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        if (field === 'voiceModelTier') {
          const nextTier = value as CharacterVoiceModelTier;
          const nextMode =
            nextTier === 's3_pro'
              ? DEFAULT_S3_PRO_PERFORMANCE_MODE
              : row.voiceModelTier === 's3_pro'
              ? resolveDefaultPerformanceModeForTier(nextTier)
              : row.performanceMode;
          return {
            ...row,
            voiceModelTier: nextTier,
            performanceMode: nextMode,
          };
        }
        if (field === 'performanceMode') {
          return {
            ...row,
            performanceMode: value as CharacterVoicePerformanceMode,
          };
        }
        return {
          ...row,
          [field]: value,
        };
      })
    );
  };

  const handleApplyComparisonToCharacter = (params: {
    rowId: string;
    tier: CharacterVoiceModelTier;
    performanceMode: CharacterVoicePerformanceMode;
  }) => {
    setVoiceRows((prev) =>
      prev.map((row) =>
        row.rowId === params.rowId
          ? {
              ...row,
              voiceModelTier: params.tier,
              performanceMode: params.performanceMode,
            }
          : row
      )
    );
  };

  const handleRemoveVoiceRow = (rowId: string) => {
    setVoiceRows((prev) => prev.filter((row) => row.rowId !== rowId));
  };

  const handleResetVoiceMappings = () => {
    clearFishAudioSettings();
    setFishStandardModel('s2-pro');
    setAllowDrama3Fallback(false);
    setPlayerVoiceTier('none');
    setPlayerPerformanceMode('minimal_direction');
    setFishDefaultVoiceId('');
    setFishNarratorVoiceId('');
    setFishNarrativeTtsEnabled(true);
    setFishDialogueTtsEnabled(true);
    setFishAutoPlayNarrative(true);
    setFishAutoEmotionEnabled(true);
    setFishInlineVocalCuesEnabled(true);
    setVoiceRows(
      buildInitialVoiceRows(
        characters,
        activeStory,
        {},
        null,
        resolvedPlayerName
      )
    );
  };

  const selectedPreviewPreset =
    VOICE_PREVIEW_PRESETS.find((p) => p.id === previewPresetId) || VOICE_PREVIEW_PRESETS[0];

  const previewDraftVoiceMap: Record<string, string> = {};
  for (const row of voiceRows) {
    const cleanSpeaker = row.speaker.trim();
    const cleanRefId = row.referenceId.trim();
    if (cleanSpeaker && cleanRefId) {
      previewDraftVoiceMap[cleanSpeaker] = cleanRefId;
    }
  }

  const previewSpeakerRow = voiceRows.find(
    (r) => normalizeSpeakerKey(r.speaker) === normalizeSpeakerKey(previewSpeaker)
  );
  const previewResolvedTier: CharacterVoiceModelTier =
    previewSpeaker === 'Narrator'
      ? 'standard'
      : previewSpeakerRow?.voiceModelTier || 'standard';
  const previewPerformanceMode: CharacterVoicePerformanceMode =
    previewSpeaker === 'Narrator'
      ? 'minimal_direction'
      : previewSpeakerRow?.performanceMode ||
        resolveDefaultPerformanceModeForTier(previewResolvedTier);
  const previewEffectiveModel: FishAudioModel =
    previewResolvedTier === 's3_pro'
      ? S3_PRO_FISH_AUDIO_MODEL
      : previewResolvedTier === 'drama_3'
      ? DRAMA_3_FISH_AUDIO_MODEL
      : fishStandardModel;

  const previewPreparedDialogue =
    previewSpeaker === 'Narrator'
      ? null
      : prepareFishAudioDialogue({
          dialogueText: selectedPreviewPreset.sampleText,
          speaker: previewSpeaker,
          narrationText: selectedPreviewPreset.narration,
          aiEmotion: selectedPreviewPreset.aiEmotion,
          character:
            characters.find(
              (c) => normalizeSpeakerKey(c.name) === normalizeSpeakerKey(previewSpeaker)
            ) || null,
          model: previewEffectiveModel,
          performanceMode: previewPerformanceMode,
          autoToneEnabled: fishAutoEmotionEnabled,
          inlineVocalCuesEnabled: fishInlineVocalCuesEnabled,
        });

  const voiceTierCounts = useMemo(() => {
    let s3Pro = 0;
    let drama3 = 0;
    let standard = 0;
    let none = 0;
    for (const r of voiceRows) {
      if (r.voiceModelTier === 's3_pro') s3Pro++;
      else if (r.voiceModelTier === 'drama_3') drama3++;
      else if (r.voiceModelTier === 'none') none++;
      else standard++;
    }
    if (playerVoiceTier === 's3_pro') s3Pro++;
    else if (playerVoiceTier === 'drama_3') drama3++;
    else if (playerVoiceTier === 'none') none++;
    else standard++;
    return { s3Pro, drama3, standard, none };
  }, [voiceRows, playerVoiceTier]);

  const filteredVoiceRows = useMemo(() => {
    const q = voiceSearchQuery.trim().toLowerCase();
    return voiceRows.filter((row) => {
      if (voiceTierFilter !== 'all' && row.voiceModelTier !== voiceTierFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.speaker.toLowerCase().includes(q) ||
        row.referenceId.toLowerCase().includes(q)
      );
    });
  }, [voiceRows, voiceSearchQuery, voiceTierFilter]);

  const handleToggleVoicePreview = async () => {
    setPreviewError(null);
    if (previewStatus === 'playing' || previewStatus === 'loading') {
      fishAudioService.stop();
      return;
    }

    if (previewSpeaker !== 'Narrator' && previewResolvedTier === 'none') {
      setPreviewError(
        `${previewSpeaker} is set to No Voice. Switch their voice model to S3 Pro, Standard TTS, or Drama 3 to preview audio.`
      );
      return;
    }

    try {
      if (previewSpeaker === 'Narrator') {
        const narratorRefId = resolveNarratorVoiceId(
          previewDraftVoiceMap,
          fishNarratorVoiceId.trim(),
          fishDefaultVoiceId.trim()
        );
        await fishAudioService.playNarration({
          messageId: PREVIEW_MESSAGE_ID,
          narrationText:
            'Lantern light flickered across the wet flagstones as footsteps echoed down the corridor.',
          bookId: activeBook?.id || null,
          apiKey: fishAudioApiKey.trim() || undefined,
          model: fishStandardModel,
          narratorVoiceIdOverride: narratorRefId,
          defaultVoiceIdOverride: fishDefaultVoiceId.trim() || undefined,
          autoToneEnabled: fishAutoEmotionEnabled,
          forcePlay: true,
        });
      } else {
        const speakerRefId = resolveCharacterVoiceId(
          previewSpeaker,
          previewDraftVoiceMap,
          fishDefaultVoiceId.trim(),
          fishNarratorVoiceId.trim()
        );
        const matchedChar =
          characters.find(
            (c) => normalizeSpeakerKey(c.name) === normalizeSpeakerKey(previewSpeaker)
          ) || null;
        await fishAudioService.togglePlayDialogue({
          messageId: PREVIEW_MESSAGE_ID,
          speaker: previewSpeaker,
          characterId: previewSpeakerRow?.characterId || matchedChar?.id || null,
          bookId: activeBook?.id || null,
          text: selectedPreviewPreset.sampleText,
          narrationText: selectedPreviewPreset.narration,
          aiEmotion: selectedPreviewPreset.aiEmotion,
          character: matchedChar,
          apiKey: fishAudioApiKey.trim() || undefined,
          tierOverride: previewResolvedTier,
          performanceModeOverride: previewPerformanceMode,
          allowFallbackToStandard: allowDrama3Fallback,
          voiceIdOverride: speakerRefId,
          defaultVoiceIdOverride: fishDefaultVoiceId.trim() || undefined,
          customVoiceMap: previewDraftVoiceMap,
          autoToneEnabled: fishAutoEmotionEnabled,
          inlineVocalCuesEnabled: fishInlineVocalCuesEnabled,
          forcePlay: true,
        });
      }
    } catch (err: any) {
      const msg =
        err instanceof FishAudioTtsError
          ? err.message
          : err?.message || 'Unable to play voice preview. Check your Fish Audio API key and voice ID.';
      setPreviewError(msg);
    }
  };

  // Effective model calculation
  const effectiveModel =
    provider === 'deepseek'
      ? thinkingMode
        ? deepseekModel === 'deepseek-chat'
          ? 'deepseek-reasoner'
          : deepseekModel
        : deepseekModel
      : geminiModel === 'gemini-3.1-flash-lite'
      ? 'gemini-3.1-flash-lite'
      : geminiModel === 'gemini-4-hydrogen'
      ? 'gemini-4-hydrogen'
      : 'gemini-4-hydrogen (auto)';

  const handleRunMinimalDiagnostic = async () => {
    setDiagRunning(true);
    setDiagResult(null);
    try {
      const result = await AiOrchestrator.runMinimalDiagnostic({
        model: geminiModel,
        stream: !preferNonStreamingFallback,
      });
      setDiagResult(result);
    } finally {
      setDiagRunning(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const nextCharacterVoices: Record<string, string> = {};
      const nextCharacterModelTiers: Record<string, CharacterVoiceModelTier> = {};
      const nextCharacterPerformanceModes: Record<string, CharacterVoicePerformanceMode> = {};
      for (const row of voiceRows) {
        const cleanSpeaker = row.speaker.trim();
        const cleanRefId = row.referenceId.trim();
        if (cleanSpeaker && cleanRefId) {
          nextCharacterVoices[cleanSpeaker] = cleanRefId;
        }
        const routingKey = buildCharacterVoiceRoutingKey(row.characterId, cleanSpeaker);
        if (routingKey) {
          nextCharacterModelTiers[routingKey] = row.voiceModelTier;
          nextCharacterPerformanceModes[routingKey] = row.performanceMode;
        }
      }

      const nextBookVoiceRouting: BookVoiceRoutingConfig = {
        characterModelTiers: nextCharacterModelTiers,
        characterPerformanceModes: nextCharacterPerformanceModes,
        allowDrama3FallbackToStandard: allowDrama3Fallback,
        playerVoiceTier,
        playerPerformanceMode,
        updatedAt: Date.now(),
      };

      const existingFish = loadFishAudioSettings();
      const nextBookRoutingMap = activeBook?.id
        ? {
            ...(existingFish.bookVoiceRouting || {}),
            [activeBook.id]: nextBookVoiceRouting,
          }
        : existingFish.bookVoiceRouting;

      saveFishAudioSettings({
        model: fishStandardModel,
        standardModel: fishStandardModel,
        defaultVoiceId: fishDefaultVoiceId.trim(),
        narratorVoiceId: fishNarratorVoiceId.trim(),
        narrativeTtsEnabled: fishNarrativeTtsEnabled,
        dialogueTtsEnabled: fishDialogueTtsEnabled,
        autoPlayNarrative: fishAutoPlayNarrative,
        characterVoices: nextCharacterVoices,
        autoEmotionEnabled: fishAutoEmotionEnabled,
        inlineVocalCuesEnabled: fishInlineVocalCuesEnabled,
        allowDrama3FallbackToStandard: allowDrama3Fallback,
        ...(nextBookRoutingMap ? { bookVoiceRouting: nextBookRoutingMap } : {}),
      });
      fishAudioService.invalidateCacheForCurrentSettings(
        activeBook?.id || null,
        activeBook ? nextBookVoiceRouting : null
      );

      await onSave(
        {
          provider,
          geminiModel,
          deepseekApiKey: deepseekApiKey.trim(),
          deepseekBaseUrl: deepseekBaseUrl.trim(),
          deepseekModel: deepseekModel.trim(),
          fishAudioApiKey: fishAudioApiKey.trim(),
          storyPremise: storyPremise.trim(),
          thinkingMode,
          reasoningEffort,
          narrativeMode,
          maxOutputTokens,
          requestTimeoutSeconds,
          streamInactivityTimeoutSeconds,
          preferNonStreamingFallback,
        },
        activeBook ? nextBookVoiceRouting : undefined
      );
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const copySchemaToClipboard = () => {
    const samplePayloadSchema = {
      backgroundId: `Must be one of: [${backgrounds.map((b) => `"${b.id}"`).join(', ')}]`,
      characters: characters.map((c) => ({
        characterId: c.id,
        expression: `Must be one of: [${Object.keys(c.expressions).map((e) => `"${e}"`).join(', ')}]`,
        position: 'left | center | right',
        isSpeaking: 'boolean',
      })),
      speaker: 'Speaker name string',
      dialogue: 'Dialogue line string',
      narration: 'Atmospheric descriptive line',
      choices: [{ text: 'Choice text', promptHint: 'Next prompt hint' }],
    };
    navigator.clipboard.writeText(JSON.stringify(samplePayloadSchema, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-amber-400" />
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                AI Narrative Engine &amp; DeepSeek Settings
              </h3>
              {activeBook && (
                <p className="text-[11px] text-slate-400">
                  Configuring settings for book:{' '}
                  <span className="text-amber-300 font-medium">{activeBook.title}</span>
                </p>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1 cursor-pointer"
          >
            &times;
          </button>
        </div>

        {/* Status Bar */}
        <div className="mb-4 p-3 bg-slate-950 border border-slate-800 rounded-xl grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div>
            <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-semibold">
              Active Model
            </span>
            <span className="font-mono text-cyan-300 font-medium truncate block">
              {effectiveModel}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-semibold">
              Narrative Mode
            </span>
            <span className="text-amber-300 font-medium truncate block">
              {narrativeMode === 'novel_roleplay'
                ? 'Novel Roleplay'
                : narrativeMode === 'interactive_dialogue'
                ? 'Interactive Dialogue'
                : 'Free-flow'}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-semibold">
              Thinking Mode
            </span>
            <span
              className={`font-medium ${
                thinkingMode ? 'text-purple-400' : 'text-slate-400'
              }`}
            >
              {thinkingMode ? `Enabled (${reasoningEffort.toUpperCase()})` : 'Disabled'}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-semibold">
              Story Bible
            </span>
            <span className="text-emerald-400 font-medium">
              {activeStory?.hasStoryBible ? 'Authoritative ✓' : 'None Attached'}
            </span>
          </div>
        </div>

        {/* Subtabs */}
        <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 mb-4 self-start">
          <button
            onClick={() => setActiveTab('config')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'config'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Engine Configuration
          </button>
          <button
            onClick={() => setActiveTab('schema')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'schema'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Asset Contract
          </button>
          <button
            onClick={() => setActiveTab('context')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'context'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Active Story Context
          </button>
        </div>

        {activeTab === 'config' ? (
          <form onSubmit={handleSave} className="space-y-4 overflow-y-auto pr-1">
            {/* PART 2: Narrative Mode Selection */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5 flex items-center gap-1.5">
                <ScrollText className="w-3.5 h-3.5 text-amber-400" />
                Narrative Generation Mode
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {/* 1. Novel-style Roleplay (DEFAULT) */}
                <div
                  onClick={() => setNarrativeMode('novel_roleplay')}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                    narrativeMode === 'novel_roleplay'
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-slate-100">
                      Novel-style Roleplay
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold">
                      DEFAULT
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-snug">
                    Extended multi-paragraph scenes, rich narration, natural multi-character dialogue, and choices only at meaningful decision points.
                  </p>
                </div>

                {/* 2. Interactive Dialogue */}
                <div
                  onClick={() => setNarrativeMode('interactive_dialogue')}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                    narrativeMode === 'interactive_dialogue'
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-slate-100">
                      Interactive Dialogue
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-snug">
                    Shorter conversational exchanges. Prompts the player frequently for rapid, turn-by-turn control.
                  </p>
                </div>

                {/* 3. Free-flowing Roleplay */}
                <div
                  onClick={() => setNarrativeMode('free_flow')}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                    narrativeMode === 'free_flow'
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-slate-100">
                      Free-flowing Roleplay
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-snug">
                    Continuous long-form storytelling without forced choices. Interject whenever you want via custom action input.
                  </p>
                </div>
              </div>
            </div>

            {/* Provider Selection */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                AI Engine Provider
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setProvider('gemini')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    provider === 'gemini'
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      Gemini Flash (Built-in)
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-medium">
                      Built-in
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    High speed, low latency narrative generator using server proxy. No client key needed.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setProvider('deepseek')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    provider === 'deepseek'
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                      DeepSeek API (v3 / R1)
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-medium">
                      Custom API
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Official DeepSeek Chat Completions &amp; Thinking Mode (DeepSeek-R1 / Reasoner).
                  </p>
                </button>
              </div>
            </div>

            {provider === 'gemini' && (
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    Built-in Gemini Model &amp; Streaming Health Check
                  </div>
                  <button
                    type="button"
                    disabled={diagRunning}
                    onClick={handleRunMinimalDiagnostic}
                    className="px-3 py-1.5 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 rounded-lg text-[11px] text-cyan-300 font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {diagRunning ? 'Testing Gemini Stream...' : 'Test Minimal Gemini Request'}
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Gemini Model Strategy
                  </label>
                  <select
                    value={geminiModel}
                    onChange={(e) =>
                      setGeminiModel(
                        e.target.value as 'auto' | 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'
                      )
                    }
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  >
                    <option value="auto">
                      Auto (gemini-4-hydrogen with automatic gemini-3.1-flash-lite failover)
                    </option>
                    <option value="gemini-3.1-flash-lite">
                      gemini-3.1-flash-lite (Fast Direct Streaming)
                    </option>
                    <option value="gemini-4-hydrogen">
                      gemini-4-hydrogen (Pinned, no model fallback)
                    </option>
                  </select>
                </div>

                {diagResult && (
                  <div
                    className={`p-3 rounded-lg border text-[11px] space-y-1.5 ${
                      diagResult.success
                        ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                        : 'bg-red-950/40 border-red-700/60 text-red-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                      <span className="font-bold">
                        {diagResult.success ? '✓ Gemini Minimal Diagnostic Passed' : '✗ Diagnostic Failed'}
                      </span>
                      <span>
                        {diagResult.model} · {diagResult.streamingActive ? 'Streaming' : 'Non-Streaming'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono pt-1">
                      <div>Prep: {diagResult.requestPrepDurationMs ?? 0}ms</div>
                      <div>Opened: {diagResult.responseEstablishedMs ?? '—'}ms</div>
                      <div>First Chunk: {diagResult.timeToFirstChunkMs ?? '—'}ms</div>
                      <div>Chunks: {diagResult.chunksReceived} (+{diagResult.thoughtChunksReceived || 0} thought)</div>
                      <div>Total: {diagResult.totalDurationMs}ms</div>
                    </div>
                    {diagResult.sampleResponseText && (
                      <p className="text-[11px] italic text-emerald-100/90 pt-1">
                        &quot;{diagResult.sampleResponseText}&quot;
                      </p>
                    )}
                    {diagResult.error && (
                      <p className="text-[11px] text-red-200 pt-1">
                        {formatFailureStateLabel(diagResult.failureState)}: {diagResult.error}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* PART 3: DeepSeek Thinking Mode & Credentials */}
            {provider === 'deepseek' && (
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                    <Key className="w-4 h-4" />
                    DeepSeek Credentials &amp; API Configuration
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono">
                    OpenAI-compatible /v1/chat/completions
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    DeepSeek API Key
                  </label>
                  <input
                    type="password"
                    value={deepseekApiKey}
                    onChange={(e) => setDeepseekApiKey(e.target.value)}
                    placeholder="sk-..."
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>

                <div className="p-2.5 rounded-lg bg-cyan-950/40 border border-cyan-800/40 text-[11px] text-cyan-200/90 flex items-start gap-2">
                  <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <p>
                    Requires an active DeepSeek API key with positive account balance. If your DeepSeek credits run out (HTTP 402), you can immediately switch to the built-in Gemini Flash engine above.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Base URL</label>
                    <input
                      type="text"
                      value={deepseekBaseUrl}
                      onChange={(e) => setDeepseekBaseUrl(e.target.value)}
                      placeholder="https://api.deepseek.com"
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Model Identifier
                    </label>
                    <input
                      type="text"
                      value={deepseekModel}
                      onChange={(e) => setDeepseekModel(e.target.value)}
                      placeholder="deepseek-chat or deepseek-reasoner"
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                    />
                  </div>
                </div>

                {/* DeepSeek Thinking Mode Section */}
                <div className="pt-3 border-t border-slate-800/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <BrainCircuit className="w-4 h-4 text-purple-400" />
                      <div>
                        <span className="text-xs font-bold text-slate-200">
                          DeepSeek Thinking Mode
                        </span>
                        <p className="text-[10px] text-slate-400">
                          Enables internal chain-of-thought reasoning before story continuation.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-700">
                      <button
                        type="button"
                        onClick={() => {
                          setThinkingMode(false);
                          if (deepseekModel === 'deepseek-reasoner') {
                            setDeepseekModel('deepseek-chat');
                          }
                        }}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          !thinkingMode
                            ? 'bg-slate-700 text-slate-100 font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Disabled
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setThinkingMode(true);
                          if (deepseekModel === 'deepseek-chat') {
                            setDeepseekModel('deepseek-reasoner');
                          }
                        }}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          thinkingMode
                            ? 'bg-purple-600 text-white font-bold shadow-sm'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Enabled
                      </button>
                    </div>
                  </div>

                  {thinkingMode && (
                    <div className="p-3 bg-purple-950/30 border border-purple-800/40 rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-purple-200">
                          Reasoning Effort:
                        </label>
                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-1.5 text-xs text-slate-200 cursor-pointer">
                            <input
                              type="radio"
                              name="reasoningEffort"
                              value="high"
                              checked={reasoningEffort === 'high'}
                              onChange={() => setReasoningEffort('high')}
                              className="text-purple-500 focus:ring-purple-400"
                            />
                            <span>High (Default)</span>
                          </label>
                          <label className="flex items-center gap-1.5 text-xs text-slate-200 cursor-pointer">
                            <input
                              type="radio"
                              name="reasoningEffort"
                              value="max"
                              checked={reasoningEffort === 'max'}
                              onChange={() => setReasoningEffort('max')}
                              className="text-purple-500 focus:ring-purple-400"
                            />
                            <span>Max (Deep Thorough)</span>
                          </label>
                        </div>
                      </div>

                      <div className="text-[11px] text-purple-300/80 flex items-start gap-1.5">
                        <Info className="w-3.5 h-3.5 text-purple-400 shrink-0 mt-0.5" />
                        <span>
                          <strong>API Guarantee:</strong> Sends{' '}
                          <code className="text-purple-200 font-mono bg-purple-950 px-1 py-0.5 rounded">
                            thinking: &#123; type: &quot;enabled&quot; &#125;
                          </code>{' '}
                          and{' '}
                          <code className="text-purple-200 font-mono bg-purple-950 px-1 py-0.5 rounded">
                            reasoning_effort: &quot;{reasoningEffort}&quot;
                          </code>
                          . Internal <code className="text-purple-200 font-mono">reasoning_content</code> is cleanly separated and will NEVER leak into dialogue or narration.
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Token Limits */}
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span>Maximum Output Tokens:</span>
                      <span className="font-mono text-cyan-300 font-bold">{maxOutputTokens} tokens</span>
                    </div>
                    <select
                      value={maxOutputTokens}
                      onChange={(e) => setMaxOutputTokens(parseInt(e.target.value, 10))}
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                    >
                      <option value={4096}>4,096 tokens (Standard Extended Novel)</option>
                      <option value={8192}>8,192 tokens (Maximum Extended Roleplay)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Streaming & Timeout Reliability Configuration */}
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <Activity className="w-4 h-4 text-emerald-400" />
                  Streaming &amp; Long-Form Timeout Limits
                </div>
                <span
                  className={`text-[10px] font-mono ${
                    preferNonStreamingFallback ? 'text-amber-300' : 'text-emerald-400/90'
                  }`}
                >
                  {preferNonStreamingFallback ? 'Buffered Fallback Mode' : 'SSE Streaming Active'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Max Generation Time Limit
                  </label>
                  <select
                    value={requestTimeoutSeconds}
                    onChange={(e) => setRequestTimeoutSeconds(parseInt(e.target.value, 10))}
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  >
                    <option value={90}>90s (Fast Responses)</option>
                    <option value={180}>180s (Long-Form Default)</option>
                    <option value={240}>240s (Extended DeepSeek R1)</option>
                    <option value={300}>300s (Maximum Ceiling)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Stream Stall / Inactivity Timeout
                  </label>
                  <select
                    value={streamInactivityTimeoutSeconds}
                    onChange={(e) => setStreamInactivityTimeoutSeconds(parseInt(e.target.value, 10))}
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  >
                    <option value={45}>45s (Strict Stall Check)</option>
                    <option value={60}>60s (Balanced Default)</option>
                    <option value={90}>90s (Long Reasoning Pauses)</option>
                    <option value={120}>120s (Extended Stall Grace)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 text-[11px] text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={preferNonStreamingFallback}
                  onChange={(e) => setPreferNonStreamingFallback(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-400"
                />
                <span>
                  Use controlled non-streaming fallback (buffered JSON instead of SSE streaming)
                </span>
              </label>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Responses stream in real time. Keepalives maintain the socket while only real model tokens reset the stall deadline.
              </p>
            </div>

            {/* Fish Audio Text-to-Speech Settings */}
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                  <Volume2 className="w-4 h-4 text-amber-400" />
                  Fish Audio Text-to-Speech (TTS)
                </div>
                <span className="text-[10px] font-mono tabular-nums text-slate-400">
                  S3 Pro: {voiceTierCounts.s3Pro} · Drama 3: {voiceTierCounts.drama3} · Standard: {fishStandardModel}
                </span>
              </div>

              {fishEnvConfigured && (
                <div className="p-2 rounded-lg bg-emerald-950/40 border border-emerald-800/40 text-[11px] text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>
                    Server environment key <code className="font-mono">FISH_AUDIO_API_KEY</code> is active. Entering a key below will override it locally if needed.
                  </span>
                </div>
              )}

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Fish Audio API Key {fishEnvConfigured ? '(Optional Override)' : ''}
                </label>
                <input
                  type="password"
                  value={fishAudioApiKey}
                  onChange={(e) => setFishAudioApiKey(e.target.value)}
                  placeholder={fishEnvConfigured ? 'Using FISH_AUDIO_API_KEY from environment...' : 'Enter your Fish Audio API key...'}
                  className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                />
              </div>

              {/* Economical Standard TTS Model & Default Fallback Voice ID */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="fish-audio-model-select"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Standard TTS Model (Economical Default)
                  </label>
                  <select
                    id="fish-audio-model-select"
                    value={fishStandardModel}
                    onChange={(e) =>
                      setFishStandardModel(e.target.value as FishAudioStandardModel)
                    }
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  >
                    {STANDARD_FISH_AUDIO_MODELS.map((m) => (
                      <option key={m} value={m}>
                        {m === 's2-pro'
                          ? 's2-pro ($15 / 1M UTF-8 bytes)'
                          : m === 's3-pro'
                          ? 's3-pro ($15 / 1M UTF-8 bytes)'
                          : 's2.1-pro-free (Free Tier)'}
                      </option>
                    ))}
                  </select>
                  <span className="block mt-1 text-[10px] text-slate-500">
                    Used for Narrator and Standard-tier characters. Select <code className="font-mono text-emerald-300/90">s3-pro</code> ($15/1M bytes, recommended) or <code className="font-mono text-amber-300/90">drama-3</code> ($50/1M bytes) per character below.
                  </span>
                </div>

                <div>
                  <label
                    htmlFor="fish-audio-default-voice-input"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Default Fallback <code className="text-slate-300 font-mono">reference_id</code>
                  </label>
                  <input
                    id="fish-audio-default-voice-input"
                    type="text"
                    value={fishDefaultVoiceId}
                    onChange={(e) => setFishDefaultVoiceId(e.target.value)}
                    placeholder={`Fallback: ${DEFAULT_FISH_AUDIO_VOICE_ID}`}
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono placeholder:text-slate-500"
                  />
                </div>
              </div>

              {/* Explicit Drama 3 Fallback Control (Opt-In Only, Default Off) */}
              <label
                htmlFor="fish-audio-drama3-fallback-toggle"
                className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/60 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors"
              >
                <input
                  id="fish-audio-drama3-fallback-toggle"
                  type="checkbox"
                  checked={allowDrama3Fallback}
                  onChange={(e) => setAllowDrama3Fallback(e.target.checked)}
                  className="mt-0.5 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500/40"
                />
                <div className="space-y-0.5">
                  <span className="block text-xs font-medium text-slate-200">
                    Allow fallback to Standard TTS (<code className="font-mono text-slate-300">{fishStandardModel}</code>) if Drama 3 fails
                  </span>
                  <span className="block text-[11px] text-slate-400 leading-relaxed">
                    Disabled by default. When off, Drama 3 errors are reported directly without silently downgrading to Standard TTS or issuing automatic retries.
                  </span>
                </div>
              </label>

              {/* Independent Narrator Voice Configuration */}
              <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800 space-y-2.5">
                <div>
                  <label
                    htmlFor="fish-audio-narrator-voice-input"
                    className="block text-[11px] font-medium text-slate-200 mb-1"
                  >
                    Narrator Voice <code className="text-amber-300 font-mono">reference_id</code> (Scene Narration)
                  </label>
                  <input
                    id="fish-audio-narrator-voice-input"
                    type="text"
                    value={fishNarratorVoiceId}
                    onChange={(e) => setFishNarratorVoiceId(e.target.value)}
                    placeholder="Independent narrator Fish Audio reference_id (defaults to Fallback if blank)"
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono placeholder:text-slate-500"
                  />
                  <span className="block mt-1 text-[10px] text-slate-400">
                    Used strictly for scene narration and narrative descriptions — kept completely separate from character voices.
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <label
                    htmlFor="fish-audio-narrative-tts-toggle"
                    className="flex items-start gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors"
                  >
                    <input
                      id="fish-audio-narrative-tts-toggle"
                      type="checkbox"
                      checked={fishNarrativeTtsEnabled}
                      onChange={(e) => setFishNarrativeTtsEnabled(e.target.checked)}
                      className="mt-0.5 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500/40"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-xs font-medium text-slate-200">
                        Narrative Voice Playback
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        Enable reading narrative descriptions aloud using the Narrator voice.
                      </span>
                    </div>
                  </label>

                  <label
                    htmlFor="fish-audio-dialogue-tts-toggle"
                    className="flex items-start gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors"
                  >
                    <input
                      id="fish-audio-dialogue-tts-toggle"
                      type="checkbox"
                      checked={fishDialogueTtsEnabled}
                      onChange={(e) => setFishDialogueTtsEnabled(e.target.checked)}
                      className="mt-0.5 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500/40"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-xs font-medium text-slate-200">
                        Character Dialogue Playback
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        Enable character dialogue speech using each character&apos;s assigned voice.
                      </span>
                    </div>
                  </label>
                </div>

                {fishNarrativeTtsEnabled && (
                  <label
                    htmlFor="fish-audio-autoplay-narrative-toggle"
                    className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-slate-950/50 border border-slate-800/80 cursor-pointer hover:border-slate-700 transition-colors"
                  >
                    <input
                      id="fish-audio-autoplay-narrative-toggle"
                      type="checkbox"
                      checked={fishAutoPlayNarrative}
                      onChange={(e) => setFishAutoPlayNarrative(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500/40"
                    />
                    <span className="text-[11px] text-slate-300">
                      Automatically speak narrative segment when displayed
                    </span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label
                  htmlFor="fish-audio-auto-emotion-toggle"
                  className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors"
                >
                  <input
                    id="fish-audio-auto-emotion-toggle"
                    type="checkbox"
                    checked={fishAutoEmotionEnabled}
                    onChange={(e) => setFishAutoEmotionEnabled(e.target.checked)}
                    className="mt-0.5 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500/40"
                  />
                  <div className="space-y-0.5">
                    <span className="block text-xs font-medium text-slate-200">
                      Automatic Emotional Delivery (<code className="font-mono text-amber-300">[tone]</code>)
                    </span>
                    <span className="block text-[11px] text-slate-400 leading-relaxed">
                      Infers relief, warmth, restrained anger, sarcasm, vulnerability, and pacing from full scene context without extra AI calls. Never saved in story text.
                    </span>
                  </div>
                </label>

                <label
                  htmlFor="fish-audio-inline-cues-toggle"
                  className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors"
                >
                  <input
                    id="fish-audio-inline-cues-toggle"
                    type="checkbox"
                    checked={fishInlineVocalCuesEnabled}
                    onChange={(e) => setFishInlineVocalCuesEnabled(e.target.checked)}
                    className="mt-0.5 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500/40"
                  />
                  <div className="space-y-0.5">
                    <span className="block text-xs font-medium text-slate-200">
                      Inline Vocal Cues (<code className="font-mono text-amber-300">[sigh]</code>, <code className="font-mono text-amber-300">[pause]</code>)
                    </span>
                    <span className="block text-[11px] text-slate-400 leading-relaxed">
                      Renders real pauses for <code className="font-mono">[pause]</code>/<code className="font-mono">[long pause]</code> and native Fish Audio tags for sighs, laughs, gasps, and whispers. Unsupported cues are stripped silently.
                    </span>
                  </div>
                </label>
              </div>

              {/* Voice & Emotional Delivery Preview */}
              <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-slate-200 block">
                      Preview Voice &amp; Emotional Delivery
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Test your current model, voice ID, emotional delivery, and inline vocal cue settings.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleVoicePreview}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                      previewStatus === 'playing' || previewStatus === 'loading'
                        ? 'bg-red-500/15 hover:bg-red-500/25 border-red-500/40 text-red-300'
                        : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    {previewStatus === 'loading' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Synthesizing...
                      </>
                    ) : previewStatus === 'playing' ? (
                      <>
                        <Square className="w-3 h-3 fill-current" />
                        Stop Preview
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current" />
                        Preview Audio
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="fish-audio-preview-speaker"
                      className="block text-[10px] text-slate-400 mb-1"
                    >
                      Voice / Character
                    </label>
                    <select
                      id="fish-audio-preview-speaker"
                      value={previewSpeaker}
                      onChange={(e) => setPreviewSpeaker(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                    >
                      <option value="Narrator">Narrator (Scene Narration)</option>
                      {voiceRows
                        .filter((r) => r.speaker.trim() && normalizeSpeakerKey(r.speaker) !== 'narrator')
                        .map((r) => (
                          <option key={r.rowId} value={r.speaker}>
                            {r.speaker}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="fish-audio-preview-preset"
                      className="block text-[10px] text-slate-400 mb-1"
                    >
                      Delivery Scenario
                    </label>
                    <select
                      id="fish-audio-preview-preset"
                      value={previewPresetId}
                      disabled={previewSpeaker === 'Narrator'}
                      onChange={(e) => setPreviewPresetId(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 disabled:opacity-50"
                    >
                      {VOICE_PREVIEW_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="p-2 rounded bg-slate-950/80 border border-slate-800/80 text-[11px] space-y-1">
                  <p className="text-slate-300 italic">
                    &quot;
                    {previewSpeaker === 'Narrator'
                      ? 'Lantern light flickered across the wet flagstones as footsteps echoed down the corridor.'
                      : selectedPreviewPreset.sampleText}
                    &quot;
                  </p>
                  {previewPreparedDialogue && (
                    <p className="text-[10px] font-mono text-amber-300/90 break-words">
                      Model: {previewResolvedTier === 'none' ? 'No Voice' : previewEffectiveModel} · Mode:{' '}
                      {previewPerformanceMode === 'natural' ? 'Natural' : 'Minimal Direction'} · TTS Plan ({previewPreparedDialogue.deliveryPlan.steps.length} step
                      {previewPreparedDialogue.deliveryPlan.steps.length === 1 ? '' : 's'}):{' '}
                      {previewPreparedDialogue.ttsText}
                    </p>
                  )}
                </div>

                {previewError && (
                  <div className="p-2 rounded-lg bg-red-950/50 border border-red-800/60 text-[11px] text-red-200 flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                    <span>{previewError}</span>
                  </div>
                )}
              </div>

              {/* Character Voice Mappings, S3 Pro & Drama 3 Routing */}
              <div className="pt-2 border-t border-slate-800/80 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-slate-200 block">
                      Character Voices, Model &amp; Performance Routing
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Assign each character&apos;s <code className="font-mono text-slate-300">reference_id</code>, voice model (<strong className="text-emerald-300 font-medium">S3 Pro</strong> recommended for natural speech), and performance mode
                      {activeBook ? (
                        <>
                          {' '}for <span className="text-slate-200 font-medium">{activeBook.title}</span>
                        </>
                      ) : null}
                      . Existing saved assignments remain untouched.
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleResetVoiceMappings}
                      className="px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
                      title="Reset voice mappings and selective routing to defaults"
                    >
                      <RotateCcw className="w-3 h-3 text-slate-400" />
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={handleAddCustomVoiceRow}
                      className="px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 rounded-lg text-[11px] text-amber-300 font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Speaker
                    </button>
                  </div>
                </div>

                {/* Compact summary & search/filter toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                    <div className="relative flex-1 max-w-xs">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={voiceSearchQuery}
                        onChange={(e) => setVoiceSearchQuery(e.target.value)}
                        placeholder="Filter characters..."
                        aria-label="Filter characters by name or voice ID"
                        className="w-full pl-8 pr-2.5 py-1 bg-slate-900 border border-slate-800 rounded-md text-xs text-slate-200 placeholder:text-slate-500"
                      />
                    </div>
                    <select
                      value={voiceTierFilter}
                      onChange={(e) =>
                        setVoiceTierFilter(e.target.value as 'all' | CharacterVoiceModelTier)
                      }
                      aria-label="Filter by voice model tier"
                      className="px-2 py-1 bg-slate-900 border border-slate-800 rounded-md text-xs text-slate-300"
                    >
                      <option value="all">All models</option>
                      <option value="s3_pro">S3 Pro only</option>
                      <option value="drama_3">Drama 3 only</option>
                      <option value="standard">Standard only</option>
                      <option value="none">No Voice only</option>
                    </select>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                    <span className="text-emerald-300">{voiceTierCounts.s3Pro} S3 Pro</span>
                    {' · '}
                    <span className="text-amber-300">{voiceTierCounts.drama3} Drama 3</span>
                    {' · '}
                    <span>{voiceTierCounts.standard} Standard</span>
                    {' · '}
                    <span className="text-slate-500">{voiceTierCounts.none} No Voice</span>
                  </div>
                </div>

                {/* Dedicated Player Character Row (defaults strictly to No Voice) */}
                <div className="grid grid-cols-12 gap-2 items-center bg-slate-900/50 border border-slate-800 rounded-lg p-2">
                  <div className="col-span-3 min-w-0 flex items-center gap-1.5 px-1">
                    <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-xs font-medium text-slate-200 truncate block">
                        {resolvedPlayerName || 'Player Character'}
                      </span>
                      <span className="text-[10px] text-slate-500 block">
                        Player (Default: No Voice)
                      </span>
                    </div>
                  </div>
                  <div className="col-span-4 text-[11px] text-slate-500 px-1 truncate">
                    {playerVoiceTier === 'none'
                      ? 'Silent — no TTS generated'
                      : 'Uses assigned or fallback voice'}
                  </div>
                  <div className="col-span-3">
                    <select
                      aria-label="Voice model for Player Character"
                      value={playerVoiceTier}
                      onChange={(e) => {
                        const nextTier = e.target.value as CharacterVoiceModelTier;
                        setPlayerVoiceTier(nextTier);
                        if (nextTier === 's3_pro') {
                          setPlayerPerformanceMode('natural');
                        }
                      }}
                      className={`w-full px-2 py-1 rounded text-xs font-medium border ${
                        playerVoiceTier === 's3_pro'
                          ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-200'
                          : playerVoiceTier === 'drama_3'
                          ? 'bg-amber-950/40 border-amber-500/50 text-amber-200'
                          : playerVoiceTier === 'none'
                          ? 'bg-slate-950 border-slate-800 text-slate-400'
                          : 'bg-slate-950 border-slate-700 text-slate-200'
                      }`}
                    >
                      <option value="none">No Voice</option>
                      <option value="s3_pro">S3 Pro (Recommended)</option>
                      <option value="drama_3">Drama 3</option>
                      <option value="standard">Standard TTS</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    {playerVoiceTier !== 'none' ? (
                      <select
                        aria-label="Performance mode for Player Character"
                        value={playerPerformanceMode}
                        onChange={(e) =>
                          setPlayerPerformanceMode(
                            e.target.value as CharacterVoicePerformanceMode
                          )
                        }
                        className="w-full px-1.5 py-1 rounded text-[11px] bg-slate-950 border border-slate-700 text-slate-200"
                      >
                        <option value="natural">Natural</option>
                        <option value="minimal_direction">Minimal Dir.</option>
                      </select>
                    ) : (
                      <span className="block text-[10px] text-slate-600 text-center">—</span>
                    )}
                  </div>
                </div>

                {/* Character Rows */}
                <div className="max-h-60 overflow-y-auto pr-1 space-y-1.5 novelcraft-dialogue-scroll">
                  {filteredVoiceRows.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-500">
                      No characters match the current filter.
                    </div>
                  ) : (
                    filteredVoiceRows.map((row) => {
                      const staticFallback =
                        CHARACTER_VOICES[row.speaker] ||
                        Object.entries(CHARACTER_VOICES).find(
                          ([k]) => normalizeSpeakerKey(k) === normalizeSpeakerKey(row.speaker)
                        )?.[1];
                      return (
                        <div
                          key={row.rowId}
                          className="grid grid-cols-12 gap-2 items-center bg-slate-900/70 border border-slate-800 rounded-lg p-2"
                        >
                          <div className="col-span-3 min-w-0">
                            {row.editableName ? (
                              <input
                                type="text"
                                value={row.speaker}
                                onChange={(e) =>
                                  handleUpdateVoiceRow(row.rowId, 'speaker', e.target.value)
                                }
                                placeholder="Custom speaker name..."
                                aria-label="Custom speaker name"
                                className="w-full px-2 py-1 bg-slate-950 border border-slate-700 rounded text-xs text-slate-100 placeholder:text-slate-500"
                              />
                            ) : (
                              <div className="flex items-center justify-between gap-1.5 px-1">
                                <span
                                  className={`text-xs font-medium truncate ${
                                    row.voiceModelTier === 'none'
                                      ? 'text-slate-400'
                                      : 'text-slate-200'
                                  }`}
                                  title={row.speaker}
                                >
                                  {row.speaker}
                                </span>
                                <span className="text-[10px] text-slate-500 shrink-0">
                                  {row.source === 'registered'
                                    ? 'Asset'
                                    : row.source === 'story'
                                    ? 'Story'
                                    : 'Default'}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className={row.editableName ? 'col-span-3' : 'col-span-4'}>
                            <input
                              type="text"
                              value={row.referenceId}
                              onChange={(e) =>
                                handleUpdateVoiceRow(row.rowId, 'referenceId', e.target.value)
                              }
                              placeholder={
                                staticFallback
                                  ? `Default: ${staticFallback}`
                                  : 'Voice reference_id (optional)'
                              }
                              aria-label={`Fish Audio reference_id for ${row.speaker || 'custom speaker'}`}
                              className="w-full px-2 py-1 bg-slate-950 border border-slate-700 rounded text-xs text-amber-200 font-mono placeholder:text-slate-500"
                            />
                          </div>

                          <div className="col-span-3">
                            <select
                              aria-label={`Voice model for ${row.speaker || 'custom speaker'}`}
                              value={row.voiceModelTier}
                              onChange={(e) =>
                                handleUpdateVoiceRow(
                                  row.rowId,
                                  'voiceModelTier',
                                  e.target.value
                                )
                              }
                              className={`w-full px-2 py-1 rounded text-xs font-medium border ${
                                row.voiceModelTier === 's3_pro'
                                  ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-200'
                                  : row.voiceModelTier === 'drama_3'
                                  ? 'bg-amber-950/40 border-amber-500/50 text-amber-200'
                                  : row.voiceModelTier === 'none'
                                  ? 'bg-slate-950 border-slate-800 text-slate-400'
                                  : 'bg-slate-950 border-slate-700 text-slate-200'
                              }`}
                            >
                              <option value="s3_pro">S3 Pro (Recommended)</option>
                              <option value="drama_3">Drama 3</option>
                              <option value="standard">Standard TTS</option>
                              <option value="none">No Voice</option>
                            </select>
                          </div>

                          <div className="col-span-2">
                            {row.voiceModelTier !== 'none' ? (
                              <select
                                aria-label={`Performance mode for ${row.speaker || 'custom speaker'}`}
                                value={row.performanceMode}
                                onChange={(e) =>
                                  handleUpdateVoiceRow(
                                    row.rowId,
                                    'performanceMode',
                                    e.target.value
                                  )
                                }
                                title={
                                  row.performanceMode === 'natural'
                                    ? 'Natural: clean conversational speech without forced emotion tags'
                                    : 'Minimal Direction: subtle scene-aware delivery tags when confidence is high'
                                }
                                className="w-full px-1.5 py-1 rounded text-[11px] bg-slate-950 border border-slate-700 text-slate-200"
                              >
                                <option value="natural">Natural</option>
                                <option value="minimal_direction">Minimal Dir.</option>
                              </select>
                            ) : (
                              <span className="block text-[10px] text-slate-600 text-center">—</span>
                            )}
                          </div>

                          {row.editableName && (
                            <div className="col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleRemoveVoiceRow(row.rowId)}
                                title="Remove custom speaker"
                                aria-label={`Remove ${row.speaker || 'custom speaker'}`}
                                className="p-1 text-slate-400 hover:text-red-400 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Side-by-Side Voice Comparison Lab (Non-Mutating Unless Explicitly Applied) */}
              <VoiceComparisonLab
                voiceCandidates={voiceRows
                  .filter((r) => r.speaker.trim())
                  .map((r) => ({
                    rowId: r.rowId,
                    characterId: r.characterId,
                    speaker: r.speaker.trim(),
                    referenceId: resolveCharacterVoiceId(
                      r.speaker.trim(),
                      previewDraftVoiceMap,
                      fishDefaultVoiceId.trim(),
                      fishNarratorVoiceId.trim()
                    ),
                    voiceModelTier: r.voiceModelTier,
                    performanceMode: r.performanceMode,
                  }))}
                characters={characters}
                standardModel={fishStandardModel}
                defaultVoiceId={fishDefaultVoiceId.trim()}
                narratorVoiceId={fishNarratorVoiceId.trim()}
                apiKey={fishAudioApiKey.trim() || undefined}
                bookId={activeBook?.id || null}
                autoToneEnabled={fishAutoEmotionEnabled}
                inlineVocalCuesEnabled={fishInlineVocalCuesEnabled}
                onApplyToCharacter={handleApplyComparisonToCharacter}
              />

              {/* Separate S3 Pro, Standard TTS & Drama 3 Usage & Cost Breakdown */}
              <TtsUsageBreakdownPanel
                activeBookId={activeBook?.id || null}
                activeBookTitle={activeBook?.title || null}
              />
            </div>

            {/* Overarching Story Premise */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Story Premise &amp; World Lore
              </label>
              <textarea
                rows={2}
                value={storyPremise}
                onChange={(e) => setStoryPremise(e.target.value)}
                placeholder="Describe the setting, stakes, and narrative tone..."
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 resize-none"
              />
            </div>

            {/* Strict Constraint Notice */}
            <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/40 text-emerald-300 text-xs flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                <strong>Asset Restriction Enforced:</strong> Models are systematically constrained to choose ONLY from registered background IDs ({backgrounds.length}) and character sprite expressions ({characters.length} characters).
              </span>
            </div>

            {/* Actions */}
            <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Save Settings
              </button>
            </div>
          </form>
        ) : activeTab === 'schema' ? (
          /* Live Schema Inspector */
          <div className="space-y-4 overflow-y-auto pr-1">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-400">
                This contract is automatically synthesized from your registered asset library and supplied in the system prompt.
              </p>
              <button
                onClick={copySchemaToClipboard}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy JSON Contract'}
              </button>
            </div>

            <pre className="p-4 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-300 font-mono overflow-x-auto leading-relaxed max-h-96">
              {JSON.stringify(
                {
                  backgroundId: `Must be one of: [${backgrounds.map((b) => `"${b.id}"`).join(', ')}]`,
                  characters: characters.map((c) => ({
                    characterId: c.id,
                    expression: `Must be one of: [${Object.keys(c.expressions).map((e) => `"${e}"`).join(', ')}]`,
                    position: 'left | center | right',
                    isSpeaking: 'boolean',
                  })),
                  speaker: 'Speaker name string',
                  dialogue: 'Dialogue line string',
                  narration: 'Atmospheric descriptive line',
                  choices: [{ text: 'Choice text', promptHint: 'Next prompt hint' }],
                },
                null,
                2
              )}
            </pre>
          </div>
        ) : (
          /* Active Story Context Tab */
          <div className="space-y-4 overflow-y-auto pr-1">
            <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  Continuity Context Diagnostics
                </span>
                <span className="text-[10px] text-amber-400 font-mono">
                  {activeStory ? `Active: ${activeStory.title}` : 'No active story'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Shows the authoritative canon, recent turns, and diagnostic continuity supplied to the AI.
              </p>
            </div>

            {activeStory ? (
              <div className="space-y-3">
                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-2 text-xs">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="text-slate-400">Authoritative Story Bible</span>
                    <span className="font-mono text-emerald-400">
                      {activeStory.hasStoryBible
                        ? `Attached (${(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText || '').length} chars)`
                        : 'None'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="text-slate-400">Extracted Canon Rules</span>
                    <span className="font-mono text-cyan-300">
                      {activeStory.extractedContinuityRules?.length || 0} rules
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="text-slate-400">Registered Character Profiles</span>
                    <span className="font-mono text-cyan-300">
                      {activeStory.extractedCharacterProfiles?.length || 0} profiles
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="text-slate-400">Unified Continuous Turns</span>
                    <span className="font-mono text-amber-300">
                      {activeStory.parsedMessages?.length || 0} turns
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Last Player Action</span>
                    <span className="font-mono text-slate-200 truncate max-w-xs">
                      {activeStory.lastPlayerAction || 'None yet'}
                    </span>
                  </div>
                </div>

                {activeStory.lastAiRequestDiagnostics?.promptPreview && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider block">
                      Last Outgoing Prompt Preview:
                    </span>
                    <pre className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-300 font-mono whitespace-pre-wrap max-h-60 overflow-y-auto">
                      {activeStory.lastAiRequestDiagnostics.promptPreview}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 italic">No story is currently active.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
