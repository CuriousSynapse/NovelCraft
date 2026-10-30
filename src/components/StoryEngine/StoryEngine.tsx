import React, { useState, useEffect, useRef } from 'react';
import {
  BackgroundAsset,
  CharacterAsset,
  StoryTurn,
  SceneConfig,
  AiProviderConfig,
  ImportedStoryRecord,
  ImportedMessage,
} from '../../types/vn';
import { StageRenderer } from '../Stage/StageRenderer';
import { AiOrchestrator } from '../../services/aiOrchestrator';
import { StoryBibleModal } from './StoryBibleModal';
import { DeepSeekParser } from '../../services/deepseekParser';
import {
  createDemoDeepSeekStoryRecord,
  ensureHospitalWingBackgroundExists,
} from '../../services/seedData';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  MessageSquare,
  Sparkles,
  Play,
  RotateCcw,
  History,
  Send,
  Sliders,
  ChevronRight,
  AlertCircle,
  Volume2,
  FastForward,
  BookOpen,
  FileText,
  Upload,
  ShieldCheck,
  Wrench,
  CheckCircle2,
  Activity,
  ChevronDown,
  ChevronUp,
  Layers,
} from 'lucide-react';

interface StoryEngineProps {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  initialScene?: SceneConfig | null;
  activeStory?: ImportedStoryRecord | null;
  importedStories?: ImportedStoryRecord[];
  onSelectStory?: (storyId: string) => void;
  onUpdateActiveStory?: (story: ImportedStoryRecord) => void;
  onOpenStoryImport: () => void;
  aiConfig: AiProviderConfig;
  onOpenAiSettings: () => void;
  onOpenSceneEditor?: (scene: SceneConfig) => void;
}

export const StoryEngine: React.FC<StoryEngineProps> = ({
  backgrounds,
  characters,
  initialScene,
  activeStory,
  importedStories = [],
  onSelectStory,
  onUpdateActiveStory,
  onOpenStoryImport,
  aiConfig,
  onOpenAiSettings,
  onOpenSceneEditor,
}) => {
  const [isStoryBibleOpen, setIsStoryBibleOpen] = useState(false);
  const [isContextInspectorOpen, setIsContextInspectorOpen] = useState(false);
  const [repairNotice, setRepairNotice] = useState<string | null>(null);
  const [isRepairing, setIsRepairing] = useState(false);
  const [isPreviewRepairOpen, setIsPreviewRepairOpen] = useState(false);

  // Current Story Beat State - immediately initializes clean dialogue if activeStory exists
  const [currentTurn, setCurrentTurn] = useState<StoryTurn>(() => {
    if (activeStory) {
      const { repairedStory } = DeepSeekParser.sanitizeStoryRecord(activeStory);
      const cp = repairedStory.continuationPoint;
      const cleanDialogue = DeepSeekParser.cleanProse(cp.lastDialogue || '...');
      const { cleanDialogue: finalDialogue, choices: extractedChoices } = DeepSeekParser.extractChoices(cleanDialogue);
      const choices =
        cp.choices && cp.choices.length > 0
          ? cp.choices
          : extractedChoices.length > 0
          ? extractedChoices
          : [
              { id: 'c1', text: 'Respond directly to the situation', promptHint: 'Speak cautiously' },
              { id: 'c2', text: 'Ask about the secrets mentioned in the Story Bible', promptHint: 'Reference the Story Bible facts' },
            ];

      let speaker = cp.lastSpeaker || 'Draco';
      const invalidSpeakers = ['assistant', 'user', 'system', 'model', 'deepseek', 'deepseek-chat', 'deepseek-reasoner'];
      if (invalidSpeakers.includes(speaker.toLowerCase().trim())) {
        const det = DeepSeekParser.determineSpeaker(undefined, 'assistant', finalDialogue || cleanDialogue, repairedStory.detectedCharacters || []);
        speaker = det.speaker;
      }

      return {
        backgroundId: cp.backgroundId || backgrounds[0]?.id || 'hospital_wing',
        characters: cp.characters || [],
        speaker,
        dialogue: finalDialogue || cleanDialogue,
        narration: cp.narration ? DeepSeekParser.cleanProse(cp.narration) : undefined,
        choices,
      };
    }

    if (initialScene) {
      const rawText = initialScene.dialogue?.text || 'The corridor is silent, save for the faint crackle of torchlight against damp stone.';
      const cleanDialogue = DeepSeekParser.cleanProse(rawText);

      return {
        backgroundId: initialScene.backgroundId,
        characters: (initialScene.characters || []).map((c) => ({
          characterId: c.characterId,
          expression: c.expression,
          position: (c.position === 'custom' ? 'center' : c.position) as 'left' | 'center' | 'right',
          isSpeaking: c.isSpeaking,
        })),
        speaker: initialScene.dialogue?.speaker || 'Narrator',
        dialogue: cleanDialogue,
        narration: initialScene.dialogue?.narration,
        choices: [
          { id: 'c1', text: 'Step forward cautiously', promptHint: 'Approach with care' },
          { id: 'c2', text: 'Demand to know who is there', promptHint: 'Speak out boldly' },
        ],
      };
    }

    // Default starter beat
    const defaultBg = backgrounds[0]?.id || 'bedroom_night';
    return {
      backgroundId: defaultBg,
      characters: [
        {
          characterId: characters[0]?.id || 'draco',
          expression: 'uncertain',
          position: 'right',
          isSpeaking: true,
        },
        {
          characterId: characters[1]?.id || 'hermione',
          expression: 'neutral',
          position: 'left',
          isSpeaking: false,
        },
      ],
      speaker: characters[0]?.name || 'Draco',
      dialogue:
        "You shouldn't be wandering the halls past curfew. Filch has already prowled by the dungeons twice.",
      narration:
        'The ambient green glow of the fireplace flickers across the cold dungeon stone.',
      choices: [
        { id: 'c1', text: '"I was looking for you, actually."', promptHint: 'Confess you were searching for him' },
        { id: 'c2', text: '"Mind your own business, Malfoy."', promptHint: 'Dismiss him sharply' },
      ],
    };
  });

  // Story History for AI context & backlog
  const [history, setHistory] = useState<{ speaker: string; dialogue: string; narration?: string }[]>(() => {
    if (activeStory?.parsedMessages && activeStory.parsedMessages.length > 0) {
      return activeStory.parsedMessages.slice(-8).map((m) => ({
        speaker: m.speaker,
        dialogue: DeepSeekParser.cleanProse(m.content),
      }));
    }
    return [];
  });
  const [isBacklogOpen, setIsBacklogOpen] = useState(false);

  // Typewriter effect state
  const [displayedText, setDisplayedText] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  // User input & AI generation
  const [playerInput, setPlayerInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  // Active background object lookup
  const currentBackground = backgrounds.find((b) => b.id === currentTurn.backgroundId) || backgrounds[0];

  // Detect whether active story contains raw serialized DeepSeek JSON
  const isHistoryPolluted = Boolean(
    activeStory &&
      (DeepSeekParser.isSerializedDeepSeekJson(activeStory.continuationPoint.lastDialogue) ||
        (activeStory.parsedMessages || []).some((m) => DeepSeekParser.isSerializedDeepSeekJson(m.content)) ||
        DeepSeekParser.isSerializedDeepSeekJson(activeStory.editableSummary))
  );

  // Stable refs to prevent cascading re-render loops
  const repairedIdsRef = useRef<Set<string>>(new Set());
  const lastSyncedStoryRef = useRef<string>('');

  // Sync when active imported story changes and auto-migrate if polluted
  useEffect(() => {
    if (!activeStory) return;

    const storySyncKey = `${activeStory.id}_${activeStory.updatedAt}`;
    if (lastSyncedStoryRef.current === storySyncKey) {
      return;
    }
    lastSyncedStoryRef.current = storySyncKey;

    let effectiveStory = activeStory;
    if (isHistoryPolluted && !repairedIdsRef.current.has(activeStory.id)) {
      repairedIdsRef.current.add(activeStory.id);
      const { repairedStory, wasRepaired } = DeepSeekParser.sanitizeStoryRecord(activeStory);
      if (wasRepaired) {
        effectiveStory = repairedStory;
        // Persist clean story to IndexedDB silently without triggering full app reload loop
        assetRepository.saveImportedStory(repairedStory).catch((e) => {
          console.warn('Could not auto-save repaired story:', e);
        });
        onUpdateActiveStory?.(repairedStory);
      }
    }

    const cp = effectiveStory.continuationPoint;

    // Extract and sanitize dialogue unconditionally
    const cleanDialogue = DeepSeekParser.cleanProse(cp.lastDialogue || '...');
    const { cleanDialogue: finalDialogue, choices: extractedChoices } = DeepSeekParser.extractChoices(cleanDialogue);
    const dialogue = finalDialogue || cleanDialogue;

    // Ensure speaker is valid (not ASSISTANT)
    let speaker = cp.lastSpeaker || 'Draco';
    const invalidSpeakers = ['assistant', 'user', 'system', 'model', 'deepseek', 'deepseek-chat', 'deepseek-reasoner'];
    if (invalidSpeakers.includes(speaker.toLowerCase().trim())) {
      const det = DeepSeekParser.determineSpeaker(undefined, 'assistant', dialogue, effectiveStory.detectedCharacters || []);
      speaker = det.speaker;
    }

    const choices =
      cp.choices && cp.choices.length > 0
        ? cp.choices
        : extractedChoices.length > 0
        ? extractedChoices
        : [
            { id: 'c1', text: 'Respond directly to the situation', promptHint: 'Speak cautiously' },
            { id: 'c2', text: 'Ask about the secrets mentioned in the Story Bible', promptHint: 'Reference the Story Bible facts' },
          ];

    setCurrentTurn({
      backgroundId: cp.backgroundId || backgrounds[0]?.id || 'hospital_wing',
      characters: cp.characters || [],
      speaker,
      dialogue,
      narration: cp.narration ? DeepSeekParser.cleanProse(cp.narration) : undefined,
      choices,
    });

    if (effectiveStory.parsedMessages && effectiveStory.parsedMessages.length > 0) {
      const recent = effectiveStory.parsedMessages.slice(-8).map((m) => ({
        speaker: m.speaker,
        dialogue: DeepSeekParser.cleanProse(m.content),
      }));
      setHistory(recent);
    }
  }, [activeStory?.id, activeStory?.updatedAt, isHistoryPolluted]);

  // Memoize staged characters so StageRenderer does not receive a new array reference on every render
  const stagedCharacters = React.useMemo(() => {
    return (currentTurn.characters || []).map((c) => ({
      characterId: c.characterId,
      expression: c.expression,
      position: c.position,
      scale: 1.05,
      yOffset: 0,
      isSpeaking: c.isSpeaking,
    }));
  }, [currentTurn.characters]);

  // Typewriter animation with defensive runtime sanitization
  useEffect(() => {
    let index = 0;
    // Guaranteed defensive normalization: never render raw JSON or metadata
    const fullText = DeepSeekParser.cleanProse(currentTurn.dialogue || '');
    setDisplayedText('');
    setIsTyping(true);

    const timer = setInterval(() => {
      index++;
      setDisplayedText(fullText.slice(0, index));
      if (index >= fullText.length) {
        clearInterval(timer);
        setIsTyping(false);
      }
    }, 20);

    return () => clearInterval(timer);
  }, [currentTurn.dialogue]);

  // Click on dialogue box finishes typewriter instantly with guaranteed clean prose
  const handleDialogueBoxClick = () => {
    if (isTyping) {
      const clean = DeepSeekParser.cleanProse(currentTurn.dialogue || '');
      setDisplayedText(clean);
      setIsTyping(false);
    }
  };

  // Manual repair action for polluted story history
  const handleRepairStoryHistory = async () => {
    if (!activeStory) return;
    setIsRepairing(true);
    setRepairNotice(null);

    try {
      const { repairedStory, wasRepaired, repairCount } = DeepSeekParser.sanitizeStoryRecord(activeStory);
      await assetRepository.saveImportedStory(repairedStory);
      onUpdateActiveStory?.(repairedStory);

      // Update current turn directly
      setCurrentTurn((prev) => ({
        ...prev,
        speaker: repairedStory.continuationPoint.lastSpeaker,
        dialogue: repairedStory.continuationPoint.lastDialogue,
        narration: repairedStory.continuationPoint.narration,
        choices:
          repairedStory.continuationPoint.choices && repairedStory.continuationPoint.choices.length > 0
            ? repairedStory.continuationPoint.choices
            : prev.choices,
      }));

      setRepairNotice(
        `Story history repaired! ${repairCount} raw DeepSeek JSON fragments and metadata were removed. Clean narrative prose and choices restored.`
      );
    } catch (err: any) {
      console.error('Repair failed:', err);
      setGenerationError(`Repair failed: ${err.message}`);
    } finally {
      setIsRepairing(false);
    }
  };

  // Load the test/demo Hospital Wing DeepSeek story with 1 click
  const handleLoadHospitalWingDemo = async () => {
    setIsGenerating(true);
    setRepairNotice(null);
    try {
      await ensureHospitalWingBackgroundExists();
      const demoStory = createDemoDeepSeekStoryRecord();
      await assetRepository.saveImportedStory(demoStory);
      await assetRepository.setActiveStoryId(demoStory.id);
      onUpdateActiveStory?.(demoStory);
      setRepairNotice('Loaded Draco Malfoy Hospital Wing roleplay with Story Bible canon.');
    } catch (err: any) {
      console.error('Failed to load demo story:', err);
      setGenerationError(`Failed to load demo story: ${err.message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  // Advance story turn
  const handleAdvanceStory = async (actionText: string) => {
    setIsGenerating(true);
    setGenerationError(null);

    // Build synchronous history including current beat and user action
    const currentBeat = {
      speaker: currentTurn.speaker,
      dialogue: currentTurn.dialogue,
      narration: currentTurn.narration,
    };
    const playerBeat = {
      speaker: 'Player',
      dialogue: actionText,
    };
    const synchronousHistory = [...history, currentBeat, playerBeat];
    setHistory(synchronousHistory.slice(-16));

    try {
      const nextTurn = await AiOrchestrator.advanceStory({
        backgrounds,
        characters,
        currentScene: {
          id: 'runtime_scene',
          name: 'Runtime Scene',
          backgroundId: currentTurn.backgroundId,
          characters: currentTurn.characters.map((c) => ({
            characterId: c.characterId,
            expression: c.expression,
            position: c.position,
            isSpeaking: c.isSpeaking,
          })),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        history: synchronousHistory,
        playerAction: actionText,
        aiConfig,
        storyBibleText: activeStory?.editedStoryBibleText || activeStory?.originalStoryBibleText,
        characterProfiles: activeStory?.extractedCharacterProfiles,
        storySoFarSummary: activeStory?.editableSummary,
        continuityRules: activeStory?.extractedContinuityRules,
      });

      setCurrentTurn(nextTurn);
      setPlayerInput('');

      // Add assistant turn to local history
      const assistantBeat = {
        speaker: nextTurn.speaker,
        dialogue: nextTurn.dialogue,
        narration: nextTurn.narration,
      };
      setHistory([...synchronousHistory, assistantBeat].slice(-16));

      // Persist to active imported story in IndexedDB
      if (activeStory) {
        const newPlayerMessage: ImportedMessage = {
          id: `msg_${Date.now()}_player`,
          role: 'user',
          speaker: 'Player',
          content: actionText,
          classification: 'action',
          timestamp: Date.now(),
        };

        const newAssistantMessage: ImportedMessage = {
          id: `msg_${Date.now()}_assistant`,
          role: 'assistant',
          speaker: nextTurn.speaker,
          content: nextTurn.dialogue,
          classification: 'dialogue',
          timestamp: Date.now(),
        };

        const updatedStory: ImportedStoryRecord = {
          ...activeStory,
          updatedAt: Date.now(),
          lastPlayerAction: actionText,
          parsedMessages: [
            ...(activeStory.parsedMessages || []),
            newPlayerMessage,
            newAssistantMessage,
          ],
          continuationPoint: {
            lastSpeaker: nextTurn.speaker,
            lastDialogue: nextTurn.dialogue,
            narration: nextTurn.narration,
            backgroundId: nextTurn.backgroundId,
            characters: nextTurn.characters,
            choices: nextTurn.choices,
          },
          lastAiRequestDiagnostics: nextTurn.diagnostics,
        };

        // Update ref so useEffect doesn't needlessly reset the turn
        lastSyncedStoryRef.current = `${updatedStory.id}_${updatedStory.updatedAt}`;

        await assetRepository.saveImportedStory(updatedStory);
        onUpdateActiveStory?.(updatedStory);
      }
    } catch (err: any) {
      console.error('Failed to generate story turn:', err);
      setGenerationError(err.message || 'Story generation failed. You can retry or simulate a beat.');
    } finally {
      setIsGenerating(false);
    }
  };

  // Preset simulation for testing
  const handleSimulate = (preset: string) => {
    setGenerationError(null);
    setHistory((prev) => [
      ...prev,
      { speaker: currentTurn.speaker, dialogue: currentTurn.dialogue, narration: currentTurn.narration },
    ]);
    const simTurn = AiOrchestrator.getPresetSimulationTurn(preset, backgrounds, characters);
    setCurrentTurn(simTurn);
  };

  // Get speaker color theme
  const getSpeakerBadgeStyle = (speaker: string) => {
    const s = speaker.toLowerCase();
    if (s.includes('draco') || s.includes('slytherin')) {
      return 'bg-emerald-950/90 text-emerald-300 border-emerald-500/50';
    }
    if (s.includes('hermione') || s.includes('gryffindor')) {
      return 'bg-red-950/90 text-red-300 border-red-500/50';
    }
    if (s.includes('ron')) {
      return 'bg-amber-950/90 text-amber-300 border-amber-500/50';
    }
    return 'bg-slate-900/90 text-slate-200 border-slate-600/50';
  };

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* Top AI Control & Status Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-900/60 border border-slate-800">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-semibold text-slate-200">Interactive Story Play</span>
          </div>
          <span className="text-slate-600">|</span>
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <span>Provider:</span>
            <span className="text-amber-400 font-mono font-medium">
              {aiConfig.provider === 'deepseek' ? 'DeepSeek API' : 'Gemini 2.5 Flash'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Multiple Stories Switcher */}
          {importedStories && importedStories.length > 1 && (
            <select
              value={activeStory?.id || ''}
              onChange={(e) => onSelectStory?.(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-amber-300 text-xs cursor-pointer hover:bg-slate-750 font-medium"
              title="Switch active imported story"
            >
              {importedStories.map((s) => (
                <option key={s.id} value={s.id}>
                  📖 {s.title}
                </option>
              ))}
            </select>
          )}

          {/* Active Story & Story Bible Buttons */}
          {activeStory && (
            <div className="flex items-center gap-1.5">
              <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300 font-medium truncate max-w-[180px]">
                📖 {activeStory.title}
              </span>
              {activeStory.hasStoryBible && (
                <button
                  type="button"
                  onClick={() => setIsStoryBibleOpen(true)}
                  className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 rounded-lg border border-amber-500/40 flex items-center gap-1.5 cursor-pointer font-medium"
                  title="View and edit authoritative Story Bible canon"
                >
                  <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                  Story Bible
                </button>
              )}
            </div>
          )}

          {/* Context Inspector Toggle Button */}
          <button
            type="button"
            onClick={() => setIsContextInspectorOpen(!isContextInspectorOpen)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer font-medium transition-all ${
              isContextInspectorOpen
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
            }`}
            title="Inspect Active Story Context & AI Request Payload"
          >
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span>Active Context</span>
            {isContextInspectorOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onOpenStoryImport}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer"
            title="Import DeepSeek Conversation & Story Bible"
          >
            <Upload className="w-3.5 h-3.5 text-cyan-400" />
            Import Story
          </button>

          {/* Fallback Demo Story Button for Instant Verification */}
          <button
            type="button"
            onClick={handleLoadHospitalWingDemo}
            className="px-2.5 py-1.5 bg-cyan-950/60 hover:bg-cyan-900/80 text-cyan-300 rounded-lg border border-cyan-700/60 flex items-center gap-1.5 cursor-pointer font-medium"
            title="Load DeepSeek Draco Hospital Wing Roleplay with Story Bible"
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            Hospital Wing Demo
          </button>

          {/* Preset Simulator Quick-Test */}
          <select
            onChange={(e) => {
              if (e.target.value) {
                handleSimulate(e.target.value);
                e.target.value = '';
              }
            }}
            className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-slate-300 text-xs cursor-pointer hover:bg-slate-750"
          >
            <option value="">Simulate AI Turn...</option>
            <option value="draco_confrontation">Confrontation with Draco</option>
            <option value="great_hall_banquet">Great Hall Feast with Ron</option>
          </select>

          <button
            onClick={() => setIsBacklogOpen(!isBacklogOpen)}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer"
            title="View dialogue history"
          >
            <History className="w-3.5 h-3.5 text-cyan-400" />
            Backlog ({history.length})
          </button>

          <button
            onClick={onOpenAiSettings}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer"
            title="Configure DeepSeek / Gemini settings"
          >
            <Sliders className="w-3.5 h-3.5 text-amber-400" />
            AI Settings
          </button>
        </div>
      </div>

      {/* Active Story Missing Context Warning Banner */}
      {activeStory && (
        (!activeStory.parsedMessages || activeStory.parsedMessages.length === 0 || !activeStory.hasStoryBible || !(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText)?.trim()) && (
          <div className="p-3.5 bg-amber-950/70 border border-amber-600/80 rounded-xl text-amber-200 text-xs flex items-start gap-2.5 shadow-md">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-amber-300">Active Story Context Notice</p>
              {(!activeStory.parsedMessages || activeStory.parsedMessages.length === 0) && (
                <p className="text-[11px] text-amber-300/90">
                  • The conversation transcript is missing or contains 0 parsed messages.
                </p>
              )}
              {(!activeStory.hasStoryBible || !(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText)?.trim()) && (
                <p className="text-[11px] text-amber-300/90">
                  • The Story Bible is missing or empty. Canon continuity rules and character facts cannot be provided to the AI.
                </p>
              )}
            </div>
          </div>
        )
      )}

      {/* Collapsible Active Story Context Diagnostic Section */}
      {isContextInspectorOpen && (
        <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 shadow-xl space-y-4 animate-in fade-in duration-200">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
                Active Story Context Inspector
              </h4>
            </div>
            <span className="text-[11px] text-slate-400">
              Provider: <strong className="text-amber-400">{aiConfig.provider.toUpperCase()}</strong> ({aiConfig.provider === 'deepseek' ? (aiConfig.deepseekModel || 'deepseek-chat') : 'gemini-2.5-flash'})
            </span>
          </div>

          {!activeStory ? (
            <p className="text-xs text-slate-400 italic">
              No imported story is currently active. Showing default scene session.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              {/* Story Title & ID */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                <span className="font-bold text-amber-300 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                  {activeStory.title}
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  Story ID: {activeStory.id} · Updated: {new Date(activeStory.updatedAt).toLocaleTimeString()}
                </span>
              </div>

              {/* Status Badges */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Transcript Saved</span>
                  <span className="font-bold text-emerald-400 text-xs mt-1 block">
                    ✓ Yes ({activeStory.parsedMessages?.length || 0} msgs)
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Story Bible Saved</span>
                  <span className={`font-bold text-xs mt-1 block ${activeStory.hasStoryBible ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {activeStory.hasStoryBible
                      ? `✓ Yes (${(activeStory.editedStoryBibleText || activeStory.originalStoryBibleText || '').length} chars)`
                      : 'Not Attached'}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">Canon Rules</span>
                  <span className="font-bold text-slate-200 text-xs mt-1 block">
                    {activeStory.extractedContinuityRules?.length || 0} continuity rules
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">IndexedDB Storage</span>
                  <span className="font-bold text-cyan-400 text-xs mt-1 block">
                    ✓ Persisted &amp; Loaded
                  </span>
                </div>
              </div>

              {/* Continuation Point & Player Action */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                    Current Continuation Point
                  </span>
                  <span className="text-amber-400 font-mono text-[10px]">
                    Location: {currentTurn.backgroundId}
                  </span>
                </div>
                <div className="text-slate-300 text-xs">
                  <strong className="text-amber-300 font-serif mr-1.5">{currentTurn.speaker}:</strong>
                  <span>{currentTurn.dialogue}</span>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold block">
                  Latest Player Action Loaded into Context:
                </span>
                <p className="font-mono text-cyan-300 text-xs">
                  {activeStory.lastPlayerAction || 'Session start (awaiting player input or choice)'}
                </p>
              </div>

              {/* Safe AI Request Context Preview */}
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                    Last AI Request Payload Preview (Safe Debug View)
                  </span>
                  {activeStory.lastAiRequestDiagnostics && (
                    <span className="text-[10px] text-slate-500 font-mono">
                      Timestamp: {new Date(activeStory.lastAiRequestDiagnostics.timestamp).toLocaleTimeString()}
                    </span>
                  )}
                </div>

                {activeStory.lastAiRequestDiagnostics ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2 text-[10px]">
                      <span className={`px-2 py-0.5 rounded border ${activeStory.lastAiRequestDiagnostics.includedStoryBible ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300' : 'bg-slate-900 border-slate-800 text-slate-400'}`}>
                        Story Bible: {activeStory.lastAiRequestDiagnostics.includedStoryBible ? 'Included' : 'Omitted'}
                      </span>
                      <span className={`px-2 py-0.5 rounded border ${activeStory.lastAiRequestDiagnostics.includedSummary ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300' : 'bg-slate-900 border-slate-800 text-slate-400'}`}>
                        Summary: {activeStory.lastAiRequestDiagnostics.includedSummary ? 'Included' : 'Omitted'}
                      </span>
                      <span className="px-2 py-0.5 rounded border bg-slate-900 border-slate-800 text-slate-300">
                        Recent Turns in Prompt: {activeStory.lastAiRequestDiagnostics.includedRecentTurnsCount}
                      </span>
                    </div>

                    <pre className="p-3 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300 max-h-44 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                      {activeStory.lastAiRequestDiagnostics.promptPreview}
                    </pre>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 italic">
                    Diagnostics will populate automatically upon taking your next action or choosing a path.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Visible Repair Banner if DeepSeek JSON fragment is detected in active story */}
      {isHistoryPolluted && (
        <div className="p-3.5 bg-amber-950/80 border border-amber-600/80 rounded-xl text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-300">
                DeepSeek Metadata Detected in Stored History
              </p>
              <p className="text-[11px] text-amber-300/80 mt-0.5">
                The stored conversation contains raw DeepSeek response wrappers or metadata (e.g. stage_id, elapsed_secs). Inspect the clean prose or repair now.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => setIsPreviewRepairOpen(true)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-medium text-xs rounded-lg transition-all border border-amber-500/40 cursor-pointer shadow-sm"
            >
              Preview Repaired Text
            </button>
            <button
              type="button"
              onClick={handleRepairStoryHistory}
              disabled={isRepairing}
              className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-md disabled:opacity-50"
            >
              <Wrench className="w-3.5 h-3.5 text-slate-950" />
              {isRepairing ? 'Repairing...' : 'Repair Now'}
            </button>
          </div>
        </div>
      )}

      {/* Repair Confirmation Notice */}
      {repairNotice && (
        <div className="p-3 bg-emerald-950/70 border border-emerald-600/70 rounded-xl text-emerald-200 text-xs flex items-center justify-between shadow-md">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {repairNotice}
          </span>
          <button
            onClick={() => setRepairNotice(null)}
            className="text-emerald-400 hover:text-emerald-200 text-sm font-bold ml-2"
          >
            &times;
          </button>
        </div>
      )}

      {/* Fallback Warning Banner (if AI requested an asset not in library) */}
      {currentTurn.fallbackWarnings && currentTurn.fallbackWarnings.length > 0 && (
        <div className="p-3 bg-amber-950/60 border border-amber-800/80 rounded-xl text-amber-200 text-xs flex items-start gap-2 shadow-md">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-semibold">Sensible Asset Fallback Active:</span>
            {currentTurn.fallbackWarnings.map((w, i) => (
              <p key={i} className="text-amber-300/90 text-[11px]">
                {w}
              </p>
            ))}
          </div>
        </div>
      )}

      {generationError && (
        <div className="p-3 bg-red-950/60 border border-red-800/80 rounded-xl text-red-200 text-xs flex items-center justify-between">
          <span>{generationError}</span>
          <button
            onClick={() => handleAdvanceStory(playerInput || 'Continue')}
            className="px-2.5 py-1 bg-red-800 hover:bg-red-700 text-white rounded text-[11px] font-medium"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Visual Novel Presentation Viewport */}
      <div className="relative rounded-2xl overflow-hidden shadow-2xl border border-slate-800 bg-slate-950">
        <StageRenderer
          background={currentBackground}
          backgroundId={currentTurn.backgroundId}
          characters={stagedCharacters}
          allCharacters={characters}
          aspectRatioClass="aspect-[16/9]"
        />

        {/* Floating Atmospheric Narration Banner (if present) */}
        {currentTurn.narration && (
          <div className="absolute top-4 left-6 right-6 z-30 pointer-events-none">
            <div className="max-w-2xl mx-auto px-4 py-2 rounded-lg bg-black/60 backdrop-blur-md border border-slate-700/60 text-slate-300 text-xs text-center italic font-serif">
              {currentTurn.narration}
            </div>
          </div>
        )}

        {/* Visual Novel Dialogue Box Overlay */}
        <div
          onClick={handleDialogueBoxClick}
          className="absolute bottom-4 left-4 right-4 z-40 cursor-pointer"
        >
          <div className="max-w-4xl mx-auto p-5 rounded-2xl bg-slate-950/90 backdrop-blur-md border border-slate-700/80 shadow-2xl space-y-3">
            {/* Speaker Nameplate & State */}
            <div className="flex items-center justify-between">
              <div
                className={`px-3 py-1 rounded-md border font-serif font-bold text-xs uppercase tracking-wider shadow-sm ${getSpeakerBadgeStyle(
                  currentTurn.speaker
                )}`}
              >
                {currentTurn.speaker}
              </div>
              <span className="text-[10px] text-slate-400">
                {isTyping ? 'Click to skip...' : 'Click or choose below to advance'}
              </span>
            </div>

            {/* Typewriter Spoken Dialogue (with whitespace-pre-line for real paragraph breaks) */}
            <p className="text-base sm:text-lg text-slate-100 font-sans leading-relaxed min-h-[48px] whitespace-pre-line">
              {displayedText}
              {isTyping && <span className="inline-block w-1.5 h-4 bg-amber-400 ml-1 animate-pulse" />}
            </p>

            {/* Interactive Choices */}
            {currentTurn.choices && currentTurn.choices.length > 0 && !isGenerating && (
              <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-2">
                {currentTurn.choices.map((choice) => (
                  <button
                    key={choice.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAdvanceStory(choice.promptHint || choice.text);
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-900/90 hover:bg-amber-500/15 border border-slate-700 hover:border-amber-400/60 text-xs font-medium text-slate-200 hover:text-amber-300 transition-all flex items-center gap-2 cursor-pointer shadow-sm text-left"
                  >
                    <ChevronRight className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>{choice.text}</span>
                  </button>
                ))}
              </div>
            )}

            {/* AI Generation Spinner */}
            {isGenerating && (
              <div className="pt-2 border-t border-slate-800 flex items-center gap-2 text-xs text-amber-300">
                <Sparkles className="w-4 h-4 animate-spin text-amber-400" />
                <span>Advancing story scene with registered assets...</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Custom Player Action Input Bar */}
      <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="flex-1 relative">
          <input
            type="text"
            value={playerInput}
            onChange={(e) => setPlayerInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && playerInput.trim() && !isGenerating) {
                handleAdvanceStory(playerInput.trim());
              }
            }}
            placeholder="Type your own action or dialogue line (e.g., 'I pull up a chair and sit quietly with him')..."
            className="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
        </div>
        <button
          onClick={() => {
            if (playerInput.trim() && !isGenerating) {
              handleAdvanceStory(playerInput.trim());
            }
          }}
          disabled={!playerInput.trim() || isGenerating}
          className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
          Take Action
        </button>
      </div>

      {/* Dialogue Backlog Modal */}
      {isBacklogOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <History className="w-5 h-5 text-cyan-400" />
                Dialogue Backlog
              </h3>
              <button
                onClick={() => setIsBacklogOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
              >
                &times;
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 pr-2">
              {history.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-8">
                  No previous dialogue in this session yet.
                </p>
              ) : (
                history.map((item, idx) => (
                  <div key={idx} className="p-3 rounded-lg bg-slate-950/60 border border-slate-800/80 space-y-1">
                    <span className="text-xs font-bold font-serif text-amber-300">
                      {item.speaker}
                    </span>
                    <p className="text-xs text-slate-200 whitespace-pre-line">{item.dialogue}</p>
                    {item.narration && (
                      <p className="text-[11px] text-slate-400 italic font-serif">
                        {item.narration}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-slate-800 flex justify-end">
              <button
                onClick={() => setIsBacklogOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
              >
                Close Backlog
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authoritative Story Bible Modal */}
      {isStoryBibleOpen && activeStory && (
        <StoryBibleModal
          story={activeStory}
          onUpdateStory={(updated) => onUpdateActiveStory?.(updated)}
          onClose={() => setIsStoryBibleOpen(false)}
        />
      )}

      {/* Repair Preview & Diff Modal */}
      {isPreviewRepairOpen && activeStory && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-slate-100">
                  Repair Preview: DeepSeek Story History
                </h3>
              </div>
              <button
                onClick={() => setIsPreviewRepairOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-xl leading-none p-1"
              >
                &times;
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 text-xs">
              <div className="p-3 bg-amber-950/40 border border-amber-800/40 rounded-xl text-amber-200 space-y-1">
                <p className="font-semibold text-amber-300">
                  Authoritative Story Bible &amp; Continuity Preserved
                </p>
                <p className="text-[11px] text-amber-300/80">
                  Repairing strips internal reasoning (THINK blocks) and API response wrappers (id, elapsed_secs, stage_id) while preserving 100% of your Story Bible rules and character facts.
                </p>
              </div>

              {/* Side by side comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-950 border border-red-900/40 space-y-1.5">
                  <span className="font-mono text-[11px] text-red-400 font-bold uppercase tracking-wider">
                    Raw Polluted Input (Before)
                  </span>
                  <pre className="p-2.5 rounded bg-slate-900 font-mono text-[10px] text-red-300/80 max-h-48 overflow-y-auto whitespace-pre-wrap break-all leading-tight">
                    {activeStory.continuationPoint.lastDialogue}
                  </pre>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-emerald-900/40 space-y-1.5">
                  <span className="font-mono text-[11px] text-emerald-400 font-bold uppercase tracking-wider">
                    Repaired User-Facing Prose (After)
                  </span>
                  <div className="p-2.5 rounded bg-slate-900 text-xs text-slate-100 max-h-48 overflow-y-auto whitespace-pre-line leading-relaxed font-sans">
                    {DeepSeekParser.cleanProse(activeStory.continuationPoint.lastDialogue)}
                  </div>
                </div>
              </div>

              {/* Choices preview */}
              {(() => {
                const { choices } = DeepSeekParser.extractChoices(
                  DeepSeekParser.cleanProse(activeStory.continuationPoint.lastDialogue)
                );
                if (choices.length === 0) return null;
                return (
                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2">
                    <span className="font-semibold text-slate-300">
                      Extracted Interactive Choices:
                    </span>
                    <div className="space-y-1">
                      {choices.map((c, i) => (
                        <div
                          key={i}
                          className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-amber-300 flex items-center gap-2"
                        >
                          <ChevronRight className="w-3 h-3 text-amber-400 shrink-0" />
                          <span>{c.text}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsPreviewRepairOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setIsPreviewRepairOpen(false);
                  await handleRepairStoryHistory();
                }}
                disabled={isRepairing}
                className="px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-lg text-xs flex items-center gap-1.5 shadow"
              >
                <CheckCircle2 className="w-4 h-4 text-slate-950" />
                Confirm &amp; Apply Repair
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
